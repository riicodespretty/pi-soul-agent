import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FileSystem } from "effect/FileSystem";
import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { SoulSpecLoader, type LoadedSoul } from "../../src/loader";
import { SoulLoadError } from "../../src/errors";
import { createTestRuntime, stubFolders } from "../helpers";

const SEARCH_FOLDERS = [
  "~/.omp/agent/souls",
  "~/.pi/agent/souls",
  "~/.clawsouls/souls",
  "~/.openclaw/souls/clawsouls",
  "~/.openclaw/souls",
  ".omp/souls",
  ".pi/souls",
  "./souls",
];

/** A loader over new folders that hold only `files`. */
const openLoader = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const { logger, runtime } = createTestRuntime();
  return {
    at,
    warnings: logger.warn.mock.calls,
    list: () => runtime.runPromise(SoulSpecLoader.use((loader) => loader.list())),
    load: (name: string, level = 1) =>
      runtime.runPromise(SoulSpecLoader.use((loader) => loader.load(name, level))),
    loadError: (name: string, level = 1) =>
      runtime.runPromise(Effect.flip(SoulSpecLoader.use((loader) => loader.load(name, level)))),
  };
};

const keysOf = (souls: readonly LoadedSoul[]) => souls.map(({ key }) => key);

/** The real file system. `paths` receives the path of every call. */
const recordingFileSystem = (paths: string[]) =>
  Layer.effect(
    FileSystem,
    Effect.map(
      FileSystem,
      (files) =>
        new Proxy(files, {
          get: (target, name, receiver) => {
            const member: unknown = Reflect.get(target, name, receiver);
            if (typeof member !== "function") return member;
            return new Proxy(member, {
              apply: (method, self, args) => {
                paths.push(path.resolve(String(args[0])));
                return Reflect.apply(method, self, args);
              },
            });
          },
        }),
    ),
  ).pipe(Layer.provide(NodeFileSystemLayer));

/** The real file system, with folder listings in the opposite order. */
const reversedFileSystem = Layer.effect(
  FileSystem,
  Effect.map(FileSystem, (files) => ({
    ...files,
    readDirectory: (folder: string) =>
      Effect.map(files.readDirectory(folder), (names) => names.toReversed()),
  })),
).pipe(Layer.provide(NodeFileSystemLayer));

