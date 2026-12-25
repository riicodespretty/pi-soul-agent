import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { Effect, Layer } from "effect";
import { FileSystem, makeNoop } from "effect/FileSystem";
import type { Path } from "effect/Path";
import { afterAll, beforeAll } from "vitest";

import { createTestRuntime, stubFolders } from "./folders.test-utils";
import { SoulSpecLoader } from "./loader";
import type { LoadedSoul } from "./loader";

/** A loader over new folders that hold only `files`. */
export const openLoader = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const { logger, runtime } = createTestRuntime();

  return {
    at,
    list: async () =>
      await runtime.runPromise(SoulSpecLoader.use((loader) => loader.list())),
    load: async (name: string, level = 1) =>
      await runtime.runPromise(
        SoulSpecLoader.use((loader) => loader.load(name, level))
      ),
    loadError: async (name: string, level = 1) =>
      await runtime.runPromise(
        Effect.flip(SoulSpecLoader.use((loader) => loader.load(name, level)))
      ),
    warnings: logger.warn.mock.calls,
  };
};

/** The keys of `souls`, in the same order. */
export const keysOf = (souls: readonly LoadedSoul[]) =>
  souls.map(({ key }) => key);

/** The texts of a soul by their field in the manifest. */
export const textsOf = ({ manifest }: LoadedSoul) =>
  Object.fromEntries(
    Object.entries(manifest).filter(([field]) => field.endsWith("Content"))
  );

const recordingFileSystem = (paths: string[]) => {
  const record =
    <Result>(method: (file: string) => Result) =>
    (file: string) => {
      paths.push(path.resolve(file));

      return method(file);
    };

  return Layer.effect(
    FileSystem,
    FileSystem.useSync((files) =>
      makeNoop({
        exists: record(files.exists),
        readDirectory: record(files.readDirectory),
        readFileString: record(files.readFileString),
        realPath: record(files.realPath),
        stat: record(files.stat),
      })
    )
  ).pipe(Layer.provide(NodeFileSystemLayer));
};

/** The result of `use`, and the path of every file system call that it makes. */
export const recordCalls = async <A, E>(
  use: (loader: SoulSpecLoader["Service"]) => Effect.Effect<A, E, Path>
) => {
  const paths: string[] = [];

  const result = await Effect.runPromise(
    SoulSpecLoader.use(use).pipe(
      Effect.provide(SoulSpecLoader.layer),
      Effect.provide(recordingFileSystem(paths)),
      Effect.provide(NodePathLayer)
    )
  );

  return { paths, result };
};

/** Makes one pipe before the tests of a block. The returned function moves it to `target`. */
export const preparePipe = () => {
  let folder = "";

  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "pi-soul-agent-pipe-"));
    execFileSync("/usr/bin/mkfifo", [path.join(folder, "pipe")]);
  });

  afterAll(() => {
    fs.rmSync(folder, { force: true, recursive: true });
  });

  return (target: string) => {
    fs.renameSync(path.join(folder, "pipe"), target);
  };
};
