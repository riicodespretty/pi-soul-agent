import fs from "node:fs";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { manifestWith, stubFolders } from "./folders.test-utils";
import { inOrder } from "./in-order.test-utils";
import {
  openLoader,
  preparePipe,
  recordCalls,
  textsOf,
} from "./loader.test-utils";

describe("the files of a soul", () => {
  const ZEN = "~/.pi/agent/souls/zen";
  const movePipeTo = preparePipe();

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

    expect(textsOf(await load("zen", 3))).toStrictEqual({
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

    expect(textsOf(await load("zen", 1))).toStrictEqual({});
    expect(textsOf(await load("zen", 2))).toStrictEqual(persona);
    expect(textsOf(await load("zen", 3))).toStrictEqual({
      ...persona,
      agentsContent: "Sit.",
      styleContent: "Short.",
      heartbeatContent: "Bell.",
    });
    expect(warnings).toStrictEqual([]);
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

    expect(textsOf(await load("zen", 3))).toStrictEqual({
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

      await expect(load("zen", level - 1)).resolves.toHaveProperty(
        "key",
        "zen"
      );
      await expect(loadError("zen", level)).resolves.toHaveProperty(
        "message",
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

      await expect(load("zen", 1)).resolves.toHaveProperty(
        "manifest.type",
        type
      );

      await inOrder([2, 3], async (level) => {
        await expect(loadError("zen", level)).resolves.toHaveProperty(
          "message",
          `Failed to read ${at(ZEN)}/SOUL.md: NotFound`
        );
      });

      fs.writeFileSync(at(`${ZEN}/SOUL.md`), "Breathe.");

      await inOrder([2, 3], async (level) => {
        expect(textsOf(await load("zen", level))).toStrictEqual({
          soulContent: "Breathe.",
          identityContent: "Zen.",
        });
      });
    }
  );

  it("make the soul invalid, when the manifest names one outside of the folder", async () => {
    const { list, loadError, warnings } = openLoader({
      [`${ZEN}/soul.json`]: '{ "files": { "soul": "../secret.md" } }',
      "~/.pi/agent/souls/secret.md": "secret",
    });

    const { message } = await loadError("zen");

    expect(message).toMatch(/\/zen\/soul\.json: .*\["files"\]\["soul"\]$/su);
    await expect(list()).resolves.toStrictEqual([]);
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

      const links = [
        "absolute.md",
        "relative.md",
        "chain.md",
        "docs/secret.md",
      ];

      await inOrder(links, async (file) => {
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
        ).toStrictEqual([]);
      });
    }
  );

  it("are not read from a neighbour, although its name starts with that of the soul", async () => {
    const { at, loadError } = openLoader({
      [`${ZEN}/soul.json`]: "{}",
      [`${ZEN}-private/secret.md`]: "secret",
    });

    fs.symlinkSync("../zen-private/secret.md", at(`${ZEN}/SOUL.md`));

    await expect(loadError("zen", 2)).resolves.toHaveProperty(
      "message",
      `Failed to read ${at(ZEN)}/SOUL.md: a link leads out of the soul folder`
    );
  });

  it("are not read from a pipe", async () => {
    const { at, load, loadError } = openLoader({ [`${ZEN}/soul.json`]: "{}" });
    movePipeTo(at(`${ZEN}/SOUL.md`));

    await expect(load("zen", 1)).resolves.toHaveProperty("key", "zen");
    await expect(loadError("zen", 2)).resolves.toHaveProperty(
      "message",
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

    expect(textsOf(await load("zen", 3))).toStrictEqual({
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

    expect(textsOf(await load("zen", 3))).toStrictEqual({
      soulContent: "Breathe.",
    });
    expect(warnings).toStrictEqual([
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

      expect(textsOf(await load("zen", 2))).toStrictEqual({
        soulContent: "Breathe.",
      });
      expect(warnings).toStrictEqual([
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

    await inOrder([1, 2, 3], async (level) => {
      const { paths, result } = await recordCalls((loader) =>
        loader.load("zen", level)
      );

      expect(result.manifest.files.avatar).toBe(avatar);
      expect(textsOf(result)).toStrictEqual(
        level > 1 ? { soulContent: "Breathe." } : {}
      );
      expect(paths).toContain(at(`${ZEN}/soul.json`));
      expect(paths.filter((called) => called.includes(".png"))).toStrictEqual(
        []
      );
    });
  });
});
