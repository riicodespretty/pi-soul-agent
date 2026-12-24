# Handoff Plan: Phase 3 — DRY/Optimization of `src/loader.ts`

**Date:** 2026-05-16
**Base:** commit de209a3f
**Target file:** `src/loader.ts` (433 lines)
**Phase 2 verification:** All line numbers verified against actual file. All Phase 1 claims cross-referenced against ground truth. See `06-context-builder.md` for full verification.

---

## Summary

Apply 6 focused DRY/correctness changes to `src/loader.ts`, exclusively within the existing error-handling pipeline (`catchAll`, `catchAllDefect`, `SoulLoadError` constructors). Scope is **strictly** `src/loader.ts` — no other file touched.

### Changes at a Glance

| #   | Change                                                              | Δ Lines | Risk | Priority |
| --- | ------------------------------------------------------------------- | ------- | ---- | -------- |
| 1   | `instanceof SoulLoadError` passthrough guard in `loadSoul` catchAll | +3      | Low  | **P0**   |
| 2   | Same passthrough guard in `loadAllSouls` catchAll                   | +3      | Low  | **P0**   |
| 3   | Add `soulLoadError()` helper; replace 6 call sites                  | −4      | None | **P2**   |
| 4   | Add `handleDefect()` factory; replace 4 call sites                  | −10     | Low  | **P1**   |
| 5   | Relabel "Unexpected" → "Error" in both catchAll handlers            | 0       | None | P3       |
| 6   | Remove `expandHomeDir` alias → use `expandHome` directly            | −1      | None | P4       |
|     | **Total net line change**                                           | **~−9** |      |          |

---

## Scope

### IN (modify within this file only)

- `src/loader.ts` — all changes below

### OUT (NOT modified)

- `src/errors.ts` — unchanged
- `src/services/soul-fs.ts` — unchanged
- Any test file, config file, or other source file
- Directory scanning deduplication (deferred to future phase)
- `PlatformError` wrapping of direct `fs.*` calls (deferred — requires changes to `resolveSoulPath`/`getAllSoulsInternal` semantics)

---

## Prerequisites

Before starting, verify:

- [ ] `git status` shows clean working tree (or known state)
- [ ] `vp check` passes before making any changes (baseline)
- [ ] `vp test` passes before making any changes (baseline)
- [ ] No in-progress edits on `src/loader.ts`
- [ ] Running `effect` v3.21.2, which has **no `Data.TaggedError.fromCause`** — confirmed via grep

---

## Recommended Approach

### Strategy: Minimum Viable Correctness + Targeted DRY Extraction

**Core principle: Fix the bug first, extract shared patterns second.**

1. **Fix the double-wrap bug** (Steps 1–2) with `instanceof SoulLoadError` passthrough. This is the only correctness issue. It adds lines but fixes a real bug.
2. **Extract shared patterns** (Steps 3–4) to reduce code duplication. These are pure DRY wins — no behavioral change.
3. **Tidy up** (Steps 5–6) with low-risk renames.

The `handleDefect` factory MUST handle two return patterns:

- **Fail-path** (loadSoul, loadAllSouls outer): returns `Effect<A, SoulLoadError>` — logs defect, fails with SoulLoadError
- **Null-path** (loadAllSouls per-soul, getSoul): logs defect, returns `null`

The `soulLoadError()` helper MUST handle both with-cause and without-cause construction, but NOT the `{message, soulName}` variant (only used once, at lines 222–226).

---

## Context / Evidence

### Key File:line References

