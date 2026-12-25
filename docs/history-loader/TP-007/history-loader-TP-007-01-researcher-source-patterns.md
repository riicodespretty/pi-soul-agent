# Research: Effect-TS Idiomatic Testing Patterns for Error Handling

## Summary

The Effect team never uses `catchAll(() => succeed(null))` in tests. Instead, they rely on three primary patterns: `Effect.flip` (swap error/success channels and assert directly), `Effect.either` (convert to infallible `Effect<Either<A, E>>` and use `assertLeft`/`Either.match`), and `Effect.exit` (capture the full `Exit<A, E>` and assert against `Exit.fail()`/`Exit.succeed()`). Uncaught errors in `it.effect` tests automatically fail the test — so most error-path tests explicitly capture the error and assert on its shape, rather than null-checking.

---

## Findings

### 1. `Effect.flip` — The most common error-testing pattern

`Effect.flip` swaps the success and error channels: `Effect<A, E, R>` → `Effect<E, A, R>`. You `yield*` the flipped effect and assert on the error value directly. This replaces `catchAll(() => succeed(null))` + null-check with a type-safe assertion on the actual error.

**What it replaces** — The anti-pattern:

```typescript
const result = yield * myEffect.pipe(Effect.catchAll(() => Effect.succeed(null)));
expect(result).not.toBeNull();
```

**Idiomatic pattern:**

```typescript
const error = yield * myEffect.pipe(Effect.flip);
deepStrictEqual(error, ExampleError);
// or for tagged errors:
deepStrictEqual(error._tag, "HttpError");
```

**Source examples from the Effect repo:**

- `test/Effect/error-handling.test.ts:42-49` — flip + deepStrictEqual on error:

  ```typescript
  it.effect("attempt - error in sync effect", () =>
    Effect.gen(function* () {
      const result = yield* pipe(
        Effect.try(() => {
          throw ExampleError;
        }),
        Effect.flip,
      );
      deepStrictEqual(result.error, ExampleError);
    }),
  );
  ```

- `test/Effect/error-handling.test.ts:60-62` — flip + deepStrictEqual on deep nested error:

  ```typescript
  const result = yield * Effect.flip(deepErrorEffect(100));
  deepStrictEqual(result.error, ExampleError);
  ```

- `test/Effect/validation.test.ts:48-49` — flip to get collected validation errors:

  ```typescript
  const result = yield * pipe(array, Effect.validateAll(Effect.fail), Effect.flip);
  deepStrictEqual(Array.from(result), array);
  ```

- `test/Effect/optional-wrapping-unwrapping.test.ts:67-68` — flip to verify error message:

  ```typescript
  const result =
    yield *
    pipe(
      Effect.transposeMapOption(Option.some(42), () => Effect.fail("error")),
      Effect.flip,
    );
  assert.equal(result, "error");
  ```

- `test/Effect/collecting.test.ts:41-43` — flip to verify failure preservation:
  ```typescript
  const result = yield* pipe(
    Effect.all(Array.from({ length: 10 }, () => Effect.fail(new Cause.RuntimeException())), ...),
    Effect.flip
  )
  deepStrictEqual(result, new Cause.RuntimeException())
  ```

**Tradeoff:** Minimal boilerplate. Loses access to `Cause` (defects/interruptions are not captured — use `Effect.sandbox` + `Effect.flip` for that). Best for simple expected/error matching when you don't need cause inspection.

---

### 2. `Effect.either` + `assertLeft` — Infallible error capture

`Effect.either` wraps the result in an `Either<A, E>` and sets the error channel to `never` (infallible). Combined with `assertLeft` (from `@effect/vitest/utils`), this provides explicit matching.

**Idiomatic pattern:**

```typescript
const failureOrSuccess = yield * Effect.either(myEffect);
assertLeft(failureOrSuccess, expectedError);
// or manually:
if (Either.isLeft(failureOrSuccess)) {
  deepStrictEqual(failureOrSuccess.left._tag, "HttpError");
}
```

**Source examples:**

