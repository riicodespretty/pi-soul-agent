# TP-006: Adversarial Review Handoff Plan

## 1. SUMMARY

**TP-006** ran a parallel adversarial review of commit `0097cb1` (TP-005 v4 refactor — clean API on `SoulSpecLoader` in `src/loader.ts`). Three reviewers audited Plan Compliance, Effect-TS Correctness, and Cache/Test Quality, followed by an Oracle cross-check.

**Overall health assessment:** Structurally sound. 14/14 plan compliance checks pass. Effect-TS patterns (error remapping, Ref safety, `yield*` ordering, layer composition) are correct. No blocking architectural issues.

**Critical gaps found:**

- **Test 4 always passes vacuously** — nonexistent test fixture + `if (soul)` guard = zero coverage for claimed behavior
- **Regex injection risk** — unescaped user input in `new RegExp(soulName, "i")`
- **Cache guard `>=` deviates from plan spec `>`** — blocks same-level refresh that the plan explicitly allows
- **`NoSoulsFoundError` missing from `catchTags`** — falls through to generic error message

---

## 2. FINDINGS

### P0 — Must Fix Now

| #        | Finding                                                                                                                                                                                                                                                                                                                                           | File                            | Lines  | Source                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------ | ------------------------------------- |
| **P0.1** | **Test 4 broken — `"meta-only"` fixture never exists; `if (soul)` guard skips all assertions.** The test claims to verify level-1 returns metadata only, but `loadSoul("meta-only", 1)` always fails → `catchAll` returns null → `if (soul)` prevents both `expect()` calls. Test always passes regardless of code quality.                       | `tests/services/loader.test.ts` | 62–77  | R3, Oracle                            |
| **P0.2** | **Regex injection in `resolveSoulPath` partial-match fallback.** `new RegExp(soulName, "i")` at line 98 uses unescaped user input. `soulName = "("` → thrown `SyntaxError` (caught as Die defect). `soulName = "dev."` matches unintended souls due to `.` wildcard.                                                                              | `src/loader.ts`                 | 96–99  | R2, R3, Oracle                        |
| **P0.3** | **Cache upgrade guard `>=` blocks same-level refresh, deviating from plan spec `>`.** Plan §4 explicitly says `newLevel > cachedLevel`. Implementation uses `>=` which prevents `loadSoul("x", 3)` from refreshing the cache entry on a second call. If disk files change between calls, cache stays stale.                                       | `src/loader.ts`                 | 199    | Oracle (critical priority adjustment) |
| **P0.4** | **`NoSoulsFoundError` imported but not listed in `loadSoul`'s `catchTags`.** When `getAllSoulsInternal()` throws `NoSoulsFoundError` (zero souls exist), it propagates through `resolveSoulPath` and falls through `catchTags` to `catchAllCause`, which produces generic `"Error loading soul: Unexpected error"` instead of a specific message. | `src/loader.ts`                 | 5, 220 | R1, R2                                |

### P1 — Optional Improvements

| # | Finding | File | Rationale |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------- | ---------------------------------------------------- |
| P1.1 | **Defensive clone of manifest before caching** (line 214) — Consumer mutation of returned object corrupts cache. `structuredClone(manifest)` or shallow spread at write site. Low risk in practice (manifests read-only), but principle violation. | `src/loader.ts` | 214 | Low probability, cache stays correct in normal usage |
| P1.2 | **Redundant `resolveSoulPath` call in `getSoul` cache-miss path** (lines 347–358) — `getSoul` calls `resolveSoulPath` once to normalize cache key, then `loadSoul` calls it again. Wasteful I/O on miss path. | `src/loader.ts` | 347–358 | Performance only |
| P1.3 | **Add cache-key normalization test with different inputs** — Test 8 uses identical strings; should also test `getSoul` with full path or partial match after `loadSoul` with simple name. | `tests/services/loader.test.ts` | 145–163 | Test coverage gap |
| P1.4 | **Add level-2 and level-3 `filterByLevel` tests** — Currently only level 1 is tested | `tests/services/loader.test.ts` | 98–129 | Test coverage gap |
| P1.5 | **Add error-contract tests for `ManifestParseError` and `FileSystemError` paths** — Only missing-soul path tested (Test 7). Corrupted `soul.json` and read-error paths untested. | `tests/services/loader.test.ts` | 131–143 | Test coverage gap |

### P2 — Defer / Ignore

