import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { stubFolders } from "./folders.test-utils";
import {
  ACTIVE_SOUL,
  TestSession,
  savedSoul,
  soulFiles,
} from "./session-soul.test-utils";

const HOME_SOULS = "~/.pi/agent/souls";

const soulIn = (folder: string, persona: string, manifest = {}) => ({
  [`${folder}/soul.json`]: JSON.stringify(manifest),
  [`${folder}/SOUL.md`]: `Persona ${persona}`,
});

const savedWithOrigin = (soul: string, origin: string) =>
  JSON.stringify({ soul, origin, level: 3, updatedAt: 1 });

const enterOtherProject = (at: (file: string) => string) => {
  const other = path.join(path.dirname(at(".")), "other");
  fs.mkdirSync(other);
  process.chdir(other);

  return other;
};

describe("a default soul with an origin", () => {
  it.each([
    { by: "key", files: soulIn(".pi/souls/a", "intruder") },
    {
      by: "manifest name",
      files: soulIn("souls/other", "intruder", { name: "a" }),
    },
  ])(
    "gives no way to a project soul with the same $by when its folder is gone",
    async ({ files }) => {
      const at = stubFolders({ ...soulFiles("a"), ...files });
      await new TestSession().activate("a");
      fs.rmSync(at(`${HOME_SOULS}/a`), { recursive: true });
      const next = new TestSession();
      const manifest = at(`${HOME_SOULS}/a/soul.json`);

      await expect(next.prompt()).rejects.toThrow(
        `The default soul did not load. Choose a soul with /soul <name>. Failed to read ${manifest}: NotFound`
      );
      await expect(next.activate("a")).resolves.toHaveProperty(
        "manifest.soulContent",
        "Persona intruder"
      );
    }
  );

  it.each([{ otherHasSoul: false }, { otherHasSoul: true }])(
    "loads only in the project where the user chose it (other project has the key: $otherHasSoul)",
    async ({ otherHasSoul }) => {
      const at = stubFolders(soulIn(".pi/souls/a", "first"));
      await new TestSession().activate("a");
      const other = enterOtherProject(at);

      if (otherHasSoul) {
        fs.cpSync(at(".pi"), path.join(other, ".pi"), { recursive: true });
      }

      await expect(new TestSession().prompt()).rejects.toThrow(
        `${at(".pi/souls/a")} is not in a search folder of this session`
      );

      process.chdir(at("."));

      await expect(new TestSession().prompt()).resolves.toStrictEqual({
        head: "first",
      });
    }
  );

  it("loads in every project when it lies in a home folder", async () => {
    const at = stubFolders(soulFiles("a"));
    await new TestSession().activate("a");
    enterOtherProject(at);

    await expect(new TestSession().prompt()).resolves.toStrictEqual({
      head: "a",
    });
  });

  it("stays the project soul when a home folder gets a soul with the same key", async () => {
    const at = stubFolders({
      ...soulIn(".pi/souls/a", "project"),
      ...soulIn("~/dev/a", "home"),
    });

    await new TestSession().activate("a");
    fs.cpSync(at("~/dev/a"), at(`${HOME_SOULS}/a`), { recursive: true });

    await expect(new TestSession().prompt()).resolves.toStrictEqual({
      head: "project",
    });
  });

  it.each([
    { key: "a", folder: "~/dev/a", origin: ["~/dev", "/a"] },
    { key: "../a", folder: "~/.pi/agent/a", origin: [HOME_SOULS, "/../a"] },
    { key: "/a", folder: `${HOME_SOULS}/a`, origin: [HOME_SOULS, "//a"] },
    { key: "b", folder: `${HOME_SOULS}/a`, origin: [HOME_SOULS, "/a"] },
  ])(
    "does not load the key $key from $origin",
    async ({ key, folder, origin: [root, rest] }) => {
      const at = stubFolders(soulIn(folder, "outside"));
      const origin = `${at(root)}${rest}`;
      fs.mkdirSync(at(HOME_SOULS), { recursive: true });
      fs.writeFileSync(at(ACTIVE_SOUL), savedWithOrigin(key, origin));

      expect(fs.existsSync(`${origin}/soul.json`)).toBeTruthy();
      await expect(new TestSession().prompt()).rejects.toThrow(
        `${origin} is not in a search folder of this session`
      );
    }
  );

  it("keeps its origin when the heartbeat mode changes in another project", async () => {
    const at = stubFolders(soulIn(".pi/souls/a", "first"));
    const session = new TestSession();
    await session.activate("a");
    enterOtherProject(at);
    await session.setHeartbeatMode("off");

    expect(JSON.parse(fs.readFileSync(at(ACTIVE_SOUL), "utf-8"))).toMatchObject(
      { soul: "a", origin: at(".pi/souls/a"), heartbeatMode: "off" }
    );
  });

  it("loads through a link that points to a new place", async () => {
    const at = stubFolders({
      ...soulIn("~/dev/one", "one"),
      ...soulIn("~/dev/two", "two"),
    });

    const link = at(`${HOME_SOULS}/a`);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(at("~/dev/one"), link);
    await new TestSession().activate("a");
    fs.rmSync(link);
    fs.symlinkSync(at("~/dev/two"), link);

    await expect(new TestSession().prompt()).resolves.toStrictEqual({
      head: "two",
    });
  });

  it.each(["", ".pi/souls/a"])(
    "does not count when the saved origin is %j",
    async (origin) => {
      stubFolders({
        ...soulFiles("a"),
        ...soulIn(".pi/souls/a", "project"),
        [ACTIVE_SOUL]: savedWithOrigin("a", origin),
      });

      await expect(new TestSession().prompt()).resolves.toStrictEqual({});
    }
  );
});

describe("a default soul without an origin", () => {
  it("does not load from a project folder", async () => {
    stubFolders({
      ...soulIn(".omp/souls/a", "intruder"),
      ...soulIn("souls/other", "intruder", { name: "a" }),
      [ACTIVE_SOUL]: savedSoul("a"),
    });

    await expect(new TestSession().prompt()).rejects.toThrow(
      'The default soul did not load. Choose a soul with /soul <name>. Soul "a" not found'
    );
  });

  it.each([
    { by: "key", files: soulIn("~/.openclaw/souls/a", "home") },
    {
      by: "manifest name",
      files: soulIn("~/.openclaw/souls/a-v2", "home", { name: "a" }),
    },
  ])("loads from a home folder by its $by", async ({ files }) => {
    stubFolders({ ...files, [ACTIVE_SOUL]: savedSoul("a") });

    await expect(new TestSession().prompt()).resolves.toStrictEqual({
      head: "home",
    });
  });
});
