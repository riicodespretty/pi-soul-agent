import os from "node:os";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { describe, it, expect, afterEach } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { FileSystem } from "effect/FileSystem";
import { vi } from "vitest";

import { ManifestParseError } from "../errors";
import { DEFAULT_SOURCE, stubFolders } from "../folders.test-utils";
import {
  resolveOsHomeDir,
  expandHome,
  parseManifest,
  readJsonFile,
} from "./soul-fs";

describe(resolveOsHomeDir, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns HOME when set", () => {
    vi.stubEnv("HOME", "/home/testuser");

    expect(resolveOsHomeDir(process.env)).toBe("/home/testuser");
  });

  it("returns USERPROFILE when HOME is not set", () => {
    vi.stubEnv("HOME", undefined);
    vi.stubEnv("USERPROFILE", "/Users/testuser");

    expect(resolveOsHomeDir(process.env)).toBe("/Users/testuser");
  });

  it("prefers HOME over USERPROFILE when both are set", () => {
    vi.stubEnv("HOME", "/home/testuser");
    vi.stubEnv("USERPROFILE", "/Users/testuser");

    expect(resolveOsHomeDir(process.env)).toBe("/home/testuser");
  });

  it("falls back to os.homedir() when neither HOME nor USERPROFILE is set", () => {
    vi.stubEnv("HOME", undefined);
    vi.stubEnv("USERPROFILE", undefined);

    expect(resolveOsHomeDir(process.env)).toBe(os.homedir());
  });

  it("handles empty HOME gracefully", () => {
    vi.stubEnv("HOME", "");

    expect(resolveOsHomeDir(process.env)).toBe("");
  });
});

describe(expandHome, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("returns the path unchanged when it does not start with ~/", () =>
    Effect.gen(function* expandAbsolutePath() {
      const result = yield* expandHome("/foo/bar").pipe(
        Effect.provide(NodePathLayer)
      );

      expect(result).toBe("/foo/bar");
    })
  );

  it.effect("returns the path unchanged when it is exactly ~ (no slash)", () =>
    Effect.gen(function* expandTilde() {
      const result = yield* expandHome("~").pipe(Effect.provide(NodePathLayer));

      expect(result).toBe("~");
    })
  );

  it.effect("expands ~/ to the home directory joined with the suffix", () => {
    vi.stubEnv("HOME", "/home/testuser");

    return Effect.gen(function* expandFolder() {
      const result = yield* expandHome("~/projects").pipe(
        Effect.provide(NodePathLayer)
      );

      expect(result).toBe("/home/testuser/projects");
    });
  });

  it.effect("handles deep paths after ~/", () => {
    vi.stubEnv("HOME", "/Users/me");

    return Effect.gen(function* expandDeepPath() {
      const result = yield* expandHome("~/a/b/c/d").pipe(
        Effect.provide(NodePathLayer)
      );

      expect(result).toBe("/Users/me/a/b/c/d");
    });
  });

  it.effect(
    "leaves paths that start with ~something (no slash) unchanged",
    () =>
      Effect.gen(function* expandOtherUser() {
        const result = yield* expandHome("~other/path").pipe(
          Effect.provide(NodePathLayer)
        );

        expect(result).toBe("~other/path");
      })
  );
});

const readFailure = async (file: string) =>
  await Effect.runPromise(
    Effect.gen(function* readBadFile() {
      const fs = yield* FileSystem;

      return yield* Effect.flip(readJsonFile(fs, file));
    }).pipe(Effect.provide(NodeFileSystemLayer))
  );

describe(readJsonFile, () => {
  it("tells a file with a JSON error from a file that it cannot read", async () => {
    const at = stubFolders({ "souls/a/soul.json": "{" });

    await expect(readFailure(at("souls/a/soul.json"))).resolves.toMatchObject({
      _tag: "ManifestParseError",
      path: at("souls/a/soul.json"),
    });
    await expect(readFailure(at("souls/b/soul.json"))).resolves.toMatchObject({
      _tag: "FileSystemError",
      message: `Failed to read ${at("souls/b/soul.json")}: NotFound`,
      path: at("souls/b/soul.json"),
    });
  });

  it("does not read a folder", async () => {
    const at = stubFolders({ "souls/a/soul.json": "{}" });

    await expect(readFailure(at("souls/a"))).resolves.toMatchObject({
      _tag: "FileSystemError",
      message: `Failed to read ${at("souls/a")}: BadResource`,
      path: at("souls/a"),
    });
  });
});

const SOURCE: Readonly<Record<string, Schema.Json>> = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.JsonObject)
)(JSON.stringify(DEFAULT_SOURCE));

const failure = (raw: Schema.Json) =>
  Effect.runSync(Effect.flip(parseManifest(raw, "zen/soul.json")));

describe("parseManifest — Schema validation at the JSON boundary", () => {
  it("rejects a non-object (null) with ManifestParseError instead of crashing", () => {
    expect(failure(null)).toBeInstanceOf(ManifestParseError);
  });

  it("rejects a primitive (number) with ManifestParseError", () => {
    expect(failure(42)).toBeInstanceOf(ManifestParseError);
  });

  it("rejects a wrong-shape object (name is a number) with ManifestParseError", () => {
    expect(failure({ ...SOURCE, name: 123 })).toBeInstanceOf(
      ManifestParseError
    );
  });

  it("names the file and the reason", () => {
    expect(failure({ ...SOURCE, name: 123 }).message).toBe(
      'Failed to parse zen/soul.json: Expected string | undefined\n  at ["name"]'
    );
  });

  it("accepts a well-formed manifest object", () => {
    const manifest = Effect.runSync(parseManifest(SOURCE, "zen/soul.json"));

    expect(manifest.name).toBe(DEFAULT_SOURCE.name);
  });
});
