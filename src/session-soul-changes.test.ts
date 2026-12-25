import fs from "node:fs";

import { describe, expect, it } from "@effect/vitest";

import { stubFolders } from "./folders.test-utils";
import {
  ACTIVE_SOUL,
  savedSoul,
  souls,
  startWithA,
  TestSession,
} from "./session-soul.test-utils";

const newestMessage = ({ branch }: TestSession) => {
  const entry = branch.entries.at(-1);

  return entry?.type === "custom_message" ? entry : undefined;
};

describe("a changed soul", () => {
  it("reaches the model in one message with the next prompt", async () => {
    const { session } = await startWithA();
    await session.lastTurn();

    await session.activate("b");

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });

    const change = newestMessage(session);
    await session.activate("b");
    const sameSoul = await session.prompt();
    await session.deactivate();
    const noSoul = await session.prompt();
    const clearing = newestMessage(session);
    await session.deactivate();
    const stillNoSoul = await session.prompt();
    await session.activate("a");
    const firstSoul = await session.prompt();

    expect({ change, clearing }).toMatchObject({
      change: {
        customType: "soulspec",
        display: false,
        details: {
          soul: "b",
          level: 3,
          prompt: "\n\n── Personality\n\nPersona b",
        },
      },
      clearing: { customType: "soulspec-clear", display: false },
    });
    expect([sameSoul, noSoul, stillNoSoul, firstSoul]).toStrictEqual([
      { head: "a" },
      { head: "a", message: "no soul" },
      { head: "a" },
      { head: "a", message: "soul a" },
    ]);
    expect(change?.content).toMatch(
      /^<system-notice>\n.* replaces any persona .* system prompt.*\n<\/system-notice>\n\n\n\n── Personality\n\nPersona b$/u
    );
    expect(clearing?.content).toMatch(
      /No soul is active.* Drop the .*persona/u
    );
  });

  it("reaches the model after the running tool, unless the user takes it back", async () => {
    const { session } = await startWithA();

    await session.activate("b");
    await session.activate("a");

    await expect(session.toolTurn()).resolves.toBeUndefined();

    await session.activate("b");

    await expect(session.toolTurn()).resolves.toBe("soul b");
    await expect(session.toolTurn()).resolves.toBeUndefined();
  });

  it("does not go with a message of the user while OMP has it in the queue", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    await expect(session.queueingTurn()).resolves.toBe("soul b");

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

    await session.activate("a");

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul a",
    });
  });

  it("does not go twice when the history gets another entry while OMP has it in the queue", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    await expect(session.queueingTurn()).resolves.toBe("soul b");

    session.branch.add({ type: "custom", customType: "other" });

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it("is taken back by /soul --clear while OMP has its message in the queue", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    await expect(session.queueingTurn()).resolves.toBe("soul b");

    await session.deactivate();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "no soul",
    });
  });

  it("is no soul after the running tool when the user clears it", async () => {
    const { session } = await startWithA();
    await session.deactivate();

    await expect(session.toolTurn()).resolves.toBe("no soul");
    await expect(session.toolTurn()).resolves.toBeUndefined();
  });

  it("waits for the next prompt when the run is over", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    await expect(session.lastTurn()).resolves.toBeUndefined();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });
  });

  it("needs no message before the first prompt", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a") });
    const session = new TestSession();
    await session.activate("b");

    await expect(session.prompt()).resolves.toStrictEqual({ head: "b" });

    session.openNew();
    await session.deactivate();

    await expect(session.prompt()).resolves.toStrictEqual({});
  });

  it("can be cleared after another process has removed the saved file", async () => {
    const { at, session } = await startWithA();
    fs.rmSync(at(ACTIVE_SOUL));

    await session.deactivate();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "no soul",
    });
  });

  it("is sent again when a rewind leaves an older soul as the newest one", async () => {
    const { session } = await startWithA(1);
    await session.activate("b");
    await session.prompt();
    const { length } = session.branch.entries;
    await session.activate("a");
    await session.setHeartbeatMode(1);

    await expect(session.prompt()).resolves.toHaveProperty("message", "soul a");

    await session.lastTurn();
    await session.lastTurn();

    session.branch.entries.length = length;

    await expect(session.prompt({ isDropped: true })).resolves.toStrictEqual({
      head: "a",
      message: "soul a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "Beat a",
    });
  });

  it("is sent again after a rewind to the tool step that it came with", async () => {
    const { session } = await startWithA();
    session.branch.add({ type: "custom", customType: "tool step" });
    const { length } = session.branch.entries;
    await session.activate("b");

    await expect(session.toolTurn()).resolves.toBe("soul b");

    await session.lastTurn();

    session.branch.entries.length = length;

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });
    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it("is sent again when a resumed session has read another soul", async () => {
    const { at, session } = await startWithA();
    await session.activate("b");
    await session.prompt();
    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("a"));

    session.resume();

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul a",
    });
    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it.each([{}, { details: "Persona b" }, { details: { prompt: 5 } }])(
    "is sent again when the details of its message are $details",
    async ({ details }) => {
      const { session } = await startWithA();
      session.branch.addMessage({
        customType: "soulspec",
        content: "",
        display: false,
        details,
      });

      await expect(session.prompt()).resolves.toStrictEqual({
        head: "a",
        message: "soul a",
      });
    }
  );

  it("does not count an entry of another type as its message", async () => {
    const { session } = await startWithA();
    session.branch.add({ type: "custom", customType: "soulspec" });

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it.each([{}, { details: { soul: "b" } }])(
    "is cleared in a session without a soul after an old message with $details",
    async ({ details }) => {
      stubFolders(souls);
      const session = new TestSession();
      session.branch.addMessage({
        customType: "soulspec",
        content: "",
        display: false,
        details,
      });

      await expect(session.prompt()).resolves.toStrictEqual({
        message: "no soul",
      });
      await expect(session.prompt()).resolves.toStrictEqual({});
    }
  );

  it("is sent again when OMP has cut a part of its message", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    await session.prompt();
    const message = newestMessage(session);

    if (message) {
      message.shakeRewriteAt = 1;
    }

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });
    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it("leaves the session as it was when it cannot be loaded or saved", async () => {
    const { at, session } = await startWithA();
    await session.toolTurn();
    fs.rmSync(at(ACTIVE_SOUL));
    fs.mkdirSync(at(`${ACTIVE_SOUL}/folder`), { recursive: true });

    await expect(session.activate("ghost")).rejects.toThrow(
      'Soul "ghost" not found'
    );
    await expect(session.activate("b")).rejects.toThrow(
      "Failed to save active soul"
    );
    await expect(session.setHeartbeatMode(1)).rejects.toThrow(
      "Failed to save active soul"
    );
    await expect(session.deactivate()).rejects.toThrow(
      "Failed to clear active soul"
    );

    expect({
      prompt: await session.prompt(),
      beats: await session.beats(6),
    }).toStrictEqual({ prompt: { head: "a" }, beats: [6] });
  });
});