- `test/Effect/error-handling.test.ts:52-57` — `Effect.either` + `assertLeft`:

  ```typescript
  it.effect("attempt - fail", () =>
    Effect.gen(function* () {
      const io1 = Effect.either(ExampleErrorFail);
      const io2 = Effect.suspend(() => Effect.either(Effect.suspend(() => ExampleErrorFail)));
      const [first, second] = yield* pipe(io1, Effect.zip(io2));
      assertLeft(first, ExampleError);
      assertLeft(second, ExampleError);
    }),
  );
  ```

- `test/Effect/error-handling.test.ts:64-67` — `either` with deep error:

  ```typescript
  const result = yield * Effect.either(deepErrorFail(100));
  assertLeft(result, ExampleError);
  ```

- `test/Effect/error-handling.test.ts:68-78` — `sandbox` + `either` + `assertLeft` to capture Cause:

  ```typescript
  const result =
    yield *
    pipe(
      Effect.sync(() => {
        throw ExampleError;
      }),
      Effect.sandbox,
      Effect.either,
    );
  assertLeft(result, Cause.die(ExampleError));
  ```

- `test/Effect/validation.test.ts:10-20` — `sandbox` + `either` for validation:
  ```typescript
  const result =
    yield * pipe(Effect.succeed(1), Effect.validate(Effect.fail(2)), Effect.sandbox, Effect.either);
  assertLeft(result, Cause.fail(2));
  ```

**Tradeoff:** Slightly more verbose than `flip`. The `Effect.either` makes the effect infallible (error channel `never`), so it's safe to use inside `Effect.gen` — no unhandled errors. Best when you want to handle both success and failure cases explicitly.

---

### 3. `Effect.exit` + `deepStrictEqual` — Full exit examination

`Effect.exit` captures the result as `Exit<A, E>`, preserving all information including the `Cause` (defects, interruptions, and failures). Then use `deepStrictEqual(result, Exit.fail(...))` or `deepStrictEqual(result, Exit.succeed(...))`.

**Idiomatic pattern:**

```typescript
const exit = yield * Effect.exit(myEffect);
deepStrictEqual(exit, Exit.fail(expectedError));
// or
deepStrictEqual(exit, Exit.succeed(expectedValue));
```

**Source examples:**

- `test/Effect/error-handling.test.ts:103-113` — exit with sequential cause:

  ```typescript
  it.effect("catch failing finalizers with fail", () =>
    Effect.gen(function* () {
      const result = yield* pipe(
        Effect.fail(ExampleError),
        Effect.ensuring(
          Effect.sync(() => {
            throw InterruptError1;
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            throw InterruptError2;
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            throw InterruptError3;
          }),
        ),
        Effect.exit,
      );
      const expected = Cause.sequential(
        Cause.sequential(
          Cause.sequential(Cause.fail(ExampleError), Cause.die(InterruptError1)),
          Cause.die(InterruptError2),
        ),
        Cause.die(InterruptError3),
      );
      deepStrictEqual(result, Exit.failCause(expected));
    }),
  );
  ```

- `test/Effect/error-handling.test.ts:160-161` — catchAllDefect leaves errors as exit:

  ```typescript
  const result =
    yield *
    pipe(
      Effect.fail(error),
      Effect.catchAllDefect((e) => Effect.succeed((e as Error).message)),
      Effect.exit,
    );
  deepStrictEqual(result, Exit.fail(error));
  ```

- `test/Effect/error-handling.test.ts:255-256` — catchTags leaves unhandled errors as exit:

  ```typescript
  const result =
    yield * Effect.exit(Effect.catchTags(effect, { ErrorA: (e) => Effect.succeed(e) }));
  deepStrictEqual(result, Exit.fail<ErrorB>({ _tag: "ErrorB" }));
  ```

- `test/Effect/error-handling.test.ts:341-344` — ignore does not catch defects:
  ```typescript
  const result = yield * Effect.exit(Effect.ignore(Effect.die(ExampleError)));
  deepStrictEqual(result, Exit.die(ExampleError));
  ```

**Tradeoff:** Most verbose but most informative — captures defects, interruptions, and parallel/sequential causes. Best for testing finalization, interruption, and multi-error scenarios. The `Exit.match`/`Exit.matchEffect` variants add even more power when you need to inspect cause internals.

