import os from "node:os";

import { Effect, Option, Schema as S } from "effect";
import type { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import { systemError } from "effect/PlatformError";
import type { PlatformError } from "effect/PlatformError";

import { FileSystemError, ManifestParseError } from "../errors";
import { SoulManifestDataSchema } from "../types";
import type { SoulManifest } from "../types";

/** The home folder that `env` names, or else the one that the system reports. */
export const resolveOsHomeDir = (env: NodeJS.ProcessEnv) =>
  Option.getOrElse(
    Option.firstSomeOf([
      Option.fromNullishOr(env.HOME),
      Option.fromNullishOr(env.USERPROFILE),
    ]),
    () => os.homedir()
  );

/** Replaces a leading `~/` by the home folder. Any other path stays as it is. */
export const expandHome = (p: string) => {
  if (!p.startsWith("~/")) {
    return Effect.succeed(p);
  }

  return Effect.gen(function* joinHome() {
    const path = yield* Path;

    return path.join(resolveOsHomeDir(process.env), p.slice(2));
  });
};

const withRecommendedSkills = (manifest: Readonly<Record<string, S.Json>>) => ({
  ...manifest,
  recommendedSkills:
    [manifest.recommendedSkills, manifest.skills].find((skills) =>
      Array.isArray(skills)
    ) ?? [],
});

/** Decode the JSON value `raw` of the manifest `file`. */
export const parseManifest = (raw: S.Json, file: string) => {
  const input = S.is(S.JsonObject)(raw) ? withRecommendedSkills(raw) : raw;

  return S.decodeUnknownEffect(SoulManifestDataSchema)(input).pipe(
    Effect.annotateLogs({ file }),
    Effect.map((data) => {
      const { avatarAlt } = data.files;

      const manifest: SoulManifest = {
        ...data,
        files: {
          ...data.files,
          avatarAlt:
            avatarAlt === undefined || avatarAlt === ""
              ? data.displayName
              : avatarAlt,
        },
      };

      return manifest;
    }),
    Effect.mapError(
      (cause) =>
        new ManifestParseError({
          message: `Failed to parse ${file}: ${cause.message}`,
          path: file,
          cause,
        })
    )
  );
};

const readError = (path: string) => (cause: PlatformError) =>
  new FileSystemError({
    message: `Failed to read ${path}: ${cause.reason._tag}`,
    path,
    cause,
  });

const readRegularFile = (fs: FileSystem, path: string) =>
  Effect.flatMap(fs.stat(path), ({ type }) =>
    type === "File"
      ? fs.readFileString(path)
      : Effect.fail(
          systemError({
            _tag: "BadResource",
            module: "FileSystem",
            method: "readFileString",
            description: "not a regular file",
            pathOrDescriptor: path,
          })
        )
  );

/**
 * Read a JSON file and return its value as `S.Json`.
 * Only the JSON syntax is checked. Callers decode the shape with their own schema.
 */
export const readJsonFile = (fs: FileSystem, soulPath: string) =>
  readRegularFile(fs, soulPath).pipe(
    Effect.mapError(readError(soulPath)),
    Effect.flatMap((content) =>
      Effect.try({
        try: () => S.decodeUnknownSync(S.Json)(JSON.parse(content)),
        catch: (cause) =>
          new ManifestParseError({
            message: `Failed to parse ${soulPath}: ${String(cause)}`,
            path: soulPath,
            cause,
          }),
      })
    )
  );

/**
 * Read the text of `file`, a path in the soul `folder`.
 * A link that leads out of the folder is not read.
 */
export const readSoulFile = (fs: FileSystem, folder: string, file: string) => {
  const path = `${folder}/${file}`;

  return Effect.gen(function* readInsideFolder() {
    const { sep } = yield* Path;
    const realFolder = yield* fs.realPath(folder);
    const realPath = yield* fs.realPath(path);

    if (!`${realPath}${sep}`.startsWith(`${realFolder}${sep}`)) {
      return yield* new FileSystemError({
        message: `Failed to read ${path}: a link leads out of the soul folder`,
        path,
      });
    }

    return yield* readRegularFile(fs, realPath);
  }).pipe(
    Effect.catchTag("PlatformError", (cause) =>
      Effect.fail(readError(path)(cause))
    )
  );
};
