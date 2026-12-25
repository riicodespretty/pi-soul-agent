import { Effect } from "effect";

/** Runs `step` for each item, one after the other, and returns the results in order. */
export const inOrder = async <Item, Result>(
  items: Iterable<Item>,
  step: (item: Item) => Promise<Result>
) =>
  await Effect.runPromise(
    Effect.all(
      Array.from(items, (item) => Effect.promise(async () => await step(item)))
    )
  );
