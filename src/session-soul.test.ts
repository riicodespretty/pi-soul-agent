import fs from "node:fs";

import { describe, it, expect } from "@effect/vitest";
import { Deferred, Effect } from "effect";
import { vi } from "vitest";

import { FileSystemError } from "./errors";
import { createBranch } from "./fake-host.test-utils";
import { createTestRuntime, stubFolders } from "./folders.test-utils";
import type { HiddenMessage } from "./heartbeat-notice";
import { ActiveSoulPersistence } from "./persistence";
import type { AppRuntime } from "./runtime";
import { makeSoulSession, type Turn } from "./session-soul";
import type { HeartbeatMode } from "./types";

const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";
const savedSoul = (
  soul: string,
  heartbeatMode: HeartbeatMode = "lite",
  level = 3
) => JSON.stringify({ soul, level, updatedAt: 1, heartbeatMode });

const soulFiles = (name: string) => ({
  [`~/.pi/agent/souls/${name}/soul.json`]: JSON.stringify({
    files: { soul: "SOUL.md", heartbeat: "HEARTBEAT.md" },
  }),
  [`~/.pi/agent/souls/${name}/SOUL.md`]: `Persona ${name}`,
  [`~/.pi/agent/souls/${name}/HEARTBEAT.md`]: `Beat ${name}`,
});
const souls = {
  ...soulFiles("a"),
  ...soulFiles("b"),
  "~/.pi/agent/souls/silent/soul.json": '{ "files": { "soul": "SOUL.md" } }',
  "~/.pi/agent/souls/silent/SOUL.md": "Persona silent",
};
const promptOf = (name: string) => `\n\n── Personality\n\nPersona ${name}`;

/** "soul a" for the message with soul a, "Beat a" for its heartbeat, "no soul" for a clear message. */
function nameOf(message?: HiddenMessage) {
  if (message?.customType === "soulspec-clear") return "no soul";
  const [, text, soul] =
    /(Persona|Beat) (\w+)/.exec(message?.content ?? "") ?? [];
  return text === "Persona" ? `soul ${soul}` : text && `Beat ${soul}`;
}

/** One session. Its methods do what OMP does at each moment, and return the names of the texts. */
class TestSession {
  readonly branch = createBranch();
  readonly #session = makeSoulSession();
  readonly #runtime: AppRuntime;
  /** The system prompt that the model has. OMP keeps it when a run ends. */
  #systemPrompt: string[] = [];

  constructor(runtime: AppRuntime = createTestRuntime().runtime) {
    this.#runtime = runtime;
  }

  activate(name: string, level = 3) {
    return this.#runtime.runPromise(this.#session.activate(name, level));
  }

  deactivate() {
    return this.#runtime.runPromise(this.#session.deactivate);
  }

  setHeartbeatMode(mode: HeartbeatMode) {
    return this.#runtime.runPromise(this.#session.setHeartbeatMode(mode));
  }

