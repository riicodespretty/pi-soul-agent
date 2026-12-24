# Review: Error Handling Changes in `src/loader.ts`

**Review type:** Correctness & Regressions
**Scope:** `src/loader.ts` — 4 error handling changes
**Date:** 2026-05-16
**Status:** PASS — no regressions found

---

## 1. Test Contract Preservation (SoulLoadError.\_tag, SoulLoadError.message)

**Verdict: ✅ Preserved**

All 12 tests pass. The `SoulLoadError` contract is maintained at every exit point:

| Site                                                       | `_tag`                                     | `message` type                        | Evidence |
| ---------------------------------------------------------- | ------------------------------------------ | ------------------------------------- | -------- |
| `loadSoul` — `catchTags` handlers (lines 253–280)          | `"SoulLoadError"` (via `Data.TaggedError`) | `string` (template literals)          | Verified |
| `loadSoul` — `catchAll` (lines 281–294)                    | Same                                       | `string` via `getErrorMessage(error)` | Verified |
| `loadSoul` — `catchAllDefect` (lines 295–308)              | Same                                       | `string` (hardcoded + name)           | Verified |
| `loadAllSouls` body — direct `Effect.fail` (lines 366–370) | Same                                       | `string` (hardcoded)                  | Verified |
| `loadAllSouls` — `catchAll` (lines 375–388)                | Same                                       | `string` via `getErrorMessage(error)` | Verified |
| `loadAllSouls` — `catchAllDefect` (lines 389–402)          | Same                                       | `string` (hardcoded)                  | Verified |

**Test 7, 9, 10, 11** each assert `result._tag === "SoulLoadError"` and `typeof result.message === "string"` — all pass. ✅

---

## 2. Interrupt Propagation

**Verdict: ✅ Fixed — interrupts propagate at all 4 sites**

| Site (old pattern)                                     | New pattern                                       | Interrupt behavior                                                             |
| ------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| `getSoul` — bare `catchAll(() => succeed(null))`       | `catchAll(logDebug)` + `catchAllDefect(logError)` | Neither catches `Interrupt` → propagates                                       |
| `loadSoul` outer — `catchAllCause`                     | `catchAll` + `catchAllDefect`                     | Neither catches `Interrupt` → propagates                                       |
| `loadAllSouls` per-soul — `catchAll` + `catchAllCause` | `catchAll` + `catchAllDefect`                     | `catchAllDefect` does NOT catch `Interrupt` (vs old `catchAllCause` which did) |
| `loadAllSouls` outer — `catchAllCause`                 | `catchAll` + `catchAllDefect`                     | Neither catches `Interrupt` → propagates                                       |

**Key:** `Effect.catchAllDefect` only catches `Die` leaves, not `Interrupt`. `Effect.catchAll` only catches `Fail` leaves, not `Interrupt`. The old `catchAllCause` caught everything including `Interrupt`. **All four sites now properly propagate fiber cancellation signals.** ✅

The highest-value fix is **Site 3** (`loadAllSouls` per-soul, lines 348–355): the tight per-soul loop no longer silently swallows interrupts. A fiber cancellation during iteration now propagates cleanly.

---

## 3. Log Level Correctness

**Verdict: ✅ All correct**

| Site                                    | Handler                               | Log Level | Expected errors?                       | Correct? |
| --------------------------------------- | ------------------------------------- | --------- | -------------------------------------- | -------- |
| `getSoul` — resolveSoulPath (line 418)  | `catchAll` — expected lookup failures | `DEBUG`   | Yes (SoulNotFoundError is expected)    | ✅       |
| `getSoul` — resolveSoulPath (line 426)  | `catchAllDefect` — defects            | `ERROR`   | No                                     | ✅       |
| `loadSoul` outer (line 283)             | `catchAll` — unexpected typed errors  | `WARNING` | Partially (includes catchTags results) | ✅       |
| `loadSoul` outer (lines 297–299)        | `catchAllDefect` — defects            | `ERROR`   | No                                     | ✅       |
| `loadAllSouls` per-soul (line 342)      | `catchAll` — per-soul failures        | `WARNING` | Yes (expected skip)                    | ✅       |
| `loadAllSouls` per-soul (lines 350–352) | `catchAllDefect` — defects            | `ERROR`   | No                                     | ✅       |
| `loadAllSouls` outer (line 377)         | `catchAll` — unexpected typed errors  | `WARNING` | Partially                              | ✅       |
| `loadAllSouls` outer (lines 391–393)    | `catchAllDefect` — defects            | `ERROR`   | No                                     | ✅       |

No defects are logged at `WARNING` anywhere. All expected/typed errors are `DEBUG` or `WARNING`. ✅

---

## 4. `getSoul` Still Works When `resolveSoulPath` Fails

**Verdict: ✅ Correct**

`getSoul` (lines 412–448) after changes:

