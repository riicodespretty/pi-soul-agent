# Synthesis Report — DRY Iteration Review (de209a3f)

**Date:** 2026-05-16
**Source reviews:**

- `09-reviewer-correctness.md` — Correctness & regressions
- `10-reviewer-dry.md` — DRY principles & redundancy elimination
- `11-reviewer-simplicity.md` — Simplicity & maintainability

---

## Iteration 2 Summary

### What was attempted

Removal of two `catchAll` double-wrap bugs (Sites 2 and 4 from scout `02-scout-local.md`), extraction of a shared `soulLoadError()` helper, migration of remaining `e.message` → `getErrorMessage()`, and explicit `catchTags({ SystemError, BadArgument })` handlers for previously-unhandled `PlatformError` variants.

| File   | `src/loader.ts`                                                                    |
| ------ | ---------------------------------------------------------------------------------- |
| Before | 433 lines                                                                          |
| After  | 439 lines (+6 net)                                                                 |
| Change | Error flow: `catchTags → catchAll → catchAllDefect` → `catchTags → catchAllDefect` |

### What three reviewers found

| #   | Finding                                                                                       | Correctness | DRY | Simplicity |
| --- | --------------------------------------------------------------------------------------------- | :---------: | :-: | :--------: |
| 1   | `catchAll` double-wrap eliminated                                                             |     ✅      | ✅  |     ✅     |
| 2   | `SystemError`/`BadArgument` now explicitly caught                                             |     ✅      | ✅  |     ✅     |
| 3   | `getErrorMessage` used everywhere                                                             |     ✅      | ✅  |     ✅     |
| 4   | `soulLoadError()` helper is a net simplification                                              |     ✅      | ✅  |     ✅     |
| 5   | No correctness regressions — error channel is `SoulLoadError` only                            |     ✅      | ✅  |     ✅     |
| 6   | **`catchAllDefect` blocks still use `new SoulLoadError({...})` instead of `soulLoadError()`** |     ⚠️      | ⚠️  |     ⚠️     |
| 7   | `flatMap` zero-results check (marginal readability regression)                                |      —      |  —  |     ⚠️     |
| 8   | Log formatting: two patterns coexist (inlined vs 2nd-arg)                                     |      —      | ⚠️  |     ✅     |
| 9   | Tests compatible but can't execute (pre-existing vitest infra issue)                          |     ⚠️      |  —  |     —      |
| 10  | Scout findings 3a/3c/4a/4b remain deferred                                                    |      —      |  —  |     ⚠️     |

### Consensus

All three reviewers confirm:

- **No correctness regressions** — error flow is now `gen → catchTags(exhaustive) → catchAllDefect`, which is the textbook Effect pattern.
- **Double-wrap bugs are eliminated** — consumers now receive a single `SoulLoadError` layer.
- **`soulLoadError()` helper is well-motivated** — 4 lines, 2 params, 7–8 call sites, no abstraction overhead.
- **`SystemError`/`BadArgument` handler similarity is not over-abstraction** — only 4 instances, inherent domain structure.

---

## Fixes Worth Doing Now (input for next iteration)

### 1. Migrate `catchAllDefect` blocks to `soulLoadError()` helper

**Finding shared by all three reviewers** (correctness §A, DRY §6, simplicity §3).

Two `catchAllDefect` blocks still use the verbose constructor form instead of the available helper:

**`loadSoul` (~line 272):**

```typescript
// Current:
yield *
  Effect.fail(
    new SoulLoadError({
      message: `Defect loading soul "${soulName}"`,
      cause: defect,
    }),
  );
// Should be:
yield * Effect.fail(soulLoadError(`Defect loading soul "${soulName}"`, defect));
```

**`loadAllSouls` outer (~line 365):**

```typescript
// Current:
yield *
  Effect.fail(
    new SoulLoadError({
      message: "Defect loading all souls",
      cause: defect,
    }),
  );
// Should be:
yield * Effect.fail(soulLoadError("Defect loading all souls", defect));
```

**Risk:** None. The helper returns `new SoulLoadError({...})` with the exact same shape. `cause` is passed in both cases so the behavior is identical.

**Effort:** 2 lines changed in 2 locations. No new imports, no test changes needed.

