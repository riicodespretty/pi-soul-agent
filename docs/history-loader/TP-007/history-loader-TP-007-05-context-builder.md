# TP-007 Handoff Plan: Replace `catchAll(() => succeed(null))` Anti-Pattern in Tests

## 1. Summary

Remove the `Effect.catchAll(() => Effect.succeed(null))` anti-pattern from all success-path tests in `tests/services/loader.test.ts`. The `catchAll(null)` pattern silently converts typed Effect failures into opaque `null` values, losing error diagnostics, type information, and interrupt detection. `it.effect` (from `@effect/vitest`) already has built-in error handling — it captures the `Exit` via `Effect.exit`, calls `Cause.prettyErrors()`, and throws the first error as a plain JS Error that Vitest formats with full stack traces. Removing the `catchAll` wrappers is purely a diagnostic improvement: tests that failed before (via `expect(null).not.toBeNull()`) will now fail with the actual `SoulLoadError` message. No production source files are touched.

**Total change:** ~8 lines removed from `tests/services/loader.test.ts` (the `.pipe(Effect.catchAll(...))` wrappers) plus removal of associated `expect(...).not.toBeNull()` null-guard assertions (4 assertions). No lines added. No new patterns introduced beyond the direct `yield*` that `it.effect` already provides.

---

## 2. Codebase Scope

Only one file changes. All changes are deletions — no new code is introduced.

### `tests/services/loader.test.ts` (167 lines)

| #   | Test Name                                            | Lines   | Current Pattern                                                                                                                                             | Change                                                                                                                                                                                                |
| --- | ---------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `getSoul auto-loads when soul not in cache`          | 10–29   | `.pipe(Effect.catchAll(() => Effect.succeed(null)))` on lines 15, 21 + `expect(soul).not.toBeNull()` on line 16, `expect(cached).not.toBeNull()` on line 22 | Remove both `catchAll` wrappers (lines 14–15, 19–21). Remove `expect(soul).not.toBeNull()` (line 16) and `expect(cached).not.toBeNull()` (line 22). Un-null the `soul!` / `cached!` assertions to `.` |
| 2   | `loadSoul does not downgrade cache level`            | 32–51   | `.pipe(Effect.catchAll(() => Effect.succeed(null)))` on lines 37, 40, 43 + `expect(after).not.toBeNull()` on line 44                                        | Remove all three `catchAll` wrappers (lines 37, 40, 43). Remove `expect(after).not.toBeNull()` (line 44). Un-null `after!` to `after`.                                                                |
| 3   | `listSouls returns [] on empty cache`                | 54–65   | No catchAll — already correct                                                                                                                               | **No change.**                                                                                                                                                                                        |
| 4   | `loadSoul at level 1 returns metadata-only manifest` | 68–82   | `.pipe(Effect.catchAll(() => Effect.succeed(null)))` on line 73 + `expect(soul).not.toBeNull()` on line 74                                                  | Remove catchAll wrapper (line 73). Remove `expect(soul).not.toBeNull()` (line 74). Un-null `soul!` to `soul`.                                                                                         |
| 5   | `loadAllSouls returns array of soul manifests`       | 85–100  | `.pipe(Effect.catchAll(() => Effect.succeed([] as SoulManifest[])))` on line 90                                                                             | Remove catchAll wrapper (line 90). Remove `expect(Array.isArray(result)).toBe(true)` (line 91) — redundant, type guarantees it.                                                                       |
| 6   | `filterByLevel at level 1 removes content fields`    | 102–133 | Pure sync test — no Effect at all                                                                                                                           | **No change.**                                                                                                                                                                                        |
| 7   | `loadSoul produces SoulLoadError on missing soul`    | 136–147 | `Effect.flip(...)` — the correct pattern                                                                                                                    | **No change.**                                                                                                                                                                                        |
| 8   | `getSoul finds cached entry via normalized key`      | 150–166 | `.pipe(Effect.catchAll(() => Effect.succeed(null)))` on lines 155, 158 + `expect(soul).not.toBeNull()` on line 159                                          | Remove both `catchAll` wrappers (lines 155, 158). Remove `expect(soul).not.toBeNull()` (line 159). Un-null `soul!` to `soul`.                                                                         |

**Summary of changes:**

