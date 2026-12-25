import assert from "node:assert/strict";
import fs from "node:fs";

import { inOrder } from "../../src/in-order.test-utils";
import {
  SOUL_BLOCK_A,
  SOUL_BLOCK_B,
  gatedTool,
  marks,
  saveSoul,
  writeSoul,
} from "./session.test-utils";
import type { Scenario } from "./session.test-utils";
import {
  LONG_RUN,
  READ,
  SOUL_A,
  SOUL_B,
  assertBlocks,
  commandsDuringTool,
  fillContext,
  forkDuringTool,
  sendAtOnceDuringTool,
  wake,
} from "./steps.test-utils";

/** The scenarios about the soul block and the soul messages. */
export const soulScenarios = {
  "the soul is one more block after OMP's own blocks, and /soul adds one message":
    async (open) => {
      const plain = await open();
      const host = await open({ soul: "a" });
      const none = await plain.prompt("one");
      const first = await host.prompt("one");
      await host.session.prompt(SOUL_B);
      const changed = await host.prompt("two");
      await host.session.prompt(SOUL_B);
      const again = await host.prompt("three");
      assert.deepEqual(
        { none, first, changed, again },
        { none: ["-"], first: ["A"], changed: ["A>B"], again: ["A>B"] }
      );
      const [{ systemPrompt }] = plain.calls;
      assertBlocks(host, systemPrompt, [SOUL_BLOCK_A]);
      assert.deepEqual(host.calls.map(marks), [
        ["user"],
        ["user", "assistant", "user", ">B"],
        ["user", "assistant", "user", ">B", "assistant", "user"],
      ]);
      const [one, two, three] = host.calls.map(({ messages }) => messages);
      assert.deepEqual(two.slice(0, one.length), one);
      assert.deepEqual(three.slice(0, two.length), two);
    },

  "a rewind to before the soul message sends it again": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt(SOUL_B);
    const changed = await host.prompt("two");

    const firstPrompt = host.session.sessionManager
      .getBranch()
      .find(
        (entry) => entry.type === "message" && entry.message.role === "user"
      );

    assert.ok(firstPrompt);
    await host.session.navigateTree(firstPrompt.id);
    const rewound = await host.prompt("three");
    assert.deepEqual(
      { changed, rewound },
      { changed: ["A>B"], rewound: ["A>B"] }
    );
    assert.deepEqual(marks(host.calls[2]), ["user", ">B"]);
  },

  "a rewind to the tool step before the soul message sends it again": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const changed = await commandsDuringTool(host, SOUL_B);

    const toolStep = host.session.sessionManager
      .getBranch()
      .find(
        (entry) =>
          entry.type === "message" && entry.message.role === "toolResult"
      );

    assert.ok(toolStep);
    await host.session.navigateTree(toolStep.id);
    const rewound = await host.prompt("three");
    assert.deepEqual(
      { changed, rewound },
      { changed: ["A", "A>B", "A>B", "A>B"], rewound: ["A>B"] }
    );
  },

  "a resumed session sends the saved soul when the history ends with another one":
    async (open) => {
      const first = await open({ soul: "a" });
      await first.prompt("one");
      await first.session.prompt(SOUL_B);
      await first.prompt("two");
      const { sessionManager } = first.session;

      const resumedWithA = await open({
        soul: "a",
        session: { sessionManager },
      });

      const a = await resumedWithA.prompt("three");

      const resumedWithB = await open({
        soul: "b",
        session: { sessionManager },
      });

      const b = await resumedWithB.prompt("four");
      assert.deepEqual({ a, b }, { a: ["A>B>A"], b: ["B>B>A>B"] });
    },

  "/soul a after a message of soul b sends soul a, although it is in the head":
    async (open) => {
      const host = await open({ soul: "a", keepRecentTokens: 100_000 });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      const b = await host.prompt("two");
      await assert.rejects(host.session.compact(), /Nothing to compact/u);
      await host.session.prompt(SOUL_A);
      const a = await host.prompt("three");
      assert.deepEqual({ b, a }, { b: ["A>B"], a: ["A>B>A"] });
    },

  "the first soul of a session comes as a message, and OMP's own blocks stay":
    async (open) => {
      const host = await open();
      const none = await host.prompt("one");
      await host.session.prompt(SOUL_A);
      const first = await host.prompt("two");
      assert.deepEqual({ none, first }, { none: ["-"], first: ["->A"] });
      const [{ systemPrompt }] = host.calls;
      assertBlocks(host, systemPrompt, []);
    },

  "/clear puts the soul of the session into the head": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt(SOUL_B);
    const changed = await host.prompt("two");
    await host.session.resetSessionContext();
    const cleared = await host.prompt("three");
    assert.deepEqual(
      { changed, cleared },
      { changed: ["A>B"], cleared: ["B"] }
    );
    assert.equal(host.calls.at(-1)?.systemPrompt.at(-1), SOUL_BLOCK_B);
  },

  "a new session starts with the saved soul, and not with the soul of the last one":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      await host.prompt("two");
      saveSoul("a");
      await host.session.newSession();
      const next = await host.prompt("three");
      assert.deepEqual({ next }, { next: ["A"] });
    },

  "a new session takes no project soul in place of a saved soul that is gone":
    async (open) => {
      const origin = writeSoul("home", "soul-c", "C");
      const host = await open();
      await host.session.prompt("/soul soul-c --level 3");
      const chosen = await host.prompt("one");
      fs.rmSync(origin, { recursive: true });
      writeSoul("project", "soul-c", "D");
      await host.session.newSession();
      const next = await host.prompt("two");
      await host.session.prompt("/soul soul-c --level 3");
      const again = await host.prompt("three");
      assert.deepEqual(
        { chosen, next, again },
        { chosen: ["C"], next: ["-"], again: ["->D"] }
      );
    },

  "a fork keeps the head and the soul message": async (open) => {
    const host = await open({ soul: "a", inFile: true });
    await host.prompt("one");
    await host.session.prompt(SOUL_B);
    await host.prompt("two");
    assert.equal(await host.session.fork(), true);
    const forked = await host.prompt("three");
    assert.deepEqual({ forked }, { forked: ["A>B"] });
  },

  "a fork during a tool after /soul b starts no call": forkDuringTool(
    "off",
    SOUL_B,
    "A>B"
  ),

  "after a context overflow, the repeated call has the soul message again":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      host.plan(
        ...fillContext({
          failure: "prompt is too long: 250000 tokens > 200000 maximum",
        })
      );
      await host.prompt("two");
      await host.prompt("three");
      const overflow = await host.prompt("four");
      assert.deepEqual({ overflow }, { overflow: ["A>B", "|A>B"] });
    },

  "/soul b and /soul a during a tool send nothing": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const run = await commandsDuringTool(host, SOUL_B, SOUL_A);
    assert.deepEqual({ run }, { run: ["A", "A", "A", "A"] });
  },

  "/soul b twice during a tool sends one message after it": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const run = await commandsDuringTool(host, SOUL_B, SOUL_B);
    assert.deepEqual({ run }, { run: ["A", "A>B", "A>B", "A>B"] });
  },

  "/soul b and a message of the user during a tool send soul b once": async (
    open
  ) => {
    const [immediate, wait] = await inOrder(
      ["immediate", "wait"] as const,
      async (interruptMode) => {
        const host = await open({ soul: "a", settings: { interruptMode } });
        await host.prompt("one");
        const gate = gatedTool();
        host.plan(gate.step, READ);

        return await host.during(async () => {
          const toolStart = host.nextTool();
          const running = host.session.prompt("two");
          await toolStart;
          await host.session.prompt(SOUL_B);
          await host.session.prompt("three", { streamingBehavior: "steer" });

          if (interruptMode === "wait") {
            gate.open();
          }

          await running;
        });
      }
    );

    assert.deepEqual(
      { immediate, wait },
      { immediate: ["A", "A>B", "A>B"], wait: ["A", "A>B", "A>B"] }
    );
  },

  "a run that OMP starts itself after /clear, still with the old block, gets the change":
    async (open) => {
      const host = await open({ soul: "a" });
      await sendAtOnceDuringTool(host);
      await host.session.prompt("/soul --clear");
      await host.session.resetSessionContext();
      host.plan(READ, READ);
      const woken = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, next },
        { woken: ["A", "A>clear", "A>clear"], next: ["A>clear"] }
      );
    },

  "a run that OMP starts itself after /resume gets the soul after its first tool":
    async (open) => {
      const host = await open({ soul: "a", inFile: true });
      await host.prompt("one");
      const { sessionFile } = host.session;
      assert.ok(sessionFile !== undefined);
      assert.notEqual(sessionFile, "");
      await host.session.newSession();
      await host.prompt("two");
      await host.session.switchSession(sessionFile, { keepModel: true });
      host.plan(READ, READ);
      const woken = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, next },
        { woken: ["-", "->A", "->A"], next: ["->A"] }
      );
    },

  "/soul and a message of the user during each tool of a long run send each soul once":
    async (open) => {
      const host = await open({
        soul: "a",
        settings: { interruptMode: "wait" },
      });

      await host.prompt("one");
      const gates = LONG_RUN.map(() => gatedTool());
      host.plan(
        ...LONG_RUN.map((step, index) => ({ ...step, ...gates[index].step }))
      );

      const run = await host.during(async () => {
        let toolStart = host.nextTool();
        const running = host.session.prompt("two");

        await inOrder(gates.entries(), async ([index, gate]) => {
          await toolStart;
          toolStart = host.nextTool();
          await host.session.prompt(index % 2 === 0 ? SOUL_B : SOUL_A);
          await host.session.prompt(`also ${index}`, {
            streamingBehavior: "steer",
          });
          gate.open();
        });

        await running;
      });

      assert.deepEqual(
        run.filter((call) => /(?<mark>>[AB])\k<mark>/u.test(call)),
        []
      );
      assert.ok(run.some((call) => call.startsWith("|")));
      const lastSouls = run.map((call) => call.at(-1));

      const changes = lastSouls.filter(
        (soul, index) => soul !== lastSouls[index - 1]
      );

      assert.equal(changes.join(""), `A${"BA".repeat(LONG_RUN.length / 2)}`);
    },

  "/soul b during an answer that breaks off waits for the next prompt": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    host.plan({
      ...READ,
      stopReason: "error",
      errorMessage: "invalid_request: broken answer",
      meanwhile: async () => {
        await host.session.prompt(SOUL_B);
      },
    });
    const broken = await host.prompt("two");
    const next = await host.prompt("three");
    assert.deepEqual({ broken, next }, { broken: ["A"], next: ["A>B"] });
  },

  "the plugin has no handler that turns off the early start of subagents":
    async (open) => {
      const { session } = await open({ soul: "a" });

      const handled = [
        "tool_call",
        "tool_result",
        "tool_approval_requested",
        "tool_approval_resolved",
      ].filter((event) => session.extensionRunner?.hasHandlers(event) === true);

      assert.deepEqual(handled, []);
      assert.equal(session.extensionRunner?.hasHandlers("turn_end"), true);
    },
} satisfies Record<string, Scenario>;