| #    | Finding                                                                                    | Reason                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| P2.1 | `loadAllSouls` inner `catchAllCause` returns `Effect.succeed(null)`                        | Explicitly documented "best-effort — failures logged and skipped." Intentional design, not a defect swallow.            |
| P2.2 | `filterByLevel` uses `as any` / `as unknown as` casts                                      | Necessary to construct a filtered subset by deleting optional keys at runtime. Runtime correctness confirmed by Test 6. |
| P2.3 | Missing `"strict": true` in tsconfig                                                       | Pre-existing config gap, not introduced by this commit. Worth a separate task.                                          |
| P2.4 | Pre-existing fuzzy-match path returns soul name, not full directory path (`loader.ts:105`) | Pre-existing bug documented before 0097cb1. Not introduced by this commit.                                              |
| P2.5 | `getSoul` cache miss → `resolveSoulPath` failure → stale fallback key                      | Rare edge case (failed path resolution that later succeeds). Self-healing on next call.                                 |

---

## 3. FIXES

### P0.1 — Fix Test 4

**File:** `tests/services/loader.test.ts`
**Lines:** 62–77

**What to change:** Replace nonexistent `"meta-only"` soul with existing `"bodhisattva-coder"` at level 1, and remove the `if (soul)` guard to make assertions unconditional.

**Replacement code (lines 62–77):**

```typescript
// Test 4: loadSoul at level 1 returns metadata only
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
```

**Why it's right:**

- `"bodhisattva-coder"` is the one real soul on disk
- Level 1 only reads `soul.json`, never loads content files — so `soul_content` and `identity_content` are guaranteed `undefined`
- `expect(soul).not.toBeNull()` proves the load succeeded before asserting content
- The `!` non-null assertions on the content checks are safe because the `not.toBeNull()` already passed

---

### P0.2 — Fix Regex Injection in `resolveSoulPath`

**File:** `src/loader.ts`
**Line range:** 96–99 (inside `resolveSoulPath`)

**What to change:** Escape regex special characters in `soulName` before passing to `new RegExp()`.

**Replacement code (lines 96–99):**

```typescript
const allSouls = yield * getAllSoulsInternal();
const escaped = soulName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = new RegExp(escaped, "i");
const matches = allSouls.filter((s: string) => pattern.test(s));
```

**Why it's right:**

- Standard regex escape pattern — backslash-escapes every special regex character
- `soulName = "("` → `escaped = "\\("` → valid regex matching literal `(`
- `soulName = "dev."` → `escaped = "dev\\."` → matches literal period, not wildcard
- Two reviewers (R2, R3) independently recommended the same fix
- The partial-match behavior remains — just with literal matching of user input

---

### P0.3 — Fix Cache Upgrade Guard `>=` → `>`

**File:** `src/loader.ts`
**Line range:** 198–202 (inside `loadSoul`, the `Ref.update(cache, ...)` block)

**What to change:** Change `existing.cachedLevel >= level` to `existing.cachedLevel > level`.

**Replacement code (lines 196–202):**

```typescript
// Cache: upgrade-only (never downgrade)
yield *
  Ref.update(cache, (m) => {
    const existing = m.get(cacheKey);
    if (existing && existing.cachedLevel > level) return m;
    return new Map(m).set(cacheKey, { manifest, cachedLevel: level });
  });
```

**Why it's right:**

- Plan §4 explicitly specifies: `loadSoul` only updates cache if `newLevel > cachedLevel`
- `>` still prevents downgrades: `loadSoul("x", 1)` after `loadSoul("x", 3)` → `3 > 1` is true → no-op
- `>` allows same-level refreshes: `loadSoul("x", 3)` twice → second call's `3 > 3` is false → **updates cache** (correct)
- Oracle confirmed this is a plan compliance bug, not a design preference
- Test 2 (downgrade prevention) still passes: `3 > 1` is true → no-op as before

---

### P0.4 — Add `NoSoulsFoundError` to `catchTags`

**File:** `src/loader.ts`
**Line range:** 219–236 (the `Effect.catchTags({...})` block inside `loadSoul`)

**What to change:** Add `NoSoulsFoundError` entry to the `catchTags` object, between `SoulNotFoundError` and `ManifestParseError`.

**Replacement code (lines 219–236):**

```typescript
      Effect.catchTags({
          SoulNotFoundError: (_e) =>
            Effect.fail(new SoulLoadError({ message: `Soul "${soulName}" not found.`, soulName })),
          NoSoulsFoundError: (_e) =>
            Effect.fail(
              new SoulLoadError({ message: `No souls found in any search path.` }),
            ),
          ManifestParseError: (e) =>
            Effect.fail(
              new SoulLoadError({
                message: `Error parsing soul manifest: ${getErrorMessage(e.cause)}`,
                cause: e.cause,
              }),
            ),
          FileSystemError: (e) =>
            Effect.fail(
              new SoulLoadError({
                message: `File system error: ${getErrorMessage(e.cause)}`,
                cause: e.cause,
              }),
            ),
        }),
```

