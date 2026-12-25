import { Context, Effect, Layer, Option, Schema as S } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";

import { SoulLoadError } from "./errors";
import {
  expandHome,
  parseManifest,
  readJsonFile,
  readSoulFile,
} from "./services/soul-fs";
import { hasText } from "./types";
import type { SoulManifest, WritableSoulManifestProps } from "./types";

const HOME_SEARCH_PATHS = [
  "~/.omp/agent/souls",
  "~/.pi/agent/souls",
  "~/.clawsouls/souls",
  "~/.openclaw/souls/clawsouls",
  "~/.openclaw/souls",
] as const;

const PROJECT_SEARCH_PATHS = [".omp/souls", ".pi/souls", "./souls"] as const;

const SOUL_SEARCH_PATHS = [
  ...HOME_SEARCH_PATHS,
  ...PROJECT_SEARCH_PATHS,
] as const;

const SKIPPED_NAME = /^\.|^_backup$|\p{Cc}/u;

const logAndLeaveOut = Effect.catch(
  ({ message }: { readonly message: string }) =>
    Effect.logWarning(`[loader] ${message}`)
);

/** A soul that was read from its folder. */
export interface LoadedSoul {
  /** The folder name of the soul in its search folder: `<name>` or `<owner>/<name>`. */
  readonly key: string;
  /** The absolute path where the soul was found. Links in it are not followed. */
  readonly path: string;
  readonly manifest: SoulManifest;
}

const namesIn = (fs: FileSystem, folder: string) =>
  fs.readDirectory(folder).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
    Effect.catch(({ reason }) =>
      Effect.as(
        Effect.logWarning(`[loader] Failed to read ${folder}: ${reason._tag}`),
        []
      )
    ),
    Effect.map((names) =>
      names.filter((name) => !SKIPPED_NAME.test(name)).toSorted()
    )
  );

const kindOfEntry = (fs: FileSystem, entry: string) =>
  Effect.gen(function* inspectEntry() {
    const { type } = yield* fs.stat(entry);

    const isDirectory = type === "Directory";
    const holdsKey = isDirectory && (yield* fs.exists(`${entry}/soul.json`));

    return { holdsKey, isFolder: isDirectory && !holdsKey };
  }).pipe(Effect.orElseSucceed(() => ({ holdsKey: true, isFolder: false })));

const keysIn = (fs: FileSystem, root: string, name: string) =>
  Effect.gen(function* findKeys() {
    const folder = `${root}/${name}`;
    const { holdsKey, isFolder } = yield* kindOfEntry(fs, folder);

    if (!isFolder) {
      return holdsKey ? [name] : [];
    }

    const innerNames = yield* namesIn(fs, folder);

    const keys = yield* Effect.all(
      Array.from(innerNames, (innerName) =>
        kindOfEntry(fs, `${folder}/${innerName}`).pipe(
          Effect.map((inner) =>
            inner.holdsKey ? [`${name}/${innerName}`] : []
          )
        )
      )
    );

    return keys.flat();
  });

const searchRoots = (searchPaths: readonly string[]) =>
  Effect.gen(function* resolveRoots() {
    const { resolve } = yield* Path;

    return yield* Effect.all(
      Array.from(searchPaths, (searchPath) =>
        Effect.map(expandHome(searchPath), (folder) => resolve(folder))
      )
    );
  });

const scanFolders = (fs: FileSystem, searchPaths: readonly string[]) =>
  Effect.gen(function* findFolders() {
    const folders = new Map<string, string>();

    for (const root of yield* searchRoots(searchPaths)) {
      for (const name of yield* namesIn(fs, root)) {
        for (const key of yield* keysIn(fs, root, name)) {
          if (!folders.has(key)) {
            folders.set(key, `${root}/${key}`);
          }
        }
      }
    }

    return folders;
  });

const hasManifestName = (fs: FileSystem, path: string, name: string) =>
  readJsonFile(fs, `${path}/soul.json`).pipe(
    Effect.flatMap(S.decodeUnknownEffect(S.Struct({ name: S.Literal(name) }))),
    Effect.isSuccess
  );

