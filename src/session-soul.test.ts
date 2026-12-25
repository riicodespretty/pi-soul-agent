import fs from "node:fs";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import { createTestRuntime, stubFolders } from "./folders.test-utils";
import { ActiveSoulPersistence } from "./persistence";
import {
  ACTIVE_SOUL,
  createHeldRuntime,
  savedSoul,
  soulFiles,
  souls,
  startWithA,
  TestSession,
} from "./session-soul.test-utils";
import type { SessionAct } from "./session-soul.test-utils";

describe("the head of a conversation", () => {
  it("stays as it is when a command, another process or an editor changes the soul", async () => {
    const { at, session } = await startWithA();

    await session.activate("b");

    await expect(session.prompt()).resolves.toHaveProperty("head", "a");

    await session.deactivate();

    await expect(session.prompt()).resolves.toHaveProperty("head", "a");

    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("b"));
    fs.writeFileSync(at("~/.pi/agent/souls/a/SOUL.md"), "Persona edited");

    await expect(session.prompt()).resolves.toHaveProperty("head", "a");
  });

  it("stays empty when the first prompt had no soul", async () => {
    stubFolders(souls);
    const session = new TestSession();

    await expect(session.prompt()).resolves.toStrictEqual({});

    await session.activate("a");

    await expect(session.prompt()).resolves.toStrictEqual({
      message: "soul a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({});
  });

  it.each<{ event: string; act: SessionAct }>([
    {
      event: "a compaction between runs",
      act: async (session) => {
        await session.compact();
      },
    },
    {
      event: "/clear",
      act: (session) => {
        session.clear();
      },
    },
    {
      event: "a new session",
      act: (session) => {
        session.openNew();
      },
    },
  ])(
    "is the current soul after $event, and no message comes with it",
    async ({ act }) => {
      const { session } = await startWithA();
      await session.activate("b");

      await expect(session.prompt()).resolves.toStrictEqual({
        head: "a",
        message: "soul b",
      });

      await session.lastTurn();

      await act(session);

      await expect(session.prompt()).resolves.toStrictEqual({ head: "b" });

      await session.lastTurn();

      await act(session);
      await session.activate("a");

      await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

      await session.activate("b");

      await expect(session.prompt()).resolves.toStrictEqual({
        head: "a",
        message: "soul b",
      });

      await session.lastTurn();

      await act(session);
      await session.deactivate();

      await expect(session.prompt()).resolves.toStrictEqual({});
    }
  );

  it("follows the saved soul in a new session, and not after /clear", async () => {
    const { at, session } = await startWithA();
    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("b"));

    session.clear();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

    session.openNew();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "b" });
  });

  it.each<{ event: string; act: SessionAct }>([
    {
      event: "/clear",
      act: (session) => {
        session.clear();
      },
    },
    {
      event: "a new session",
      act: (session) => {
        session.openNew();
      },
    },
  ])("stays when OMP starts a run with it after $event", async ({ act }) => {
    const { session } = await startWithA();
    await session.lastTurn();

    await act(session);
    await session.lastTurn();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

    await session.activate("b");
    await act(session);
    await session.lastTurn();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });
  });

  it("stays empty after a run without it, and the soul comes as a message", async () => {
    const { session } = await startWithA();
    await session.lastTurn();
    await session.compact();
    session.loseHead();

    await expect(session.toolTurn()).resolves.toBe("soul a");
    await expect(session.toolTurn()).resolves.toBeUndefined();

    await session.lastTurn();

    await expect(session.prompt()).resolves.toStrictEqual({});

    await session.compact();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it("stays empty after a single call without it, and the next prompt brings the soul", async () => {
    const { session } = await startWithA();
    await session.lastTurn();
    session.loseHead();

    await expect(session.lastTurn()).resolves.toBeUndefined();

    await expect(session.prompt()).resolves.toStrictEqual({
      message: "soul a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({});
  });

  it("stays as it is after a compaction in the middle of a run", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    await session.toolTurn();

    await session.compact();
    await session.lastTurn();

    await expect(session.prompt()).resolves.toHaveProperty("head", "a");
  });
});

const startWithHeldRead = () => {
  const at = stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a") });
  const file = at(ACTIVE_SOUL);
  const { release, runtime, started } = createHeldRuntime(file);

  return { file, release, started, session: new TestSession(runtime) };
};

describe("the saved soul", () => {
  it("is read once, also when two prompts wait for it", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a") });
    const { runtime } = createTestRuntime();
    const session = new TestSession(runtime);

    const persistence = await runtime.runPromise(
      ActiveSoulPersistence.use(Effect.succeed)
    );

    const load = vi.spyOn(persistence, "load");

    const prompts = await Promise.all([session.prompt(), session.prompt()]);
    await session.toolTurn();

    expect(prompts).toStrictEqual([{ head: "a" }, { head: "a" }]);
    expect(load).toHaveBeenCalledOnce();
  });

  it("shows that its file cannot be read when the JSON is broken", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: "{ not json" });

    await expect(new TestSession().prompt()).rejects.toHaveProperty(
      "message",
      "Failed to load active soul"
    );
  });

  it("gets no heartbeat mode when there is none", async () => {
    stubFolders(souls);

    await expect(new TestSession().setHeartbeatMode(1)).rejects.toThrow(
      "Failed to update heartbeat mode"
    );
  });

  it("needs no file after the first prompt", async () => {
    const { at, session } = await startWithA(1);

    fs.rmSync(at("~/.pi"), { recursive: true });

    await expect(session.beats(3)).resolves.toStrictEqual([2, 3]);
    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it("changes nothing when it cannot be loaded, and the next prompt reads it again", async () => {
    const manifest = "~/.pi/agent/souls/a/soul.json";

    const at = stubFolders({
      ...souls,
      [ACTIVE_SOUL]: savedSoul("a", 1),
      [manifest]: "{ not json",
    });

    const session = new TestSession();
    session.branch.add({
      type: "custom_message",
      customType: "soulspec",
      content: "",
      display: false,
    });

    await expect(session.prompt()).rejects.toThrow(
      /Failed to parse .*\/a\/soul\.json/u
    );
    await expect(session.toolTurn()).resolves.toBeUndefined();
    await expect(session.compact()).resolves.toBeUndefined();
    await expect(session.prompt()).rejects.toThrow(
      /Failed to parse .*\/a\/soul\.json/u
    );

    fs.writeFileSync(at(manifest), soulFiles("a")[manifest]);

    expect({
      prompt: await session.prompt(),
      beats: await session.beats(3),
    }).toStrictEqual({ prompt: { head: "a" }, beats: [1, 2, 3] });
  });

  it("sends nothing when its read fails while a turn and a compaction wait for it", async () => {
    const { file, release, session, started } = startWithHeldRead();

    const prompt = session.prompt();
    await started;
    const waiting = Promise.all([session.toolTurn(), session.compact()]);
    fs.rmSync(file);
    release();

    await expect(prompt).rejects.toThrow("Failed to load active soul");
    await expect(waiting).resolves.toStrictEqual([undefined, undefined]);
  });

  it.each([
    {
      outcome: "succeeds",
      beforeRelease: (file: string) => {
        fs.writeFileSync(file, savedSoul("a"));
      },
    },
    {
      outcome: "fails",
      beforeRelease: (file: string) => {
        fs.rmSync(file);
      },
    },
  ])(
    "gives way to a soul that is activated before its read $outcome",
    async ({ beforeRelease }) => {
      const { file, release, session, started } = startWithHeldRead();

      const prompt = session.prompt();
      await started;
      await session.activate("b");
      beforeRelease(file);
      release();

      await expect(prompt).resolves.toStrictEqual({ head: "b" });
      await expect(session.prompt()).resolves.toStrictEqual({ head: "b" });
    }
  );
});