| File            | Lines    | Content                                                                                |
| --------------- | -------- | -------------------------------------------------------------------------------------- |
| `src/loader.ts` | 39–41    | `getErrorMessage` helper — keep as-is                                                  |
| `src/loader.ts` | 66       | `const expandHomeDir = expandHome` — remove alias                                      |
| `src/loader.ts` | 69–107   | `resolveSoulPath` — 3× direct `fs.exists` (PlatformError leaks)                        |
| `src/loader.ts` | 109–138  | `getAllSoulsInternal` — 3× direct `fs.*` calls (PlatformError leaks)                   |
| `src/loader.ts` | 220–248  | `catchTags` block — handles 4 internal error types                                     |
| `src/loader.ts` | 222–226  | `new SoulLoadError({message, soulName})` — keep inline                                 |
| `src/loader.ts` | 230–232  | `new SoulLoadError({message})` — replace with `soulLoadError()`                        |
| `src/loader.ts` | 236–239  | `new SoulLoadError({message, cause})` — replace with `soulLoadError()`                 |
| `src/loader.ts` | 243–246  | `new SoulLoadError({message, cause})` — replace with `soulLoadError()`                 |
| `src/loader.ts` | 249–261  | **Fix here**: add `instanceof SoulLoadError` guard in catchAll                         |
| `src/loader.ts` | 252      | Log message: `"Unexpected error loading soul"` → `"Error loading soul"`                |
| `src/loader.ts` | 256–259  | Fallback `new SoulLoadError` — use `soulLoadError()` (still in catchAll fallback path) |
| `src/loader.ts` | 263–274  | catchAllDefect — replace with `handleDefect()` fail pattern                            |
| `src/loader.ts` | 307–311  | Per-soul catchAll — **no change** (e.message is safe; code fine)                       |
| `src/loader.ts` | 314–324  | Per-soul catchAllDefect — replace with `handleDefect()` null pattern                   |
| `src/loader.ts` | 333–336  | Zero-results `SoulLoadError` — replace with `soulLoadError()`                          |
| `src/loader.ts` | 340–351  | **Fix here**: add `instanceof SoulLoadError` guard in catchAll                         |
| `src/loader.ts` | 343      | Log message: `"Unexpected error loading all souls"` → `"Error loading souls"`          |
| `src/loader.ts` | 345–348  | Fallback `new SoulLoadError` — use `soulLoadError()`                                   |
| `src/loader.ts` | 352–365  | catchAllDefect — replace with `handleDefect()` fail pattern                            |
| `src/loader.ts` | 389–397  | getSoul catchAllDefect — replace with `handleDefect()` null pattern                    |
| `src/errors.ts` | 26–33    | `SoulLoadError` definition — message is **required** string                            |
| `package.json`  | (effect) | v3.21.2 — no `fromCause` available                                                     |

---

## Execution Steps

### Step 1: Add `instanceof SoulLoadError` Passthrough in `loadSoul` catchAll

**Lines affected:** 249–261 (replace the entire `Effect.catchAll` block)

**Before (lines 249–261):**

```typescript
        Effect.catchAll((error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning(
              `[loader] Unexpected error loading soul "${soulName}"`,
              String(error),
            );
            return yield* Effect.fail(
              new SoulLoadError({
                message: `Error loading soul: ${getErrorMessage(error)}`,
                cause: error,
              }),
            );
          }),
        ),
```

**After:**

```typescript
        Effect.catchAll((error) =>
          Effect.gen(function* () {
            // Passthrough: don't re-wrap an already-wrapped SoulLoadError
            if (error instanceof SoulLoadError) {
              return yield* Effect.fail(error);
            }
            yield* Effect.logWarning(
              `[loader] Error loading soul "${soulName}"`,
              String(error),
            );
            return yield* Effect.fail(
              soulLoadError(`Error loading soul: ${getErrorMessage(error)}`, error),
            );
          }),
        ),
```

**Changes:**

1. Added `if (error instanceof SoulLoadError) { return yield* Effect.fail(error); }` guard
2. Changed `"Unexpected error loading soul"` → `"Error loading soul"` (relabel)
3. Changed `new SoulLoadError({...})` → `soulLoadError(...)` (requires Step 3 first)

**Risk:** Low. `instanceof SoulLoadError` is reliable. Only affects the double-wrap path.

**Order dependency:** Must write `soulLoadError` helper (Step 3) **before** this code compiles. Safe to plan now, but commit Steps 1+3 together — or, as a safer incremental approach, write Steps 1–2 first with `new SoulLoadError({...})` inline and refactor to `soulLoadError()` in Step 3.

---

### Step 2: Add `instanceof SoulLoadError` Passthrough in `loadAllSouls` catchAll

**Lines affected:** 340–351 (replace the entire `Effect.catchAll` block)

**Before (lines 340–351):**

```typescript
        Effect.catchAll((error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("[loader] Unexpected error loading all souls", String(error));
            return yield* Effect.fail(
              new SoulLoadError({
                message: `Error loading souls: ${getErrorMessage(error)}`,
                cause: error,
              }),
            );
          }),
        ),
```