describe("SoulSpecLoader.list", () => {
  it("lists every soul once when only the folder of ClawSouls exists", async () => {
    const { at, list, warnings } = openLoader({
      "~/.openclaw/souls/.DS_Store": "",
      "~/.openclaw/souls/clawsouls/.DS_Store": "",
      "~/.openclaw/souls/clawsouls/alpha/soul.json": "{}",
      "~/.openclaw/souls/clawsouls/beta/soul.json": "{}",
    });

    const souls = await list();

    expect(souls).toEqual([
      expect.objectContaining({
        key: "alpha",
        path: at("~/.openclaw/souls/clawsouls/alpha"),
      }),
      expect.objectContaining({ key: "beta", path: at("~/.openclaw/souls/clawsouls/beta") }),
    ]);
    expect(warnings).toEqual([]);
  });

  it("is empty without souls, and that is no reason for a warning", async () => {
    const { list, warnings } = openLoader();

    expect(await list()).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("finds <owner>/<name>, and skips backups, hidden folders, files and folders without a manifest", async () => {
    const { list, warnings } = openLoader({
      "~/.openclaw/souls/_backup/soul.json": "{}",
      "~/.openclaw/souls/_backup/2026-12-24T08-00-00/soul.json": "{}",
      "~/.openclaw/souls/.trash/soul.json": "{}",
      "~/.openclaw/souls/README.md": "",
      "~/.openclaw/souls/empty/SOUL.md": "",
      "~/.openclaw/souls/riico/README.md": "",
      "~/.openclaw/souls/riico/_backup/soul.json": "{}",
      "~/.openclaw/souls/riico/.git/soul.json": "{}",
      "~/.openclaw/souls/riico/zen/soul.json": "{}",
      "~/.openclaw/souls/too/deep/zen/soul.json": "{}",
    });

    expect(keysOf(await list())).toEqual(["riico/zen"]);
    expect(warnings).toEqual([]);
  });

  it("does not look for souls inside a soul", async () => {
    const { list } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "~/.pi/agent/souls/zen/examples/soul.json": "{}",
    });

    expect(keysOf(await list())).toEqual(["zen"]);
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

    expect(keysOf(souls)).toEqual(["zen", "other"]);
    expect(souls[0].path).toBe(at("~/.omp/agent/souls/zen"));
  });

  it("lists a folder by the key that loads it, when an earlier folder has taken its first key", async () => {
    const { list, load } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": '{ "displayName": "Pi" }',
      "~/.openclaw/souls/clawsouls/zen/soul.json": '{ "displayName": "OpenClaw" }',
    });

    const souls = await list();

    expect(keysOf(souls)).toEqual(["zen", "clawsouls/zen"]);
    for (const { key, manifest } of souls) expect((await load(key)).manifest).toEqual(manifest);
  });

  it("logs and skips each broken soul once", async () => {
    const { list, warnings } = openLoader({
      "~/.openclaw/souls/clawsouls/field/soul.json": '{ "specVersion": 5 }',
      "~/.openclaw/souls/clawsouls/json/soul.json": "{ not json",
      "~/.openclaw/souls/clawsouls/valid/soul.json": "{}",
    });

    expect(keysOf(await list())).toEqual(["valid"]);
    expect(warnings).toEqual([
      [expect.stringMatching(/\/field\/soul\.json: [^]*specVersion/), {}],
      [expect.stringMatching(/\/json\/soul\.json: .*JSON/), {}],
    ]);
  });

  it("goes on after everything that it cannot read", async () => {
    const { at, list, warnings } = openLoader({
      "~/.omp/agent/souls": "a file in place of a search folder",
      "~/.pi/agent/souls/looped/SOUL.md": "",
      "~/.pi/agent/souls/manifest-is-a-folder/soul.json/file": "",
      "~/.pi/agent/souls/zen/soul.json": "{}",
      ...Object.fromEntries(
        ["", "null", "42", "[]", '"text"', '{ "files": 1 }'].map((manifest, index) => [
          `~/.pi/agent/souls/odd-${index}/soul.json`,
          manifest,
        ]),
      ),
      "souls/last/soul.json": "{}",
    });
    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));
    fs.symlinkSync(at("~/.pi/agent/souls/loop"), at("~/.pi/agent/souls/loop"));
    fs.symlinkSync("soul.json", at("~/.pi/agent/souls/looped/soul.json"));

    expect(keysOf(await list())).toEqual(["zen", "last"]);
    expect(warnings).toHaveLength(11);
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
        Effect.provide(NodePathLayer),
      ),
    );

    expect(keysOf(souls)).toEqual(["alpha", "owner/one", "owner/two", "zen"]);
  });
});