  /** A prompt that the model reads. With `isDropped`, OMP drops the result and asks again later. */
  async prompt({ isDropped = false } = {}) {
    const { head, message } = await this.#runtime.runPromise(
      this.#session.startPrompt(this.branch)
    );
    if (message && !isDropped) this.branch.addMessage(message);
    if (!isDropped) this.#systemPrompt = head ? ["OMP", head] : ["OMP"];
    return {
      head: /Persona (\w+)/.exec(head ?? "")?.[1],
      message: nameOf(message),
    };
  }

  /** OMP builds its own blocks again, as it does after a compaction or a rewind between runs. */
  loseHead() {
    this.#systemPrompt = ["OMP"];
  }

  /** A turn that calls a tool, so the run goes on. */
  toolTurn() {
    return this.#endTurn({ isAnswer: true, runGoesOn: true });
  }

  /** The same, up to the moment when OMP has queued the message and not yet stored it. */
  async queueingTurn() {
    const turn = {
      isAnswer: true,
      runGoesOn: true,
      systemPrompt: this.#systemPrompt,
    };
    return nameOf(
      await this.#runtime.runPromise(this.#session.endTurn(turn, this.branch))
    );
  }

  lastTurn() {
    return this.#endTurn({ isAnswer: true, runGoesOn: false });
  }

  /** A turn that ends with an error, such as a context overflow. */
  failedTurn() {
    return this.#endTurn({ isAnswer: false, runGoesOn: false });
  }

  async compact(fields?: Parameters<typeof this.branch.addCompaction>[0]) {
    this.branch.addCompaction(fields);
    return this.#read(this.#session.compact(this.branch));
  }

  clear() {
    this.branch.add({ type: "reset_boundary" });
    this.#session.clear();
  }

  openNew() {
    this.branch.entries.length = 0;
    this.#session.startConversation();
  }

  /** Opens the session again that has the entries of the branch. */
  resume() {
    this.#session.startConversation();
  }

  /** Runs `count` turns with tool calls, and returns the numbers of those that sent a heartbeat. */
  async beats(count: number) {
    const turns: number[] = [];
    for (let turn = 1; turn <= count; turn++) {
      if ((await this.toolTurn())?.startsWith("Beat")) turns.push(turn);
    }
    return turns;
  }

  #endTurn(turn: Omit<Turn, "systemPrompt">) {
    const systemPrompt = this.#systemPrompt;
    return this.#read(
      this.#session.endTurn({ ...turn, systemPrompt }, this.branch)
    );
  }

  async #read(sending: Effect.Effect<HiddenMessage | undefined>) {
    const message = await this.#runtime.runPromise(sending);
    if (message) this.branch.addMessage(message);
    return nameOf(message);
  }
}

/** A session with soul a in the head, after its first prompt. */
async function startWithA(heartbeatMode?: HeartbeatMode) {
  const at = stubFolders({
    ...souls,
    [ACTIVE_SOUL]: savedSoul("a", heartbeatMode),
  });
  const session = new TestSession();
  expect(await session.prompt()).toEqual({ head: "a" });
  return { at, session };
}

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
      expect(await session.beats(8)).not.toEqual([]);

      await session.compact();

      expect(await session.beats(count)).toEqual(expected);
    }
  );

  it("count from the compaction when it comes before the activation turn", async () => {
    const { session } = await startWithA();

    await session.compact();

    expect(await session.beats(6)).toEqual([6]);
  });

  it("count from the compaction when it comes before the first prompt of a resumed session", async () => {
    const { session } = await startWithA();
    session.resume();

    await session.compact();

    await session.prompt();
    expect(await session.beats(6)).toEqual([6]);
  });

  it("do not come without a soul, and the next activation starts at turn 0", async () => {
    stubFolders(souls);
    const session = new TestSession();
    await session.prompt();
    await session.toolTurn();

    expect(await session.compact()).toBeUndefined();
    expect(await session.beats(8)).toEqual([]);

    await session.activate("a");
    expect(await session.beats(13)).toEqual([7, 13]);
  });

  it("do not change those of another session in the same process", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a", 2) });
    const { runtime } = createTestRuntime();
    const [one, two] = [new TestSession(runtime), new TestSession(runtime)];
    await one.prompt();
    await two.prompt();
    expect([await one.beats(4), await two.beats(4)]).toEqual([[3], [3]]);

    await one.compact();

    expect(await one.beats(4)).toEqual([2, 4]);
    expect(await two.beats(4)).toEqual([1, 3]);
  });
});

