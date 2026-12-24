# Code Context — `src/loader.ts` Redundancy Scout

## Files Examined

1. `src/loader.ts` (full file, 398 lines) — primary target
2. `src/errors.ts` (lines 1–41) — error type definitions
3. `src/services/soul-fs.ts` (lines 36–66) — `expandHome` function

## Key Findings (summary)

### Double-wrap Bug

- **Site 2** (lines 252–258): `loadSoul.catchAll` catches `SoulLoadError` from `catchTags` and wraps it in another `SoulLoadError` — 2 layers of redundant wrapping.
- **Site 4** (lines 340–348): `loadAllSouls.catchAll` catches `SoulLoadError` from zero-results check and wraps it in another `SoulLoadError`.
- Consumer must unwrap 2 `SoulLoadError` layers before reaching the meaningful error (3–4 levels deep total).

### Inconsistent Error Formatting

- Line 306: `e.message` used directly instead of `getErrorMessage(e)` — `undefined` for non-Error values.
- Lines 253, 341: "Unexpected" label on routine expected errors.
- Three different error-arg patterns in log calls across the file.

### Repeated catchAllDefect Pattern

- 4 occurrences (lines 267, 318, 356, 391), ~85% identical boilerplate.
- `Cause.pretty(Cause.die(defect))` repeated 4×.
- Extractable to a single `logDefect(message, defect)` helper.

### Directory Scanning Duplication

- `getAllSoulsInternal` (lines 114–135) and `loadAllSouls` (lines 289–339) both iterate `SOUL_SEARCH_PATHS` with nearly identical logic.

## Start Here

Open `src/loader.ts` and focus on the error-handling chains at the bottom of `loadSoul` (lines 206–269) and `loadAllSouls` (lines 298–359). The double-wrap issue is the highest-severity finding.

## Constraints

- `SoulLoadError` is the single consumer-facing error type (by design).
- Removing the outer `catchAll` in `loadSoul` would require ensuring `catchTags` is truly exhaustive of body error types.
- The `getAllSoulsInternal` function is also used by `resolveSoulPath` for fuzzy matching — cannot remove it without refactoring `loadAllSouls` to reuse it.

See full findings: `docs/TP-010/de209a3f/02-scout-local.md`
