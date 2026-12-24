import { Context, Effect, Layer, Option, Schema as S } from "effect";
import { FileSystem } from "effect/FileSystem";
import type { Path } from "effect/Path";
import { SoulManifestDataSchema, type SoulManifest, type WritableSoulManifestProps } from "./types";
import { SoulLoadError } from "./errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "./services/soul-fs";
import { logWarning } from "./logger";

const SOUL_SEARCH_PATHS = [
  "~/.omp/agent/souls",
  "~/.pi/agent/souls",
  "~/.clawsouls/souls",
  "~/.openclaw/souls/clawsouls",
  "~/.openclaw/souls",
  ".omp/souls",
  ".pi/souls",
  "./souls",
] as const;

const CLAWSOULS_BACKUP_FOLDER = "_backup";

const ManifestNameSchema = S.Struct({ name: SoulManifestDataSchema.fields.name });

export interface LoadedSoul {
  /** The folder name of the soul in its search folder: `<name>` or `<owner>/<name>`. */
  readonly key: string;
  readonly path: string;
  readonly manifest: SoulManifest;
}

export class SoulSpecLoader extends Context.Service<SoulSpecLoader>()("app/SoulSpecLoader", {
  make: Effect.gen(function* () {
    const fs = yield* FileSystem;

    const namesIn = (folder: string) =>
      fs.readDirectory(folder).pipe(
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
        Effect.catch(({ reason }) =>
          Effect.as(logWarning("loader", `Failed to read ${folder}: ${reason._tag}`), []),
        ),
        // NOTE: Bun does not sort the names, and the first match wins.
        Effect.map((names) =>
          names.filter((name) => !name.startsWith(".") && name !== CLAWSOULS_BACKUP_FOLDER).sort(),
        ),
      );

    // NOTE: an entry that cannot be read keeps its key, so that no later soul takes its place.
    const keysIn = (root: string, key: string): Effect.Effect<readonly string[]> =>
      Effect.gen(function* () {
        const folder = `${root}/${key}`;
        const { type } = yield* fs.stat(folder);
        if (type !== "Directory") return [];
        if (yield* fs.exists(`${folder}/soul.json`)) return [key];
        if (key.includes("/")) return [];
        const names = yield* namesIn(folder);
        const keys = yield* Effect.forEach(names, (name) => keysIn(root, `${key}/${name}`));
        return keys.flat();
      }).pipe(Effect.orElseSucceed(() => [key]));

    const scan = Effect.gen(function* () {
      const folders = new Map<string, string>();
      for (const searchPath of SOUL_SEARCH_PATHS) {
        const root = yield* expandHome(searchPath);
        for (const name of yield* namesIn(root)) {
          for (const key of yield* keysIn(root, name)) {
            if (!folders.has(key)) folders.set(key, `${root}/${key}`);
          }
        }
      }
      return folders;
    });

    const manifestName = (path: string) =>
      readJsonFile(fs, `${path}/soul.json`).pipe(
        Effect.flatMap(S.decodeUnknownEffect(ManifestNameSchema)),
        Effect.map(({ name }) => name),
        Effect.option,
      );

    const read = (
      key: string,
      path: string,
      level: number,
    ): Effect.Effect<LoadedSoul, SoulLoadError> =>
      Effect.gen(function* () {
        const manifestPath = `${path}/soul.json`;
        const raw = yield* readJsonFile(fs, manifestPath);
        const manifest = yield* parseManifest(raw, manifestPath);

        // Helper: read an optional content file and set the manifest field
        const readAndSet = (
          field: keyof WritableSoulManifestProps,
          filename: string | undefined,
          minLevel: number,
        ) =>
          filename && level >= minLevel
            ? readTextFile(fs, `${path}/${filename}`).pipe(
                Effect.map((content) => {
                  manifest[field] = content;
                }),
              )
            : Effect.void;

        // Level 1 content
        yield* readAndSet("avatarPath", manifest.files.avatar, 1);

        // Level 2 content
        yield* readAndSet("soulContent", manifest.files.soul, 2);
        yield* readAndSet("identityContent", manifest.files.identity, 2);

        // Level 3 content
        yield* readAndSet("agentsContent", manifest.files.agents, 3);
        yield* readAndSet("styleContent", manifest.files.style, 3);
        yield* readAndSet("heartbeatContent", manifest.files.heartbeat, 3);
        yield* readAndSet("userTemplateContent", manifest.files.userTemplate, 3);
        yield* readAndSet("examplesGoodContent", manifest.examples?.good, 3);
        yield* readAndSet("examplesBadContent", manifest.examples?.bad, 3);

        return { key, path, manifest };
      }).pipe(Effect.mapError(({ message, cause }) => new SoulLoadError({ message, cause })));

    // ── Public API ────────────────────────────────────────────────────────────────

    /**
     * List every soul once, at level 1.
     * Broken souls are logged and left out.
     */
    const list = (): Effect.Effect<readonly LoadedSoul[], never, Path> =>
      Effect.gen(function* () {
        const souls: LoadedSoul[] = [];
        const realPaths = new Set<string>();
        for (const [key, path] of yield* scan) {
          const realPath = yield* fs.realPath(path).pipe(Effect.orElseSucceed(() => path));
          if (realPaths.has(realPath)) continue;
          realPaths.add(realPath);

          const soul = yield* read(key, path, 1).pipe(
            Effect.tapError(({ message }) => logWarning("loader", message)),
            Effect.option,
          );
          if (Option.isSome(soul)) souls.push(soul.value);
        }
        return souls;
      });

    /**
     * Load a soul by its key, or else by the name in its manifest.
     *
     * Level 1: metadata only (soul.json)
     * Level 2: include soulContent + identityContent
     * Level 3: include all content (agents, style, heartbeat, userTemplate, examples)
     */
    const load = (name: string, level: number): Effect.Effect<LoadedSoul, SoulLoadError, Path> =>
      Effect.gen(function* () {
        const folders = yield* scan;
        const ownFolder = folders.get(name);
        if (ownFolder) return yield* read(name, ownFolder, level);

        for (const [key, path] of folders) {
          const found = Option.contains(yield* manifestName(path), name);
          if (found) return yield* read(key, path, level);
        }
        return yield* new SoulLoadError({ message: `Soul "${name}" not found` });
      });

    return { list, load } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
