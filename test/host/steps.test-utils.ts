import assert from "node:assert/strict";

import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";

import { inOrder } from "../../src/in-order.test-utils";
import { gatedTool } from "./session.test-utils";
import type {
  HeartbeatMode,
  Host,
  HostOptions,
  Scenario,
  SoulLetter,
  Step,
} from "./session.test-utils";

/** The command that activates soul A. */
export const SOUL_A = "/soul soul-a";

/** The command that activates soul B. */
export const SOUL_B = "/soul soul-b";

/** An answer that calls a tool. */
export const READ: Step = {
  tool: "read",
  args: { path: "a.txt", i: "Reading a line" },
};

/** Answers that call a tool and report a growing context, so that OMP compacts during the run. */
export const LONG_RUN = Array.from({ length: 14 }, (_, index) => ({
  ...READ,
  words: 1600,
  input: Math.min(58_000, 4000 + 3300 * (index + 1)),
})) satisfies Step[];

/** Three answers. After them, the context is so full that OMP compacts. */
export const fillContext = (last: Step) =>
  [{ words: 2500 }, { words: 2500 }, last] satisfies Step[];

/** Sends each text after the run of the one before has ended. Returns the calls of all runs. */
export const promptEach = async (host: Host, texts: readonly string[]) => {
  const runs = await inOrder(texts, host.prompt);

  return runs.flat();
};

/** Checks that every call has the blocks of OMP, and after them the blocks of the soul. */
export const assertBlocks = (
  { calls }: Host,
  ompBlocks: readonly string[],
  soulBlocks: readonly string[]
) => {
  for (const { systemPrompt } of calls) {
    assert.deepEqual(systemPrompt, [...ompBlocks, ...soulBlocks]);
  }
};

/** Runs commands while the first of three tools runs. Returns the calls of the run. */
export const commandsDuringTool = async (
  host: Host,
  ...commands: readonly string[]
) => {
  const gate = gatedTool();
  host.plan(gate.step, READ, READ);

  return await host.during(async () => {
    const toolStart = host.nextTool();
    const run = host.session.prompt("two");
    await toolStart;
    await inOrder(
      commands,
      async (command) => await host.session.prompt(command)
    );
    gate.open();
    await run;
  });
};

/**
 * Queues a message of the user while a tool runs, and then sends it at once, as an empty Enter in
 * the editor does. OMP stops the run for it. Returns the calls until the tool ends.
 */
export const sendAtOnceDuringTool = async (host: Host, command?: string) => {
  await host.prompt("one");
  const gate = gatedTool();
  host.plan(gate.step);

  const run = await host.during(async () => {
    const toolStart = host.nextTool();
    const stopped = host.session.prompt("two");
    await toolStart;

    if (command !== undefined) {
      await host.session.prompt(command);
    }

    await host.session.prompt("also", { streamingBehavior: "followUp" });
    await host.session.abort({
      reason: USER_INTERRUPT_LABEL,
      deliverQueuedMessages: true,
      detachTools: true,
    });
    await stopped;
  });

  await host.during(async () => {
    const call = host.nextCall();
    gate.open();
    await call;
  });

  return run;
};

/** Lets OMP start a run itself, as it does when a job in the background has finished. */
export const wake = async (host: Host) =>
  await host.during(async () => {
    await host.session.sendCustomMessage(
      {
        customType: "job",
        content: "The job is done.",
        display: false,
        attribution: "agent",
      },
      { triggerTurn: true }
    );
  });

/**
 * Does what `/fork` does while a tool runs, after `command` if there is one. This starts no call,
 * and the first call of the fork is `expected`.
 */
export const forkDuringTool = (
  heartbeatMode: HeartbeatMode,
  command: string | undefined,
  expected: string
) =>
  (async (open) => {
    const host = await open({ heartbeatMode, soul: "a", inFile: true });
    await host.prompt("one");
    host.plan(gatedTool().step);

    const stopped = await host.during(async () => {
      const toolStart = host.nextTool();
      const run = host.session.prompt("two");
      await toolStart;

      if (command !== undefined) {
        await host.session.prompt(command);
      }

      await host.session.abort();
      await host.session.fork();
      await run;
    });

    const forked = await host.prompt("three");
    assert.deepEqual(
      { forked, stopped },
      { forked: [expected], stopped: ["A"] }
    );
  }) satisfies Scenario;

/**
 * A prompt whose answers are `steps` leads to `calls` when every turn has a beat, and to as many
 * calls without heartbeats.
 */
export const sameCallsWithBeats = (
  steps: readonly Step[],
  calls: readonly string[],
  settings?: HostOptions["settings"]
) =>
  (async (open) => {
    const [withoutBeats, withBeats] = await inOrder(
      ["off", 1] as const,
      async (heartbeatMode) => {
        const host = await open({ heartbeatMode, settings, soul: "a" });
        await host.prompt("one");
        host.plan(...steps);

        return await host.prompt("two");
      }
    );

    assert.deepEqual(
      { withBeats, withoutBeats },
      { withBeats: calls, withoutBeats: calls.map(() => "A") }
    );
  }) satisfies Scenario;

/**
 * A session with soul a gets a message of soul b, and then a compaction that keeps the last
 * `keepRecentTokens` tokens. Then `soul` is active, and the next call is `expected`.
 */
export const afterCompaction = (
  keepRecentTokens: number,
  soul: SoulLetter,
  expected: string
) =>
  (async (open) => {
    const host = await open({ keepRecentTokens, soul: "a" });
    host.plan({ words: 900 }, { words: 900 });
    await host.prompt("one");
    await host.prompt("two");
    await host.session.prompt(SOUL_B);
    const before = await host.prompt("three");
    await host.session.compact();

    if (soul === "a") {
      await host.session.prompt(SOUL_A);
    }

    const after = await host.prompt("four");
    assert.deepEqual({ after, before }, { after: [expected], before: ["A>B"] });
  }) satisfies Scenario;
