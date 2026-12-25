import { setImmediate as nextTick } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { inOrder } from "./in-order.test-utils";

describe(inOrder, () => {
  it("starts a step only after the one before has ended", async () => {
    const events: string[] = [];

    const results = await inOrder([1, 2], async (item) => {
      events.push(`start ${item}`);
      await nextTick();
      events.push(`end ${item}`);

      return item * 2;
    });

    expect(results).toStrictEqual([2, 4]);

    expect(events).toStrictEqual(["start 1", "end 1", "start 2", "end 2"]);
  });

  it("stops at the first failure and rejects with it", async () => {
    const started: number[] = [];

    const run = inOrder([1, 2], async (item) => {
      started.push(item);
      await nextTick();
      throw new Error(`step ${item}`);
    });

    await expect(run).rejects.toThrow("step 1");

    expect(started).toStrictEqual([1]);
  });
});