---

### 4. `Exit.matchEffect` — Pattern-match on the exit for inspection

`Exit.matchEffect` lets you pattern-match on an `Exit` and return a new `Effect`. Commonly used to verify that an effect failed (and extract the `Cause` for further inspection).

**Source examples:**

- `test/Effect/acquire-release.test.ts:52-57`:

  ```typescript
  const result =
    yield *
    pipe(
      exit,
      Exit.matchEffect({
        onFailure: Effect.succeed,
        onSuccess: () => Effect.fail("effect should have failed"),
      }),
    );
  // result is the full Cause — inspect its contents
  assertTrue(equals(Cause.failures(result), Chunk.of("use failed")));
  assertTrue(equals(Cause.defects(result), Chunk.of(releaseDied)));
  ```

- `test/Effect/finalization.test.ts:289-291` — `Exit.match` (pure, non-effectful):
  ```typescript
  Effect.onExit(
    Exit.match({
      onFailure: () => Effect.void,
      onSuccess: () => Ref.set(ref, true),
    }),
  );
  ```

**Tradeoff:** Most powerful for complex cause inspection. The `onSuccess: () => Effect.fail("effect should have failed")` inverted assertion is a distinctive pattern — it asserts "this effect must have failed" by turning a success into a test failure.

---

### 5. `Effect.catchTag` / `Effect.catchTags` — Selective error recovery verification

These test that `catchTag` recovers from specific tagged errors while letting others through. The test pattern: apply catchTag, then verify the error type was narrowed (or verify unhandled errors still propagate via `Effect.exit`).

**Source examples:**

- `test/Effect/error-handling.test.ts:272-284` — catchTags recovers from one of several:

  ```typescript
  it.effect("catchTags - recovers from one of several tagged errors", () =>
    Effect.gen(function* () {
      const effect: Effect.Effect<never, ErrorA | ErrorB, never> = Effect.fail({ _tag: "ErrorA" });
      const result = yield* Effect.catchTags(effect, {
        ErrorA: (e) => Effect.succeed(e),
      });
      deepStrictEqual(result, { _tag: "ErrorA" });
    }),
  );
  ```

- `test/Effect/error-handling.test.ts:286-300` — catching unhandled errors with exit:

  ```typescript
  it.effect("catchTags - does not recover from one of several tagged errors", () =>
    Effect.gen(function* () {
      const effect: Effect.Effect<never, ErrorA | ErrorB, never> = Effect.fail({ _tag: "ErrorB" });
      const result = yield* Effect.exit(
        Effect.catchTags(effect, { ErrorA: (e) => Effect.succeed(e) }),
      );
      deepStrictEqual(result, Exit.fail<ErrorB>({ _tag: "ErrorB" }));
    }),
  );
  ```

- `test/Effect/cause-rendering.test.ts:21-46` — catchTag + flip + sandbox to verify trace integrity:
  ```typescript
  const effect = Effect.withSpan("spanB")(
    Effect.withSpan("spanA")(...)
  ).pipe(Effect.catchTag("E2", (e) => Effect.die(e)))
  const cause = yield* (Effect.flip(Effect.sandbox(effect)))
  const rendered = Cause.pretty(cause)
  assertInclude(rendered, "spanA")
  assertInclude(rendered, "spanB")
  ```

**Tradeoff:** Requires tagged errors (`_tag` field via `Data.TaggedError`). The type system narrows the error channel automatically after handling. Best for testing that your error handling selectively catches specific error types.

---

### 6. `Effect.sandbox` + `Effect.flip` — Full cause inspection (defects + failures)

When you need to inspect defects (not just `Error` channel failures), `Effect.sandbox` lifts the full `Cause<E>` into the error channel. Then `Effect.flip` to access it.

**Source examples:**

- `test/Effect/error.test.ts:8-16`:

  ```typescript
  it.effect("TaggedError has a stack", () =>
    Effect.gen(function* () {
      const cause = yield* Effect.flip(Effect.sandbox(Effect.withSpan("A")(new TestError())));
      const log = Cause.pretty(cause);
      assertInclude(log, "TestError");
      assertInclude(log, "at A");
    }),
  );
  ```

