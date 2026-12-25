import assert from "node:assert/strict";

import { SOUL_BLOCK_A, shortForm } from "./session.test-utils";
import type { Scenario } from "./session.test-utils";
import {
  LONG_RUN,
  READ,
  SOUL_B,
  afterCompaction,
  fillContext,
  assertBlocks,
  promptEach,
  wake,
} from "./steps.test-utils";

/** The scenarios about what a compaction leaves over of the soul, without heartbeats. */
export const compactionScenarios = {
  "a run that OMP starts itself after a compaction gets the soul after its first tool":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.prompt("two");
      const woken = await wake(host);
      await host.session.compact();
      host.plan(READ, READ);
      const compacted = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, compacted, next },
        { woken: ["A"], compacted: ["|-", "->A", "->A"], next: ["->A"] }
      );
    },

  "/soul --clear adds one message, and a compaction between runs empties the head":
    async (open) => {
      const plain = await open();
      await plain.prompt("one");
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul --clear");
      const cleared = await host.prompt("two");
      const later = await host.prompt("three");
      await host.session.compact();
      const compacted = await host.prompt("four");
      assert.deepEqual(
        { cleared, later, compacted },
        { cleared: ["A>clear"], later: ["A>clear"], compacted: ["|-"] }
      );
      const [{ systemPrompt }] = plain.calls;
      assert.deepEqual(host.calls.at(-1)?.systemPrompt, systemPrompt);
    },

  "a compaction during a run keeps the head and sends the soul message again":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      host.plan(...LONG_RUN);
      await host.prompt("two");
      const [{ systemPrompt }, ...run] = host.calls;
      assertBlocks(host, systemPrompt.slice(0, -1), [SOUL_BLOCK_A]);
      assert.equal(run.length, LONG_RUN.length + 1);
      const firstCompaction = run.findIndex(({ isCompacted }) => isCompacted);
      const hasB = run.map((call) => shortForm(call).endsWith(">B"));
      assert.ok(firstCompaction > 0);
      assert.ok(hasB.lastIndexOf(true) > firstCompaction);
      assert.ok(
        run.every(({ isCompacted }, index) => isCompacted || hasB[index])
      );
    },

  "a compaction that drops the message of soul b takes soul b into the head":
    afterCompaction(50, "b", "|B"),

  "a compaction that drops the message of soul b takes a later soul a into the head":
    afterCompaction(50, "a", "|A"),

  "a compaction that keeps the message of soul b does not send it again":
    afterCompaction(400, "b", "|B>B"),

  "a compaction that keeps the message of soul b sends a later soul a":
    afterCompaction(400, "a", "|A>B>A"),

  "a compaction that keeps long messages does not send soul b again":
    afterCompaction(1500, "b", "|B>B"),

  "a compaction that keeps long messages sends a later soul a": afterCompaction(
    1500,
    "a",
    "|A>B>A"
  ),

  "a compaction before the first answer sends the soul message again, but only once":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      host.plan({ input: 20_000, words: 6000 }, { input: 58_000 });
      const before = await promptEach(host, ["two", "three", "four"]);
      const compacted = await host.prompt("five");
      const next = await host.prompt("six");
      assert.deepEqual(
        { before, compacted, next },
        { before: ["A>B", "A>B", "A>B"], compacted: ["|A>B"], next: ["A>B"] }
      );
    },

  "/soul b right before a prompt that compacts first sends one message": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    host.plan({ input: 20_000, words: 6000 }, { input: 58_000 });
    await promptEach(host, ["two", "three", "four"]);
    await host.session.prompt(SOUL_B);
    const compacted = await host.prompt("five");
    const next = await host.prompt("six");
    assert.deepEqual(
      { compacted, next },
      { compacted: ["|A>B"], next: ["A>B"] }
    );
  },

  "a compaction after the last turn starts no call, and takes soul b into the head":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt(SOUL_B);
      host.plan(...fillContext({ input: 58_000 }));
      await host.prompt("two");
      await host.prompt("three");
      const last = await host.prompt("four");
      const next = await host.prompt("five");
      assert.deepEqual({ last, next }, { last: ["A>B"], next: ["|B"] });
    },

  "a failed prompt and then /compact start no call": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt(SOUL_B);
    host.plan({ failure: "invalid_request: no answer" });
    const failed = await host.prompt("two");

    const compaction = await host.during(async () => {
      await host.session.compact();
    });

    const next = await host.prompt("three");
    assert.deepEqual(
      { failed, compaction, next },
      { failed: ["A>B"], compaction: [], next: ["|B>B"] }
    );
  },
} satisfies Record<string, Scenario>;
