# External Reference: Effect-TS Try-Catch Escape Patterns

## Summary

Effect-TS provides a complete error management system that eliminates try-catch entirely — even at async boundaries like Pi's `registerTool`/`registerCommand` callbacks. The key insight: instead of wrapping `runtime.runPromise()` in try-catch, **move all error handling inside the Effect** (using `catchTag`, `catchAll`, `catchAllCause`, or `Exit`/`Either` normalization), then call `runPromise` on an effect whose error channel is `never` — guaranteeing the Promise never rejects.

## 1. The Boundary Problem: Effect → Promise → Framework

`Effect.runPromise(effect: Effect<A, E, R>)` → `Promise<A>` — **rejects** on any error/defect in the `Cause`. This forces callers (Pi handlers, etc.) to catch that rejection.

**Fix**: handle ALL errors _inside_ Effect before calling `runPromise`, producing `Effect<A, never, R>` whose Promise **never rejects**.

Sources:

- [Running Effects (effect.website)](https://effect.website/docs/getting-started/running-effects/)
- [ManagedRuntime docs (mintlify.wiki)](https://mintlify.wiki/Effect-TS/effect-smol/advanced/managed-runtime)

## 2. `runPromiseExit` — The Never-Reject Escape Hatch

```typescript
const exit: Exit<A, E> = await Effect.runPromiseExit(effect);
Exit.match(exit, {
  onSuccess: (value) => handleSuccess(value),
  onFailure: (cause) => handleFailure(cause),
});
```

Sources:

- [runPromiseExit (effect.website)](https://effect.website/docs/getting-started/running-effects/#runpromiseexit)
- [Exit.match (effect-ts.github.io)](https://effect-ts.github.io/effect/effect/Exit.ts.html)

## 3. Adding Error Handling Inside Effect (Before runPromise)

**BEFORE:**

```typescript
async function handler(input: Input): Promise<Output> {
  try {
    return await runtime.runPromise(myEffect(input));
  } catch (error) {
    if (error.message?.includes("not found")) return handleNotFound();
    throw error;
  }
}
```

**AFTER:**

```typescript
async function handler(input: Input): Promise<Output> {
  return await runtime.runPromise(
    myEffect(input).pipe(
      Effect.catchTag("NotFound", (e) => Effect.succeed(handleNotFound(e))),
      Effect.catchAll((error) => Effect.succeed(handleUnknownError(error))),
    ),
  );
  // No try-catch needed — Promise always resolves
}
```

Sources:

- [catchTag (effect.website)](https://effect.website/docs/guides/error-management/expected-errors/#catchtag)
- [catchAll (effect.website)](https://effect.website/docs/guides/error-management/expected-errors/#catchall)
- [catchAllCause (effect.website)](https://effect.website/docs/guides/error-management/unexpected-errors/#catchalldefect)

## 4. Tagged Errors Replace String-Based Inspection

```typescript
class NotFoundError extends Data.TaggedError("NotFoundError")<{
  readonly resourceId: string;
}> {}

// BAD: string inspection
String(error).includes("not found");

// GOOD: catchTag
Effect.catchTag("NotFoundError", (e) => Effect.succeed(handleNotFound(e.resourceId)));
```

Source: [Data.TaggedError patterns (mintlify.wiki)](https://mintlify.wiki/Effect-TS/effect/guides/error-handling-patterns#pattern-1-tagged-errors)

## 5. `Effect.exit` and `Effect.either` — Encapsulate Errors Before the Boundary

```typescript
const handled = myEffect.pipe(Effect.exit); // error channel is now never
const exit = await runtime.runPromise(handled); // never rejects
Exit.match(exit, {
  onSuccess: (value) => {
    /* handle success */
  },
  onFailure: (cause) => {
    if (Cause.isFailType(cause)) {
      // Expected error
    }
  },
});
```

Sources:

- [Effect.exit (effect.website)](https://effect.website/docs/guides/error-management/unexpected-errors/#exit)
- [Cause (effect.website)](https://effect.website/docs/data-types/cause/)

## 6. `catchAllCause` — Normalizing ALL Outcomes at the Boundary

```typescript
const normalized: Effect<Result<A>, never, R> = myEffect.pipe(
  Effect.map((value): Result<A> => ({ _tag: "success", value })),
  Effect.catchAllCause((cause) => {
    if (Cause.isFailType(cause)) {
      return Effect.succeed({ _tag: "error", message: `Error: ${cause.error}` });
    }
    return Effect.succeed({ _tag: "error", message: `Unexpected failure` });
  }),
);
```

## 7. `Effect.tryPromise` / `Effect.try` — Wrapping Throwing Code Inside Effect

```typescript
const program = Effect.gen(function* () {
  const data = yield* Effect.tryPromise({
    try: () => fetchExternalApi(input),
    catch: (unknown) => new ApiError({ cause: unknown }),
  });
  return yield* processInEffect(data);
}).pipe(Effect.catchTag("ApiError", (e) => Effect.succeed(handleApiError(e))));
```

## 8. v3 → v4 Error Handling Migration

| v3                      | v4                   |
| ----------------------- | -------------------- |
| `Effect.catchAll`       | `Effect.catch`       |
| `Effect.catchAllCause`  | `Effect.catchCause`  |
| `Effect.catchAllDefect` | `Effect.catchDefect` |
| `Effect.catchTag`       | **unchanged**        |
| `Effect.catchTags`      | **unchanged**        |

**Codebase uses Effect v3.21.2** — use v3 names.

## 9. AbortSignal Propagation

`ManagedRuntime.runPromise(effect, { signal })` accepts `AbortSignal` — forward Pi's signal to Effect fibers for proper cancellation.

## 10. Key Insight

`Effect.catchAllCause` is the **outermost safety net** — it catches everything (expected errors, defects, interruptions). The handler pipeline:

```
effectThatMayFail.pipe(
  Effect.catchTag("SoulNotFoundError", ...)   // 1. specific expected error
  Effect.catchTag("ManifestParseError", ...)   // 2. another expected error
  Effect.catchTag("FileSystemError", ...)      // 3. another expected error
  Effect.catchAllCause(...)                    // 4. everything else (defects, interrupts)
)
// Result: Effect<ToolResponse, never, R>
// runPromise will NEVER reject
```
