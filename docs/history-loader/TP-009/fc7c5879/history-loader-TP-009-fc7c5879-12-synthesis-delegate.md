# Synthesis Report — TP-009 / fc7c5879

**Generated:** 2026-05-16
**Source reviews:**

- `09-reviewer-correctness.md` — Correctness & regressions (PASS, 0 findings)
- `10-reviewer-patterns.md` — Pattern compliance (PASS, 1 minor note)
- `11-reviewer-simplicity.md` — Simplicity & maintainability (PASS, 4 minor findings + 1 simplification opportunity)

---

## Iteration 1 Summary

**Goal:** Replace `catchAllCause` and bare `catchAll(() => succeed(null))` at 4 sites in `src/loader.ts` with the idiomatic `catchAll` + `catchAllDefect` pattern, restoring interrupt propagation and fixing the message-loss bug.

**What was accomplished:**

- ✅ All 4 `catchAllCause` / bare-`catchAll` sites replaced
- ✅ Interrupt propagation restored at every site (old code: `catchAllCause` silently swallowed fiber cancellations — especially critical in the `loadAllSouls` per-soul loop)
- ✅ Message-loss bug fixed: `catchAllCause` after `catchTags` was replacing specific `SoulLoadError` messages (e.g., `"Soul 'foo' not found."`) with a generic `"Error loading soul: Unexpected error"` — now uses `getErrorMessage(error)` to preserve specificity
- ✅ `Cause.isDieType` removed entirely (no longer needed)
- ✅ All 12 tests pass; TypeScript clean

**What was not addressed:**

- The `catchAll` on Sites 2 and 4 still catches the `SoulLoadError` that `catchTags` just produced, adding one extra wrapping level on every error path (info preserved, but redundant)
- `"Unexpected error"` in log messages (lines 283, 377) is misleading when the caught error is actually the routine `SoulLoadError` from `catchTags`
- Minor formatting inconsistencies in log output patterns
- One missed `getErrorMessage` call at Site 3 (line 342) — uses `e.message` directly (functionally equivalent)

---

## Fixes Worth Doing Now (input for next iteration)

- [ ] **Fix 1: Remove misleading "Unexpected" qualifier from log messages** — `src/loader.ts:283,377`

  The `catchAll` handlers on Sites 2 (`loadSoul`) and 4 (`loadAllSouls`) log `"Unexpected error loading soul"` / `"Unexpected error loading all souls"`, but these handlers fire for **both** truly unexpected typed errors **and** the routine `SoulLoadError` produced by the preceding `catchTags` handlers. When debugging, seeing "Unexpected error" for a routine `SoulNotFoundError` is actively misleading.

  **Fix:** Change `"Unexpected error loading soul"` → `"Error loading soul"` and `"Unexpected error loading all souls"` → `"Error loading all souls"`. This is a text-only change — no logic or structural impact.

  _Flagged by: simplicity reviewer (§2, Finding 2)._

---

## Optional Improvements (deferred)

- **Improvement 1: Eliminate redundant `catchAll` double-wrap on Sites 2 & 4** — `src/loader.ts:281–293, 375–387`

  The `catchAll` after `catchTags` catches the `SoulLoadError` that `catchTags` just produced and wraps it in a _new_ `SoulLoadError`. The specific message IS preserved (via `getErrorMessage` and the `cause` field), so there is zero information loss — this is not a regression. But every error path incurs one extra wrapping level.

  Three options exist to eliminate it: (a) `instanceof` check in `catchAll` to passthrough `SoulLoadError`, (b) remove `catchAll` and add explicit `catchTag("SystemError", ...)` for platform errors, or (c) accept the double-wrap as defense-in-depth.

  **Deferred:** Correct as-is. No test breakage, no contract violation, no info loss. The current safety-net pattern is a valid design choice. Revisit if the extra wrapping is shown to cause confusion in practice.

  _Flagged by: patterns reviewer (minor note), simplicity reviewer (§1, §3)._

- **Improvement 2: Consistent log formatting (separate-arg vs inline)** — `src/loader.ts:283/377 vs 342/418`

  Sites 2 and 4 pass `String(error)` as a second argument to `Effect.logWarning` (`[loader] ...`, `String(error)`), while Sites 1 and 3 inline the error in the message string (`[loader] ...: ${msg}`). Effect-TS concatenates args with a space, so both work — but log output format varies by code path.

  **Deferred:** Cosmetic inconsistency, no functional impact. Standardizing would be nice but requires a project-wide log format decision.

  _Flagged by: simplicity reviewer (§4, Finding 3)._

- **Improvement 3: Use `getErrorMessage` at Site 3 per-soul `catchAll`** — `src/loader.ts:342`

  Uses `e.message` directly instead of `getErrorMessage(e)`. Since `SoulLoadError` is a `Data.TaggedError` with a concrete `.message` field, the result is identical.

  **Deferred:** Functionally equivalent, cosmetic consistency nit. Worth fixing only if touching this line for other reasons.

  _Flagged by: simplicity reviewer (§6, Finding 4)._

---

## Ignore or Defer

| Finding                                                                            | Source                       | Reason                                                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replace Site 1's `catchAll`+`catchAllDefect` with `Effect.option` + `Option.match` | Simplicity reviewer (§7)     | Would discard diagnostic logging at this site. Current explicit handlers are intentionally more informative for debugging.                                                      |
| Remove `catchAll` entirely from Sites 2 & 4 with explicit platform-error handling  | Simplicity reviewer (§7, §5) | Non-trivial refactor that changes the error architecture. The current safety-net pattern is a valid, correct design choice. Not justified for a pattern that's already correct. |
| `fs.exists` guard (line 336) lacks `catchAllDefect`                                | Simplicity reviewer (Obs. B) | Pre-existing code, not part of TP-009 changes. Defect in `fs.exists` is extremely unlikely (kernel-level platform error). Pragmatic exception.                                  |
| `Cause.pretty(Cause.die(defect))` allocates per invocation                         | Simplicity reviewer (Obs. A) | Error-path only allocation — zero performance concern.                                                                                                                          |
| `instanceof SoulLoadError` check in `catchAll`                                     | Patterns reviewer            | `Data.TaggedError` doesn't reliably extend `Error` — would couple to prototype internals. Current approach is more robust.                                                      |

---

## Loop Decision

- [ ] Loop again — remaining fixes justify another iteration
- [x] **Stop** — all critical findings addressed, remaining items are optional

**Rationale:** All three reviewers passed the implementation. The four-site `catchAll` → `catchAll` + `catchAllDefect` replacement is correct: interrupt propagation is restored, the message-loss bug is fixed, all 12 tests pass, and TypeScript is clean.

The one actionable Fix (misleading "Unexpected error" label in log messages — lines 283, 377) is a **trivial text change** that doesn't justify a full loop iteration. It can be applied directly as a follow-up patch or bundled with the next unrelated change to `loader.ts`.

All other findings are:

- **Correct as-is** — the `catchAll` safety net on Sites 2 & 4 is a valid design choice; the double-wrap preserves all information
- **Cosmetic** — log formatting inconsistency, one missed `getErrorMessage` call (functionally equivalent)
- **Deliberately ignored** — `Effect.option` simplification would discard logging; `instanceof` check couples to prototype internals

**Recommendation:** Close the iteration. Apply Fix 1 as a standalone quick patch if desired.