**Why it's right:**

- `NoSoulsFoundError` is already imported at line 5 and thrown by `getAllSoulsInternal` at line 133
- Same pattern as the other three `catchTags` entries — zero risk
- Without this fix, the error falls through to `catchAllCause` → generic `"Error loading soul: Unexpected error"`
- The edge case (zero souls exist when caller does `loadSoul("name")`) is rare but the user experience is much better with a specific message
- `NoSoulsFoundError` has no fields (empty `Data.TaggedError`), so `_e` is unused — TypeScript may warn about unused parameter. Use `_e` naming convention consistently.

---

## 4. RISKS

| Fix                 | Risk                                                                                                                                      | Mitigation                                                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0.1 (Test 4)       | If `"bodhisattva-coder"` doesn't have `soul_content`/`identity_content` defined at level 1 on all environments, test could fail after fix | Confirmed: level 1 only reads `soul.json`, never content files. `soul_content` and `identity_content` will always be `undefined` at level 1 regardless of what's on disk.                             |
| P0.2 (Regex escape) | Changes behavior for users intentionally passing regex patterns (e.g., `loadSoul("dev.*")`)                                               | This is a correctness improvement — user input should be literal. If regex partial matching is desired, it should be an explicit separate parameter.                                                  |
| P0.3 (`>=` → `>`)   | More cache writes on same-level calls. The shallow-clone `Map` cost is identical.                                                         | Negligible performance impact. No test breaks — existing downgrade test (Test 2) passes with `>` because `3 > 1` is still true.                                                                       |
| P0.4 (catchTags)    | If `NoSoulsFoundError` import becomes unused in some code path after the fix                                                              | `NoSoulsFoundError` is still thrown by `getAllSoulsInternal()` at line 133, so the import remains used. The `_e` parameter in the catch handler is unused — prefix with `_` to suppress TS warnings.  |
| **Cross-cutting**   | All four fixes touch tested code paths. Run test suite after applying.                                                                    | Run `vp test` or `node --experimental-vm-modules node_modules/.bin/vitest run tests/services/loader.test.ts`                                                                                          |
| **Cross-cutting**   | TypeScript compilation may surface issues if the test fix introduces `!` assertions that interact with strict settings                    | Current tsconfig lacks `strict: true`, so `!` non-null assertions compile. If `strictNullChecks` is added later, the `!` assertions remain valid because `expect(soul).not.toBeNull()` precedes them. |

---

## 5. NEXT ACTIONS

Ordered execution plan. Do these in sequence.