const readSoul = (fs: FileSystem, key: string, path: string, level: number) =>
  Effect.gen(function* readManifestAndTexts() {
    const manifestPath = `${path}/soul.json`;
    const raw = yield* readJsonFile(fs, manifestPath);
    const manifest = yield* parseManifest(raw, manifestPath);

    const readAndSet = (field: keyof WritableSoulManifestProps, file: string) =>
      Effect.gen(function* setText() {
        manifest[field] = yield* readSoulFile(fs, path, file);
      });

    const readNamed = (
      field: keyof WritableSoulManifestProps,
      minLevel: number,
      namedFile: string | undefined
    ) =>
      level >= minLevel && hasText(namedFile)
        ? readAndSet(field, namedFile)
        : Effect.void;

    const readNamedOrStandard = (
      field: keyof WritableSoulManifestProps,
      minLevel: number,
      namedFile: string | undefined,
      standardFile: string
    ) => {
      if (level < minLevel) {
        return Effect.void;
      }

      if (hasText(namedFile)) {
        return readAndSet(field, namedFile);
      }

      return readAndSet(field, standardFile).pipe(
        Effect.when(fs.exists(`${path}/${standardFile}`)),
        logAndLeaveOut
      );
    };

    const { files, examples } = manifest;
    yield* readNamed("soulContent", 2, files.soul);
    yield* readNamedOrStandard(
      "identityContent",
      2,
      files.identity,
      "IDENTITY.md"
    );
    yield* readNamedOrStandard("rulesContent", 2, files.rules, "RULES.md").pipe(
      logAndLeaveOut
    );
    yield* readNamedOrStandard("agentsContent", 3, files.agents, "AGENTS.md");
    yield* readNamedOrStandard("styleContent", 3, files.style, "STYLE.md");
    yield* readNamedOrStandard(
      "heartbeatContent",
      3,
      files.heartbeat,
      "HEARTBEAT.md"
    );
    yield* readNamed("userTemplateContent", 3, files.userTemplate);
    yield* readNamed("examplesGoodContent", 3, examples?.good);
    yield* readNamed("examplesBadContent", 3, examples?.bad);

    const soul: LoadedSoul = { key, path, manifest };

    return soul;
  }).pipe(
    Effect.mapError(
      ({ message, cause }) => new SoulLoadError({ message, cause })
    )
  );

const isSafeKey = (key: string) =>
  key.split(/[\\/]/u).every((part) => part !== "" && part !== "..");

const readFromOrigin = (
  fs: FileSystem,
  key: string,
  origin: string,
  level: number
) =>
  Effect.gen(function* checkAndRead() {
    const roots = yield* searchRoots(SOUL_SEARCH_PATHS);

    const isInSearchFolder =
      isSafeKey(key) && roots.some((root) => `${root}/${key}` === origin);

    if (!isInSearchFolder) {
      return yield* new SoulLoadError({
        message: `${origin} is not in a search folder of this session`,
      });
    }

    return yield* readSoul(fs, key, origin, level);
  });

/**
 * Finds and reads the souls in the search folders.
 *
 * `list` gives every soul once, at level 1. It logs a broken soul and leaves it out.
 *
 * `load` finds a soul by its key, or else by the name in its manifest. Level 1 reads only
 * `soul.json`. Level 2 adds the soul text, the identity and the rules. Level 3 adds the agent
 * text, the style, the heartbeat, the user template and the examples.
 *
 * `loadSaved` reads the default soul only from `origin`, which must be the folder of `key` in a
 * search folder of this session. Without an origin, it finds the soul as `load` does, but only in
 * the home folders.
 */
export class SoulSpecLoader extends Context.Service<SoulSpecLoader>()(
  "app/SoulSpecLoader",
  {
    make: Effect.gen(function* make() {
      const fs = yield* FileSystem;

      const list = () =>
        Effect.gen(function* readEverySoul() {
          const souls: LoadedSoul[] = [];
          const realPaths = new Set<string>();

          for (const [key, path] of yield* scanFolders(fs, SOUL_SEARCH_PATHS)) {
            const realPath = yield* fs
              .realPath(path)
              .pipe(Effect.orElseSucceed(() => path));

            if (realPaths.has(realPath)) {
              continue;
            }

            realPaths.add(realPath);

            const soul = yield* readSoul(fs, key, path, 1).pipe(
              Effect.tapError(({ message }) =>
                Effect.logWarning(`[loader] ${message}`)
              ),
              Effect.option
            );

            if (Option.isSome(soul)) {
              souls.push(soul.value);
            }
          }

          return souls;
        });

      const loadFrom = (
        searchPaths: readonly string[],
        name: string,
        level: number
      ) =>
        Effect.gen(function* findAndReadSoul() {
          const folders = yield* scanFolders(fs, searchPaths);
          const ownFolder = folders.get(name);

          if (ownFolder !== undefined) {
            return yield* readSoul(fs, name, ownFolder, level);
          }

          for (const [key, path] of folders) {
            if (yield* hasManifestName(fs, path, name)) {
              return yield* readSoul(fs, key, path, level);
            }
          }

          return yield* new SoulLoadError({
            message: `Soul "${name}" not found`,
          });
        });

      const load = (name: string, level: number) =>
        loadFrom(SOUL_SEARCH_PATHS, name, level);

      const loadSaved = (key: string, level: number, origin?: string) =>
        (origin === undefined
          ? loadFrom(HOME_SEARCH_PATHS, key, level)
          : readFromOrigin(fs, key, origin, level)
        ).pipe(
          Effect.mapError(
            ({ message, cause }) =>
              new SoulLoadError({
                message: `The default soul did not load. Choose a soul with /soul <name>. ${message}`,
                cause,
              })
          )
        );

      return { list, load, loadSaved } as const;
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make);
}