describe("a heartbeat on the last turn of a run", () => {
  /** A session whose heartbeat is due after the last turn of its run. */
  const startWithDueBeat = async () => {
    const { session } = await startWithA(2);
    await session.toolTurn();
    await session.toolTurn();
    expect(await session.lastTurn()).toBeUndefined();
    return session;
  };

  it("waits for the next prompt, and comes once", async () => {
    const session = await startWithDueBeat();

    expect(await session.prompt()).toEqual({ head: "a", message: "Beat a" });
    expect(await session.beats(3)).toEqual([2]);
  });

  it("comes after the next tool when OMP goes on without a prompt", async () => {
    const session = await startWithDueBeat();

    expect(await session.toolTurn()).toBe("Beat a");
    expect(await session.beats(3)).toEqual([1, 3]);
  });

  it("comes with each prompt until a turn ends, because OMP can drop one", async () => {
    const session = await startWithDueBeat();

    expect(await session.prompt({ isDropped: true })).toEqual({
      head: "a",
      message: "Beat a",
    });
    expect(await session.prompt()).toEqual({ head: "a", message: "Beat a" });
    await session.lastTurn();
    expect(await session.prompt()).toEqual({ head: "a" });
  });

  it.each<{
    event: string;
    act: (session: TestSession) => unknown;
    message?: string;
  }>([
    {
      event: "/soul b",
      act: (session) => session.activate("b"),
      message: "soul b",
    },
    {
      event: "/soul --clear",
      act: (session) => session.deactivate(),
      message: "no soul",
    },
    {
      event: "/soul --heartbeat off",
      act: (session) => session.setHeartbeatMode("off"),
    },
    { event: "a compaction", act: (session) => session.compact() },
    { event: "/clear", act: (session) => session.clear() },
    { event: "a new session", act: (session) => session.openNew() },
  ])(
    "is dropped by $event, also when a prompt has offered it",
    async ({ act, message }) => {
      for (const isOffered of [false, true]) {
        const session = await startWithDueBeat();
        if (isOffered) await session.prompt({ isDropped: true });

        await act(session);

        expect(await session.prompt()).toEqual({ head: "a", message });
        expect(await session.prompt()).toEqual({ head: "a" });
      }
    }
  );
});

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

  expect(await session.beats(8)).toEqual([]);
  await session.lastTurn();
  expect((await session.prompt()).message).toBeUndefined();
});

describe("the head of a conversation", () => {
  it("stays as it is when a command, another process or an editor changes the soul", async () => {
    const { at, session } = await startWithA();

    await session.activate("b");
    expect((await session.prompt()).head).toBe("a");
    await session.deactivate();
    expect((await session.prompt()).head).toBe("a");
    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("b"));
    fs.writeFileSync(at("~/.pi/agent/souls/a/SOUL.md"), "Persona edited");
    expect((await session.prompt()).head).toBe("a");
  });

  it("stays empty when the first prompt had no soul", async () => {
    stubFolders(souls);
    const session = new TestSession();
    expect(await session.prompt()).toEqual({});

    await session.activate("a");

    expect(await session.prompt()).toEqual({ message: "soul a" });
    expect(await session.prompt()).toEqual({});
  });

  it.each<{ event: string; act: (session: TestSession) => unknown }>([
    { event: "a compaction between runs", act: (session) => session.compact() },
    { event: "/clear", act: (session) => session.clear() },
    { event: "a new session", act: (session) => session.openNew() },
  ])(
    "is the current soul after $event, and no message comes with it",
    async ({ act }) => {
      const { session } = await startWithA();
      await session.activate("b");
      expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
      await session.lastTurn();

      await act(session);
      expect(await session.prompt()).toEqual({ head: "b" });
      await session.lastTurn();

      await act(session);
      await session.activate("a");
      expect(await session.prompt()).toEqual({ head: "a" });
      await session.activate("b");
      expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
      await session.lastTurn();

      await act(session);
      await session.deactivate();
      expect(await session.prompt()).toEqual({});
    }
  );

  it("follows the saved soul in a new session, and not after /clear", async () => {
    const { at, session } = await startWithA();
    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("b"));

    session.clear();
    expect(await session.prompt()).toEqual({ head: "a" });

    session.openNew();
    expect(await session.prompt()).toEqual({ head: "b" });
  });

  it.each<{ event: string; act: (session: TestSession) => unknown }>([
    { event: "/clear", act: (session) => session.clear() },
    { event: "a new session", act: (session) => session.openNew() },
  ])("stays when OMP starts a run with it after $event", async ({ act }) => {
    const { session } = await startWithA();
    await session.lastTurn();

    await act(session);
    await session.lastTurn();
    expect(await session.prompt()).toEqual({ head: "a" });

    await session.activate("b");
    await act(session);
    await session.lastTurn();
    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
  });

  it("stays empty after a run without it, and the soul comes as a message", async () => {
    const { session } = await startWithA();
    await session.lastTurn();
    await session.compact();
    session.loseHead();

    expect(await session.toolTurn()).toBe("soul a");
    expect(await session.toolTurn()).toBeUndefined();
    await session.lastTurn();

    expect(await session.prompt()).toEqual({});
    await session.compact();
    expect(await session.prompt()).toEqual({ head: "a" });
  });

  it("stays empty after a single call without it, and the next prompt brings the soul", async () => {
    const { session } = await startWithA();
    await session.lastTurn();
    session.loseHead();

    expect(await session.lastTurn()).toBeUndefined();

    expect(await session.prompt()).toEqual({ message: "soul a" });
    expect(await session.prompt()).toEqual({});
  });

  it("stays as it is after a compaction in the middle of a run", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    await session.toolTurn();

    await session.compact();
    await session.lastTurn();

    expect((await session.prompt()).head).toBe("a");
  });
});

