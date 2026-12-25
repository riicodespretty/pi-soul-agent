import { Context, Effect, Layer, Option, Schema as S } from "effect";
import { FileSystem } from "effect/FileSystem";
import type { Path } from "effect/Path";

import { SoulLoadError } from "./errors";
import {
  expandHome,
  parseManifest,
  readJsonFile,
  readSoulFile,
} from "./services/soul-fs";
import type { SoulManifest, WritableSoulManifestProps } from "./types";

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

/** Hidden entries, the backups of ClawSouls, and names that can command a terminal. */
const SKIPPED_NAME = /^\.|^_backup$|\p{Cc}/u;

const ManifestNameSchema = S.Struct({ name: S.String });

/** Logs why a file cannot be read, and goes on without it. */
const logAndLeaveOut = Effect.catch(
  ({ message }: { readonly message: string }) =>
    Effect.logWarning(`[loader] ${message}`)
);

export interface LoadedSoul {
  /** The folder name of the soul in its search folder: `<name>` or `<owner>/<name>`. */
  readonly key: string;
  readonly path: string;
  readonly manifest: SoulManifest;
}

export class SoulSpecLoader extends Context.Service<SoulSpecLoader>()(
  "app/SoulSpecLoader",
  {
    make: Effect.gen(function* () {
      const fs = yield* FileSystem;

      const namesIn = (folder: string) =>
        fs.readDirectory(folder).pipe(
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.succeed([])
          ),
          Effect.catch(({ reason }) =>
            Effect.as(
              Effect.logWarning(
                `[loader] Failed to read ${folder}: ${reason._tag}`
              ),
              []
            )
          ),
          // NOTE: Bun does not sort the names, and the first match wins.
          Effect.map((names) =>
            names.filter((name) => !SKIPPED_NAME.test(name)).sort()
          )
        );

      // NOTE: an entry that cannot be read keeps its key, so that no later soul takes its place.
      const keysIn = (
        root: string,
        key: string
      ): Effect.Effect<readonly string[]> =>
        Effect.gen(function* () {
          const folder = `${root}/${key}`;
          const { type } = yield* fs.stat(folder);
          if (type !== "Directory") return [];
          if (yield* fs.exists(`${folder}/soul.json`)) return [key];
          if (key.includes("/")) return [];
          const names = yield* namesIn(folder);
          const keys = yield* Effect.forEach(names, (name) =>
            keysIn(root, `${key}/${name}`)
          );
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
          Effect.option
        );

      const read = (
        key: string,
        path: string,
        level: number
      ): Effect.Effect<LoadedSoul, SoulLoadError, Path> =>
        Effect.gen(function* () {
          const manifestPath = `${path}/soul.json`;
          const raw = yield* readJsonFile(fs, manifestPath);
          const manifest = yield* parseManifest(raw, manifestPath);

          const readAndSet = (
            field: keyof WritableSoulManifestProps,
            file: string
          ) =>
            readSoulFile(fs, path, file).pipe(
              Effect.map((content) => {
                manifest[field] = content;
              })
            );

          const readNamedOrStandard = (
            field: keyof WritableSoulManifestProps,
            minLevel: number,
            namedFile: string | undefined,
            standardFile?: string
          ) => {
            if (level < minLevel) return Effect.void;
            if (namedFile) return readAndSet(field, namedFile);
            if (!standardFile) return Effect.void;
            return readAndSet(field, standardFile).pipe(
              Effect.when(fs.exists(`${path}/${standardFile}`)),
              logAndLeaveOut
            );
          };

          const { files, examples } = manifest;
          yield* readNamedOrStandard("soulContent", 2, files.soul);
          yield* readNamedOrStandard(
            "identityContent",
            2,
            files.identity,
            "IDENTITY.md"
          );
          yield* readNamedOrStandard(
            "rulesContent",
            2,
            files.rules,
            "RULES.md"
          ).pipe(logAndLeaveOut);
          yield* readNamedOrStandard(
            "agentsContent",
            3,
            files.agents,
            "AGENTS.md"
          );
          yield* readNamedOrStandard(
            "styleContent",
            3,
            files.style,
            "STYLE.md"
          );
          yield* readNamedOrStandard(
            "heartbeatContent",
            3,
            files.heartbeat,
            "HEARTBEAT.md"
          );
          yield* readNamedOrStandard(
            "userTemplateContent",
            3,
            files.userTemplate
          );
          yield* readNamedOrStandard("examplesGoodContent", 3, examples?.good);
          yield* readNamedOrStandard("examplesBadContent", 3, examples?.bad);

          return { key, path, manifest };
        }).pipe(
          Effect.mapError(
            ({ message, cause }) => new SoulLoadError({ message, cause })
          )
        );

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
            const realPath = yield* fs
              .realPath(path)
              .pipe(Effect.orElseSucceed(() => path));
            if (realPaths.has(realPath)) continue;
            realPaths.add(realPath);

            const soul = yield* read(key, path, 1).pipe(
              Effect.tapError(({ message }) =>
                Effect.logWarning(`[loader] ${message}`)
              ),
              Effect.option
            );
            if (Option.isSome(soul)) souls.push(soul.value);
          }
          return souls;
        });

      /**
       * Load a soul by its key, or else by the name in its manifest.
       *
       * Level 1: metadata only (soul.json)
       * Level 2: include soulContent + identityContent + rulesContent
       * Level 3: include all content (agents, style, heartbeat, userTemplate, examples)
       */
      const load = (
        name: string,
        level: number
      ): Effect.Effect<LoadedSoul, SoulLoadError, Path> =>
        Effect.gen(function* () {
          const folders = yield* scan;
          const ownFolder = folders.get(name);
          if (ownFolder) return yield* read(name, ownFolder, level);

          for (const [key, path] of folders) {
            const found = Option.contains(yield* manifestName(path), name);
            if (found) return yield* read(key, path, level);
          }
          return yield* new SoulLoadError({
            message: `Soul "${name}" not found`,
          });
        });

      return { list, load } as const;
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make);
}