const startWithMessage = async () => {
  const { session } = await startWithA();
  const before = session.branch.add({ type: "custom", customType: "before" });
  await session.activate("b");

  await expect(session.prompt()).resolves.toStrictEqual({
    head: "a",
    message: "soul b",
  });

  const message = newestMessage(session)?.id ?? "";
  const after = session.branch.add({ type: "custom", customType: "after" });

  return { session, before, message, after };
};

describe("a compaction after the soul has changed", () => {
  it("sends it again at once while the prompt has no answer", async () => {
    const { session } = await startWithMessage();

    await expect(session.compact()).resolves.toBe("soul b");
    await expect(session.failedTurn()).resolves.toBeUndefined();
    await expect(session.compact()).resolves.toBe("soul b");
    await expect(session.toolTurn()).resolves.toBeUndefined();
  });

  it("sends it again after a turn that changed nothing and a new prompt", async () => {
    const { session } = await startWithMessage();

    await expect(session.toolTurn()).resolves.toBeUndefined();
    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

    await expect(session.compact()).resolves.toBe("soul b");
  });

  it("sends nothing before the first prompt of a resumed session", async () => {
    const { session } = await startWithMessage();
    session.resume();
    await session.setHeartbeatMode("lite");

    await expect(session.compact()).resolves.toBeUndefined();
  });

  it("sends nothing during a run without a soul", async () => {
    stubFolders(souls);
    const session = new TestSession();
    await session.prompt();

    await expect(session.compact()).resolves.toBeUndefined();
  });

  it("does not send it while it still goes with the prompt", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    await expect(session.prompt({ isDropped: true })).resolves.toStrictEqual({
      head: "a",
      message: "soul b",
    });

    await expect(session.compact()).resolves.toBeUndefined();
  });

  it("sends it again after the next tool when the prompt has an answer", async () => {
    const { session } = await startWithMessage();
    await session.toolTurn();

    await expect(session.compact()).resolves.toBeUndefined();

    await expect(session.toolTurn()).resolves.toBe("soul b");
    await expect(session.toolTurn()).resolves.toBeUndefined();
  });

  it("sends it before a heartbeat that is due on the same turn", async () => {
    const { session } = await startWithMessage();
    await session.setHeartbeatMode(1);
    await session.toolTurn();
    await session.compact();

    await expect(session.toolTurn()).resolves.toBe("soul b");
    await expect(session.toolTurn()).resolves.toBe("Beat b");
  });

  it("does not make up for it after /clear, even when it kept the message", async () => {
    const { session, before } = await startWithMessage();
    await session.compact({ firstKeptEntryId: before });
    await session.activate("a");

    session.clear();

    await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });
  });

  it.each<{
    kept: string;
    fields: (ids: { before: string; message: string; after: string }) => object;
    expected?: string;
  }>([
    {
      kept: "keeps its message",
      fields: ({ before }) => ({ firstKeptEntryId: before }),
    },
    {
      kept: "keeps it first",
      fields: ({ message }) => ({ firstKeptEntryId: message }),
    },
    {
      kept: "removes its message",
      fields: ({ after }) => ({ firstKeptEntryId: after }),
      expected: "soul b",
    },
    {
      kept: "has replaced the entries before its message",
      fields: ({ before }) => ({ providerReplayThroughEntryId: before }),
    },
    {
      kept: "has replaced the entries up to its message",
      fields: ({ message }) => ({ providerReplayThroughEntryId: message }),
      expected: "soul b",
    },
    {
      kept: "has replaced the kept entries too",
      fields: ({ before }) => ({
        firstKeptEntryId: before,
        preserveData: {
          openaiRemoteCompaction: {
            provider: "openai",
            replacementHistory: [],
          },
        },
      }),
      expected: "soul b",
    },
  ])("that $kept sends: $expected", async ({ fields, expected }) => {
    const { session, ...ids } = await startWithMessage();

    await expect(session.compact(fields(ids))).resolves.toBe(expected);
  });

  it("does not hide a kept message that differs from the new head", async () => {
    const { session, before } = await startWithMessage();
    await session.lastTurn();
    await session.compact({ firstKeptEntryId: before });

    await session.activate("a");

    await expect(session.prompt()).resolves.toStrictEqual({
      head: "a",
      message: "soul a",
    });
  });

  it("sends nothing when the head has the current soul", async () => {
    const { session } = await startWithA();

    await expect(session.compact()).resolves.toBeUndefined();
  });
});
