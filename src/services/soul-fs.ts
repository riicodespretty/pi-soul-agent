import { Effect, Option, Predicate, Schema as S } from "effect";
import type { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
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

/**
 * Read a text file, returning its content as a string.
 */
export function readTextFile(
  fs: FileSystem,
  soulPath: string,
): Effect.Effect<string, FileSystemError> {
  return fs.readFileString(soulPath).pipe(
    Effect.mapError(
      (cause) =>
        new FileSystemError({
          message: `Failed to read ${soulPath}: ${cause.reason._tag}`,
          path: soulPath,
          cause,
        }),
    ),
  );
}