### Step 1: Read current source files (verify you have the right base)

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
git log --oneline -5
git diff HEAD --stat
```

Confirm you're on or past commit `0097cb1` with the expected loader.ts.

### Step 2: Apply P0.3 — Fix cache guard `>=` → `>`

**File:** `src/loader.ts` line 199

Change `existing.cachedLevel >= level` to `existing.cachedLevel > level` in the `Ref.update(cache, ...)` callback inside `loadSoul`.

### Step 3: Apply P0.4 — Add `NoSoulsFoundError` to `catchTags`

**File:** `src/loader.ts` lines 219–236

Add the `NoSoulsFoundError` catch entry between `SoulNotFoundError` and `ManifestParseError` in the `catchTags` block. The import at line 5 already exists.

### Step 4: Apply P0.2 — Escape regex in `resolveSoulPath`

**File:** `src/loader.ts` lines 96–99

Replace:

```typescript
const pattern = new RegExp(soulName, "i");
```

With:

```typescript
const escaped = soulName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = new RegExp(escaped, "i");
```

### Step 5: Apply P0.1 — Fix Test 4

**File:** `tests/services/loader.test.ts` lines 62–77

Replace the entire test block. Change soul name from `"meta-only"` to `"bodhisattva-coder"`, add unconditional `expect(soul).not.toBeNull()`, remove `if (soul)` guard, use `soul!` for non-null assertions.

### Step 6: Validate — Type check

```bash
npx tsc --noEmit --pretty
```

Expected: 0 errors in `src/loader.ts` and `tests/services/loader.test.ts`. The pre-existing 36 errors in consumer files (per plan §9) should remain unchanged.

### Step 7: Validate — Run tests

```bash
npx vitest run tests/services/loader.test.ts
```

Expected: All 8 tests pass. Test 4 now actively asserts rather than passing vacuously.

### Step 8: Validate — Manual smoke test (optional but recommended)

```bash
node -e "
const { Effect } = require('effect');
const { SoulSpecLoader } = require('./src/loader');
Effect.runPromise(
  SoulSpecLoader.pipe(
    Effect.flatMap(loader => loader.loadSoul('bodhisattva-coder', 1)),
    Effect.map(m => console.log('Level 1:', Object.keys(m))),
  )
).catch(console.error);
"
```

This verifies the loader works end-to-end after the changes.

### Step 9: Commit

```bash
git add -A
git commit -m "🐛 fix: resolve TP-006 review findings — test, regex, cache guard, error handling"
```

---

## 6. SCOPE BOUNDARY

The following are **NOT** part of TP-006 and should not be addressed in this fix round:

### Not in Scope

| Item                                                                                                                   | Reason                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Consumer migration** (the 36 pre-existing TS errors in consumer files)                                               | Per plan §9, consumer migration is TP-007. These errors existed before 0097cb1.                                                                                             |
| **Pre-existing fuzzy-match path bug** (`resolveSoulPath` returns soul name, not full directory path — `loader.ts:105`) | Documented pre-existing bug, not introduced by 0097cb1. Would require `loadSoul` to handle both name and path, or `resolveSoulPath` to return resolved path. Separate task. |
| **Missing `strict: true` in tsconfig**                                                                                 | Pre-existing config gap. Worth a separate TP.                                                                                                                               |
| **P1 items** (defensive clone, redundant I/O, additional tests)                                                        | Optional improvements. Not required for correctness. If time permits, P1.1 (defensive clone) and P1.2 (redundant I/O) are the highest-value optional items.                 |
| **P2 items**                                                                                                           | Deliberately deferred with documented rationale.                                                                                                                            |

### What's In Scope (final checklist)

- [x] P0.1: Fix Test 4 — use real soul, unconditional assertions
- [x] P0.2: Escape regex in `resolveSoulPath`
- [x] P0.3: Change `>=` to `>` in cache upgrade guard
- [x] P0.4: Add `NoSoulsFoundError` to `catchTags`
- [x] Validation: type check + test suite run

---

## APPENDIX A: Key Line References

| Symbol              | File                            | Lines   | Purpose                                        |
| ------------------- | ------------------------------- | ------- | ---------------------------------------------- |
| `cache` (Ref)       | `src/loader.ts`                 | 67      | `Ref.make<Map<string, CacheEntry>>(new Map())` |
| `resolveSoulPath`   | `src/loader.ts`                 | 69–106  | Path resolution + regex partial match          |
| regex injection     | `src/loader.ts`                 | 96–99   | `new RegExp(soulName, "i")` — **P0.2**         |
| fuzzy-match return  | `src/loader.ts`                 | 105     | `return matches[0]` — soul name vs path        |
| `loadSoul`          | `src/loader.ts`                 | 146–256 | Main load function                             |
| `catchTags` block   | `src/loader.ts`                 | 220–236 | Error remapping — **P0.4**                     |
| `>=` guard          | `src/loader.ts`                 | 199     | Cache upgrade guard — **P0.3**                 |
| `getSoul`           | `src/loader.ts`                 | 340–364 | Cache-first retrieval                          |
| Test 4              | `tests/services/loader.test.ts` | 62–77   | Broken test — **P0.1**                         |
| Test 7              | `tests/services/loader.test.ts` | 131–143 | Error contract test (correct)                  |
| `NoSoulsFoundError` | `src/errors.ts`                 | 14      | Empty tagged error class                       |
| `SoulLoadError`     | `src/errors.ts`                 | 35–40   | Consumer-facing error with `message` field     |

## APPENDIX B: Review Sources

| Document                                                                             | Reviewer                 | Key Findings                                                       |
| ------------------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------ |
| [00-synthesis.md](./history-loader-TP-006-00-synthesis.md)                           | Cross-reviewer           | Correlated findings, priority ordering                             |
| [01-plan-compliance-review.md](./history-loader-TP-006-01-plan-compliance-review.md) | Reviewer 1 (Compliance)  | 14/14 checks pass; `NoSoulsFoundError` gap                         |
| [02-effect-ts-review.md](./history-loader-TP-006-02-effect-ts-review.md)             | Reviewer 2 (Effect-TS)   | Correct patterns; regex injection; `any` casts                     |
| [03-cache-tests-review.md](./history-loader-TP-006-03-cache-tests-review.md)         | Reviewer 3 (Cache/Tests) | Test 4 broken; `>=` vs `>`; regex injection; guard patterns        |
| [04-oracle-assessment.md](./history-loader-TP-006-04-oracle-assessment.md)           | Oracle                   | Priority adjustment: `>=`→`>` is plan compliance bug, not optional |
