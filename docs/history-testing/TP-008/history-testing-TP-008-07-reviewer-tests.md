-e # Tests & Validation Review (TP-008)

**Run:** 6ffeb4f3
**Date:** 2026-05-15
**Agent:** reviewer (tests/validation angle)

---

Confirmed — the `catchAllCause` replaces the specific message from `catchTags` with a generic one. Now I have all evidence needed. Let me compile the review.

---

## Review: TP-008 Tests and Validation

### Finding 1 — Assertion quality: Tests 9-11 error remapping assertions are too weak

**File:** `tests/services/loader.test.ts`, lines 160–251 (Tests 9, 10, 11)

Each of the three new error-path tests asserts:

```js
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

**Severity: HIGH**

**Why this matters:** The `catchAllCause` handler at `src/loader.ts:237-254` catches _every_ failure (including the `SoulLoadError` produced by `catchTags`) and wraps it in a _new_ generic `SoulLoadError({ message: "Error loading soul: Unexpected error", cause })`. I verified this empirically — `loadSoul`'s `catchTags` remaps `ManifestParseError` → detailed `SoulLoadError("Error parsing soul manifest: ...")`, but then `catchAllCause` immediately replaces it with `SoulLoadError("Error loading soul: Unexpected error")`.

This means:

| If `catchTags` is...                             | Test 9-11 result                         | Test passes?    |
| ------------------------------------------------ | ---------------------------------------- | --------------- |
| Correct (remaps properly)                        | `SoulLoadError` with generic message     | ✅              |
| Broken (ManifestParseError leaks through)        | Still `SoulLoadError` from catchAllCause | ✅ (false pass) |
| Removed entirely                                 | Still `SoulLoadError` from catchAllCause | ✅ (false pass) |
| `typeof message` is always `"string"` regardless | Always passes                            | ✅ (always)     |

The tests verify that _something_ went wrong, not that the _specific error remapping_ fired. A regression that silently removes a `catchTags` handler would pass.

**What should be added (for each test that has a `cause` to check):**

```typescript
// Test 9 — Malformed JSON: verify ManifestParseError → SoulLoadError path fired
expect(result.message).toBe("Error loading soul: Unexpected error"); // proves catchAllCause wrapped
expect(result.cause).toBeDefined(); // proves original error preserved
```

Or, even more specific — after `catchAllCause` wraps, the cause chain contains the original:

```typescript
// Better: prove the ManifestParseError was actually the root cause
const innerError = Cause.failureOrCause(result.cause);
// ... but this is fragile to unpack. A pragmatic middle ground:
expect(result.message).toContain("Unexpected"); // proves generic fallback
// AND write a separate test at a lower level (e.g., against readJsonFile directly)
// that verifies the ManifestParseError has correct fields.
```

**Better approach — restructure error handling so `catchAllCause` doesn't swallow `catchTags` messages.** That's a production-code concern, but relevant because the tests can't meaningfully distinguish paths without it.

---

### Finding 2 — Test 12: `filterByLevel` level 2 test is solid but has a blind spot

**File:** `tests/services/loader.test.ts`, lines 254–284

**Severity: LOW — INFO**

What's tested correctly:

- `soul_content` and `identity_content` survive at level 2 ✅
- `agents_content` and `style_content` are removed at level 2 ✅

What's not tested:

- The manifest has `sensors: []`, `actuators: []`, `allowed_tools: []` — these are non-content optional fields that `filterByLevel` does NOT touch. The test is correct in that these survive, but it doesn't _assert_ they survive. Adding `expect(filtered.sensors).toEqual([])` etc. would make the test's intent explicit and protect against regression if someone refactors `filterByLevel` to use a different mechanism.

- The manifest is exhaustive enough to distinguish "field was intentionally set" from "field was undefined by default" — it sets all fields explicitly. ✅ So `toBeUndefined()` checks on removed fields correctly differentiate between kept and removed. Good.

---

### Finding 3 — 4 remaining coverage gaps from the original 8 are worth addressing

**Severity: MEDIUM**

The original TP-008/02-scout identified 8 gaps; 4 were addressed (Tests 9-12). The remaining 4:

| Gap                                                          | Where                   | Impact                                                                                                                                                                                                             | Recommendation                                                                                                                          |
| ------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| **SoulNotFoundError with case-insensitive fuzzy match**      | `src/loader.ts:91-103`  | The fuzzy matching logic uses `RegExp(escaped, "i")` to find case-insensitive matches. If the regex or the `filter` function broke, there's no test. The existing Tests only test the "not found" path (no match). | Add a test: mock FS has "Bodhisattva-Coder", call `loadSoul("bodhisattva-coder")` → succeeds.                                           |
| **`resolveSoulPath` direct path resolution (Steps 1-2)**     | `src/loader.ts:70-80`   | Line 70-74: Try soulName as direct path first. Line 76-80: Try soulName + "/soul.json". No test exercises these paths — all existing tests resolve through the search path (Step 3).                               | Add a test where soulName is an already-resolved absolute path.                                                                         |
| **Error remapping correctness (4 internal → SoulLoadError)** | `src/loader.ts:217-236` | See Finding 1. The existing tests don't verify each of the 4 remapping paths fires.                                                                                                                                | While `catchAllCause` swallows the specific message, you could check `result.cause` for the presence of the expected `Cause.Fail` type. |
| **`getSoul` error auto-load path**                           | `src/loader.ts:344-364` | `getSoul` first calls `resolveSoulPath` with `catchAll(() => null)`, THEN auto-calls `loadSoul` which calls `resolveSoulPath` again. This double-resolution edge case is untested.                                 | Add a test: `getSoul("nonexistent")` → `SoulLoadError`.                                                                                 |

**Priority:** The `getSoul` error path (gap 4) is the most likely to regress because it's the most-used API and has a unique error-handling flow. Fuzzy-match (gap 1) is medium priority — it's niche but a regression would be invisible.

---

### Finding 4 — Test independence is solid

**Severity: INFO (clean)**

All `it.effect` tests (1-5, 7-11) use:

```typescript
Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
Effect.provide(createMockFsLayer()),
Effect.provide(NodePathLayer),
```

`Layer.fresh` creates a new `Effect.Service` instance per test, so cache state never leaks between tests. The synchronous `it` tests (6, 12) are pure-function tests with no shared state. Helpers in `tests/helpers.ts` create fresh copies of everything (spread operator on manifest, `new Set()` on paths).

**One latent concern:** `vi.stubEnv("HOME", "/Users/test")` at module scope (`loader.test.ts:12`) is never cleaned up. If a test in this file later needs a different HOME, there's no `afterEach` to reset it. Currently safe — all tests use the same HOME — but fragile. Adding an `afterEach(() => vi.unstubAllEnvs())` would make it robust. **Severity: LOW**

---

### Finding 5 — `vi.stubEnv("HOME", undefined)` is functionally identical to `delete process.env.HOME`

**File:** `tests/services/soul-fs.test.ts`, lines 23, 35

**Severity: INFO (verified clean)**

I verified empirically:

```js
// Both produce the same result:
Option.fromNullable(undefined); // → None
Option.fromNullable(deletedProperty); // → None (same)
```

`resolveOsHomeDir` (`src/services/soul-fs.ts:25-29`) uses `Option.fromNullable(env.HOME)` which returns `None` for both `undefined` value and absent key. The refactoring is correct. ✅

The `soul-fs.test.ts` tests are well-structured — they test `resolveOsHomeDir` (pure function, no Effect) separately from `expandHome` (Effect-dependent), and the 6 test cases cover: HOME set, USERPROFILE fallback, HOME preference, both unset fallback, empty string, and the `~other/path` no-expand case. Good coverage.

---

### Finding 6 — Validation commands: `HOME=/nonexistent` is necessary but not sufficient

**Severity: MEDIUM**

The handoff plan's `HOME=/nonexistent` test checks that the loader gracefully handles environments where the home directory doesn't resolve. Running it with the current tests:

```
HOME=/nonexistent bun test ✓ (22 passed)
```

However, the following should also be in the validation pipeline:

| Check                           | Purpose                      | Status                                                                                                                                                                          |
| ------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOME=/nonexistent vitest run`  | Env independence             | ✅ Passing                                                                                                                                                                      |
| `tsc --noEmit`                  | Type safety (TS 6.0, strict) | **Not run** — `src/errors.ts` uses `Data.TaggedError`, `src/loader.ts` uses complex Effect chain types. Any type-level regression here would be caught by tsc but not by tests. |
| `vitest run --sequence.shuffle` | Random ordering independence | **Not run** — would catch test-ordering dependencies.                                                                                                                           |
| `vitest run --pool=threads`     | Parallel safety              | **Not run** — `vi.stubEnv` at module scope could interact with thread-pool worker isolation.                                                                                    |

