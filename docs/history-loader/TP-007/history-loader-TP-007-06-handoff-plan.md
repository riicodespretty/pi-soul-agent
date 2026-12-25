# TP-007: Replace `catchAll(() => succeed(null))` Anti-Pattern in Tests

## Status: Approved for Implementation

| Scope                           | Status                       |
| ------------------------------- | ---------------------------- |
| `tests/services/loader.test.ts` | ✅ **Changes planned below** |
| `src/loader.ts`                 | ❌ Out of scope (see §6)     |
| `src/persistence.ts`            | ❌ Out of scope (see §6)     |
| `src/commands.ts`               | ❌ Out of scope (see §6)     |

## 1. Summary

Remove the `Effect.catchAll(() => Effect.succeed(null))` anti-pattern from all success-path tests in `tests/services/loader.test.ts`. The `catchAll(null)` pattern silently converts typed Effect failures into opaque `null` values, losing error diagnostics, type information, and interrupt detection.

`it.effect` already has built-in error handling — it captures the `Exit` via `Effect.exit`, calls `Cause.prettyErrors()`, and throws the first error as a plain JS Error that Vitest formats with full stack traces ([source](https://github.com/Effect-TS/effect/blob/82996bce/packages/vitest/src/internal/internal.ts#L17-L37)). Removing `catchAll` is a pure diagnostic improvement: tests that failed before (via `expect(null).not.toBeNull()`) will now fail with the actual `SoulLoadError` message.

**Total change:** ~8 lines removed (the `.pipe(Effect.catchAll(...))` wrappers), ~4 redundant `expect(...).not.toBeNull()` assertions removed, non-null assertions (`!`) dropped from type-narrowed expressions. **No lines added.**

## 2. Codebase Scope

**Only one file changes:** `tests/services/loader.test.ts` (167 lines)

### Inventory of Changes

| #   | Test Name                                            | Lines   | Current Pattern                                       | Change                                                                                                                                           |
| --- | ---------------------------------------------------- | ------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `getSoul auto-loads when soul not in cache`          | 10–29   | 2× `catchAll(() => succeed(null))` + `not.toBeNull()` | Remove both catchAll wrappers (lines 15, 21). Remove `not.toBeNull()` assertions (lines 16, 22). Drop `!` from `soul!`/`cached!` (lines 17, 23). |
| 2   | `loadSoul does not downgrade cache level`            | 32–51   | 3× `catchAll(() => succeed(null))` + `not.toBeNull()` | Remove all three catchAll wrappers (lines 37, 40, 43). Remove `not.toBeNull()` (line 44). Drop `!` from `after!` (line 45).                      |
| 3   | `listSouls returns [] on empty cache`                | 54–65   | No catchAll — **already correct**                     | **No change.**                                                                                                                                   |
| 4   | `loadSoul at level 1 returns metadata-only manifest` | 68–82   | 1× `catchAll(() => succeed(null))` + `not.toBeNull()` | Remove catchAll (line 73). Remove `not.toBeNull()` (line 74). Drop `!` from `soul!` (lines 75, 76).                                              |
| 5   | `loadAllSouls returns array of soul manifests`       | 85–100  | 1× `catchAll(() => succeed([]))`                      | Remove catchAll (line 90). Remove `expect(Array.isArray(result)).toBe(true)` (line 91) — redundant with type.                                    |
| 6   | `filterByLevel at level 1 removes content fields`    | 102–133 | Pure sync test                                        | **No change.**                                                                                                                                   |
| 7   | `loadSoul produces SoulLoadError on missing soul`    | 136–147 | `Effect.flip(...)` — **correct pattern**              | **No change.**                                                                                                                                   |
| 8   | `getSoul finds cached entry via normalized key`      | 150–166 | 2× `catchAll(() => succeed(null))` + `not.toBeNull()` | Remove both catchAll wrappers (lines 155, 158). Remove `not.toBeNull()` (line 159). Drop `!` from `soul!` (line 160).                            |

**Total deletions:** 8 `catchAll` wrappers + 4 `not.toBeNull()` assertions + 1 `Array.isArray` assertion ≈ 13 lines removed.

## 3. Recommended Pattern

### Success-path tests: Direct `yield*` (no wrapper)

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

**Why this works:** `@effect/vitest`'s `it.effect` internally calls `Effect.exit(effect)` and checks the `Exit`. If the effect fails, `Cause.prettyErrors` renders the full error with stack traces, and the first error is thrown as a JS Error for Vitest to format. The `.pipe(Effect.provide(...))` chain does **not** intercept errors — it only satisfies dependency requirements.

### Error-path tests: `Effect.flip` (keep existing)

Already used correctly in Test 7 (lines 136–147):

```ts
const result = yield * Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

### Reference: Effect team's own test patterns

From `~/.effect/packages/effect/test/` — the Effect team never uses `catchAll(() => succeed(null))`:

| Pattern                                      | Source examples                  | Best for                               |
| -------------------------------------------- | -------------------------------- | -------------------------------------- |
| `yield* Effect.flip(op)`                     | `error-handling.test.ts:42-49`   | Error-path tests — minimal boilerplate |
| `yield* Effect.either(op)` + `assertLeft`    | `error-handling.test.ts:52-57`   | Dual-path tests — infallible           |
| `yield* Effect.exit(op)` + `deepStrictEqual` | `error-handling.test.ts:103-113` | Full Cause introspection               |
| **Direct `yield* op`**                       | Implicit in every success test   | **Success-path tests (our use case)**  |

## 4. Migration Strategy

Execute in this order (simplest first):

### Step 1: Remove catchAll from Test 4 (lines 68–82)

Single call, simplest transformation. TypeScript immediately narrows `soul` from `SoulManifest | null` to `SoulManifest`.

```diff
- const soul = yield* loader.loadSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- expect(soul).not.toBeNull();
- expect(soul!.soul_content).toBeUndefined();
- expect(soul!.identity_content).toBeUndefined();
+ const soul = yield* loader.loadSoul("bodhisattva-coder", 1);
+ expect(soul.soul_content).toBeUndefined();
+ expect(soul.identity_content).toBeUndefined();
```

### Step 2: Remove catchAll from Test 1 (lines 10–29)

Two calls, same operation. After Step 1, the pattern is familiar.

```diff
- const soul = yield* loader.getSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- expect(soul).not.toBeNull();
- expect(soul!.name).toBeDefined();
- const cached = yield* loader.getSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- expect(cached).not.toBeNull();
- expect(cached!.name).toBeDefined();
+ const soul = yield* loader.getSoul("bodhisattva-coder", 1);
+ expect(soul.name).toBeDefined();
+ const cached = yield* loader.getSoul("bodhisattva-coder", 1);
+ expect(cached.name).toBeDefined();
```

### Step 3: Remove catchAll from Test 8 (lines 150–166)

Same pattern as Steps 1–2.

```diff
- yield* loader.loadSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- const soul = yield* loader.getSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- expect(soul).not.toBeNull();
- expect(soul!.name).toBeDefined();
+ yield* loader.loadSoul("bodhisattva-coder", 1);
+ const soul = yield* loader.getSoul("bodhisattva-coder", 1);
+ expect(soul.name).toBeDefined();
```

### Step 4: Remove catchAll from Test 2 (lines 32–51)

Three calls, but same mechanical change.

```diff
- yield* loader.loadSoul("bodhisattva-coder", 3)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- yield* loader.loadSoul("bodhisattva-coder", 1)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- const after = yield* loader.getSoul("bodhisattva-coder", 3)
-   .pipe(Effect.catchAll(() => Effect.succeed(null)));
- expect(after).not.toBeNull();
- expect(after!.soul_content).toBeDefined();
+ yield* loader.loadSoul("bodhisattva-coder", 3);
+ yield* loader.loadSoul("bodhisattva-coder", 1);
+ const after = yield* loader.getSoul("bodhisattva-coder", 3);
+ expect(after.soul_content).toBeDefined();
```

### Step 5: Remove catchAll from Test 5 (lines 85–100)

Different catchAll pattern (`succeed([])` not `succeed(null)`). The behavior change is the most impactful: before, a failure would produce `[]` and a confusing `0 > 0` assertion failure; after, the real `SoulLoadError` surfaces.

```diff
- const result = yield* loader.loadAllSouls(1)
-   .pipe(Effect.catchAll(() => Effect.succeed([] as SoulManifest[])));
- expect(Array.isArray(result)).toBe(true);
+ const result = yield* loader.loadAllSouls(1);
  expect(result.length).toBeGreaterThan(0);
  expect(result[0].name).toBeDefined();
  expect(result[0].soul_content).toBeUndefined();
```

## 5. Risks and Mitigations

| #     | Risk                                                                                                                                                                               | Likelihood                             | Impact                                      | Mitigation                                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **Test ordering dependency (pre-existing)** — `SoulSpecLoader.Default` is a singleton. Test 3 (`listSouls returns []`) sees cache entries from earlier tests if run order changes. | Medium — parallelization triggers this | High — silent false negative                | **Document only.** Not caused by this change. Currently passes because tests run in source order. Do not reorder tests without fixing this. |
| **2** | **CI environment lacks soul fixtures**                                                                                                                                             | High — no test fixtures exist          | Medium — tests fail with `SoulLoadError`    | Expected. The error message is now diagnostic-quality instead of `0 > 0`. Pre-existing problem.                                             |
| **3** | **Test 5 zero-soul edge case** — `loadAllSouls` fails on zero souls by design                                                                                                      | High (no souls = same as risk #2)      | Low — diagnostic improvement                | Both before and after: test fails. Before: `expected 0 to be greater than 0`. After: `SoulLoadError: No souls found in any search path.`    |
| **4** | **Developer conflates test anti-pattern with production catchAll**                                                                                                                 | Low (scope is explicit)                | Medium — could break best-effort collection | **Out-of-scope declaration in §6** is explicit. Brief rationale for each production usage.                                                  |

### Safety confirmation: production catchAll does not mask test errors

The production code `getSoul` has its own `catchAll` on `resolveSoulPath` (loader.ts:348). Removing test-level `catchAll` does **not** change behavior — `getSoul` will succeed (with a cached entry or via `loadSoul`) or `loadSoul` will fail with `SoulLoadError`. The test sees the exact same behavior, just with better error messages. **Safe to remove.**

## 6. Explicit Out-of-Scope

### Production code — DO NOT TOUCH

| File                 | Lines            | Pattern                                                                      | Rationale                                                                                                                        |
| -------------------- | ---------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/loader.ts`      | 282              | `catchAll(() => succeed(false))` — fs.exists guard                           | Legitimate best-effort: if we can't stat a path, assume it doesn't exist.                                                        |
| `src/loader.ts`      | 286–290          | `catchAll((e) => { log; return null })` — per-soul failure in `loadAllSouls` | **Legitimate best-effort collection.** One bad soul shouldn't block 50 others. Canonical batch pattern.                          |
| `src/loader.ts`      | 348              | `catchAll(() => succeed(null))` — resolveSoulPath in getSoul                 | Minor production concern. If path resolution fails, falls to raw cache key then `loadSoul` re-fails. Delays but doesn't swallow. |
| `src/persistence.ts` | 30, 86           | `catchAll(() => Effect.void)` — mkdir/remove                                 | Legitimate: non-critical ops should not crash the app.                                                                           |
| `src/persistence.ts` | 76               | `catchAll(() => succeed(Option.none()))`                                     | **Genuine bug** but separate concern. Catches interruptions/defects. Should use `Effect.option`. File follow-up.                 |
| `src/commands.ts`    | 101–104, 166–169 | `catchAll((e) => { log; return succeed([]) })`                               | Production CLI code — completions should never crash.                                                                            |

### Test infrastructure improvements

- **Mock/in-memory file system layers** — Valuable but separate concern
- **Test fixture directory** — Operational, not code
- **`Layer.fresh` / per-test cache isolation** — Fixes singleton ordering dependency, but separate concern
- **`vitest.config.ts` or setup files** — Not needed for catchAll removal

### Follow-up issues (create separately)

1. **persistence.ts:76** — Replace `catchAll(() => succeed(Option.none()))` with `Effect.option` which preserves defect/interrupt propagation.
2. **Test 3 ordering dependency** — The shared singleton cache means Test 3 depends on running first. Document and/or fix with `Layer.fresh` per test.
3. **Consider `Effect.ignore`** for production `catchAll(() => Effect.void)` — safer for cleanup, catches defects too.

## 7. Validation

### Primary validation

```bash
npm test -- tests/services/loader.test.ts
```

**Expected:** All 8 tests pass (requires `bodhisattva-coder` soul on disk in any search path from `loader.ts:9-14`).

### TypeScript validation

```bash
npx tsc --noEmit tests/services/loader.test.ts
```

**Expected:** Zero type errors. `SoulManifest | null` becomes `SoulManifest`, improving narrowing.

### Diagnostic improvement verification (optional)

Temporarily force a failure to verify error messages improved:

1. Add `expect(soul.name).toBe("nonexistent")` to Test 1
2. Run test — observe `Cause.pretty: SoulLoadError: ...` with stack trace instead of opaque `expected null not to be null`
3. Remove temporary assertion

## 8. Dependencies/Prerequisites

### Required

- **Effect-TS v3.21.2+** (installed)
- **`@effect/vitest` v0.29+** (installed) — provides `it.effect` runtime
- **`bodhisattva-coder` soul on disk** — test data (pre-existing requirement)

### Not required

- No new dependencies
- No config changes
- No test fixtures to create

## Appendix: Complete Before/After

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

### Tests with no changes needed

```ts
// Test 3 — already correct (no catchAll)
it.effect("listSouls returns [] on empty cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const souls = yield* loader.listSouls(1);
    expect(Array.isArray(souls)).toBe(true);
    expect(souls.length).toBe(0);
  }).pipe(/* ...provides... */),
);

// Test 6 — pure sync function, no Effect involved
it("filterByLevel at level 1 removes content fields", () => {
  /* ... */
});

// Test 7 — already uses correct Effect.flip pattern
it.effect("loadSoul produces SoulLoadError on missing soul", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
    expect(result._tag).toBe("SoulLoadError");
    expect(typeof result.message).toBe("string");
  }).pipe(/* ...provides... */),
);
```