- `test/Effect/cause-rendering.test.ts:6-20`:
  ```typescript
  it.effect("Cause should include span data", () =>
    Effect.gen(function* () {
      const cause = yield* Effect.flip(
        Effect.sandbox(
          Effect.withSpan("spanB")(Effect.withSpan("spanA")(Effect.fail(new Error("ok")))),
        ),
      );
      const rendered = Cause.pretty(cause);
      assertInclude(rendered, "spanA");
      assertInclude(rendered, "spanB");
    }),
  );
  ```

**Tradeoff:** Only needed when you care about defects, spans, or full stack trace inspection. For simple error assertions (`_tag` matching), `Effect.flip` alone is sufficient.

---

### 7. `Effect.cause` — Extract cause as a success value

`Effect.cause` returns the `Cause<E>` as a success value (like `Effect.exit` but returns just the cause). Used for composition tests.

**Source examples:**

- `test/Effect/error-handling.test.ts:520-527`:
  ```typescript
  it.effect("no information is lost during composition", () =>
    Effect.gen(function* () {
      const cause = <R, E>(
        effect: Effect.Effect<never, E, R>,
      ): Effect.Effect<Cause.Cause<E>, never, R> => {
        return Effect.cause(effect);
      };
      const expectedCause = Cause.fail("oh no");
      const result = yield* cause(
        pipe(Effect.failCause(expectedCause), Effect.sandbox, Effect.unsandbox),
      );
      deepStrictEqual(result, expectedCause);
    }),
  );
  ```

**Tradeoff:** Niche — mostly for library-level testing of cause propagation.

---

### 8. `Effect.match` / `Effect.matchEffect` — Map both cases to output

`Effect.match` maps success and failure to a value; `Effect.matchEffect` maps them to an Effect. Used when you want to transform errors into the success channel for comparison.

**Source examples:**

- `test/Effect/error-handling.test.ts:317-330` — `Effect.match` mapping to `Option`:

  ```typescript
  const result =
    yield *
    pipe(
      Effect.sync(() => {
        throw ExampleError;
      }),
      Effect.sandbox,
      Effect.match({
        onFailure: Option.some,
        onSuccess: () => Option.none() as Option.Option<Cause.Cause<never>>,
      }),
    );
  deepStrictEqual(result, Option.some(Cause.die(ExampleError)));
  ```

- `test/Effect/error-handling.test.ts:504-515` — `Effect.matchEffect`:
  ```typescript
  const message =
    yield *
    pipe(
      failure,
      Effect.unsandbox,
      Effect.matchEffect({
        onFailure: (e) => Effect.succeed(e.message),
        onSuccess: () => Effect.succeed("unexpected"),
      }),
    );
  ```

**Tradeoff:** More readable than manual matching for handlers that need to produce different outputs. Equivalent to `Effect.either` + `Either.match` but stays in Effect-land.

---

### 9. `Effect.option` — Treat failure as `Option.none`

The official docs (not found in the test suite tests explicitly) recommend `Effect.option` for when you want to treat failures as `None` while **still distinguishing defects**.