describe("a changed soul", () => {
  it("reaches the model in one message with the next prompt", async () => {
    const { session } = await startWithA();
    await session.lastTurn();

    await session.activate("b");
    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
    expect(session.branch.entries.at(-1)).toMatchObject({
      customType: "soulspec",
      content: expect.stringMatching(
        /^<system-notice>\n.* replaces any persona .* system prompt.*\n<\/system-notice>\n\n\n\n── Personality\n\nPersona b$/
      ),
      display: false,
      details: { soul: "b", level: 3, prompt: promptOf("b") },
    });
    await session.activate("b");
    expect(await session.prompt()).toEqual({ head: "a" });

    await session.deactivate();
    expect(await session.prompt()).toEqual({ head: "a", message: "no soul" });
    expect(session.branch.entries.at(-1)).toMatchObject({
      customType: "soulspec-clear",
      content: expect.stringMatching(/No soul is active.* Drop the .*persona/),
      display: false,
    });
    await session.deactivate();
    expect(await session.prompt()).toEqual({ head: "a" });

    await session.activate("a");
    expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
  });

  it("reaches the model after the running tool, unless the user takes it back", async () => {
    const { session } = await startWithA();

    await session.activate("b");
    await session.activate("a");
    expect(await session.toolTurn()).toBeUndefined();

    await session.activate("b");
    expect(await session.toolTurn()).toBe("soul b");
    expect(await session.toolTurn()).toBeUndefined();
  });

  it("does not go with a message of the user while OMP has it in the queue", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    expect(await session.queueingTurn()).toBe("soul b");

    expect(await session.prompt()).toEqual({ head: "a" });

    await session.activate("a");
    expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
  });

  it("does not go twice when the history gets another entry while OMP has it in the queue", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    expect(await session.queueingTurn()).toBe("soul b");

    session.branch.add({ type: "custom", customType: "other" });

    expect(await session.prompt()).toEqual({ head: "a" });
  });

  it("waits for the next prompt when the run is over", async () => {
    const { session } = await startWithA();
    await session.activate("b");

    expect(await session.lastTurn()).toBeUndefined();

    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
  });

  it("needs no message before the first prompt", async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a") });
    const session = new TestSession();
    await session.activate("b");
    expect(await session.prompt()).toEqual({ head: "b" });

    session.openNew();
    await session.deactivate();
    expect(await session.prompt()).toEqual({});
  });

  it("can be cleared after another process has removed the saved file", async () => {
    const { at, session } = await startWithA();
    fs.rmSync(at(ACTIVE_SOUL));

    await session.deactivate();

    expect(await session.prompt()).toEqual({ head: "a", message: "no soul" });
  });

  it("is sent again when a rewind leaves an older soul as the newest one", async () => {
    const { session } = await startWithA(1);
    await session.activate("b");
    await session.prompt();
    const { length } = session.branch.entries;
    await session.activate("a");
    await session.setHeartbeatMode(1);
    expect((await session.prompt()).message).toBe("soul a");
    await session.lastTurn();
    await session.lastTurn();

    session.branch.entries.length = length;

    expect(await session.prompt({ isDropped: true })).toEqual({
      head: "a",
      message: "soul a",
    });
    expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
    expect(await session.prompt()).toEqual({ head: "a", message: "Beat a" });
  });

  it("is sent again after a rewind to the tool step that it came with", async () => {
    const { session } = await startWithA();
    session.branch.add({ type: "custom", customType: "tool step" });
    const { length } = session.branch.entries;
    await session.activate("b");
    expect(await session.toolTurn()).toBe("soul b");
    await session.lastTurn();

    session.branch.entries.length = length;

    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
    expect(await session.prompt()).toEqual({ head: "a" });
  });

  it("is sent again when a resumed session has read another soul", async () => {
    const { at, session } = await startWithA();
    await session.activate("b");
    await session.prompt();
    fs.writeFileSync(at(ACTIVE_SOUL), savedSoul("a"));

    session.resume();

    expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
    expect(await session.prompt()).toEqual({ head: "a" });
  });

  it.each([
    { details: undefined },
    { details: "Persona b" },
    { details: { prompt: 5 } },
  ])(
    "is sent again when the details of its message are $details",
    async ({ details }) => {
      const { session } = await startWithA();
      session.branch.addMessage({
        customType: "soulspec",
        content: "",
        display: false,
        details,
      });

      expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
    }
  );

  it("is sent again when OMP has cut a part of its message", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    await session.prompt();
    const message = session.branch.entries.at(-1);
    if (message?.type === "custom_message") message.shakeRewriteAt = 1;

    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
    expect(await session.prompt()).toEqual({ head: "a" });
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

    expect(await session.prompt()).toEqual({ head: "a" });
    expect(await session.beats(6)).toEqual([6]);
  });
});