`vp check` (`vite.config.ts:11-15`) runs lint with `typeAware: true, typeCheck: true` which includes type-checking, but `tsc --noEmit` separately would be a more explicit validation. The `build` script runs `tsc && vp build` — so `bun run build` indirectly validates types.

---

### Finding 7 — `describe` nesting: sub-grouping would improve clarity

**File:** `tests/services/loader.test.ts`, lines 14-285

**Severity: INFO**

All 12 tests are flat siblings in one `describe("SoulSpecLoader")` block. The error-path tests (9-11) have a comment banner "Phase 4: Error Path Coverage" (line 152-154), which shows the author intended grouping but didn't nest `describe` blocks.

A nested structure like this would improve readability and test output:

```typescript
describe("SoulSpecLoader", () => {
  describe("happy path", () => { ... Tests 1-8 ... });
  describe("error paths", () => { ... Tests 9-11 ... });
  describe("filterByLevel", () => { ... Tests 6, 12 ... });
});
```

This is cosmetic — the tests are correct either way.

---

### Finding 8 (Bonus) — Production code design issue: `catchAllCause` swallows `catchTags` messages

**File:** `src/loader.ts`, lines 217-254

**Severity: MEDIUM (design concern, not test bug)**

As demonstrated in Finding 1, `loadSoul`'s error pipeline is:

