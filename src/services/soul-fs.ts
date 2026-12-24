import { Effect, Option, Predicate, Schema as S } from "effect";
import type { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import os from "node:os";
import { SoulManifestDataSchema, type SoulManifest } from "../types";
import { FileSystemError, ManifestParseError } from "../errors";

export function resolveOsHomeDir(env: NodeJS.ProcessEnv) {
  return Option.getOrElse(
    Option.firstSomeOf([Option.fromNullishOr(env.HOME), Option.fromNullishOr(env.USERPROFILE)]),
    () => os.homedir(),
  );
}

export function expandHome(p: string) {
  if (!p.startsWith("~/")) return Effect.succeed(p);
  return Effect.gen(function* () {
    const path = yield* Path;
    return path.join(resolveOsHomeDir(process.env), p.slice(2));
  });
}

/** Decode the JSON value `raw` of the manifest `file`. */
export function parseManifest(
  raw: unknown,
  file: string,
): Effect.Effect<SoulManifest, ManifestParseError> {
  let input = raw;
  if (Predicate.isObject(raw)) {
    const recommendedSkills = Array.isArray(raw.recommendedSkills)
      ? raw.recommendedSkills
      : Array.isArray(raw.skills)
        ? raw.skills
        : [];
    input = { ...raw, recommendedSkills };
  }

  return S.decodeUnknownEffect(SoulManifestDataSchema)(input).pipe(
    Effect.annotateLogs({ file }),
    Effect.map((manifest) => ({
      ...manifest,
      files: {
        ...manifest.files,
        avatarAlt: manifest.files.avatarAlt || manifest.displayName,
      },
    })),
    Effect.mapError(
      (cause) =>
        new ManifestParseError({
          message: `Failed to parse ${file}: ${cause.message}`,
          path: file,
          cause,
        }),
    ),
  );
}

// ── File reading ──

/**
 * Read and parse a JSON file, returning the parsed value as `unknown`.
 * Callers validate the shape via Schema before use.
 */
export function readJsonFile(
  fs: FileSystem,
  soulPath: string,
): Effect.Effect<unknown, FileSystemError | ManifestParseError> {
  return readTextFile(fs, soulPath).pipe(
    Effect.flatMap((content) =>
      Effect.try({
        try: (): unknown => JSON.parse(content),
        catch: (cause) =>
          new ManifestParseError({
            message: `Failed to parse ${soulPath}: ${String(cause)}`,
            path: soulPath,
            cause,
          }),
      }),
    ),
  );
}

const readError = (path: string) => (cause: PlatformError) =>
  new FileSystemError({ message: `Failed to read ${path}: ${cause.reason._tag}`, path, cause });

/**
 * Read a text file, returning its content as a string.
 */
export function readTextFile(
  fs: FileSystem,
  soulPath: string,
): Effect.Effect<string, FileSystemError> {
  return fs.readFileString(soulPath).pipe(Effect.mapError(readError(soulPath)));
}

/**
 * Read the text of `file`, a path in the soul `folder`.
 * A link that leads out of the folder is not read.
 */
export function readSoulFile(
  fs: FileSystem,
  folder: string,
  file: string,
): Effect.Effect<string, FileSystemError, Path> {
  const path = `${folder}/${file}`;
  return Effect.gen(function* () {
    const { sep } = yield* Path;
    const realFolder = yield* fs.realPath(folder);
    const realPath = yield* fs.realPath(path);
    if (!`${realPath}${sep}`.startsWith(`${realFolder}${sep}`)) {
      return yield* new FileSystemError({
        message: `Failed to read ${path}: a link leads out of the soul folder`,
        path,
      });
    }
    return yield* fs.readFileString(realPath);
  }).pipe(Effect.catchTag("PlatformError", (cause) => Effect.fail(readError(path)(cause))));
}
