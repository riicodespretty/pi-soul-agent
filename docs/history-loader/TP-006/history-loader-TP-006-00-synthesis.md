# TP-006: Adversarial Review Synthesis — Commit 0097cb1

**Target:** TP-005 v4 refactor of `src/loader.ts` — Clean API on SoulSpecLoader
**Reviewed commit:** `0097cb1d3233db365e3ea33f6291765e413cf386`
**Reviewers:** 3 parallel adversarial reviewers (Plan Compliance, Effect-TS, Cache/Tests)

---

## Reviewer Ratings

| Reviewer | Angle                                      | Rating           |
| -------- | ------------------------------------------ | ---------------- |
| 1        | Plan Compliance & Design Fidelity          | **PASS (MINOR)** |
| 2        | Effect-TS Correctness & Error Handling     | **MINOR**        |
| 3        | Cache Semantics, Edge Cases & Test Quality | **ISSUES**       |

---

## Cross-Reviewer Findings: Correlation

All three reviewers independently flagged these issues:

| Finding                                                                                | R1  | R2  | R3  |           Priority            |
| -------------------------------------------------------------------------------------- | :-: | :-: | :-: | :---------------------------: |
| `NoSoulsFoundError` missed in `catchTags` → falls to generic handler                   | ✅  | ✅  |  —  |              Low              |
| `filterByLevel` unsafe casts (`as any`, `as unknown as`)                               |  —  | ✅  |  —  |              Low              |
| `loadAllSouls` inner `catchAllCause` returns `Effect.succeed(null)` — defect swallower |  —  | ✅  |  —  | Low (intentional best-effort) |
| Test 4 broken: nonexistent `"meta-only"` fixture, `if (soul)` guard prevents asserts   |  —  |  —  | ✅  |           **High**            |
| Regex injection risk: unescaped `soulName` → `new RegExp(soulName, "i")`               |  —  | ✅  | ✅  |          **Medium**           |
| Upgrade guard `>=` blocks same-level cache refresh                                     |  —  |  —  | ✅  |              Low              |
| Pre-existing fuzzy-match path returns name, not path                                   |  —  | ✅  |  —  |      Low (pre-existing)       |

---

## Findings Grouped by Action Category

### Fixes Worth Doing Now

1. **Fix Test 4 — broken assertion guard** (tests/services/loader.test.ts:66-75)
   - **Issue:** `loadSoul("meta-only", 1)` targets a nonexistent soul. `catchAll` returns null. `if (soul)` guard prevents both assertions from ever running. **Test always passes.**
   - **Fix:** Either create a real test fixture soul `"meta-only"` with minimal `soul.json` (no content files), or switch to `bodhisattva-coder` with `level = 1` and remove the `if` guard. The test must unconditionally assert.
   - **Evidence:** Reviewer 3 found this. Confirmed: only `bodhisattva-coder` exists in `~/.pi/agent/souls/`.

2. **Fix regex injection in partial-match fallback** (src/loader.ts:98)
   - **Issue:** `new RegExp(soulName, "i")` with unescaped user input. `soulName = "("` → SyntaxError. `soulName = "dev."` matches unintended names.
   - **Fix:** Escape regex special chars: `const escaped = soulName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const pattern = new RegExp(escaped, "i");`
   - **Evidence:** Reviewers 2 and 3 both identified this independently.

3. **Add `NoSoulsFoundError` to `catchTags`** (src/loader.ts:220)
   - **Issue:** `NoSoulsFoundError` is imported and thrown by `getAllSoulsInternal` but not listed in `catchTags`. Falls through to generic `"Unexpected error"` message.
   - **Fix:** Add `NoSoulsFoundError` to the `catchTags` block (edge case: zero souls exist when user calls `loadSoul("name")`).
   - **Evidence:** Reviewers 1 and 2 flagged this.

### Optional Improvements

4. **Consider `>` instead of `>=` in upgrade guard** (src/loader.ts:199)
   - `>=` prevents same-level cache refresh. If files change on disk, `loadSoul("x", 3)` twice returns fresh content but the cache stays stale. Change to `>` to allow same-level refreshes while still preventing downgrades.
   - **Trade-off:** More cache writes. Low probability scenario (disk changes between same-level loads).

5. **Add defensive clone of manifest before caching** (src/loader.ts:214)
   - The cached `manifest` reference is the same object returned to callers. Consumer mutation corrupts the cache. Consider `structuredClone(manifest)` or shallow spread at the write site.
   - **Trade-off:** Memory/speed cost of cloning. Manifests are read-only in practice.

6. **Eliminate redundant `resolveSoulPath` in `getSoul`** (src/loader.ts:347-358)
   - On cache miss, `getSoul` calls `resolveSoulPath` to normalize key, then `loadSoul` calls it again. The redundant I/O could be avoided by passing the resolved path through.

7. **Add test for cache key normalization with different inputs** (tests/services/loader.test.ts)
   - Test 8 uses identical strings for `loadSoul` and `getSoul`. A real normalization test would use a full path or partial match.

8. **Add `filterByLevel` tests for level 2 and level 3** (tests/services/loader.test.ts)
   - Currently only level 1 is tested.

### Feedback to Ignore / Defer

| Finding                                                                  | Reason                                                                                                       |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `loadAllSouls` inner `catchAllCause` returns `null`                      | Explicitly documented as "best-effort — failures logged and skipped." Intentional design.                    |
| `filterByLevel` `as any` casts                                           | Necessary to construct a filtered subset by deleting optional keys. Runtime correctness confirmed by Test 6. |
| Missing `strict: true` in tsconfig                                       | Pre-existing config gap. Not introduced by this commit. Worth a separate task.                               |
| Fuzzy-match path returns soul name not full path                         | Pre-existing bug (documented). Not introduced by 0097cb1.                                                    |
| `getSoul` cache miss with `resolveSoulPath` failure → stale fallback key | Rare edge case (failed path resolution that later succeeds). Self-healing on next call.                      |

---

## Summary

**Commit 0097cb1 is structurally sound.** Plan compliance is high (14/14 major checks pass). Effect-TS patterns are correct — error remapping, Ref safety, operator order, and layer composition are all clean.

The most actionable finding is **Test 4 being broken**: it claims to verify level-1 loading but silently passes on a nonexistent soul name. This is a copy-paste issue from the plan document where `"meta-only"` was meant to be a test fixture that was never created.

The second most actionable finding is the **regex injection risk** in `resolveSoulPath` — unescaped user input in `new RegExp()`. This can cause confusing `SyntaxError` defects or overmatching.

Both fixes are small, contained, and would meaningfully improve code quality and test reliability.

---

## Files

- [01-plan-compliance-review.md](./history-loader-TP-006-01-plan-compliance-review.md) — Reviewer 1: Plan Compliance & Design Fidelity
- [02-effect-ts-review.md](./history-loader-TP-006-02-effect-ts-review.md) — Reviewer 2: Effect-TS Correctness & Error Handling
- [03-cache-tests-review.md](./history-loader-TP-006-03-cache-tests-review.md) — Reviewer 3: Cache Semantics, Edge Cases & Test Quality
