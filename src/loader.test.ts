import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { describe, it, expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FileSystem } from "effect/FileSystem";
import type { Path } from "effect/Path";

import { SoulLoadError } from "./errors";
import {
  createTestRuntime,
  manifestWith,
  stubFolders,
} from "./folders.test-utils";
import { SoulSpecLoader, type LoadedSoul } from "./loader";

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
    list: () =>
      runtime.runPromise(SoulSpecLoader.use((loader) => loader.list())),
    load: (name: string, level = 1) =>
      runtime.runPromise(
        SoulSpecLoader.use((loader) => loader.load(name, level))
      ),
    loadError: (name: string, level = 1) =>
      runtime.runPromise(
        Effect.flip(SoulSpecLoader.use((loader) => loader.load(name, level)))
      ),
  };
};

const keysOf = (souls: readonly LoadedSoul[]) => souls.map(({ key }) => key);

const textsOf = ({ manifest }: LoadedSoul) =>
  Object.fromEntries(
    Object.entries(manifest).filter(([field]) => field.endsWith("Content"))
  );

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
        })
    )
  ).pipe(Layer.provide(NodeFileSystemLayer));

/** The result of `use`, and the path of every file system call that it makes. */
const recordCalls = async <A, E>(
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

/** The real file system, with folder listings in the opposite order. */
const reversedFileSystem = Layer.effect(
  FileSystem,
  Effect.map(FileSystem, (files) => ({
    ...files,
    readDirectory: (folder: string) =>
      Effect.map(files.readDirectory(folder), (names) => names.toReversed()),
  }))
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
      expect.objectContaining({
        key: "beta",
        path: at("~/.openclaw/souls/clawsouls/beta"),
      }),
    ]);
    expect(warnings).toEqual([]);
  });

  it("is empty without souls, and that is no reason for a warning", async () => {
    const { list, warnings } = openLoader();

    expect(await list()).toEqual([]);
    expect(warnings).toEqual([]);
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
      "~/.openclaw/souls/clawsouls/zen/soul.json":
        '{ "displayName": "OpenClaw" }',
    });

    const souls = await list();

    expect(keysOf(souls)).toEqual(["zen", "clawsouls/zen"]);
    for (const { key, manifest } of souls)
      expect((await load(key)).manifest).toEqual(manifest);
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

    expect(keysOf(await list())).toEqual(["zen", "last"]);
    expect(warnings).toHaveLength(11);
  });

  it("does not wait for a manifest that is a pipe", async () => {
    const { at, list, warnings } = openLoader({
      "~/.pi/agent/souls/piped/SOUL.md": "",
      "~/.pi/agent/souls/zen/soul.json": "{}",
    });
    execFileSync("mkfifo", [at("~/.pi/agent/souls/piped/soul.json")]);

    expect(keysOf(await list())).toEqual(["zen"]);
    expect(warnings).toEqual([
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
        ])
      )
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
      manifest: expect.objectContaining({
        displayName: "Zen",
        soulContent: "Breathe.",
      }),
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
    const { load } = openLoader({
      "~/.openclaw/souls/clawsouls/zen/soul.json": "{}",
    });

    expect((await load("zen")).key).toBe("zen");
    expect((await load("clawsouls/zen")).key).toBe("clawsouls/zen");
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

    expect((await load("zen")).key).toBe("zen");
    expect((await loadError("unknown")).message).toBe(
      'Soul "unknown" not found'
    );
  });

  it("reads only in the search folders, also when the name is a path", async () => {
    const at = stubFolders({
      "~/.pi/outside/soul.json": "{}",
      "~/.pi/agent/souls/zen/soul.json": "{}",
      "~/.pi/agent/souls/zen/SOUL.md": "",
    });

    const { paths, result: errors } = await recordCalls((loader) =>
      Effect.gen(function* () {
        yield* loader.list();
        const names = ["../../outside", at("~/.pi/outside"), "zen/../zen", "."];
        return yield* Effect.forEach(names, (name) =>
          Effect.flip(loader.load(name, 2))
        );
      })
    );

    for (const { message } of errors)
      expect(message).toMatch(/^Soul ".+" not found$/);
    expect(paths).toContain(at("~/.pi/agent/souls/zen/soul.json"));
    const allowed = SEARCH_FOLDERS.map(at);
    expect(
      paths.filter(
        (file) => !allowed.some((folder) => `${file}/`.startsWith(`${folder}/`))
      )
    ).toEqual([]);
  });

  it.each([
    { fault: "broken JSON", manifest: "{ not json", reason: /JSON/ },
    { fault: "no JSON at all", manifest: "", reason: /JSON/ },
    {
      fault: "a list as its manifest",
      manifest: "[]",
      reason: /Expected object/,
    },
    {
      fault: "an invalid field",
      manifest: '{ "specVersion": 5 }',
      reason: /"specVersion"/,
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

    const message = async (name: string) => (await loadError(name, 2)).message;

    expect(await message("folder")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/folder/soul.json")}: BadResource`
    );
    expect(await message("looped")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/looped/soul.json")}: BadResource`
    );
    expect(await message("hollow")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/hollow/SOUL.md")}: NotFound`
    );
    expect(await message("dangling")).toBe(
      `Failed to read ${at("~/.pi/agent/souls/dangling/soul.json")}: NotFound`
    );
  });

  it("names the invalid field for a soul that it finds by its manifest name", async () => {
    const { loadError } = openLoader({
      "~/.pi/agent/souls/coder-v2/soul.json":
        '{ "name": "coder", "specVersion": 5 }',
    });

    expect((await loadError("coder")).message).toMatch(
      /\/coder-v2\/soul\.json: [^]*specVersion/
    );
  });

  it("loads a soul without the odd values of its manifest, and logs each of them", async () => {
    const { list, load, warnings } = openLoader({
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

    expect(manifest.safety).toEqual({
      laws: [
        { priority: 1, rule: "Be kind", enforcement: "hard", scope: "all" },
      ],
    });
    expect(manifest).not.toHaveProperty("registry");
    const context = { file: "./souls/zen/soul.json" };
    expect(warnings).toEqual([
      [expect.stringContaining("Ignored safety.laws.scope: "), context],
      [expect.stringContaining("Ignored safety.laws[1]: "), context],
      [expect.stringContaining("Ignored registry: "), context],
    ]);
    expect(keysOf(await list())).toEqual(["zen"]);
  });

  it("does not put a later soul in the place of a broken one", async () => {
    const { at, list, loadError } = openLoader({
      "~/.pi/agent/souls/json/soul.json": "{ not json",
      "~/.clawsouls/souls/json/soul.json": "{}",
      "~/.clawsouls/souls/dangling/soul.json": "{}",
    });
    fs.symlinkSync(at("~/nowhere"), at("~/.pi/agent/souls/dangling"));

    expect(await list()).toEqual([]);
    expect((await loadError("json")).message).toContain(
      at("~/.pi/agent/souls/json/soul.json")
    );
    expect((await loadError("dangling")).message).toContain(
      at("~/.pi/agent/souls/dangling")
    );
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

    expect(await textsAt(3)).toEqual(
      Object.fromEntries(
        Object.entries(texts).map(([field, file]) => [field, `1 ${file}`])
      )
    );
    expect(await textsAt(1)).toEqual({});
    fs.writeFileSync(at("~/.pi/agent/souls/zen/SOUL.md"), "2 SOUL.md");
    expect(await textsAt(2)).toEqual({
      soulContent: `2 ${soulContent}`,
      identityContent: `1 ${identityContent}`,
      rulesContent: `1 ${rulesContent}`,
    });
  });
});

describe("the files of a soul", () => {
  const ZEN = "~/.pi/agent/souls/zen";

  /** Each field whose file a soul needs, with the level that reads the file. */
  const NEEDED_TEXTS = [
    { place: "files.soul", level: 2 },
    { place: "files.identity", level: 2 },
    { place: "files.agents", level: 3 },
    { place: "files.style", level: 3 },
    { place: "files.heartbeat", level: 3 },
    { place: "files.userTemplate", level: 3 },
    { place: "examples.good", level: 3 },
    { place: "examples.bad", level: 3 },
  ];

  it("are the standard files that exist, when the manifest names none", async () => {
    const { at, load, warnings } = openLoader({
      [`${ZEN}/soul.json`]: JSON.stringify({
        specVersion: "0.6",
        name: "zen",
        version: "1.0.0",
        description: "Breathes.",
      }),
      [`${ZEN}/SOUL.md`]: "Breathe.",
      [`${ZEN}/STYLE.md`]: "Short.",
      [`${ZEN}/USER_TEMPLATE.md`]: "Not a standard file.",
    });

    expect(textsOf(await load("zen", 3))).toEqual({
      soulContent: "Breathe.",
      styleContent: "Short.",
    });

    fs.writeFileSync(at(`${ZEN}/IDENTITY.md`), "Zen.");
    fs.writeFileSync(at(`${ZEN}/AGENTS.md`), "Sit.");
    fs.writeFileSync(at(`${ZEN}/HEARTBEAT.md`), "Bell.");
    fs.writeFileSync(at(`${ZEN}/RULES.md`), "No noise.");
    const persona = {
      soulContent: "Breathe.",
      identityContent: "Zen.",
      rulesContent: "No noise.",
    };

    expect(textsOf(await load("zen", 1))).toEqual({});
    expect(textsOf(await load("zen", 2))).toEqual(persona);
    expect(textsOf(await load("zen", 3))).toEqual({
      ...persona,
      agentsContent: "Sit.",
      styleContent: "Short.",
      heartbeatContent: "Bell.",
    });
    expect(warnings).toEqual([]);
  });

  it("are those that the manifest names, although the standard files exist", async () => {
    const { load } = openLoader({
      [`${ZEN}/soul.json`]: JSON.stringify({
        files: {
          soul: "my/soul.md",
          identity: "my/identity.md",
          rules: "my/rules.md",
          agents: "my/agents.md",
          style: "my/style.md",
          heartbeat: "",
        },
      }),
      ...Object.fromEntries(
        ["soul", "identity", "rules", "agents", "style"].flatMap((name) => [
          [`${ZEN}/my/${name}.md`, `my ${name}`],
          [`${ZEN}/${name.toUpperCase()}.md`, `standard ${name}`],
        ])
      ),
      [`${ZEN}/HEARTBEAT.md`]: "standard heartbeat",
    });

    expect(textsOf(await load("zen", 3))).toEqual({
      soulContent: "my soul",
      identityContent: "my identity",
      rulesContent: "my rules",
      agentsContent: "my agents",
      styleContent: "my style",
      heartbeatContent: "standard heartbeat",
    });
  });

  it.each(NEEDED_TEXTS)(
    "stop a load at level $level, when $place names a missing one",
    async ({ place, level }) => {
      const { at, load, loadError } = openLoader({
        [`${ZEN}/soul.json`]: JSON.stringify(manifestWith(place, "missing.md")),
        [`${ZEN}/SOUL.md`]: "Breathe.",
      });

      expect((await load("zen", level - 1)).key).toBe("zen");
      expect((await loadError("zen", level)).message).toBe(
        `Failed to read ${at(ZEN)}/missing.md: NotFound`
      );
    }
  );

  it.each(["persona", "pack"])(
    "must hold a SOUL.md for levels 2 and 3 of a %s",
    async (type) => {
      const { at, load, loadError } = openLoader({
        [`${ZEN}/soul.json`]: JSON.stringify({ type }),
        [`${ZEN}/IDENTITY.md`]: "Zen.",
      });

      expect((await load("zen", 1)).manifest.type).toBe(type);
      for (const level of [2, 3]) {
        expect((await loadError("zen", level)).message).toBe(
          `Failed to read ${at(ZEN)}/SOUL.md: NotFound`
        );
      }

      fs.writeFileSync(at(`${ZEN}/SOUL.md`), "Breathe.");
      for (const level of [2, 3]) {
        expect(textsOf(await load("zen", level))).toEqual({
          soulContent: "Breathe.",
          identityContent: "Zen.",
        });
      }
    }
  );

  it("make the soul invalid, when the manifest names one outside of the folder", async () => {
    const { list, loadError, warnings } = openLoader({
      [`${ZEN}/soul.json`]: '{ "files": { "soul": "../secret.md" } }',
      "~/.pi/agent/souls/secret.md": "secret",
    });

    expect((await loadError("zen")).message).toMatch(
      /\/zen\/soul\.json: .*\["files"\]\["soul"\]$/s
    );
    expect(await list()).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it.each(NEEDED_TEXTS)(
    "are not read through a link that leads out of the folder, in $place",
    async ({ place, level }) => {
      const at = stubFolders({
        [`${ZEN}/SOUL.md`]: "Breathe.",
        "~/private/secret.md": "secret",
      });
      fs.symlinkSync(at("~/private/secret.md"), at(`${ZEN}/absolute.md`));
      fs.symlinkSync("../../../../private/secret.md", at(`${ZEN}/relative.md`));
      fs.symlinkSync("relative.md", at(`${ZEN}/chain.md`));
      fs.symlinkSync(at("~/private"), at(`${ZEN}/docs`));

      for (const file of [
        "absolute.md",
        "relative.md",
        "chain.md",
        "docs/secret.md",
      ]) {
        fs.writeFileSync(
          at(`${ZEN}/soul.json`),
          JSON.stringify(manifestWith(place, file))
        );

        const { paths, result } = await recordCalls((loader) =>
          loader
            .load("zen", level - 1)
            .pipe(Effect.andThen(Effect.flip(loader.load("zen", level))))
        );

        expect(result.message).toBe(
          `Failed to read ${at(ZEN)}/${file}: a link leads out of the soul folder`
        );
        expect(paths).toContain(at(`${ZEN}/${file}`));
        expect(
          paths.filter((called) => called.startsWith(at("~/private")))
        ).toEqual([]);
      }
    }
  );

  it("are not read from a neighbour, although its name starts with that of the soul", async () => {
    const { at, loadError } = openLoader({
      [`${ZEN}/soul.json`]: "{}",
      [`${ZEN}-private/secret.md`]: "secret",
    });
    fs.symlinkSync("../zen-private/secret.md", at(`${ZEN}/SOUL.md`));

    expect((await loadError("zen", 2)).message).toBe(
      `Failed to read ${at(ZEN)}/SOUL.md: a link leads out of the soul folder`
    );
  });

  it("are not read from a pipe", async () => {
    const { at, load, loadError } = openLoader({ [`${ZEN}/soul.json`]: "{}" });
    execFileSync("mkfifo", [at(`${ZEN}/SOUL.md`)]);

    expect((await load("zen", 1)).key).toBe("zen");
    expect((await loadError("zen", 2)).message).toBe(
      `Failed to read ${at(ZEN)}/SOUL.md: BadResource`
    );
  });

  it("may be links that stay in the folder, which may be a link too", async () => {
    const { at, load } = openLoader({
      "~/dev/zen/soul.json": JSON.stringify({
        files: { style: "links/style.md" },
      }),
      "~/dev/zen/docs/soul.md": "Breathe.",
      "~/dev/zen/docs/identity.md": "Zen.",
      "~/dev/zen/docs/style.md": "Short.",
    });
    fs.mkdirSync(at("~/.pi/agent/souls"), { recursive: true });
    fs.symlinkSync(at("~/dev/zen"), at(ZEN));
    fs.symlinkSync("docs/soul.md", at("~/dev/zen/SOUL.md"));
    fs.symlinkSync(at(`${ZEN}/docs/identity.md`), at("~/dev/zen/IDENTITY.md"));
    fs.symlinkSync("docs", at("~/dev/zen/links"));

    expect(textsOf(await load("zen", 3))).toEqual({
      soulContent: "Breathe.",
      identityContent: "Zen.",
      styleContent: "Short.",
    });
  });

  it("are left out and logged, when the manifest does not name them and they cannot be read", async () => {
    const { at, load, warnings } = openLoader({
      [`${ZEN}/soul.json`]: "{}",
      [`${ZEN}/SOUL.md`]: "Breathe.",
      [`${ZEN}/STYLE.md/file`]: "",
      "~/private/secret.md": "secret",
    });
    fs.symlinkSync(at("~/private/secret.md"), at(`${ZEN}/RULES.md`));

    expect(textsOf(await load("zen", 3))).toEqual({ soulContent: "Breathe." });
    expect(warnings).toEqual([
      [
        `[loader] Failed to read ${at(ZEN)}/RULES.md: a link leads out of the soul folder`,
        {},
      ],
      [`[loader] Failed to read ${at(ZEN)}/STYLE.md: BadResource`, {}],
    ]);
  });

  it.each([
    { file: "missing.md", reason: "NotFound" },
    { file: "docs", reason: "BadResource" },
    { file: "secret.md", reason: "a link leads out of the soul folder" },
  ])(
    "are left out and logged, when files.rules names $file: $reason",
    async ({ file, reason }) => {
      const { at, load, warnings } = openLoader({
        [`${ZEN}/soul.json`]: JSON.stringify({ files: { rules: file } }),
        [`${ZEN}/SOUL.md`]: "Breathe.",
        [`${ZEN}/docs/rules.md`]: "",
        "~/private/secret.md": "secret",
      });
      fs.symlinkSync(at("~/private/secret.md"), at(`${ZEN}/secret.md`));

      expect(textsOf(await load("zen", 2))).toEqual({
        soulContent: "Breathe.",
      });
      expect(warnings).toEqual([
        [`[loader] Failed to read ${at(ZEN)}/${file}: ${reason}`, {}],
      ]);
    }
  );

  it.each([
    "face.png",
    "missing.png",
    "link.png",
    "https://example.com/face.png",
  ])("are read, but never the avatar %s", async (avatar) => {
    const at = stubFolders({
      [`${ZEN}/soul.json`]: JSON.stringify({ files: { avatar } }),
      [`${ZEN}/SOUL.md`]: "Breathe.",
      "~/private/secret.png": "secret",
    });
    fs.writeFileSync(
      at(`${ZEN}/face.png`),
      Buffer.from("89504e470d0a1a0a", "hex")
    );
    fs.symlinkSync(at("~/private/secret.png"), at(`${ZEN}/link.png`));

    for (const level of [1, 2, 3]) {
      const { paths, result } = await recordCalls((loader) =>
        loader.load("zen", level)
      );

      expect(result.manifest.files.avatar).toBe(avatar);
      expect(textsOf(result)).toEqual(
        level > 1 ? { soulContent: "Breathe." } : {}
      );
      expect(paths).toContain(at(`${ZEN}/soul.json`));
      expect(paths.filter((called) => called.includes(".png"))).toEqual([]);
    }
  });
});