**After:**

```typescript
        Effect.catchAll((error) =>
          Effect.gen(function* () {
            if (error instanceof SoulLoadError) {
              return yield* Effect.fail(error);
            }
            yield* Effect.logWarning("[loader] Error loading all souls", String(error));
            return yield* Effect.fail(
              soulLoadError(`Error loading souls: ${getErrorMessage(error)}`, error),
            );
          }),
        ),
```

**Changes:**

1. Added `instanceof SoulLoadError` passthrough guard
2. Changed `"Unexpected error loading all souls"` → `"Error loading all souls"`
3. Changed `new SoulLoadError({...})` → `soulLoadError(...)` (requires Step 3)

**Risk:** Low. Same logic as Step 1.

---

### Step 3: Extract `soulLoadError()` Constructor Helper

**Insert after line 41** (after `getErrorMessage`, before `filterByLevel`).

**Add new helper:**

```typescript
/**
 * Create a SoulLoadError with the given message and optional cause.
 * Shorthand for `new SoulLoadError({ message, ...(cause ? { cause } : {}) })`.
 */
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}
```

**Then replace 6 call sites:**

| #   | Line(s) | Before                                                                                                       | After                                                                                  |
| --- | ------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| 2   | 230–232 | `new SoulLoadError({message: \`No souls found in any search path.\`})`                                       | `soulLoadError("No souls found in any search path.")`                                  |
| 3   | 236–239 | `new SoulLoadError({message: \`Error parsing soul manifest: ${getErrorMessage(e.cause)}\`, cause: e.cause})` | `soulLoadError(\`Error parsing soul manifest: ${getErrorMessage(e.cause)}\`, e.cause)` |
| 4   | 243–246 | `new SoulLoadError({message: \`File system error: ${getErrorMessage(e.cause)}\`, cause: e.cause})`           | `soulLoadError(\`File system error: ${getErrorMessage(e.cause)}\`, e.cause)`           |
| 5   | 256–259 | Already handled in Step 1's after block — uses `soulLoadError()`                                             |
| 6   | 270–273 | Removed entirely — replaced by `handleDefect()` in Step 4                                                    |
| 7   | 333–336 | `new SoulLoadError({message: "No souls found in any search path."})`                                         | `soulLoadError("No souls found in any search path.")`                                  |
| 8   | 345–348 | Already handled in Step 2's after block — uses `soulLoadError()`                                             |
| 9   | 359–362 | Removed entirely — replaced by `handleDefect()` in Step 4                                                    |

**Keep inline:** Line 222–226 (`{message, soulName}` — only site that needs `soulName`).

**Risk:** None. Pure constructor wrapper. No behavior change.

---

### Step 4: Extract `handleDefect()` Factory and Replace 4 Blocks

**Insert after the `soulLoadError()` helper** (or after `filterByLevel` — any module-level position works).

**Add new helper:**

```typescript
/**
 * Creates a catchAllDefect handler that logs the defect.
 * - Without fallback: logs the defect then fails with SoulLoadError.
 * - With fallback: logs the defect then returns the fallback value (no failure).
 */
function handleDefect(message: string): <A>(defect: unknown) => Effect.Effect<A, SoulLoadError>;
function handleDefect<T>(
  message: string,
  fallback: T,
): <A>(defect: unknown) => Effect.Effect<T | A, never>;
function handleDefect<T>(message: string, fallback?: T) {
  return <A>(defect: unknown): Effect.Effect<A | T, SoulLoadError | never> =>
    Effect.gen(function* () {
      yield* Effect.logError(`[loader] ${message}`, Cause.pretty(Cause.die(defect)));
      if (fallback !== undefined) {
        return fallback as T;
      }
      return yield* Effect.fail(soulLoadError(message)) as unknown as A;
    });
}
```

**Replace site 1 — `loadSoul` catchAllDefect (lines 263–274):**

```typescript
        Effect.catchAllDefect(handleDefect(`Defect loading soul "${soulName}"`)),
```

**Replace site 2 — `loadAllSouls` per-soul catchAllDefect (lines 314–324):**

```typescript
              Effect.catchAllDefect(handleDefect(`Defect loading soul "${entry}"`, null as null)),
```