```
res = yield* resolveSoulPath(soulName).pipe(
  catchAll(→ logDebug, return null),      // lines 416–423
  catchAllDefect(→ logError, return null), // lines 424–432
)
cacheKey = res ? pathSvc.basename(res) : soulName   // line 434
```

- If `resolveSoulPath` fails with `SoulNotFoundError` or `NoSoulsFoundError`: `catchAll` returns `null` → `cacheKey = soulName` (fallback) → cache miss → falls through to `loadSoul(soulName, level)` on line 444 → `loadSoul` calls `resolveSoulPath` again and produces `SoulLoadError` ✅
- If `resolveSoulPath` defects: `catchAllDefect` returns `null` → same fallback path ✅
- If `resolveSoulPath` succeeds: `cacheKey = basename(res)` → normal cache lookup → hit or miss as before ✅

**Behavior is identical to the old code** (old: bare `catchAll(() => succeed(null))`), with added logging. ✅

---

## 5. `loadAllSouls` Gracefully Skips Per-soul Failures

**Verdict: ✅ Correct**

Per-soul handler (lines 339–357):

```
loadSoul(entry, level).pipe(
  catchAll((e) => {
    logWarning(`Failed to load soul "${entry}": ${e.message}`)
    return null                         // skip this soul
  }),
  catchAllDefect((defect) => {
    logError(`Defect loading soul "${entry}"`)
    return null                         // skip this soul
  }),
)
```

Both catch handlers return `null`, and the `if (result)` guard on line 359 skips `null` entries. This is the same skip-on-failure behavior as the old code. ✅

**One note:** The `catchAllDefect` in `loadAllSouls` per-soul (lines 348–355) is technically a safety net — `loadSoul`'s own `catchAllDefect` (lines 295–308) already catches all defects and re-fails as `SoulLoadError`. So defects from `loadSoul` are caught by `catchAll` in the per-soul handler, not `catchAllDefect`. This is harmless defense-in-depth, not a bug.

---

## 6. No Redundant `catchAll` + `catchAllCause` Pairs

**Verdict: ✅ No redundant pairs**

All four sites now use `catchAll` + `catchAllDefect` — complementary handlers that cover disjoint causes:

- `catchAll` → `Fail` leaves (typed errors) only
- `catchAllDefect` → `Die` leaves (defects) only
- Neither catches `Interrupt` (fiber cancellation) → propagates

No site has both `catchAll` and `catchAllCause` for the same effect. The only remaining `catchAll` is the pre-existing `fs.exists` guard (line 336), which is a typed-error catch for `PlatformError` — not part of this change, and not problematic.

**Removed:** `Cause.isDieType` is no longer used anywhere (verified via grep). ✅

---

## 7. No Remaining Bare `catchAll(() => succeed(null))` or `catchAllCause(() => succeed(null))`

**Verdict: ✅ All anti-patterns removed**

| Old pattern                                                               | Location (old)            | Status                                                                 |
| ------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------- |
| `catchAll(() => succeed(null as string \| null))` — bare, no logging      | `getSoul` resolveSoulPath | **Replaced** with `catchAll(logDebug)` + `catchAllDefect(logError)` ✅ |
| `catchAllCause` with `Cause.isDieType` — catches interrupts, message-loss | `loadSoul` outer          | **Replaced** with `catchAll` + `catchAllDefect` ✅                     |
| `catchAllCause` — catches interrupts in per-soul loop                     | `loadAllSouls` per-soul   | **Replaced** with `catchAllDefect` ✅                                  |
| `catchAllCause` with `Cause.isDieType` — catches interrupts, message-loss | `loadAllSouls` outer      | **Replaced** with `catchAll` + `catchAllDefect` ✅                     |

**Only surviving `catchAll(λ no-arg)`:** Line 336 — `fs.exists(soulJsonPath).pipe(Effect.catchAll(() => Effect.succeed(false)))`. This is a typed-error catch for `PlatformError` from `@effect/platform`'s `fs.exists`. It is **not** the anti-pattern because:

- It catches typed `Fail` only (interrupts/defects propagate) ✅
- The `fs.exists` call is specifically expected to handle platform errors gracefully ✅
- Part of the original code, not the TP-009 changes ✅

---

## Summary

| Check                                      | Result                                              |
| ------------------------------------------ | --------------------------------------------------- |
| ✅ Error contracts (`_tag`, `message`)     | Preserved                                           |
| ✅ Interrupt propagation                   | Restored at all 4 sites                             |
| ✅ Log levels                              | DEBUG/WARNING for expected/typed, ERROR for defects |
| ✅ `getSoul` with failed resolveSoulPath   | Works correctly                                     |
| ✅ `loadAllSouls` per-soul skip            | Graceful skip preserved                             |
| ✅ Redundant catching                      | None found                                          |
| ✅ Bare `catchAll(null)` / `catchAllCause` | All removed                                         |
| ✅ Tests                                   | 12/12 pass                                          |
| ✅ TypeScript                              | No errors in `loader.ts`                            |

**0 regressions found. All 4 error handling changes are correct.**