describe("a compaction after the soul has changed", () => {
  /** A session with soul a in the head, whose model has read soul b in the entry `message`. */
  const startWithMessage = async () => {
    const { session } = await startWithA();
    const before = session.branch.add({ type: "custom", customType: "before" });
    await session.activate("b");
    expect(await session.prompt()).toEqual({ head: "a", message: "soul b" });
    const message = session.branch.entries.at(-1)?.id ?? "";
    const after = session.branch.add({ type: "custom", customType: "after" });
    return { session, before, message, after };
  };

  it("sends it again at once while the prompt has no answer", async () => {
    const { session } = await startWithMessage();

    expect(await session.compact()).toBe("soul b");
    expect(await session.failedTurn()).toBeUndefined();
    expect(await session.compact()).toBe("soul b");
    expect(await session.toolTurn()).toBeUndefined();
  });

  it("does not send it while it still goes with the prompt", async () => {
    const { session } = await startWithA();
    await session.activate("b");
    expect(await session.prompt({ isDropped: true })).toEqual({
      head: "a",
      message: "soul b",
    });

    expect(await session.compact()).toBeUndefined();
  });

  it("sends it again after the next tool when the prompt has an answer", async () => {
    const { session } = await startWithMessage();
    await session.toolTurn();

    expect(await session.compact()).toBeUndefined();

    expect(await session.toolTurn()).toBe("soul b");
    expect(await session.toolTurn()).toBeUndefined();
  });

  it("sends it before a heartbeat that is due on the same turn", async () => {
    const { session } = await startWithMessage();
    await session.setHeartbeatMode(1);
    await session.toolTurn();
    await session.compact();

    expect(await session.toolTurn()).toBe("soul b");
    expect(await session.toolTurn()).toBe("Beat b");
  });

  it("does not make up for it after /clear, even when it kept the message", async () => {
    const { session, before } = await startWithMessage();
    await session.compact({ firstKeptEntryId: before });
    await session.activate("a");

    session.clear();

    expect(await session.prompt()).toEqual({ head: "a" });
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

    expect(await session.compact(fields(ids))).toBe(expected);
  });

  it("does not hide a kept message that differs from the new head", async () => {
    const { session, before } = await startWithMessage();
    await session.lastTurn();
    await session.compact({ firstKeptEntryId: before });

    await session.activate("a");

    expect(await session.prompt()).toEqual({ head: "a", message: "soul a" });
  });

  it("sends nothing when the head has the current soul", async () => {
    const { session } = await startWithA();

    expect(await session.compact()).toBeUndefined();
  });
});

