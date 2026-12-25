import assert from "node:assert/strict";

import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";

import { inOrder } from "../../src/in-order.test-utils";
import { marks } from "./session.test-utils";
import type { Scenario, Step } from "./session.test-utils";
import {
  LONG_RUN,
  READ,
  SOUL_B,
  forkDuringTool,
  promptEach,
  sameCallsWithBeats,
  sendAtOnceDuringTool,
} from "./steps.test-utils";

const CUT_OFF: Step = { ...READ, stopReason: "length" };

const NETWORK_ERROR: Step = {
  ...READ,
  stopReason: "error",
  errorMessage: "fetch failed: socket hang up",
};

/** The scenarios about heartbeats: when a beat reaches the model, and that it adds no call. */
export const beatScenarios = {
  "a beat on the last turn of a run waits for the next prompt, and a compaction restarts the count":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2 });
      const before = await promptEach(host, ["t0", "t1", "t2", "t3"]);
      await host.session.compact();
      const after = await promptEach(host, ["c1", "c2", "c3"]);
      assert.deepEqual(
        { before, after },
        { before: ["A", "A", "A", "A+hbA"], after: ["|A", "A", "A+hbA"] }
      );
    },

  "a session and its subagent in the same process both get their beats": async (
    open
  ) => {
    const parent = await open({ soul: "a", heartbeatMode: 2 });
    const { preparedExtensions } = parent.extensionsResult;

    const subagent = await open({
      soul: "a",
      heartbeatMode: 2,
      session: {
        additionalExtensionPaths: [],
        preloadedPreparedExtensions: preparedExtensions,
      },
    });

    const rounds = await inOrder(
      ["one", "two", "three", "four"],
      async (text) => ({
        parent: await parent.prompt(text),
        subagent: await subagent.prompt(text),
      })
    );

    assert.deepEqual(
      {
        parent: rounds.flatMap((round) => round.parent),
        subagent: rounds.flatMap((round) => round.subagent),
      },
      {
        parent: ["A", "A", "A", "A+hbA"],
        subagent: ["A", "A", "A", "A+hbA"],
      }
    );
  },

  "Esc during a tool on a beat turn starts no call, and the beat comes once":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2 });
      await host.prompt("one");
      await host.prompt("two");
      host.plan({
        tool: "bash",
        args: { command: "sleep 5", i: "Waiting for Esc" },
      });

      const stopped = await host.during(async () => {
        const toolStart = host.nextTool();
        const run = host.session.prompt("three");
        await toolStart;
        host.session.clearQueue({ forInterrupt: true });
        await host.session.abort({ reason: USER_INTERRUPT_LABEL });
        await run;
      });

      const next = await host.prompt("four");
      assert.deepEqual({ stopped, next }, { stopped: ["A"], next: ["A+hbA"] });
    },

  "a fork during a tool on a beat turn starts no call": forkDuringTool(
    1,
    undefined,
    "A+hbA"
  ),

  "a queued message that the user sends at once brings soul b or a beat, and no more calls":
    async (open) => {
      const plain = await sendAtOnceDuringTool(
        await open({ soul: "a", heartbeatMode: "off" })
      );

      const soulB = await sendAtOnceDuringTool(
        await open({ soul: "a" }),
        SOUL_B
      );

      const beat = await sendAtOnceDuringTool(
        await open({ soul: "a", heartbeatMode: 1 })
      );

      assert.deepEqual(
        { plain, soulB, beat },
        { plain: ["A", "A"], soulB: ["A", "A>B"], beat: ["A", "A+hbA"] }
      );
    },

  "/soul b drops the due beat of soul a, and the first beat of soul b is due 6 turns later":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 1 });
      await host.prompt("one");
      await host.prompt("two");
      await host.session.prompt("/soul soul-b --level 3");

      const calls = await promptEach(host, [
        "t0",
        "t1",
        "t2",
        "t3",
        "t4",
        "t5",
        "t6",
      ]);

      const next = await host.prompt("next");
      assert.deepEqual(
        { calls, next },
        { calls: calls.map(() => "A>B"), next: ["A>B+hbB"] }
      );
      assert.equal(calls.length, 7);
    },

  "a compaction between runs drops a due beat": async (open) => {
    const host = await open({ soul: "a", heartbeatMode: 1 });
    await host.prompt("one");
    await host.prompt("two");
    await host.session.compact();
    const compacted = await host.prompt("three");
    const next = await host.prompt("four");
    assert.deepEqual(
      { compacted, next },
      { compacted: ["|A"], next: ["A+hbA"] }
    );
  },

  "the final yield of a subagent on a beat turn starts no call": async (
    open
  ) => {
    const host = await open({
      soul: "a",
      heartbeatMode: 1,
      session: { requireYieldTool: true },
    });

    await host.prompt("one");
    host.plan({ tool: "yield", args: { data: "done" } });
    const last = await host.prompt("two");
    assert.deepEqual({ last }, { last: ["A"] });
  },

  "a beat after every turn comes with the call after each tool step": async (
    open
  ) => {
    const host = await open({ soul: "a", heartbeatMode: 1 });
    await host.prompt("one");
    host.plan(READ, READ, READ);
    const run = await host.prompt("two");
    assert.deepEqual(
      { run },
      { run: ["A", "A+hbA", "A+hbA+hbA", "A+hbA+hbA+hbA"] }
    );
  },

  "a beat on the turn of a failed tool comes after the next tool": async (
    open
  ) => {
    const host = await open({ soul: "a", heartbeatMode: 2 });
    await host.prompt("one");
    host.plan(
      READ,
      { ...READ, args: { path: "missing.txt", i: "Failing" } },
      READ
    );
    const run = await host.prompt("two");
    assert.deepEqual({ run }, { run: ["A", "A", "A", "A+hbA"] });
  },

  "beats keep their count through a run, and restart it at each compaction in it":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 3 });
      await host.prompt("one");
      host.plan(...LONG_RUN);
      await host.prompt("two");
      const [, ...run] = host.calls;
      assert.equal(run.length, LONG_RUN.length + 1);
      let turns = 0;

      const beatsAreDue = run.map(({ isCompacted }) => {
        const isDue = turns > 0 && turns % 3 === 0;
        turns = isCompacted ? 1 : turns + 1;

        return isDue;
      });

      const beatsCame = run.map((call) => {
        const messages = marks(call);

        return messages
          .slice(messages.lastIndexOf("assistant") + 1)
          .includes("+hbA");
      });

      assert.deepEqual(beatsCame, beatsAreDue);
      const firstCompaction = run.findIndex(({ isCompacted }) => isCompacted);
      assert.ok(firstCompaction > 0);
      assert.ok(beatsAreDue.lastIndexOf(true) > firstCompaction);
    },

  "an answer that breaks off in a tool call on a beat turn starts no call":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 1 });
      await host.prompt("one");
      host.plan({
        ...READ,
        stopReason: "error",
        errorMessage: "invalid_request: broken answer",
      });
      const broken = await host.prompt("two");
      const next = await host.prompt("three");
      assert.deepEqual({ broken, next }, { broken: ["A"], next: ["A+hbA"] });
    },

  "/compact right after a resume starts no call, and the beats count from it":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2, inFile: true });
      await promptEach(host, ["one", "two", "three"]);
      const { sessionFile } = host.session;
      assert.ok(sessionFile !== undefined);
      assert.notEqual(sessionFile, "");
      await host.session.newSession();
      await host.prompt("four");
      await host.session.switchSession(sessionFile, { keepModel: true });

      const compaction = await host.during(async () => {
        await host.session.compact();
      });

      const after = await promptEach(host, ["r1", "r2", "r3"]);
      assert.deepEqual(
        { compaction, after },
        { compaction: [], after: ["|A", "A", "A+hbA"] }
      );
    },

  "/soul-heartbeat between runs starts no call, and comes with the next prompt":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");

      const command = await host.during(async () => {
        await host.session.prompt("/soul-heartbeat");
      });

      const next = await host.prompt("two");
      assert.deepEqual({ command, next }, { command: [], next: ["A+hbA"] });
    },

  "a beat adds no call to a run with compaction off": sameCallsWithBeats(
    [READ, READ],
    ["A", "A+hbA", "A+hbA+hbA"],
    { "compaction.enabled": false }
  ),

  "a beat adds no call after an answer that is cut off once":
    sameCallsWithBeats([CUT_OFF], ["A", "A"]),

  "a beat adds no call after an answer that is cut off four times":
    sameCallsWithBeats(
      [CUT_OFF, CUT_OFF, CUT_OFF, CUT_OFF],
      ["A", "A", "A", "A"]
    ),

  "a beat adds no call after a rejected request": sameCallsWithBeats(
    [
      {
        ...READ,
        stopReason: "error",
        errorMessage: "400 invalid_request_error: bad",
      },
    ],
    ["A"]
  ),

  "a beat adds no call after a network error": sameCallsWithBeats(
    [NETWORK_ERROR],
    ["A"]
  ),

  "a beat adds no call after a network error without retries":
    sameCallsWithBeats([NETWORK_ERROR], ["A"], { "retry.enabled": false }),
} satisfies Record<string, Scenario>;