**Replace site 3 — `loadAllSouls` outer catchAllDefect (lines 352–365):**

```typescript
        Effect.catchAllDefect(handleDefect("Defect loading all souls")),
```

**Replace site 4 — `getSoul` catchAllDefect (lines 389–397):**

```typescript
          Effect.catchAllDefect(handleDefect(`Defect in resolveSoulPath for "${soulName}"`, null as null)),
```

**Validation:** Each replacement should be byte-for-byte functionally identical with the original. The `defect` is still logged via `Cause.pretty(Cause.die(defect))`. The `soulLoadError()` helper is used for the error instead of `new SoulLoadError({...})`.

**Risk:** Low. Pure function. No state. Overload signatures provide correct return types.

**Why the overloads?** TypeScript needs to know:

- Without fallback: returns `Effect<A, SoulLoadError>` (the generic `A` is inferred from context)
- With fallback: returns `Effect<T | A, never>` (the `never` error channel is important — callers get `null | SoulManifest`)

The inner implementation casts (`as T`, `as unknown as A`) are safe because:

- The `fallback` branch only runs when `fallback !== undefined`, and returns the fallback value
- The non-fallback branch runs `yield* Effect.fail(...)` which never returns a success value — the value type is irrelevant

---

### Step 5: Remove `expandHomeDir` Alias

**Line 66:** Delete `const expandHomeDir = expandHome;`

**Replace occurrences** of `expandHomeDir(...)` with `expandHome(...)`:

| Line(s) | Current                          | After                         |
| ------- | -------------------------------- | ----------------------------- |
| 71      | `yield* expandHomeDir(soulName)` | `yield* expandHome(soulName)` |
| 83      | `yield* expandHomeDir(base)`     | `yield* expandHome(base)`     |
| 115     | `yield* expandHomeDir(base)`     | `yield* expandHome(base)`     |
| 291     | `yield* expandHomeDir(base)`     | `yield* expandHome(base)`     |

**Total replacements:** 4 usages.

**Risk:** None. Just a naming change. `expandHome` is already imported.

---

### Step 6: Coordinate Helper Placement

The two new helpers (`soulLoadError` and `handleDefect`) should be placed at module level, **after** `getErrorMessage` (line 41) and **before** `filterByLevel` (line 43). This ensures they're available to all code below them (which includes the entire `SoulSpecLoader.effect` block).

Suggested insertion point:

```typescript
// ── Error Helpers ──────────────────────────────────────────────────────────────

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}

function handleDefect<T>(message: string, fallback?: T) {
  return <A>(defect: unknown): Effect.Effect<A | T, SoulLoadError | never> =>
    Effect.gen(function* () {
      yield* Effect.logError(`[loader] ${message}`, Cause.pretty(Cause.die(defect)));
      if (fallback !== undefined) {
        return fallback as T;
      }
      return yield* Effect.fail(soulLoadError(message)) as unknown as A;
    });
}
```

This creates a small "error helpers" section that clearly separates pure utility from the service implementation.

---

## Final File Structure (After Changes)

```
 Lines 1–6:  Imports (unchanged)
 Lines 8–14: SOUL_SEARCH_PATHS (unchanged)
 Lines 16–19: CacheEntry interface (unchanged)
 Lines 21–22: ── Helpers ── section header
 Lines 23–25: getErrorMessage (unchanged)
 Lines 27–29: soulLoadError (NEW)
 Lines 31–41: handleDefect (NEW)
 Lines 43–56: filterByLevel (unchanged)
 Lines 58–63: SoulSpecLoader start (unchanged)
 Lines 65:    (removed: expandHomeDir alias)
 Lines 68–431: Everything else — modified as per Steps 1–5
```

---

## Validation

### Compilation

```bash
vp check          # TypeScript type-check on the full project
```

Expected: zero type errors. The overloads on `handleDefect` must be carefully tested — run `vp check` after writing the helper before replacing call sites.

### Unit Tests

```bash
vp test           # Run all tests
```

Key test scenarios that must pass:

- `loadSoul` with known soul name → returns manifest (no double-wrap regression)
- `loadSoul` with unknown soul name → `SoulLoadError` (not double-wrapped)
- `loadAllSouls` with no souls → `SoulLoadError` (not double-wrapped)
- `loadAllSouls` with valid souls → returns all manifests
- `getSoul` cache hit → returns from cache
- `getSoul` cache miss → auto-loads via `loadSoul`
- Defect (unlikely to have coverage) → should be handled silently

### Manual Verification Points

1. **Double-wrap fix**: After changes, `loadSoul` for a missing soul should fail with a single `SoulLoadError`, not nested. Verify by inspecting the error in test output.
2. **Message correctness**: Error message should be `Soul "... " not found.` (from catchTags) — not `Error loading soul: Soul ... not found.` (outer wrap).
3. **PlatformError still caught**: Intentionally trigger an invalid path (e.g., null byte in path) — should get `SoulLoadError`, not raw `PlatformError`.
4. **CatchAllDefect log format**: Defect logs should still use `Cause.pretty(Cause.die(defect))` format.

### Regression Risks to Test

- [ ] Existing soul-not-found tests pass
- [ ] Zero-souls tests pass
- [ ] Cache upgrade-only behavior preserved
- [ ] `getSoul` fallback on resolveSoulPath failure preserved
- [ ] `loadAllSouls` best-effort per-soul loading preserved

---

## Risks and Mitigations

| Risk                                                                                  | Likelihood | Impact                        | Mitigation                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------- | ---------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handleDefect` TypeScript overloads wrong                                             | Low        | Compile error                 | Write overload signatures first, test with `vp check`; can always fall back to inline if overloads cause issues                                                                                                                        |
| `instanceof SoulLoadError` doesn't match in tests due to module boundary issues       | Very Low   | Test failure                  | `Data.TaggedError` produces real `Error` subclasses — `instanceof` works across module boundaries in ESM. If tests use a different copy of the class, `instanceof` could fail, but this would also break existing `catchTags` behavior |
| `handleDefect` null-pattern return type widens expected type                          | Low        | TypeScript error at call site | The overload with `<T>` return type `Effect<T \| A, never>` should handle this. Test each call site independently                                                                                                                      |
| `soulLoadError()` omitting `cause` field breaks consumer pattern-matching on `.cause` | Very Low   | Silent behavior change        | Consumers should not pattern-match on `.cause` existence. The helper preserves the exact same shape when `cause` is provided                                                                                                           |
| Deferred directory-scanning dedup becomes harder after refactoring                    | Medium     | Missed optimization           | Document as a follow-up. Use inline TODOs in `getAllSoulsInternal` and `loadAllSouls` if desired. Not blocking this phase                                                                                                              |
| `@effect/platform` adds new `PlatformError` variant in future                         | Low        | PlatformError leak            | The `catchAll` safety net (with passthrough guard) still catches and wraps them. The fix is forward-compatible                                                                                                                         |

---

## Stop/Escalation Rules

**Stop and ask if:**

1. **`vp check` fails** with unexpected type errors after `handleDefect` overloads — the overload signature may be wrong. Contact supervisor for help writing correct Effect effect type signatures.
2. **Existing tests fail** after the double-wrap fix — this means a consumer was relying on the double-wrapped message format. Contact supervisor for guidance on whether to update the consumer or adjust the fix.
3. **`instanceof SoulLoadError` check** doesn't work as expected (catches everything or nothing) — this would indicate a module bundling issue creating duplicate class definitions. Contact supervisor.
4. **Any change requires modifying a file outside `src/loader.ts`** — scope is locked. Contact supervisor to discuss scope extension or find an alternative.

**Continue without asking if:**

1. Tests pass but coverage shows untested paths — note them, don't add tests (out of scope).
2. Linting suggests reformatting beyond the changes — apply `vp check` auto-fix, but no wider formatting changes.
3. The `soulLoadError` helper produces a warning about unused parameters — safe, keep the signature for documentation.

---

## Unresolved Questions

| Question                                                                                                                                                  | Status                                                   | Impact                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Are there consumers pattern-matching on `SoulLoadError.message` text?                                                                                     | **Unknown** — not checked by Phase 1 or 2                | The double-wrap fix changes `loadSoul` error messages from `"Error loading soul: Soul \"x\" not found."` to `"Soul \"x\" not found."`. If consumer tests match on the prefixed message, they'll break. **Recommendation:** Search `src/**/*.spec.ts` and `src/**/*.test.ts` for `"Error loading soul"` before making changes. |
| Does `loadAllSouls` per-soul `catchAll` need to distinguish between "soul not found" (expected skip) and "file system error" (log as error, not warning)? | **Unresolved** — current code logs everything as warning | Out of scope for this phase. The handoff only fixes the double-wrap and DRY extraction.                                                                                                                                                                                                                                       |
| Should `resolveSoulPath`'s direct `fs.exists` calls be wrapped like `readJsonFile`?                                                                       | **Deferred** — requires architectural decision           | This would eliminate PlatformError from `resolveSoulPath`'s error channel, enabling clean `catchTags` handling. But it changes `resolveSoulPath`'s error contract and requires changes to `soul-fs.ts` or similar.                                                                                                            |
| Should `getAllSoulsInternal`'s `fs.exists(soulJsonPath)` get a `catchAll` guard like `loadAllSouls`?                                                      | **Deferred** — prerequisite for directory scanning dedup | Step 0 for the future deduplication phase. Without this guard, `getAllSoulsInternal` can crash on unreadable directories while `loadAllSouls` handles them gracefully.                                                                                                                                                        |

---

## Meta-Prompt for Phase 3 Worker

```
## Goal
Apply 6 targeted DRY/correctness changes to `src/loader.ts` — exclusively. No other file.

