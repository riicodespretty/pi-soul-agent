## Oracle Assessment — TP-006 Adversarial Review

### CONFIRMED Items

| Item                                                            | Verdict                                                                                                   | Evidence                                                                            |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Test 4 broken                                                   | **CONFIRMED** — `"meta-only"` fixture never exists; `if (soul)` guard always skips assertions             | Scout §3, table row "meta-only (missing!)"                                          |
| Regex injection risk                                            | **CONFIRMED** — `new RegExp(soulName, "i")` with unescaped input at `loader.ts:96`                        | Two independent reviewer findings (R2, R3)                                          |
| `NoSoulsFoundError` not in `catchTags`                          | **CONFIRMED** — imported at l5, thrown at l133 via `resolveSoulPath`, absent from catchTags block at l220 | R1 §5, R2 finding 5                                                                 |
| Cache upgrade guard mismatch                                    | **CONFIRMED — plan spec is `>` but impl uses `>=`**                                                       | Plan §4: "newLevel > cachedLevel" vs `loader.ts:214: existing.cachedLevel >= level` |
| `filterByLevel` level ≥ 3 returns original reference (no clone) | **CONFIRMED** — `if (level >= 3) return manifest;` at l38                                                 | R3 §6                                                                               |

### CONTRADICTIONS Found

**None.** All reviewer findings are compatible. Differences reflect different review angles, not conflicting conclusions:

- R1 (Plan Compliance) and R2 (Effect-TS) both independently flagged `NoSoulsFoundError` in `catchTags` — same finding, different rationale (compliance vs correctness).
- R2 and R3 both flagged regex injection — independent convergence, high confidence.
- R3's upgrade-guard `>=` finding was missed by R1 because R1 checked _that_ the policy exists, not _how_ it's implemented. This is a completeness gap in the plan-compliance angle, not a contradiction.

### PRIORITY ADJUSTMENTS Needed

**One critical adjustment:** Move **"Change `>=` to `>` in cache guard" from Optional → Fixes Worth Doing Now.**

Evidence: The plan (§4, Cache Design — Upgrade-Only Policy) explicitly states:

> `loadSoul` only updates cache if `newLevel > cachedLevel`.

The implementation at `loader.ts:214` has:

```typescript
if (existing && existing.cachedLevel >= level) return m;
```

`>=` blocks same-level cache refreshes that the plan intends to allow. This is a **plan compliance bug**, not a design preference. Full priority ordering should be:

| Priority | Fix                                    | Rationale                                            |
| -------- | -------------------------------------- | ---------------------------------------------------- |
| **1**    | Fix Test 4                             | Currently always passes vacuously — false confidence |
| **2**    | Escape regex in `resolveSoulPath`      | Security/injection, two-reviewer convergence         |
| **3**    | Change `>=` to `>` in cache guard      | Deviates from plan spec (§4)                         |
| **4**    | Add `NoSoulsFoundError` to `catchTags` | Edge case, cleaner error message                     |

All four are small, safe, and should be applied together.

### RISK NOTES

1. **`>=` → `>` risk:** Negligible. Allows same-level cache updates. More cache writes but same shallow-clone `Map` cost. Test 2 (downgrade prevention) still passes with `>` because `3 > 1` is still `true`. No test currently verifies same-level refresh behavior, so no test breaks.

2. **Regex escape risk:** Changes behavior for users intentionally passing regex patterns (e.g., `loadSoul("dev.*")`). This is a correctness improvement — user input should be literal, not regex. If regex partial matching is desired, it should be an explicit separate parameter.

3. **Test 4 fix risk:** Replace `"meta-only"` with `"bodhisattva-coder"`, level=1, remove `if (soul)` guard, assert unconditionally. Zero risk — level 1 only reads `soul.json`.

4. **`NoSoulsFoundError` in catchTags risk:** Zero. Same pattern as the other three catchTags entries. If the import is unused after the fix (unlikely — it's still thrown by `getAllSoulsInternal`), check for dead import warning.

5. **Uncaptured risk from review:** The pre-existing fuzzy-match path bug (returns soul name instead of full directory path, `loader.ts:105`) is a latent landmine. It's not introduced by this commit, but the TP-006 handoff should note it as a known pre-existing issue for future work.

### SYNTHESIS COMPLETENESS CHECK

- ✅ All 3 reviewer findings captured
- ✅ Priority ordering sound with the `>` adjustment
- ✅ Defer/ignore categories are correctly bounded
- ✅ Pre-existing bugs flagged separately
- ❗ **One gap:** The plan's explicit `newLevel > cachedLevel` spec was referenced in scout context implicitly ("Cache upgrade-only (never downgrade)") but the specific inequality was not called out as a spec-mismatch. The synthesis relied on reviewer interpretations rather than verifying against the plan source. This is exactly the kind of drift detection the oracle is supposed to catch.

### Summary

**No blocking issues.** The commit is structurally sound. Four small fixes, all low-risk, with the cache guard being a genuine plan-compliance correction rather than a judgment call. The test-suite vacuously-passing guard pattern is the highest-impact finding — it creates false confidence in 5 of 8 tests.