**Rationale for doing now:** Completes the migration to the centralized helper. Eliminates the only remaining direct `new SoulLoadError` call sites (aside from the `soulName` variant at line 231, which the helper intentionally doesn't cover). Makes the consistency pattern whole.

---

## Optional Improvements (deferred)

### 2. Unify log formatting (inlined vs 2nd-arg)

**Source:** DRY review §2, simplicity §5 (noted but not flagged as a problem).

Two patterns coexist:

- **Pattern A (inlined):** `` `[loader] Failed to load soul "${entry}": ${getErrorMessage(e)}` `` — single string arg
- **Pattern B (2nd arg):** `Effect.logWarning("[loader] File system error loading soul ...", String(error))` — structured second argument

**Recommendation:** Defer. Both patterns produce visible error context. The Effect logger formats them differently but neither loses information. A future consistency pass across the entire file can pick a single style, but this is cosmetic and has no debugging impact.

### 3. `flatMap` zero-results check — revert to gen-body check

**Source:** Simplicity review §4.

The zero-results check was moved from an `if` inside the gen body to a `.pipe(Effect.flatMap(...))` step. The simplicity reviewer found this a marginal readability regression because the failure condition is now separated from the results-building code.

**Recommendation:** Style preference only. The `flatMap` approach is idiomatic Effect pipeline composition and reducing the gen body length is worthwhile. Neither reviewer found it incorrect. If the team strongly prefers top-down readability, reverting is a 3-line change; otherwise leave as-is.

### 4. Scout findings (previously deferred)

| Finding | Scope                                                        | Severity      |
| ------- | ------------------------------------------------------------ | ------------- |
| 3a      | `catchAllDefect` blocks duplicated 4×                        | Medium — DRY  |
| 3c      | `Cause.pretty(Cause.die(defect))` repeated 4×                | Low — DRY     |
| 4a      | `loadAllSouls` dir scanning duplicates `getAllSoulsInternal` | Medium — DRY  |
| 4b      | `expandHomeDir = expandHome` alias                           | Low — clarity |

**Recommendation:** Keep deferred. These were correctly excluded from the DRY iteration scope, which focused on high-severity double-wrap bugs and error-handling consistency. They are worth tracking as tech debt for a future structural pass, but do not block closing this loop.

---

## Ignore or Defer (with short reason)

| Finding                                                                              | Source                                  | Reason                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests can't execute                                                                  | Correctness §5                          | Pre-existing vitest infra issue (confirmed on unmodified base). Not caused by changes.                                                                                                      |
| Future `@effect/platform` variants risk                                              | Correctness §C, Simplicity §Future risk | Accepted trade-off. TypeScript/Effect compiler will flag unhandled new variants at compile time — safe, not silent. No action now.                                                          |
| Error message text changed (double-wrap fix removed `"Error loading soul: "` prefix) | Correctness §B                          | No consumer in codebase asserts on message text (verified via grep). Low risk.                                                                                                              |
| `SystemError`/`BadArgument` handler similarity                                       | DRY §4, Simplicity §6                   | Only 4 instances, each with context-specific messages. Extracting a helper would add abstraction overhead (string param for label) that exceeds the duplication cost. Correctly left as-is. |
| `soulLoadError()` doesn't cover `soulName` variant                                   | Simplicity §3                           | Only 1 call site needs `soulName` in the error object. Adding it to the helper signature would add complexity for a single caller. Correct decision.                                        |

---

## Loop Decision

### Recommendation: Close after one micro-iteration

**Rationale:**

1. **All high-severity items resolved** — double-wrap bugs eliminated, `getErrorMessage` universally applied, explicit `catchTags` handlers in place, error channel clean.

2. **One actionable item** — the `catchAllDefect → soulLoadError()` migration (Fixes Worth Doing Now #1) is a 2-line change in 2 locations with no behavioral impact. Execute it as a micro-iteration, then close.

3. **Optional items are truly optional** — log formatting, flatMap style, and scout findings are tracked but do not block closure.

4. **Zero regressions** — all three reviewers independently confirmed no correctness regressions across all public API methods and error paths.

### Proposed close criteria

| Criteria                                                  | Status                                             |
| --------------------------------------------------------- | -------------------------------------------------- |
| Double-wrap bugs eliminated                               | ✅                                                 |
| `getErrorMessage` used everywhere                         | ✅                                                 |
| `catchTags` exhaustive for known `PlatformError` variants | ✅                                                 |
| `soulLoadError()` helper in use at eligible call sites    | ⚠️ — 2 remaining `catchAllDefect` sites to migrate |
| Error channel is `SoulLoadError` only                     | ✅                                                 |
| No correctness regressions                                | ✅                                                 |

### If continuing

Apply the `catchAllDefect → soulLoadError()` migration (see §Fixes Worth Doing Now #1), then close the DRY iteration. Defer all optional improvements and scout findings to a future structural iteration.

---

_Generated by synthesizing correctness, DRY, and simplicity reviews from the parallel review pipeline._
