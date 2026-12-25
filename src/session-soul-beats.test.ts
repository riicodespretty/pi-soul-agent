import { describe, expect, it } from "@effect/vitest";

import { createTestRuntime, stubFolders } from "./folders.test-utils";
import { inOrder } from "./in-order.test-utils";
import {
  ACTIVE_SOUL,
  savedSoul,
  souls,
  startWithA,
  TestSession,
} from "./session-soul.test-utils";
import type { SessionAct } from "./session-soul.test-utils";
import type { HeartbeatMode } from "./types";

describe("heartbeats after a compaction", () => {
  it.each<{ mode: HeartbeatMode; count: number; expected: number[] }>([
    { mode: "lite", count: 18, expected: [6, 12, 18] },
    { mode: "full", count: 324, expected: [6, 18, 36, 108, 216, 324] },
    { mode: 1, count: 3, expected: [1, 2, 3] },
    { mode: 3, count: 9, expected: [3, 6, 9] },
  ])(
    "fall on the turns $expected with the mode $mode",
    async ({ mode, count, expected }) => {
      const { session } = await startWithA(mode);

      await expect(session.beats(8)).resolves.not.toStrictEqual([]);

      await session.compact();

      await expect(session.beats(count)).resolves.toStrictEqual(expected);
    }
  );

  it("count from the compaction when it comes before the activation turn", async () => {
    const { session } = await startWithA();

    await session.compact();

    await expect(session.beats(6)).resolves.toStrictEqual([6]);
  });

  it("count from the compaction when it comes before the first prompt of a resumed session", async () => {
    const { session } = await startWithA();
    session.resume();

    await session.compact();

    await session.prompt();

    await expect(session.beats(6)).resolves.toStrictEqual([6]);
  });

  it("do not come without a soul, and the next activation starts at turn 0", async () => {
    stubFolders(souls);
    const session = new TestSession();
    await session.prompt();
    await session.toolTurn();

    await expect(session.compact()).resolves.toBeUndefined();
    await expect(session.beats(8)).resolves.toStrictEqual([]);

    await session.activate("a");

    await expect(session.beats(13)).resolves.toStrictEqual([7, 13]);
  });

  it("do not change those of another session in the same process", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a", 2) });
    const { runtime } = createTestRuntime();
    const [one, two] = [new TestSession(runtime), new TestSession(runtime)];
    await one.prompt();
    await two.prompt();

    expect([await one.beats(4), await two.beats(4)]).toStrictEqual([[3], [3]]);

    await one.compact();

    await expect(one.beats(4)).resolves.toStrictEqual([2, 4]);
    await expect(two.beats(4)).resolves.toStrictEqual([1, 3]);
  });
});

const startWithDueBeat = async () => {
  const { session } = await startWithA(2);
  await session.toolTurn();
  await session.toolTurn();

  await expect(session.lastTurn()).resolves.toBeUndefined();

  return session;
};

describe("a heartbeat on the last turn of a run", () => {
  it("waits for the next prompt, and comes once", async () => {
    const session = await startWithDueBeat();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "Beat a",
    });
    await expect(session.beats(3)).resolves.toStrictEqual([2]);
  });

  it("comes after the next tool when OMP goes on without a prompt", async () => {
    const session = await startWithDueBeat();

    await expect(session.toolTurn()).resolves.toBe("Beat a");
    await expect(session.beats(3)).resolves.toStrictEqual([1, 3]);
  });

  it("comes with each prompt until a turn ends, because OMP can drop one", async () => {
    const session = await startWithDueBeat();

    await expect(session.prompt({ isDropped: true })).resolves.toStrictEqual({
      head: "a",
      message: "Beat a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "Beat a",
    });

    await session.lastTurn();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it.each<{
    event: string;
    act: SessionAct;
    expected: { head: string; message?: string };
  }>([
    {
      event: "/soul b",
      act: async (session) => {
        await session.activate("b");
      },
      expected: { head: "a", message: "soul b" },
    },
    {
      event: "/soul --clear",
      act: async (session) => {
        await session.deactivate();
      },
      expected: { head: "a", message: "no soul" },
    },
    {
      event: "/soul --heartbeat off",
      act: async (session) => {
        await session.setHeartbeatMode("off");
      },
      expected: { head: "a" },
    },
    {
      event: "a compaction",
      act: async (session) => {
        await session.compact();
      },
      expected: { head: "a" },
    },
    {
      event: "/clear",
      act: (session) => {
        session.clear();
      },
      expected: { head: "a" },
    },
    {
      event: "a new session",
      act: (session) => {
        session.openNew();
      },
      expected: { head: "a" },
    },
  ])(
    "is dropped by $event, also when a prompt has offered it",
    async ({ act, expected }) => {
      await inOrder([false, true], async (isOffered) => {
        const session = await startWithDueBeat();

        if (isOffered) {
          await session.prompt({ isDropped: true });
        }

        await act(session);

        await expect(session.prompt()).resolves.toStrictEqual(expected);
        await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
      });
    }
  );
});

describe("a session without heartbeats", () => {
  it.each([
    { reason: "at level 2", saved: savedSoul("a", 1, 2) },
    { reason: "with the mode off", saved: savedSoul("a", "off") },
    {
      reason: "for a soul without heartbeat text",
      saved: savedSoul("silent", 1),
    },
  ])("no heartbeat comes $reason", async ({ saved }) => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: saved });
    const session = new TestSession();
    await session.prompt();

    await expect(session.beats(8)).resolves.toStrictEqual([]);

    await session.lastTurn();

    await expect(session.prompt()).resolves.not.toHaveProperty("message");
  });
});