From the [Expected Errors docs](https://effect.website/docs/guides/error-management/expected-errors):

```typescript
const maybe1 = Effect.option(Effect.succeed(1));
// → Some(1)
const maybe2 = Effect.option(Effect.fail("Uh oh!"));
// → None
const maybe3 = Effect.option(Effect.die("Boom!"));
// → Failure (defects are NOT caught)
```

**What it replaces** — The anti-pattern `catchAll(() => succeed(null))`:

```typescript
// ANTI-PATTERN — destroys all error info, returns null
const result = yield * myEffect.pipe(Effect.catchAll(() => Effect.succeed(null)));
if (result === null) {
  /* error */
}

// IDIOMATIC — preserves Error channel, returns Option
const result = yield * Effect.option(myEffect);
if (Option.isNone(result)) {
  /* error occurred */
}
// Option.none() has no error info — but defects still propagate
```

**Tradeoff:** `Option.none()` loses the error information — you know _that_ an error happened, but not _what_ error. Use this only when you don't care about the specific error. For error-informative assertions, prefer `Effect.either` or `Effect.flip`.

---

### 10. `assertLeft`, `assertFailure`, `assertSuccess` — `@effect/vitest/utils` helpers

The `@effect/vitest/utils` package provides type-narrowing assertion helpers. These are used extensively in the Effect repo's own tests.

**Available helpers** (from `packages/vitest/src/utils.ts`):

| Helper          | Signature                                            | Used for                |
| --------------- | ---------------------------------------------------- | ----------------------- |
| `assertLeft`    | `(either, expected) => asserts either is Left`       | `Effect.either` results |
| `assertRight`   | `(either, expected) => asserts either is Right`      | `Effect.either` results |
| `assertFailure` | `(exit, expected: Cause) => asserts exit is Failure` | `Effect.exit` results   |
| `assertSuccess` | `(exit, expected) => asserts exit is Success`        | `Effect.exit` results   |
| `assertNone`    | `(option) => asserts option is None`                 | `Effect.option` results |
| `assertSome`    | `(option, expected) => asserts option is Some`       | `Effect.option` results |

**Usage in tests:**

- `error-handling.test.ts:55`: `assertLeft(first, ExampleError)`
- `error-handling.test.ts:77`: `assertLeft(result, Cause.die(ExampleError))`
- `validation.test.ts:20`: `assertLeft(result, Cause.fail(2))`

---

### 11. How `it.effect` handles uncaught errors automatically

The `@effect/vitest` package's `runTest` function (from `packages/vitest/src/internal/internal.ts:28-56`) automatically converts Effect errors into test failures:

```typescript
// internal.ts:28-56 — simplified
const runPromise = (ctx) => (effect) =>
  Effect.gen(function* () {
    const exitFiber = yield* Effect.fork(Effect.exit(effect));
    const exit = yield* Fiber.join(exitFiber);
    if (Exit.isSuccess(exit)) {
      return () => exit.value; // ✅ return the value
    } else {
      if (Cause.isInterruptedOnly(exit.cause)) {
        return () => {
          throw new Error("All fibers interrupted.");
        };
      }
      const errors = Cause.prettyErrors(exit.cause);
      for (let i = 1; i < errors.length; i++) {
        yield* Effect.logError(errors[i]);
      }
      return () => {
        throw errors[0];
      }; // ❌ throws as JS error → vitest red
    }
  });
```

This means:

- **Success paths in `it.effect`**: If the effect succeeds, the value is returned normally. Assert with `strictEqual`, `deepStrictEqual`, etc.
- **Uncaught error paths in `it.effect`**: If your `Effect.gen` yields a failure and nothing catches it, `@effect/vitest` automatically throws the error as a JS exception → Vitest marks the test as failed.

**Consequence for testing:** You don't need to wrap in `catchAll` + null-check for tests where you want the test to fail on error. Just write the success path and let errors propagate — `it.effect` handles conversion to test failure.

**But for error-path testing**, you must explicitly capture the error (with one of the patterns above) so you can assert on its shape. If you don't capture, the test fails without giving you a chance to assert on the error type.

---

## Sources

### Kept

- **`packages/effect/test/Effect/error-handling.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/error-handling.test.ts`, 529 lines) — Primary source: Effect team's own tests for all error handling patterns (flip, either, exit, catchTag, match, ignore, sandbox). Every pattern described above is used here.
- **`packages/effect/test/Effect/error.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/error.test.ts`, 97 lines) — Tests for `Data.TaggedError`, cause stack traces, and `Effect.tryPromise` error handling using `Effect.flip` + `Effect.sandbox` pattern.
- **`packages/effect/test/Effect/cause-rendering.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/cause-rendering.test.ts`, 177 lines) — Tests for `Cause.pretty()` rendering, span tracking, and `Error.cause` propagation using `Effect.flip(Effect.sandbox(...))` pattern.
- **`packages/effect/test/Effect/acquire-release.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/acquire-release.test.ts`, 111 lines) — Tests for `Exit.matchEffect` pattern to assert effects failed and inspect cause internals (failures + defects).
- **`packages/effect/test/Effect/validation.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/validation.test.ts`, 159 lines) — Tests using `Effect.sandbox` + `Effect.either` + `assertLeft` and `Effect.flip` for validation error aggregation patterns.
- **`packages/effect/test/Effect/optional-wrapping-unwrapping.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/optional-wrapping-unwrapping.test.ts`, 97 lines) — Tests using `Effect.flip` to assert on errors from Option-transposing effects.
- **`packages/effect/test/Effect/collecting.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/collecting.test.ts`, 46 lines) — Tests using `Effect.flip` to verify failure preservation in concurrent collections.
- **`packages/effect/test/Effect/finalization.test.ts`** (`/Users/pc/.effect/packages/effect/test/Effect/finalization.test.ts`, 334 lines) — Tests using `Exit.match` with `Effect.onExit` pattern.
- **`packages/vitest/src/internal/internal.ts`** (`/Users/pc/.effect/packages/vitest/src/internal/internal.ts`, 320 lines) — Implementation of `runPromise` showing how `it.effect` automatically converts Effect errors to test failures via `Effect.exit` + `Cause.prettyErrors`.
- **`packages/vitest/src/utils.ts`** (`/Users/pc/.effect/packages/vitest/src/utils.ts`, 263 lines) — Source of `assertLeft`, `assertRight`, `assertFailure`, `assertSuccess`, `assertNone`, `assertSome` test helpers used across all Effect tests.
- **`packages/vitest/test/index.test.ts`** (`/Users/pc/.effect/packages/vitest/test/index.test.ts`, 245 lines) — Tests for the vitest integration itself: `it.effect`, `it.live`, `it.scoped`, `it.scopedLive`, `it.effect.prop`, `layer`.
- **[Expected Errors - Effect Documentation](https://effect.website/docs/guides/error-management/expected-errors)** — Official docs: `Effect.either`, `Effect.option`, `Effect.catchAll`, `Effect.catchTag`, `Effect.catchTags` with full code examples.
- **[Matching - Effect Documentation](https://effect.website/docs/error-management/matching/)** — Official docs: `Effect.match`, `Effect.matchEffect`, `Effect.matchCause`, `Effect.matchCauseEffect`, `Effect.ignore`.

### Dropped

- **Testing Effect Programs (mintlify)** — Redundant with primary source analysis; abstract guidance without concrete code from the repo.
- **AGENTS.md at Effect-TS/effect** — Only contains workflow rules, not testing patterns.

---

## Gaps

- **`Effect.result` usage**: I could not find `Effect.result` being used in the Effect test suite. It may not be a commonly used API. The team prefers `Effect.exit` + `Exit.matchEffect` instead.
- **`Either.match` in tests**: Only found once in `error-handling.test.ts` (line 408, a property-based test). The team prefers `assertLeft` + `Either.isLeft()` for explicit matching.
- **`Effect.option` in test assertions**: Not directly used in the test suite for verifying error behavior. The official docs recommend it as a replacement for the `catchAll → null` pattern, but the test suite itself prefers `either`/`flip`/`exit` patterns that preserve error information.
- **Property-based testing for errors**: Only one test in `error-handling.test.ts` uses FastCheck for error-or-success property testing (line 401-422). This is a gap — the team tests error behavior primarily via explicit unit tests, not property-based approaches.

### Suggested next steps

1. **Adopt `Effect.flip` + `deepStrictEqual`** as the primary replacement for `catchAll(() => succeed(null))`. This is the most common pattern in the Effect team's own tests and requires the least boilerplate.
2. **Use `Effect.either` + `assertLeft`** when you need to handle both success and failure cases in the same test scope (the effect becomes infallible).
3. **Use `Effect.exit` + `deepStrictEqual`** for scenarios involving defects, interruptions, or multiple error sources (finalizers, parallel operations).
4. **Use `Exit.matchEffect`** when you need to assert an effect must have failed and then inspect the `Cause` (defects vs failures).
5. **Use `Effect.option`** only when you genuinely don't care about error details — but prefer `either`/`flip` when writing tests that verify error shapes.
6. **Never use `catchAll(() => succeed(null))` or equivalence-checks against `null`** in tests — every pattern above preserves type information and gives better failure diagnostics.