```
Inner Effect.gen → catchTags (4 → SoulLoadError with DETAILED message)
                 → catchAllCause → SoulLoadError with GENERIC message
```

The `catchAllCause` at line 237 catches _all_ failures including the detailed `SoulLoadError` from `catchTags` and replaces the message with "Error loading soul: Unexpected error". This means:

- **Every call to `loadSoul` that hits any error path** produces the same generic message. The specific `"Error parsing soul manifest: ..."`, `"File system error: ..."`, and `"No souls found in any search path."` messages are never visible to callers.
- The detailed errors are only preserved in `result.cause` (an Effect `Cause`), which requires `Cause.pretty()` or unpacking to read.
- **Same pattern in `loadAllSouls`** (line 309 vs 317-335): the inner `SoulLoadError("No souls found in any search path.")` at line 311 is swallowed by `catchAllCause` at line 317 and replaced.

This isn't a test-review finding per se, but it directly impacts what the tests can meaningfully assert. If `catchAllCause` preserved `SoulLoadError` messages instead of always wrapping:

```typescript
Effect.catchAllCause((cause) =>
  Cause.isFailType(cause) && cause.error instanceof SoulLoadError
    ? Effect.fail(cause.error) // preserve the existing message
    : Effect.fail(new SoulLoadError({ message: "...", cause })),
);
```

Then the tests could assert specific message content like `toContain("Error parsing soul manifest")` and truly validate each remapping path.

---

## Summary

| #   | Finding                                                                                      | Severity | File:Line                                     |
| --- | -------------------------------------------------------------------------------------------- | -------- | --------------------------------------------- |
| 1   | Tests 9-11 don't validate specific `catchTags` remapping — `catchAllCause` masks regressions | **HIGH** | `loader.test.ts:160-251`, `loader.ts:237-254` |
| 2   | Test 12 level 2 filtering is correct; optional non-content fields not explicitly asserted    | LOW      | `loader.test.ts:254-284`                      |
| 3   | 4 remaining coverage gaps (fuzzy match, direct path, remapping depth, `getSoul` error)       | MEDIUM   | `loader.ts:70-80,91-103,344-364`              |
| 4   | Test independence is solid (`Layer.fresh`); module-level `vi.stubEnv` not cleaned up         | LOW      | `loader.test.ts:12`                           |
| 5   | `vi.stubEnv("HOME", undefined)` == `delete process.env.HOME`, verified empirically           | INFO     | `soul-fs.test.ts:23,35`                       |
| 6   | Validation incomplete: missing `--sequence.shuffle` and `--pool=threads` runs                | MEDIUM   | —                                             |
| 7   | `describe` nesting could group error paths for clarity                                       | INFO     | `loader.test.ts:14`                           |
| 8   | `catchAllCause` swallows specific `catchTags` error messages (design issue)                  | MEDIUM   | `loader.ts:237-254`                           |

**Overall assessment:** The 4 new tests (9-12) are correctly structured and pass, but their assertion depth is shallow. The most actionable fix is **Finding 1**: strengthen Test 9-11 assertions to at minimum check `result.cause` is present, ideally restructure the error pipeline so `catchAllCause` preserves `SoulLoadError` messages from `catchTags`. If that's done, the tests can assert message content like `toContain("Error parsing soul manifest")` and actually verify the specific remapping paths.

The tests that exist will catch **catastrophic** regressions (loader stopping work entirely) but will miss **subtle** regressions (a single `catchTags` handler silently dropping a case).
