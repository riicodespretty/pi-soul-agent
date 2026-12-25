import fs from "node:fs";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FileSystem } from "effect/FileSystem";

import { stubFolders } from "./folders.test-utils";
import { inOrder } from "./in-order.test-utils";
import { SoulSpecLoader } from "./loader";
import { keysOf, openLoader, preparePipe } from "./loader.test-utils";

const reversedFileSystem = Layer.effect(
  FileSystem,
  FileSystem.useSync((files) => ({
    ...files,
    readDirectory: (folder: string) =>
      files
        .readDirectory(folder)
        .pipe(Effect.map((names) => names.toReversed())),
  }))
).pipe(Layer.provide(NodeFileSystemLayer));

describe("SoulSpecLoader.list", () => {
  const movePipeTo = preparePipe();

  it("lists every soul once when only the folder of ClawSouls exists", async () => {
    const { at, list, warnings } = openLoader({
      "~/.openclaw/souls/.DS_Store": "",
      "~/.openclaw/souls/clawsouls/.DS_Store": "",
      "~/.openclaw/souls/clawsouls/alpha/soul.json": "{}",
      "~/.openclaw/souls/clawsouls/beta/soul.json": "{}",
    });

    const souls = await list();

    expect(souls).toStrictEqual([
      expect.objectContaining({
        key: "alpha",
        path: at("~/.openclaw/souls/clawsouls/alpha"),
      }),
      expect.objectContaining({
        key: "beta",
        path: at("~/.openclaw/souls/clawsouls/beta"),
      }),
    ]);
    expect(warnings).toStrictEqual([]);
  });

  it("is empty without souls, and that is no reason for a warning", async () => {
    const { list, warnings } = openLoader();

    await expect(list()).resolves.toStrictEqual([]);
    expect(warnings).toStrictEqual([]);
  });

  it("finds <owner>/<name>, and skips backups, hidden folders, names with control characters, files and folders without a manifest", async () => {
    const { list, warnings } = openLoader({
      "~/.openclaw/souls/_backup/soul.json": "{}",
      "~/.openclaw/souls/_backup/2026-12-24T08-00-00/soul.json": "{}",
      "~/.openclaw/souls/.trash/soul.json": "{}",
      "~/.openclaw/souls/bell\u0007/soul.json": "{}",
      "~/.openclaw/souls/README.md": "",
      "~/.openclaw/souls/empty/SOUL.md": "",
      "~/.openclaw/souls/riico/README.md": "",
      "~/.openclaw/souls/riico/_backup/soul.json": "{}",
      "~/.openclaw/souls/riico/.git/soul.json": "{}",
      "~/.openclaw/souls/riico/zen/soul.json": "{}",
      "~/.openclaw/souls/too/deep/zen/soul.json": "{}",
    });

    expect(keysOf(await list())).toStrictEqual(["riico/zen"]);
    expect(warnings).toStrictEqual([]);
  });

  it("finds souls whose folder names only resemble that of the backups", async () => {
    const { list } = openLoader({
      "~/.openclaw/souls/_backup2/soul.json": "{}",
      "~/.openclaw/souls/old_backup/soul.json": "{}",
    });

    expect(keysOf(await list())).toStrictEqual(["_backup2", "old_backup"]);
  });

  it("does not look for souls inside a soul", async () => {
    const { list } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "~/.pi/agent/souls/zen/examples/soul.json": "{}",
    });

    expect(keysOf(await list())).toStrictEqual(["zen"]);
  });

  it("lists a folder once, although links lead to it from other places", async () => {
    const { at, list } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "souls/other/soul.json": "{}",
    });

    fs.symlinkSync(at("~/.pi/agent/souls/zen"), at("souls/zen-link"));
    fs.mkdirSync(at("~/.omp/agent"), { recursive: true });
    fs.symlinkSync(at("~/.pi/agent/souls"), at("~/.omp/agent/souls"));

    const souls = await list();

    expect(keysOf(souls)).toStrictEqual(["zen", "other"]);
    expect(souls[0].path).toBe(at("~/.omp/agent/souls/zen"));
  });

  it("lists a folder by the key that loads it, when an earlier folder has taken its first key", async () => {
    const { list, load } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": '{ "displayName": "Pi" }',
      "~/.openclaw/souls/clawsouls/zen/soul.json":
        '{ "displayName": "OpenClaw" }',
    });

    const souls = await list();

    expect(keysOf(souls)).toStrictEqual(["zen", "clawsouls/zen"]);

    await inOrder(souls, async ({ key, manifest }) => {
      const loaded = await load(key);

      expect(loaded.manifest).toStrictEqual(manifest);
    });
  });

  it("logs and skips each broken soul once", async () => {
    const { list, warnings } = openLoader({
      "~/.openclaw/souls/clawsouls/field/soul.json": '{ "specVersion": 5 }',
      "~/.openclaw/souls/clawsouls/json/soul.json": "{ not json",
      "~/.openclaw/souls/clawsouls/valid/soul.json": "{}",
    });

    expect(keysOf(await list())).toStrictEqual(["valid"]);
    expect(warnings).toStrictEqual([
      [expect.stringMatching(/\/field\/soul\.json: [^]*specVersion/u), {}],
      [expect.stringMatching(/\/json\/soul\.json: .*JSON/u), {}],
    ]);
  });

  it("goes on after everything that it cannot read", async () => {
    const { at, list, warnings } = openLoader({
      "~/.omp/agent/souls": "a file in place of a search folder",
      "~/.pi/agent/souls/looped/SOUL.md": "",
      "~/.pi/agent/souls/manifest-is-a-folder/soul.json/file": "",
      "~/.pi/agent/souls/zen/soul.json": "{}",
      ...Object.fromEntries(
        ["", "null", "42", "[]", '"text"', '{ "files": 1 }'].map(
          (manifest, index) => [
            `~/.pi/agent/souls/odd-${index}/soul.json`,
            manifest,
          ]
        )
      ),
      "souls/last/soul.json": "{}",
    });

    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));
    fs.symlinkSync(at("~/.pi/agent/souls/loop"), at("~/.pi/agent/souls/loop"));
    fs.symlinkSync("soul.json", at("~/.pi/agent/souls/looped/soul.json"));

    expect(keysOf(await list())).toStrictEqual(["zen", "last"]);
    expect(warnings).toHaveLength(11);
  });

  it("does not wait for a manifest that is a pipe", async () => {
    const { at, list, warnings } = openLoader({
      "~/.pi/agent/souls/piped/SOUL.md": "",
      "~/.pi/agent/souls/zen/soul.json": "{}",
    });

    movePipeTo(at("~/.pi/agent/souls/piped/soul.json"));

    expect(keysOf(await list())).toStrictEqual(["zen"]);
    expect(warnings).toStrictEqual([
      [
        `[loader] Failed to read ${at("~/.pi/agent/souls/piped")}/soul.json: BadResource`,
        {},
      ],
    ]);
  });

  it("has the same order on every file system", async () => {
    stubFolders({
      "~/.pi/agent/souls/alpha/soul.json": "{}",
      "~/.pi/agent/souls/owner/one/soul.json": "{}",
      "~/.pi/agent/souls/owner/two/soul.json": "{}",
      "~/.pi/agent/souls/zen/soul.json": "{}",
    });

    const souls = await Effect.runPromise(
      SoulSpecLoader.use((loader) => loader.list()).pipe(
        Effect.provide(SoulSpecLoader.layer),
        Effect.provide(reversedFileSystem),
        Effect.provide(NodePathLayer)
      )
    );

    expect(keysOf(souls)).toStrictEqual([
      "alpha",
      "owner/one",
      "owner/two",
      "zen",
    ]);
  });
});