## Context/Evidence (from Phase 2 ground truth)
- File is 433 lines. Actual line numbers: catchTags (220–248), catchAll (249–261), catchAllDefect (263–274), same pattern in loadAllSouls (340–365).
- **The double-wrap bug is real but partial**: the `catchAll` catches both `SoulLoadError` (from catchTags) AND `PlatformError` (from 7 direct `fs.*` calls). Fix with `instanceof SoulLoadError` passthrough — DO NOT remove `catchAll`.
- **`e.message` on line 310 is SAFE** — SoulLoadError has `message` as required string. No fix needed here.
- **`fromCause` is NOT available** in Effect v3.21.2. Use inline `soulLoadError()` helper.
- **2 catchAllDefect patterns** exist: fail-with-error (2 sites) and return-null (2 sites). Both must be handled.
- See `06-context-builder.md` for full verification, `errors.ts` for SoulLoadError shape, `soul-fs.ts` for readJsonFile/readTextFile wrapping evidence.

## Success Criteria
1. `vp check` passes with zero type errors
2. `vp test` passes with zero failures
3. `loadSoul` no longer produces double-wrapped `SoulLoadError`
4. `loadAllSouls` per-soul catchAllDefect still returns null (not fails)
5. `loadAllSouls` outer catchAll still catches PlatformError
6. Net ~−9 line change in `src/loader.ts`

## Hard Constraints
- **ONLY `src/loader.ts` may be modified.** No changes to `errors.ts`, `soul-fs.ts`, tests, config, or any other file.
- **DO NOT remove `catchAll`** — it catches PlatformError from 7 un-wrapped `fs.*` calls.
- **DO NOT change the `e.message` on line 310** — it's type-safe (false positive).
- **DO NOT attempt directory scanning deduplication** — deferred to future phase.
- All new helpers (`soulLoadError`, `handleDefect`) must be defined at module level (outside the `Effect.Service`).

## Order of Implementation
1. Add `soulLoadError()` + `handleDefect()` helpers at module level (after `getErrorMessage`, before `filterByLevel`)
2. Replace `loadSoul` + `loadAllSouls` catchAll blocks with `instanceof SoulLoadError` passthrough + `soulLoadError()` in fallback
3. Replace all `new SoulLoadError({message, cause})` call sites with `soulLoadError(message, cause)`
4. Replace all 4 `catchAllDefect` blocks with `handleDefect()` calls (fail pattern or null pattern)
5. Remove `expandHomeDir` alias, use `expandHome` directly
6. Run `vp check` and `vp test`

## Validation
- After each step: `vp check` for type errors
- After all steps: `vp test` for regression
- Manual: inspect `SoulLoadError` nesting depth in debug output for a not-found soul

## Stop/Escalate
- If `vp check` fails on `handleDefect` overload resolution
- If existing tests fail due to unstripped `"Error loading soul:"` prefix
- If any change needs to touch a file outside `src/loader.ts`
```
