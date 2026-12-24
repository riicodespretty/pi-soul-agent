# Research: Replacing `Effect.catchAll(() => Effect.succeed(null))` in Effect-TS Tests

## Summary

The `Effect.catchAll(() => Effect.succeed(null))` pattern actively **swallows errors**, making tests pass even when the underlying operation silently fails. In a vitest + `@effect/vitest` test suite expecting success, the recommended approach is simply to `yield* operation` directly — `it.effect` already provides full error visibility through `Cause.prettyErrors` and cleanly fails the test. The `catchAll(null)` wrapper is counterproductive for success-path tests and should be removed in favor of direct yield, `Effect.exit` for explicit dual-path assertions, or `Effect.result` for full Cause introspection.

## Findings

### 1. How `it.effect` handles Effect failures — full error visibility already built in

The `@effect/vitest` runtime (at `packages/vitest/src/internal/internal.ts`) internally uses `Effect.exit(effect)` to capture the result as an `Exit`, then calls `Cause.prettyErrors(exit.cause)` to extract formatted error objects. If the effect fails, the first pretty error is **thrown as a plain JavaScript Error**, which Vitest catches and displays with full stack traces and diff views. Additional errors (fibers, parallel failures) are logged via `Effect.logError`. The implementation was specifically improved in [PR #2747](https://github.com/Effect-TS/effect/pull/2747) ("Improve Cause Rendering in Vitest") and [PR #3246](https://github.com/Effect-TS/effect/pull/3246) ("render nested causes in Cause.pretty") to ensure rich, readable error output. [Source](https://github.com/Effect-TS/effect/blob/82996bce/packages/vitest/src/internal/internal.ts#L17-L37)

### 2. `Effect.catchAll(() => Effect.succeed(null))` is actively harmful for success tests

This pattern:

- Silently converts any error into `null`
- The succeeding `expect(result).not.toBeNull()` passes even when the operation failed
- The error is completely hidden from test output — no stack trace, no error message, no `Cause` rendering
- TypeScript narrowing after `null` is poor (the result type becomes `Something | null`)
- This pattern contradicts every official Effect testing example ([README](https://github.com/Effect-TS/effect/blob/main/packages/vitest/README.md), [Testing Strategies](https://mintlify.wiki/Effect-TS/effect/guides/best-practices/testing-strategies))

### 3. Approach evaluation: direct `yield*` (recommended for success-path tests)

```ts
it.effect("description", () =>
  Effect.gen(function* () {
    const result = yield* operation; // error propagates naturally
    expect(result).not.toBeNull();
    // ... more asserts
  }).pipe(Effect.provide(Layer1), Effect.provide(Layer2)),
);
```

- **Error visibility**: ⭐⭐⭐⭐⭐ — Full `Cause.pretty` rendering with stack traces, error messages, and Vitest diff output. The first error is thrown directly and Vitest formats it with its standard error display.
- **Boilerplate cost**: Minimal — just remove the `catchAll` wrapper.
- **TypeScript support**: Full natural narrowing. The result retains its original non-nullable type.
- **Official consistency**: ✅ The `@effect/vitest` README's "Testing Successful Operations" example uses exactly this pattern. The [Testing Strategies page](https://mintlify.wiki/Effect-TS/effect/guides/best-practices/testing-strategies) also uses direct `yield*` throughout.
- **Suitability**: Perfect for "expect success" tests. Not suitable for "expect failure" tests.

### 4. Approach evaluation: `Effect.exit` — official recommendation for dual-path tests

```ts
it.effect("description", () =>
  Effect.gen(function* () {
    const result = yield* Effect.exit(operation);
    expect(result).toStrictEqual(Exit.succeed(expectedValue));
  }).pipe(Effect.provide(Layer1), Effect.provide(Layer2)),
);
```

- **Error visibility**: ⭐⭐⭐⭐ — When the failure path is asserted, `Exit` gives access to the full `Cause` via `exit.cause`. Errors surfaced through thrown assertions still get Vitest formatting.
- **Boilerplate cost**: Low — wrapping in `Effect.exit` and matching on `Exit`.
- **TypeScript support**: Good — `Exit` is a discriminated union (`Success | Failure`). `Exit.isSuccess(exit)` narrows. The `assertSuccess`/`assertFailure` helpers in `@effect/vitest/utils` provide assertion-level narrowing.
- **Official consistency**: ✅ This is the **official pattern** shown in the `@effect/vitest` README for "Testing Successes and Failures as Exit". Also used in the [Testing Strategies guide](https://mintlify.wiki/Effect-TS/effect/guides/best-practices/testing-strategies) for error-path testing.
- **Suitability**: Good for both success and error tests, especially when you want to explicitly assert the success value via `Exit.succeed(...)`.

### 5. Approach evaluation: `Effect.either` — lightweight dual-path

```ts
const result = yield * Effect.either(operation);
expect(result._tag).toBe("Right");
if (result._tag === "Right") {
  expect(result.right.name).toBeDefined();
}
```

- **Error visibility**: ⭐⭐⭐ — Either captures the error value but **not** the full `Cause`. Defects and interruptions are lost. When the test fails, the assertion on `_tag` gives a "expected Right but got Left" message.
- **Boilerplate cost**: Medium — need to check `_tag` or use `Either.isRight`, then narrow with `if` or `match`.
- **TypeScript support**: ⭐⭐⭐⭐ — `Either` is a simple discriminated union. `Either.isRight` is a type guard. Exhaustive matching works with `Either.match`.
- **Official consistency**: The [Either documentation](https://effect.website/docs/data-types/either/) explicitly states "Either is primarily used as a simple discriminated union and is **not recommended as the main result type for operations requiring detailed error information**" — that role belongs to `Exit`.
- **Suitability**: Works for both success and error tests, but loses Cause detail. Not the idiomatic choice for Effect testing.

### 6. Approach evaluation: `Effect.result` + `Exit.match` — full Cause introspection

```ts
const result = yield * Effect.result(operation);
Exit.match(result, {
  onSuccess: (value) => {
    expect(value.name).toBeDefined();
  },
  onFailure: (cause) => {
    expect.unreachable();
  },
});
```

- **Error visibility**: ⭐⭐⭐⭐⭐ — The full `Cause` is preserved, including failures, defects, and interruptions. `Cause.pretty(cause)` renders everything.
- **Boilerplate cost**: Medium-high — `Exit.match` requires both handlers. The `onFailure` branch must be provided even for success-only tests.
- **TypeScript support**: ⭐⭐⭐⭐ — `Exit.match` handles both branches. `Exit.isSuccess` narrows. The `Cause` type provides rich introspection (`Cause.failureOption`, `Cause.prettyErrors`, etc.).
- **Official consistency**: ✅ The `Exit` documentation positions it as the preferred result type for capturing comprehensive failure details. The `@effect/vitest` README uses `Effect.exit` (same underlying concept) as the official pattern.
- **Suitability**: Best when you need to assert on failure details (error tags, defects) or handle interruption. Overkill for simple success-path tests.

### 7. Approach evaluation: `Effect.flip` — error-path only

```ts
const result = yield * Effect.flip(operation); // expects failure
expect(result._tag).toBe("SoulLoadError");
```

- **Error visibility**: ⭐⭐⭐ — Flips failure to success channel. The error value is directly accessible. Defects and interruptions still surface as failures.
- **Boilerplate cost**: Low for error-path tests.
- **TypeScript support**: Good — `flip` swaps the type parameters: `Effect<A, E, R>` → `Effect<E, A, R>`. The error type becomes the success type.
- **Official consistency**: Not shown in `@effect/vitest` README. Less commonly used. The official error-testing pattern uses `Effect.exit`.
- **Suitability**: Only for "expect failure" tests. Not applicable to success-path tests.

### 8. `.pipe(Effect.provide(...))` does NOT swallow errors

The `.pipe(Effect.provide(Layer1), Effect.provide(Layer2))` chain simply provides dependencies (services, config) to the effect's `R` (required context) type parameter. It does **not** intercept or swallow errors. The error propagation path is:

```
gen block fails → error passes through Effect.provide → it.effect captures Exit → Cause.prettyErrors → thrown as Error → Vitest displays it
```

`Effect.provide` only satisfies the `R` constraint and has no error-handling semantics. [Source](https://effect.website/docs/guides/context-management/layers/)

### 9. The `it.effect.fails` modifier for expected-to-fail tests

For tests that are **known to fail** (e.g., a test you plan to fix later), `it.effect.fails` marks the test so that Vitest expects it to fail. This is shown in the `@effect/vitest` README:

```ts
it.effect.fails("known failing test", ({ expect }) =>
  Effect.gen(function* () {
    const result = yield* Effect.exit(divide(4, 0));
    expect(result).toStrictEqual(0); // Wrong assertion, but test passes because .fails expects failure
  }),
);
```

This is a superior alternative to `catchAll(null)` for temporarily accepting that a test doesn't pass — it doesn't silently swallow errors and the failure is visible in test reports. [Source](https://github.com/Effect-TS/effect/blob/main/packages/vitest/README.md)

### 10. Summary comparison table

| Approach | Error Visibility | Boilerplate | TypeScript | Best For |
| ---------------------------------- | ---------------------------------- | ----------- | --------------------------------- | ------------------------------------- | ------------------------------- |
| **Direct `yield*`** (no catchAll) | ⭐⭐⭐⭐⭐ Full Cause | Minimal | ⭐⭐⭐⭐⭐ Natural | Success-only tests ✅ **RECOMMENDED** |
| **`Effect.exit`** | ⭐⭐⭐⭐⭐ Full Cause via Exit | Low | ⭐⭐⭐⭐ Exit discriminated union | Dual-path / explicit assertions |
| **`Effect.either`** | ⭐⭐⭐ Error value only, no Cause | Medium | ⭐⭐⭐⭐ Either is simple DU | Lightweight dual-path (loses defects) |
| **`Effect.result` + `Exit.match`** | ⭐⭐⭐⭐⭐ Full Cause | Medium-High | ⭐⭐⭐⭐ Match exhaustive | Full introspection needed |
| **`Effect.flip`** | ⭐⭐⭐ Error value only | Low | ⭐⭐⭐ Swapped type params | Error-path only (not success) |
| **`it.effect.fails`** | ⭐⭐⭐⭐ Failure visible in report | Low | ⭐⭐⭐⭐ Standard | Expected-to-fail tests |
| **`catchAll(null)`** ❌ | ⭐ None (swallowed) | Low | ⭐ Poor (T | null) | **Don't use for success tests** |

## Sources

### Kept sources

- **[@effect/vitest internal.ts (runPromise implementation)](https://github.com/Effect-TS/effect/blob/82996bce/packages/vitest/src/internal/internal.ts)** — Core of the analysis: shows exactly how `it.effect` captures errors via `Effect.exit`, calls `Cause.prettyErrors`, and throws them as vanilla Errors for Vitest to display.
- **[@effect/vitest README](https://github.com/Effect-TS/effect/blob/main/packages/vitest/README.md)** — Official documentation showing `it.effect`, `Effect.exit` patterns, and `it.effect.fails`. Direct source for recommended patterns.
- **[Testing Strategies (Effect docs)](https://mintlify.wiki/Effect-TS/effect/guides/best-practices/testing-strategies)** — Official best practices: uses direct `yield*` for success tests, `Effect.exit` for error testing. Explicitly states to never use `Effect.runSync` or `Effect.runPromise` inside tests.
- **[PR #2747: Improve Cause Rendering (Vitest)](https://github.com/Effect-TS/effect/pull/2747)** — Commit history shows the team specifically improved how Effect errors render in Vitest output.
- **[PR #3246: render nested causes in Cause.pretty](https://github.com/Effect-TS/effect/pull/3246)** — Further improved `Cause.pretty` to render nested causes recursively.
- **[Issue #5109: Vitest API missing expected/actual fields with Effect](https://github.com/vitest-dev/vitest/issues/5109)** — Known limitation: `expected`/`actual` fields are undefined in API responses for assertion errors inside Effect, but visual output is correct.
- **[Cause documentation](https://effect.website/docs/data-types/cause/)** — Explains that Effect preserves all failure-related information in the `Cause` type (errors, defects, interruptions).
- **[Either documentation](https://effect.website/docs/data-types/either/)** — States "Either is primarily used as a simple discriminated union and is not recommended as the main result type for operations requiring detailed error information."
- **[Exit documentation](https://effect.website/docs/data-types/exit/)** — Positions Exit as the preferred result type for capturing comprehensive failure details.

### Dropped sources

- **Various blog posts / tutorial sites** — Secondary sources that don't add value beyond the primary Effect documentation and source code already consulted.
- **Generic error-handling pattern guides** — Cover `catchAll` for recovery (its legitimate use), not relevant to the test-specific question.
- **Fred Collman's Effect.catchAll course** — Explains catchAll basics but doesn't address the test anti-pattern question.

## Gaps

- **No official anti-pattern mention**: The Effect team does not explicitly document "don't use `catchAll(null)` in tests" as an anti-pattern. The recommendation is inferred from the absence of this pattern in all official examples and the existence of `it.effect`'s built-in error handling.
- **`it.effect` test output format specifics**: The exact Vitest output formatting (whether `expected`/`actual` diff rendering works fully for Cause-derived errors) has a known issue (#5109) where the Vitest API returns `undefined` for `expected`/`actual` fields in structured assertion errors inside Effect. The visual terminal output is correct, but programmatic API consumers (IDE integrations, reporters) may see partial data. This is a Vitest-side limitation, not Effect-specific.
- **`result` type from `Effect.exit` vs `Effect.result`**: Both exist. `Effect.exit(effect)` returns `Effect<Exit<A, E>, never, R>` (cannot fail — failure is captured in the Exit). `Effect.result(effect)` is identical in behavior but named differently depending on the Effect version. Both are equivalent.

## Supervisor coordination

No coordination needed. The analysis is self-contained using:

1. Primary source code from the `@effect/vitest` package (MIT-licensed, public)
2. Official Effect documentation
3. Public GitHub issues and PRs
4. Official testing strategy guides