| Change Type                                                                                        | Count | Lines Affected                   |
| -------------------------------------------------------------------------------------------------- | ----- | -------------------------------- |
| `.pipe(Effect.catchAll(() => Effect.succeed(null)))` removed                                       | 8     | 15, 21, 37, 40, 43, 73, 155, 158 |
| `.pipe(Effect.catchAll(() => Effect.succeed([])))` removed                                         | 1     | 90                               |
| `expect(x).not.toBeNull()` removed                                                                 | 4     | 16, 22, 44, 74, 159              |
| `expect(Array.isArray(result)).toBe(true)` removed                                                 | 1     | 91                               |
| `x!` → `x` (non-null assertion removed)                                                            | 8     | 17(x2), 45, 75, 76, 92, 93, 160  |
| `expect(soul!.name).toBeDefined()` → `expect(soul.name).toBeDefined()`                             | 3     | 17, 23, 160                      |
| `expect(after!.soul_content).toBeDefined()` → `expect(after.soul_content).toBeDefined()`           | 1     | 45                               |
| `expect(soul!.soul_content).toBeUndefined()` → `expect(soul.soul_content).toBeUndefined()`         | 1     | 75                               |
| `expect(soul!.identity_content).toBeUndefined()` → `expect(soul.identity_content).toBeUndefined()` | 1     | 76                               |
| `expect(result[0].name).toBeDefined()` — no `!` needed, types already narrow                       | 1     | 93                               |

**Files NOT changed (explicitly out of scope — see §6):**

| File                 | Reason                                                                     |
| -------------------- | -------------------------------------------------------------------------- |
| `src/loader.ts`      | Production code with legitimate best-effort patterns                       |
| `src/persistence.ts` | Production code; line 76 is a real bug but separate from test anti-pattern |
| `src/commands.ts`    | Production code — completion handlers, unrelated                           |
| `docs/TP-007/*.md`   | Already written; no code changes needed                                    |

---

## 3. Recommended Pattern

### Success-path tests: Direct `yield*` (no wrapper)

For tests that expect success, simply `yield*` the operation and let errors propagate naturally to `it.effect`:

```ts
// BEFORE — anti-pattern
const soul =
  yield * loader.getSoul("bodhisattva-coder", 1).pipe(Effect.catchAll(() => Effect.succeed(null)));
expect(soul).not.toBeNull();
expect(soul!.name).toBeDefined();

// AFTER — direct yield, no catchAll
const soul = yield * loader.getSoul("bodhisattva-coder", 1);
expect(soul.name).toBeDefined();
```

**Why this works:** `@effect/vitest`'s `it.effect` internally calls `Effect.exit(effect)` and checks the `Exit`. If the effect fails, `Cause.prettyErrors` renders the full error with stack traces, and the first error is thrown as a JS Error for Vitest to format. No error information is lost.

### Error-path tests: `Effect.flip` (keep existing pattern)

Already used correctly in Test 7 (lines 136–147). No changes needed:

```ts
const result = yield * Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

**Alternative patterns** (documented for future use, not needed for this TP):

| Pattern                           | Use Case                                                   | Reference                                              |
| --------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| `Effect.flip`                     | Simple error-path assertions — swap error/success channels | Test 7 (existing)                                      |
| `Effect.either` + `assertLeft`    | Dual-path tests — handle both success and failure          | `~/.effect/test/Effect/error-handling.test.ts:52-57`   |
| `Effect.exit` + `deepStrictEqual` | Full Cause introspection (defects, interruptions)          | `~/.effect/test/Effect/error-handling.test.ts:103-113` |
| `Effect.option`                   | When null-on-error is genuinely needed (production code)   | Effect docs — preserves defect propagation             |
| `Effect.ignore`                   | Non-critical cleanup — suppress all including defects      | Prefer over `catchAll(() => Effect.void)` for cleanup  |

---

## 4. Migration Strategy

### Order of changes (from simplest to most complex)

#### Step 1: Remove catchAll from Test 4 (loadSoul level 1 — simplest, single call)

**File:** `tests/services/loader.test.ts`, lines 68–82

Changes:

- Line 71–73: `yield* loader.loadSoul("bodhisattva-coder", 1)` — remove the `.pipe(Effect.catchAll(...))`
- Line 74: Remove `expect(soul).not.toBeNull()`
- Lines 75–76: `soul!.soul_content` → `soul.soul_content`, `soul!.identity_content` → `soul.identity_content`

**Why first:** Single catchAll, single null-check, simplest transformation. TypeScript will immediately type-narrow `soul` from `SoulManifest | null` to `SoulManifest`.

#### Step 2: Remove catchAll from Test 1 (getSoul auto-loads — two calls)

**File:** `tests/services/loader.test.ts`, lines 10–29

Changes:

- Line 13–15: `yield* loader.getSoul("bodhisattva-coder", 1)` — remove `.pipe(Effect.catchAll(...))`
- Line 16: Remove `expect(soul).not.toBeNull()`
- Line 17: `soul!.name` → `soul.name`
- Lines 19–21: `yield* loader.getSoul("bodhisattva-coder", 1)` — remove `.pipe(Effect.catchAll(...))`
- Line 22: Remove `expect(cached).not.toBeNull()`
- Line 23: `cached!.name` → `cached.name`

**Why second:** Two calls with the same operation. After Step 1, the pattern is familiar.

#### Step 3: Remove catchAll from Test 8 (getSoul via normalized key — two calls)

**File:** `tests/services/loader.test.ts`, lines 150–166

Changes:

- Line 153–155: `yield* loader.loadSoul("bodhisattva-coder", 1)` — remove `.pipe(Effect.catchAll(...))`
- Lines 156–158: `yield* loader.getSoul("bodhisattva-coder", 1)` — remove `.pipe(Effect.catchAll(...))`
- Line 159: Remove `expect(soul).not.toBeNull()`
- Line 160: `soul!.name` → `soul.name`

**Why third:** Same pattern as Steps 1–2. Straightforward.

#### Step 4: Remove catchAll from Test 2 (loadSoul cache upgrade — three calls)

**File:** `tests/services/loader.test.ts`, lines 32–51

Changes:

- Line 35–37: `yield* loader.loadSoul("bodhisattva-coder", 3)` — remove `.pipe(Effect.catchAll(...))`
- Lines 38–40: `yield* loader.loadSoul("bodhisattva-coder", 1)` — remove `.pipe(Effect.catchAll(...))`
- Lines 41–43: `yield* loader.getSoul("bodhisattva-coder", 3)` — remove `.pipe(Effect.catchAll(...))`
- Line 44: Remove `expect(after).not.toBeNull()`
- Line 45: `after!.soul_content` → `after.soul_content`

**Why fourth:** Three calls, but the same mechanical change. No new complexity.

#### Step 5: Remove catchAll from Test 5 (loadAllSouls — single catchAll with `[]`)

**File:** `tests/services/loader.test.ts`, lines 85–100

Changes:

- Line 88–90: `yield* loader.loadAllSouls(1)` — remove `.pipe(Effect.catchAll(() => Effect.succeed([] as SoulManifest[])))`
- Line 91: Remove `expect(Array.isArray(result)).toBe(true)` — redundant with type
- Keep `expect(result.length).toBeGreaterThan(0)` — if `loadAllSouls` fails, test fails with real error
- Keep `expect(result[0].name).toBeDefined()` — type already narrowed

**Why last:** Different catchAll pattern (`succeed([])` not `succeed(null)`). The `Array.isArray` removal is a bonus cleanup. The error propagation path changes from "catchAll returns [] → `0 > 0` fails" to "it.effect surfaces `SoulLoadError`". Both fail the test; the after-path has vastly better diagnostics.

### Post-migration state

All 8 `catchAll(() => succeed(null))` and 1 `catchAll(() => succeed([]))` removed. Tests 3, 6, 7 unchanged. No new code introduced.

### Verification after each step

After each step (or after all steps), run:

```bash
npm test -- tests/services/loader.test.ts
```

All tests should pass on a machine with the `bodhisattva-coder` soul installed (the test requires this soul to exist in any of the search paths in `loader.ts:9-14`).

---

## 5. Risks and Mitigations

| #     | Risk                                                               | Likelihood                                                                                     | Impact                                                                                    | Mitigation                                                                                                                                                                                                                                                                                      |
| ----- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **Test 3 (`listSouls returns []`) breaks if test order changes**   | Medium — parallelization (`--shard`, `--bail`, Vitest default source-order) would trigger this | High — silent false negative (shared singleton cache contains entries from earlier tests) | **Not caused by this change**, but must be documented. `SoulSpecLoader.Default` is a singleton — all tests share the same `Ref<Map<string, CacheEntry>>`. Currently Test 3 passes because it runs before Tests 1, 2, 4, 7, 8 in source order. **Do not reorder tests without addressing this.** |
| **2** | **CI environment lacks soul fixtures**                             | High — no test fixtures exist outside the developer's machine                                  | Medium — all loader tests fail with `SoulLoadError`                                       | Expected behavior: `loadAllSouls` fails on zero souls, which surfaces as clean errors. Pre-existing problem — the catchAll was masking it with `0 > 0`. After this change, the error message is diagnostic-quality.                                                                             |
| **3** | **Test 5 (`loadAllSouls`) zero-soul edge case**                    | High (same as risk #2)                                                                         | Low — diagnostic improvement                                                              | Both before and after: test fails on zero souls. Before: `expected 0 to be greater than 0`. After: `SoulLoadError: No souls found in any search path.` The after-path is strictly better.                                                                                                       |
| **4** | **Developer conflates test anti-pattern with production catchAll** | Low (scope is explicit in this document)                                                       | Medium — could break best-effort collection                                               | **Explicit out-of-scope declaration in §6.** Brief rationale for each production usage so the implementer understands WHY those are different.                                                                                                                                                  |
| **5** | **Test 2 cache upgrade assumption untested**                       | Low — test already validates the behavior                                                      | Low                                                                                       | Test 2 calls `loadSoul(3)` then `loadSoul(1)` then checks `getSoul(3)`. The upgrade-only policy (in `Ref.update`) is implicitly tested. No change needed.                                                                                                                                       |

### Important: No coupling between test catchAll and production catchAll

The production code `getSoul` has its own internal `catchAll` on `resolveSoulPath` (loader.ts:348). Removing the test-level catchAll does NOT change behavior — `getSoul` will succeed (with a cached entry or via `loadSoul`) or `loadSoul` will fail with `SoulLoadError`. The test sees the exact same behavior, just with better error messages on failure. **Safe to remove.**

---

## 6. Out of Scope

### Explicitly NOT part of TP-007

#### Source files — all production catchAll patterns (DO NOT TOUCH)

| File                 | Line(s)          | Pattern                                                              | Rationale for Out of Scope                                                                                                                                                                                                                               |
| -------------------- | ---------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/loader.ts`      | 282              | `catchAll(() => succeed(false))` — fs.exists guard in `loadAllSouls` | **Legitimate best-effort.** If we can't stat a path, assume it doesn't exist. Non-critical guard.                                                                                                                                                        |
| `src/loader.ts`      | 286–290          | `catchAll((e) => { log; return null })` — per-soul load failure      | **Legitimate best-effort collection.** `loadAllSouls` should skip individual failures and continue. Canonical Effect pattern for batch operations.                                                                                                       |
| `src/loader.ts`      | 348              | `catchAll(() => succeed(null))` — resolveSoulPath in getSoul         | **Minor production concern.** If path resolution fails, falls to raw cache key then `loadSoul` re-fails with same error. Delays error but doesn't swallow it. Pre-existing issue, separate from test anti-pattern.                                       |
| `src/persistence.ts` | 30               | `catchAll(() => Effect.void)` — mkdir                                | **Legitimate.** mkdir failure (already exists) should not crash the app. `Effect.ignore` would be more idiomatic but functionally equivalent.                                                                                                            |
| `src/persistence.ts` | 76               | `catchAll(() => succeed(Option.none()))` — load entire function      | **Genuine bug** — catches fiber interruptions and defects. Should use `Effect.option` which preserves defects. **But this is a production safety bug, not a test anti-pattern.** File a separate follow-up issue referencing `Effect.option` as the fix. |
| `src/persistence.ts` | 86               | `catchAll(() => Effect.void)` — remove                               | **Legitimate.** Removal failure (file doesn't exist) should not crash the app.                                                                                                                                                                           |
| `src/commands.ts`    | 101–104, 166–169 | `catchAll((e) => { log; return succeed([]) })` — completion handlers | **Production code.** Command completion should never crash the CLI. Log and return empty list is correct behavior.                                                                                                                                       |

#### Test infrastructure improvements

- **Mock file system layers:** Creating a `TestFileSystemLayer` with known fixtures would solve multiple problems (cache isolation, environment independence). **Out of scope — valuable but separate concern.**
- **Test fixture directory:** Setting up souls on disk for CI. **Out of scope — operational, not code.**
- **`vitest.config.ts` or setup files:** No test configuration currently exists. **Out of scope — not needed for catchAll removal.**
- **`Layer.fresh` / per-test cache isolation:** The `SoulSpecLoader.Default` singleton means tests share cache state. Fixing this requires creating isolated layers per test. **Out of scope — separate concern from catchAll removal.**

#### Follow-up issues (to create separately)

1. **persistence.ts:76 — `catchAll` catches interruptions.** Replace with `Effect.option` which preserves defect propagation. See `Effect.option` docs: defects (die) and interruptions still surface; only expected failures (fail) become `None`.
2. **Test 3 ordering dependency.** The shared singleton cache means Test 3 (`listSouls returns []`) depends on running before other soul-loading tests. If test parallelization is introduced, Test 3 will see stale cache entries.
3. **Consider `Effect.ignore` for production `catchAll(() => Effect.void)`.** `Effect.ignore` wraps `catchAllCause` and suppresses everything including defects — safer for cleanup operations where even defects shouldn't crash the app.

---

## 7. Validation

### Primary validation

```bash
npm test -- tests/services/loader.test.ts
```

**Expected:** All 8 tests pass (Tests 1–8). This requires the `bodhisattva-coder` soul to be installed on the machine (any search path from `loader.ts:9-14`).

### Diagnostic improvement verification (optional, manual)

To verify the diagnostic improvement, temporarily force a failure in any success-path test and observe the error message:

1. Add a failing assertion to Test 1, e.g., `expect(soul.name).toBe("nonexistent")`
2. Run `npm test -- tests/services/loader.test.ts`
3. **Before the change:** The test would fail with a Vitest assertion error showing `expected 'bodhisattva-coder' to be 'nonexistent'` — decent, but if the Effect itself fails, you'd just get `expected null not to be null`.
4. **After the change:** If the Effect fails, you get `Cause.pretty: SoulLoadError: ...` with full stack traces.
5. Remove the temporary assertion before committing.

### TypeScript validation

```bash
npx tsc --noEmit
```

**Expected:** Zero type errors. The `SoulManifest | null` types become `SoulManifest`, which should simplify TypeScript narrowing, not break it.

### Edge case: Tests run in isolation

To verify no test-ordering dependencies are introduced (this is a pre-existing concern, not caused by the change):

```bash
npx vitest run tests/services/loader.test.ts --reporter=verbose
```

**Expected:** All tests pass regardless of order. (Note: this may pass now due to source-order execution. To properly validate ordering independence, run individual tests in isolation — but this is a pre-existing concern flagged in §5 risk #1.)

### Package.json scripts reference

```bash
# From package.json — the test runner
node node_modules/vitest/vitest.mjs run tests/services/loader.test.ts
```

---

## 8. Dependencies/Prerequisites

### Required

- **Effect-TS v3.21.2+** (already installed per `package.json`) — `Effect.Service`, `Effect.flip`, `Effect.exit` APIs used
- **`@effect/vitest` v0.29+** (already installed) — `it.effect` test runtime with `Effect.exit` + `Cause.prettyErrors` error handling
- **`bodhisattva-coder` soul on disk** — the test data. The soul must exist in any of `~/.pi/agent/souls`, `~/.openclaw/souls/clawsouls`, `.pi/souls`, or `./souls/`
- **Node.js** — any LTS version (project requirement)

### Not required

- No new dependencies need to be installed
- No configuration files need to be created or modified
- No test fixtures to create
- No Vitest setup or config changes

### Reference files to be aware of

- `~/.effect/packages/vitest/src/internal/internal.ts:28-56` — The `runPromise` implementation that shows how `it.effect` converts Effect exits to test failures (useful for understanding why the catchAll is unnecessary)
- `~/.effect/packages/effect/test/Effect/error-handling.test.ts` — Effect team's own tests using `flip`/`either`/`exit` patterns (confirms no `catchAll(null)` usage in official test suite)

---

## Appendix A: Complete Before/After for `tests/services/loader.test.ts`

### Test 1 (lines 10–29)

```ts
// BEFORE
it.effect("getSoul auto-loads when soul not in cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader
      .getSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    expect(soul).not.toBeNull();
    expect(soul!.name).toBeDefined();
    const cached = yield* loader
      .getSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    expect(cached).not.toBeNull();
    expect(cached!.name).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER
it.effect("getSoul auto-loads when soul not in cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(soul.name).toBeDefined();
    const cached = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(cached.name).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

### Test 2 (lines 32–51)

```ts
// BEFORE
it.effect("loadSoul does not downgrade cache level", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    yield* loader
      .loadSoul("bodhisattva-coder", 3)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    yield* loader
      .loadSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    const after = yield* loader
      .getSoul("bodhisattva-coder", 3)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    expect(after).not.toBeNull();
    expect(after!.soul_content).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER
it.effect("loadSoul does not downgrade cache level", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    yield* loader.loadSoul("bodhisattva-coder", 3);
    yield* loader.loadSoul("bodhisattva-coder", 1);
    const after = yield* loader.getSoul("bodhisattva-coder", 3);
    expect(after.soul_content).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

### Test 4 (lines 68–82)

```ts
// BEFORE
it.effect("loadSoul at level 1 returns metadata-only manifest", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader
      .loadSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    expect(soul).not.toBeNull();
    expect(soul!.soul_content).toBeUndefined();
    expect(soul!.identity_content).toBeUndefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER
it.effect("loadSoul at level 1 returns metadata-only manifest", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader.loadSoul("bodhisattva-coder", 1);
    expect(soul.soul_content).toBeUndefined();
    expect(soul.identity_content).toBeUndefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

### Test 5 (lines 85–100)

```ts
// BEFORE
it.effect("loadAllSouls returns array of soul manifests", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* loader
      .loadAllSouls(1)
      .pipe(Effect.catchAll(() => Effect.succeed([] as SoulManifest[])));
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].name).toBeDefined();
    expect(result[0].soul_content).toBeUndefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER
it.effect("loadAllSouls returns array of soul manifests", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* loader.loadAllSouls(1);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].name).toBeDefined();
    expect(result[0].soul_content).toBeUndefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

### Test 8 (lines 150–166)

```ts
// BEFORE
it.effect("getSoul finds cached entry via normalized key", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    yield* loader
      .loadSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    const soul = yield* loader
      .getSoul("bodhisattva-coder", 1)
      .pipe(Effect.catchAll(() => Effect.succeed(null)));
    expect(soul).not.toBeNull();
    expect(soul!.name).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER
it.effect("getSoul finds cached entry via normalized key", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    yield* loader.loadSoul("bodhisattva-coder", 1);
    const soul = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(soul.name).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

---

## Appendix B: Production catchAll Rationale (Reference)

For implementers who may encounter these while editing the test file and wonder "should I fix these too?":

| File             | Lines            | Pattern                                  | Verdict           | Why it's different from the test anti-pattern                                                                                                |
| ---------------- | ---------------- | ---------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `loader.ts`      | 282              | `catchAll(() => succeed(false))`         | ✅ Legitimate     | Best-effort fs.exists fallback. If we can't stat a path, assume it doesn't exist. Non-critical guard — doesn't affect correctness.           |
| `loader.ts`      | 286-290          | `catchAll((e) => { log; return null })`  | ✅ Legitimate     | Best-effort collection in `loadAllSouls`. One bad soul shouldn't block 50 others. Canonical pattern for batch operations.                    |
| `loader.ts`      | 348              | `catchAll(() => succeed(null))`          | ⚠️ Minor concern  | Delays error reporting — if path resolution fails, falls to cache key, then `loadSoul` re-fails. Wasteful but not incorrect. Separate issue. |
| `persistence.ts` | 30, 86           | `catchAll(() => Effect.void)`            | ✅ Legitimate     | mkdir "already exists" and remove "doesn't exist" should never crash the app. Graceful degradation for non-critical ops.                     |
| `persistence.ts` | 76               | `catchAll(() => succeed(Option.none()))` | ❌ Bug (separate) | Catches interruptions and defects. Should use `Effect.option`. File a follow-up. **Not part of TP-007.**                                     |
| `commands.ts`    | 101-104, 166-169 | `catchAll(() => succeed([]))`            | ✅ Legitimate     | CLI completions should never crash. Log and return empty list is correct UX.                                                                 |