describe("the saved soul", () => {
  /** A session and the persistence service that it uses. */
  const startWithPersistence = async () => {
    stubFolders({ ...souls, [ACTIVE_SOUL]: savedSoul("a") });
    const { runtime } = createTestRuntime();
    const persistence = await runtime.runPromise(
      ActiveSoulPersistence.use(Effect.succeed)
    );
    return { persistence, session: new TestSession(runtime) };
  };

  it("is read once, also when two prompts wait for it", async () => {
    const { persistence, session } = await startWithPersistence();
    const load = vi.spyOn(persistence, "load");

    const prompts = await Promise.all([session.prompt(), session.prompt()]);
    await session.toolTurn();

    expect(prompts).toEqual([{ head: "a" }, { head: "a" }]);
    expect(load).toHaveBeenCalledOnce();
  });

  it("needs no file after the first prompt", async () => {
    const { at, session } = await startWithA(1);

    fs.rmSync(at("~/.pi"), { recursive: true });

    expect(await session.beats(3)).toEqual([2, 3]);
    expect(await session.prompt()).toEqual({ head: "a" });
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
      /Failed to parse .*\/a\/soul\.json/
    );
    expect(await session.toolTurn()).toBeUndefined();
    expect(await session.compact()).toBeUndefined();
    await expect(session.prompt()).rejects.toThrow(
      /Failed to parse .*\/a\/soul\.json/
    );

    fs.writeFileSync(at(manifest), soulFiles("a")[manifest]);
    expect(await session.prompt()).toEqual({ head: "a" });
    expect(await session.beats(3)).toEqual([1, 2, 3]);
  });

  it("sends nothing when its read fails while a turn and a compaction wait for it", async () => {
    const { persistence, session } = await startWithPersistence();
    const gate = Deferred.makeUnsafe<void>();
    const failure = Effect.fail(new FileSystemError({ message: "gone" }));
    vi.spyOn(persistence, "load").mockReturnValue(
      Effect.andThen(Deferred.await(gate), failure)
    );

    const prompt = session.prompt();
    const waiting = Promise.all([session.toolTurn(), session.compact()]);
    Deferred.doneUnsafe(gate, Effect.void);

    await expect(prompt).rejects.toThrow("gone");
    expect(await waiting).toEqual([undefined, undefined]);
  });

  it.each([{ outcome: "succeeds" }, { outcome: "fails" }])(
    "gives way to a soul that is activated before its read $outcome",
    async ({ outcome }) => {
      const { persistence, session } = await startWithPersistence();
      const gate = Deferred.makeUnsafe<void>();
      const end =
        outcome === "fails"
          ? Effect.fail(new FileSystemError({ message: "gone" }))
          : persistence.load();
      vi.spyOn(persistence, "load").mockReturnValue(
        Deferred.await(gate).pipe(Effect.andThen(end))
      );

      const prompt = session.prompt();
      await session.activate("b");
      Deferred.doneUnsafe(gate, Effect.void);

      expect(await prompt).toEqual({ head: "b" });
      expect(await session.prompt()).toEqual({ head: "b" });
    }
  );
});
