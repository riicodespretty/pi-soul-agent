import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { SoulLoadError } from "./errors";
import { stubFolders } from "./folders.test-utils";
import { inOrder } from "./in-order.test-utils";
import { SoulSpecLoader } from "./loader";
import { keysOf, openLoader, recordCalls, textsOf } from "./loader.test-utils";
import { ActiveSoulPersistence } from "./persistence";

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

describe(SoulSpecLoader, () => {
  it("has its own service key, so that no other service replaces it", () => {
    const keys = [SoulSpecLoader.key, ActiveSoulPersistence.key];

    expect(new Set(keys).size).toBe(2);
    expect(keys).not.toContain("");
  });
});

describe("SoulSpecLoader.load", () => {
  it("takes a soul from the first of the eight search folders that has its key", async () => {
    const { at, list, load, loadError } = openLoader(
      Object.fromEntries(
        SEARCH_FOLDERS.map((folder) => [
          `${folder}/zen/soul.json`,
          JSON.stringify({ displayName: folder }),
        ])
      )
    );

    await inOrder(SEARCH_FOLDERS, async (folder) => {
      await expect(load("zen")).resolves.toHaveProperty(
        "manifest.displayName",
        folder
      );
      await expect(list()).resolves.toHaveProperty(
        "0.manifest.displayName",
        folder
      );

      fs.rmSync(at(`${folder}/zen`), { recursive: true });
    });

    await expect(loadError("zen")).resolves.toHaveProperty(
      "message",
      'Soul "zen" not found'
    );
    await expect(list()).resolves.toStrictEqual([]);
  });

  it("finds a soul in a folder with a leading underscore, dots or spaces, and through a link", async () => {
    const { at, list, load } = openLoader({
      "~/.pi/agent/souls/_draft/soul.json": '{ "displayName": "Draft" }',
      "~/.pi/agent/souls/my soul.v2/soul.json": '{ "displayName": "Mine" }',
      "~/dev/zen/soul.json": '{ "displayName": "Zen" }',
      "~/dev/zen/SOUL.md": "Breathe.",
    });

    fs.symlinkSync(at("~/dev/zen"), at("~/.pi/agent/souls/zen"));

    expect(keysOf(await list())).toStrictEqual(["_draft", "my soul.v2", "zen"]);
    await expect(load("_draft")).resolves.toHaveProperty(
      "manifest.displayName",
      "Draft"
    );
    await expect(load("my soul.v2")).resolves.toHaveProperty(
      "manifest.displayName",
      "Mine"
    );

    const { manifest, ...found } = await load("zen", 2);

    expect(found).toStrictEqual({
      key: "zen",
      path: at("~/.pi/agent/souls/zen"),
    });
    expect(manifest).toMatchObject({
      displayName: "Zen",
      soulContent: "Breathe.",
    });
  });

  it("finds a soul by its folder name and by its manifest name, also after a broken soul", async () => {
    const { load } = openLoader({
      "~/.pi/agent/souls/alpha/soul.json": '{ "name": "alpha" }',
      "~/.pi/agent/souls/broken/soul.json": "{ not json",
      "~/.pi/agent/souls/coder-v2/soul.json": '{ "name": "coder" }',
    });

    await expect(load("coder-v2")).resolves.toHaveProperty("key", "coder-v2");
    await expect(load("coder")).resolves.toHaveProperty("key", "coder-v2");
  });

  it("prefers the soul with this folder name to a soul with this manifest name", async () => {
    const { load } = openLoader({
      "~/.pi/agent/souls/alpha/soul.json": '{ "name": "coder" }',
      "souls/coder/soul.json": '{ "name": "other" }',
    });

    await expect(load("coder")).resolves.toHaveProperty("key", "coder");
  });

  it("finds a soul by its manifest name only under a key that leads back to it", async () => {
    const { load, loadError } = openLoader({
      "~/.pi/agent/souls/zen/soul.json": '{ "name": "first" }',
      "~/.clawsouls/souls/zen/soul.json": '{ "name": "hidden" }',
      "~/.openclaw/souls/clawsouls/zen/soul.json": '{ "name": "with-owner" }',
    });

    await expect(load("first")).resolves.toHaveProperty("key", "zen");
    await expect(loadError("hidden")).resolves.toHaveProperty(
      "message",
      'Soul "hidden" not found'
    );
    await expect(load("with-owner")).resolves.toHaveProperty(
      "key",
      "clawsouls/zen"
    );
  });

  it("finds a soul by each of its keys", async () => {
    const { load } = openLoader({
      "~/.openclaw/souls/clawsouls/zen/soul.json": "{}",
    });

    await expect(load("zen")).resolves.toHaveProperty("key", "zen");
    await expect(load("clawsouls/zen")).resolves.toHaveProperty(
      "key",
      "clawsouls/zen"
    );
  });

  it.each([
    {
      folder: "~/.pi/agent/souls/zen",
      manifest: { name: "zen" },
      saved: "zen",
    },
    {
      folder: "~/.openclaw/souls/clawsouls/zen-v2",
      manifest: { name: "zen" },
      saved: "zen",
    },
    {
      folder: ".pi/souls/Zen",
      manifest: { name: "zen master" },
      saved: "zen master",
    },
  ])(
    "finds the soul in $folder by the name $saved that 1.2.1 saved",
    async (soul) => {
      const { at, load } = openLoader({
        [`${soul.folder}/soul.json`]: JSON.stringify({
          ...soul.manifest,
          displayName: "Zen",
        }),
      });

      const found = await load(soul.saved);

      expect(path.resolve(found.path)).toBe(at(soul.folder));
      expect(found.manifest.displayName).toBe("Zen");
    }
  );

  it("finds a soul without a manifest name only by its folder name", async () => {
    const { load, loadError } = openLoader({ "souls/zen/soul.json": "{}" });

    await expect(load("zen")).resolves.toHaveProperty("key", "zen");
    await expect(loadError("unknown")).resolves.toHaveProperty(
      "message",
      'Soul "unknown" not found'
    );
  });

  it("reads only in the search folders, also when the name is a path", async () => {
    const at = stubFolders({
      "~/.pi/outside/soul.json": "{}",
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "~/.pi/agent/souls/zen/SOUL.md": "",
    });

    const names = ["../../outside", at("~/.pi/outside"), "zen/../zen", "."];

    const { paths, result: errors } = await recordCalls((loader) =>
      Effect.andThen(
        loader.list(),
        Effect.all(
          Array.from(names, (name) => Effect.flip(loader.load(name, 2)))
        )
      )
    );

    expect(errors.map(({ message }) => message)).toStrictEqual(
      names.map((name) => `Soul "${name}" not found`)
    );
    expect(paths).toContain(at("~/.pi/agent/souls/zen/soul.json"));

    const allowed = SEARCH_FOLDERS.map(at);

    expect(
      paths.filter(
        (file) => !allowed.some((folder) => `${file}/`.startsWith(`${folder}/`))
      )
    ).toStrictEqual([]);
  });

  it.each([
    { fault: "broken JSON", manifest: "{ not json", reason: /JSON/u },
    { fault: "no JSON at all", manifest: "", reason: /JSON/u },
    {
      fault: "a list as its manifest",
      manifest: "[]",
      reason: /Expected object/u,
    },
    {
      fault: "an invalid field",
      manifest: '{ "specVersion": 5 }',
      reason: /"specVersion"/u,
    },
  ])(
    "names the file and the reason for a soul with $fault",
    async ({ manifest, reason }) => {
      const { at, loadError } = openLoader({
        "~/.pi/agent/souls/broken/soul.json": manifest,
      });

      const error = await loadError("broken");

      expect(error).toBeInstanceOf(SoulLoadError);
      expect(error.message).toContain(
        `${at("~/.pi/agent/souls/broken/soul.json")}: `
      );
      expect(error.message).toMatch(reason);
    }
  );

  it("names the file and the reason for a file that it cannot read", async () => {
    const { at, loadError } = openLoader({
      "~/.pi/agent/souls/folder/soul.json/file": "",
      "~/.pi/agent/souls/hollow/soul.json": "{}",
      "~/.pi/agent/souls/looped/SOUL.md": "",
    });

    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));
    fs.symlinkSync("soul.json", at("~/.pi/agent/souls/looped/soul.json"));

    const message = async (name: string) => {
      const error = await loadError(name, 2);

      return error.message;
    };

    await expect(message("folder")).resolves.toBe(
      `Failed to read ${at("~/.pi/agent/souls/folder/soul.json")}: BadResource`
    );
    await expect(message("looped")).resolves.toBe(
      `Failed to read ${at("~/.pi/agent/souls/looped/soul.json")}: BadResource`
    );
    await expect(message("hollow")).resolves.toBe(
      `Failed to read ${at("~/.pi/agent/souls/hollow/SOUL.md")}: NotFound`
    );
    await expect(message("dangling")).resolves.toBe(
      `Failed to read ${at("~/.pi/agent/souls/dangling/soul.json")}: NotFound`
    );
  });

  it("names the invalid field for a soul that it finds by its manifest name", async () => {
    const { loadError } = openLoader({
      "~/.pi/agent/souls/coder-v2/soul.json":
        '{ "name": "coder", "specVersion": 5 }',
    });

    const { message } = await loadError("coder");

    expect(message).toMatch(/\/coder-v2\/soul\.json: [^]*specVersion/u);
  });

  it("loads a soul without the odd values of its manifest, and logs each of them", async () => {
    const { at, list, load, warnings } = openLoader({
      "souls/zen/soul.json": JSON.stringify({
        safety: {
          laws: [
            { priority: 1, rule: "Be kind", scope: "user" },
            { priority: 0 },
          ],
        },
        registry: "listed",
      }),
    });

    const { manifest } = await load("zen");

    expect(manifest.safety).toStrictEqual({
      laws: [
        { priority: 1, rule: "Be kind", enforcement: "hard", scope: "all" },
      ],
    });
    expect(manifest).not.toHaveProperty("registry");

    const context = { file: at("souls/zen/soul.json") };

    expect(warnings).toStrictEqual([
      [expect.stringContaining("Ignored safety.laws.scope: "), context],
      [expect.stringContaining("Ignored safety.laws[1]: "), context],
      [expect.stringContaining("Ignored registry: "), context],
    ]);
    expect(keysOf(await list())).toStrictEqual(["zen"]);
  });

  it("does not put a later soul in the place of a broken one", async () => {
    const { at, list, loadError } = openLoader({
      "~/.pi/agent/souls/json/soul.json": "{ not json",
      "~/.clawsouls/souls/json/soul.json": "{}",
      "~/.clawsouls/souls/dangling/soul.json": "{}",
    });

    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));

    await expect(list()).resolves.toStrictEqual([]);

    const json = await loadError("json");
    const dangling = await loadError("dangling");

    expect(json.message).toContain(at("~/.pi/agent/souls/json/soul.json"));
    expect(dangling.message).toContain(at("~/.pi/agent/souls/dangling"));
  });

  it("reads the texts of the level, and reads them again each time", async () => {
    const texts = {
      soulContent: "SOUL.md",
      identityContent: "IDENTITY.md",
      rulesContent: "RULES.md",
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
          rules: "RULES.md",
          agents: "AGENTS.md",
          style: "STYLE.md",
          heartbeat: "HEARTBEAT.md",
          userTemplate: "USER_TEMPLATE.md",
        },
        examples: { good: "good.md", bad: "bad.md" },
      }),
      ...Object.fromEntries(
        Object.values(texts).map((file) => [
          `~/.pi/agent/souls/zen/${file}`,
          `1 ${file}`,
        ])
      ),
    });

    const textsAt = async (level: number) => textsOf(await load("zen", level));
    const { soulContent, identityContent, rulesContent } = texts;

    await expect(textsAt(3)).resolves.toStrictEqual(
      Object.fromEntries(
        Object.entries(texts).map(([field, file]) => [field, `1 ${file}`])
      )
    );
    await expect(textsAt(1)).resolves.toStrictEqual({});

    fs.writeFileSync(at("~/.pi/agent/souls/zen/SOUL.md"), "2 SOUL.md");

    await expect(textsAt(2)).resolves.toStrictEqual({
      soulContent: `2 ${soulContent}`,
      identityContent: `1 ${identityContent}`,
      rulesContent: `1 ${rulesContent}`,
    });
  });
});