describe("SoulSpecLoader.load", () => {
  it("takes a soul from the first of the eight search folders that has its key", async () => {
    const { at, list, load, loadError } = openLoader(
      Object.fromEntries(
        SEARCH_FOLDERS.map((folder) => [
          `${folder}/zen/soul.json`,
          JSON.stringify({ displayName: folder }),
        ]),
      ),
    );

    for (const folder of SEARCH_FOLDERS) {
      expect((await load("zen")).manifest.displayName).toBe(folder);
      expect((await list())[0].manifest.displayName).toBe(folder);
      fs.rmSync(at(`${folder}/zen`), { recursive: true });
    }

    expect((await loadError("zen")).message).toBe('Soul "zen" not found');
    expect(await list()).toEqual([]);
  });

  it("finds a soul in a folder with a leading underscore, dots or spaces, and through a link", async () => {
    const { at, list, load } = openLoader({
      "~/.pi/agent/souls/_draft/soul.json": '{ "displayName": "Draft" }',
      "~/.pi/agent/souls/my soul.v2/soul.json": '{ "displayName": "Mine" }',
      "~/dev/zen/soul.json": '{ "displayName": "Zen" }',
      "~/dev/zen/SOUL.md": "Breathe.",
    });
    fs.symlinkSync(at("~/dev/zen"), at("~/.pi/agent/souls/zen"));

    expect(keysOf(await list())).toEqual(["_draft", "my soul.v2", "zen"]);
    expect((await load("_draft")).manifest.displayName).toBe("Draft");
    expect((await load("my soul.v2")).manifest.displayName).toBe("Mine");
    expect(await load("zen", 2)).toEqual({
      key: "zen",
      path: at("~/.pi/agent/souls/zen"),
      manifest: expect.objectContaining({ displayName: "Zen", soulContent: "Breathe." }),
    });
  });

  it("finds a soul by its folder name and by its manifest name, also after a broken soul", async () => {
    const { load } = openLoader({
      "~/.pi/agent/souls/alpha/soul.json": '{ "name": "alpha" }',
      "~/.pi/agent/souls/broken/soul.json": "{ not json",
      "~/.pi/agent/souls/coder-v2/soul.json": '{ "name": "coder" }',
    });

    expect((await load("coder-v2")).key).toBe("coder-v2");
    expect((await load("coder")).key).toBe("coder-v2");
  });

  it("prefers the soul with this folder name to a soul with this manifest name", async () => {
    const { load } = openLoader({
      "~/.pi/agent/souls/alpha/soul.json": '{ "name": "coder" }',
      "souls/coder/soul.json": '{ "name": "other" }',
    });

    expect((await load("coder")).key).toBe("coder");
  });

  it("finds a soul by its manifest name only under a key that leads back to it", async () => {
    const { load, loadError } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": '{ "name": "first" }',
      "~/.clawsouls/souls/zen/soul.json": '{ "name": "hidden" }',
      "~/.openclaw/souls/clawsouls/zen/soul.json": '{ "name": "with-owner" }',
    });

    expect((await load("first")).key).toBe("zen");
    expect((await loadError("hidden")).message).toBe('Soul "hidden" not found');
    expect((await load("with-owner")).key).toBe("clawsouls/zen");
  });

  it("finds a soul by each of its keys", async () => {
    const { load } = openLoader({ "~/.openclaw/souls/clawsouls/zen/soul.json": "{}" });

    expect((await load("zen")).key).toBe("zen");
    expect((await load("clawsouls/zen")).key).toBe("clawsouls/zen");
  });

  it.each([
    { folder: "~/.pi/agent/souls/zen", manifest: { name: "zen" }, saved: "zen" },
    { folder: "~/.openclaw/souls/clawsouls/zen-v2", manifest: { name: "zen" }, saved: "zen" },
    { folder: ".pi/souls/Zen", manifest: { name: "zen master" }, saved: "zen master" },
    { folder: "./souls/zen", manifest: {}, saved: "unknown" },
  ])("finds the soul in $folder by the name $saved that 1.2.1 saved", async (soul) => {
    const { at, load } = openLoader({
      [`${soul.folder}/soul.json`]: JSON.stringify({ ...soul.manifest, displayName: "Zen" }),
    });

    const found = await load(soul.saved);

    expect(path.resolve(found.path)).toBe(at(soul.folder));
    expect(found.manifest.displayName).toBe("Zen");
  });

  it("reads only in the search folders, also when the name is a path", async () => {
    const at = stubFolders({
      "~/.pi/outside/soul.json": "{}",
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "~/.pi/agent/souls/zen/SOUL.md": "",
    });
    const paths: string[] = [];

    const errors = await Effect.runPromise(
      Effect.gen(function* () {
        const loader = yield* SoulSpecLoader;
        yield* loader.list();
        const names = ["../../outside", at("~/.pi/outside"), "zen/../zen", "."];
        return yield* Effect.forEach(names, (name) => Effect.flip(loader.load(name, 2)));
      }).pipe(
        Effect.provide(SoulSpecLoader.layer),
        Effect.provide(recordingFileSystem(paths)),
        Effect.provide(NodePathLayer),
      ),
    );

    for (const { message } of errors) expect(message).toMatch(/^Soul ".+" not found$/);
    expect(paths).toContain(at("~/.pi/agent/souls/zen/soul.json"));
    const allowed = SEARCH_FOLDERS.map(at);
    expect(
      paths.filter((file) => !allowed.some((folder) => `${file}/`.startsWith(`${folder}/`))),
    ).toEqual([]);
  });

  it.each([
    { fault: "broken JSON", manifest: "{ not json", reason: /JSON/ },
    { fault: "no JSON at all", manifest: "", reason: /JSON/ },
    { fault: "a list as its manifest", manifest: "[]", reason: /Expected object/ },
    { fault: "an invalid field", manifest: '{ "specVersion": 5 }', reason: /"specVersion"/ },
  ])("names the file and the reason for a soul with $fault", async ({ manifest, reason }) => {
    const { at, loadError } = openLoader({ "~/.pi/agent/souls/broken/soul.json": manifest });

    const error = await loadError("broken");

    expect(error).toBeInstanceOf(SoulLoadError);
    expect(error.message).toContain(`${at("~/.pi/agent/souls/broken/soul.json")}: `);
    expect(error.message).toMatch(reason);
  });

  it("names the file and the reason for a file that it cannot read", async () => {
    const { at, loadError } = openLoader({
      "~/.pi/agent/souls/folder/soul.json/file": "",
      "~/.pi/agent/souls/hollow/soul.json": "{}",
      "~/.pi/agent/souls/looped/SOUL.md": "",
    });
    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));
    fs.symlinkSync("soul.json", at("~/.pi/agent/souls/looped/soul.json"));

    const message = async (name: string) => (await loadError(name, 2)).message;

    expect(await message("folder")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/folder/soul.json")}: BadResource`,
    );
    expect(await message("looped")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/looped/soul.json")}: BadResource`,
    );
    expect(await message("hollow")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/hollow/SOUL.md")}: NotFound`,
    );
    expect(await message("dangling")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/dangling/soul.json")}: NotFound`,
    );
  });

  it("names the invalid field for a soul that it finds by its manifest name", async () => {
    const { loadError } = openLoader({
      "~/.pi/agent/souls/coder-v2/soul.json": '{ "name": "coder", "specVersion": 5 }',
    });

    expect((await loadError("coder")).message).toMatch(/\/coder-v2\/soul\.json: [^]*specVersion/);
  });

  it("does not put a later soul in the place of a broken one", async () => {
    const { at, list, loadError } = openLoader({
      "~/.pi/agent/souls/json/soul.json": "{ not json",
      "~/.clawsouls/souls/json/soul.json": "{}",
      "~/.clawsouls/souls/dangling/soul.json": "{}",
    });
    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));

    expect(await list()).toEqual([]);
    expect((await loadError("json")).message).toContain(at("~/.pi/agent/souls/json/soul.json"));
    expect((await loadError("dangling")).message).toContain(at("~/.pi/agent/souls/dangling"));
  });

  it("reads the texts of the level, and reads them again each time", async () => {
    const texts = {
      soulContent: "SOUL.md",
      identityContent: "IDENTITY.md",
      agentsContent: "AGENTS.md",
      styleContent: "STYLE.md",
      heartbeatContent: "HEARTBEAT.md",
      userTemplateContent: "USER_TEMPLATE.md",
      examplesGoodContent: "good.md",
      examplesBadContent: "bad.md",
    };
    const { at, load } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": JSON.stringify({
        files: {
          soul: "SOUL.md",
          identity: "IDENTITY.md",
          agents: "AGENTS.md",
          style: "STYLE.md",
          heartbeat: "HEARTBEAT.md",
          userTemplate: "USER_TEMPLATE.md",
        },
        examples: { good: "good.md", bad: "bad.md" },
      }),
      ...Object.fromEntries(
        Object.values(texts).map((file) => [`~/.pi/agent/souls/zen/${file}`, `1 ${file}`]),
      ),
    });
    const textsAt = async (level: number) => {
      const { manifest } = await load("zen", level);
      return Object.fromEntries(
        Object.entries(manifest).filter(([field]) => field.endsWith("Content")),
      );
    };
    const { soulContent, identityContent } = texts;

    expect(await textsAt(3)).toEqual(
      Object.fromEntries(Object.entries(texts).map(([field, file]) => [field, `1 ${file}`])),
    );
    expect(await textsAt(1)).toEqual({});
    fs.writeFileSync(at("~/.pi/agent/souls/zen/SOUL.md"), "2 SOUL.md");
    expect(await textsAt(2)).toEqual({
      soulContent: `2 ${soulContent}`,
      identityContent: `1 ${identityContent}`,
    });
  });

  it("reads the avatar at level 1", async () => {
    const { load } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": '{ "files": { "avatar": "avatar.svg" } }',
      "~/.pi/agent/souls/zen/avatar.svg": "<svg/>",
    });

    expect((await load("zen")).manifest.avatarPath).toBe("<svg/>");
  });

  it("exported SoulLoadError has expected error interface", () => {
    const err = new SoulLoadError({ message: "test error", cause: "root cause" });
    expect(err._tag).toBe("SoulLoadError");
    expect(err.message).toBe("test error");
    expect(err.cause).toBe("root cause");
  });
});
