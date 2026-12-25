# Review: Simplicity and Maintainability — Error Handling in `src/loader.ts`

**Reviewer:** Simplicity reviewer (review-only, no edits)
**Scope:** `src/loader.ts` — 4 error handling changes
**Date:** 2026-05-16

---

## Summary

The implementation is correct and coherent. All 12 tests pass. The changes follow a consistent `catchAll` + `catchAllDefect` pattern that is well-documented in Effect-TS best practices. Two minor concerns exist around redundant catching and logging consistency, but neither is a blocker.

---

## 1. Are the error handling changes the minimum necessary improvement?

**Mixed — Sites 2 and 4 add one extra combinator beyond the minimum.**

| Site                              | Minimum change                                                     | Actual change                                    | Assessment                                                                                                                                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** — `getSoul` resolveSoulPath | `Effect.option` + `Option.match` _(per researcher recommendation)_ | `catchAll`(DEBUG) + `catchAllDefect`(ERROR)      | Slightly more code than the minimum, but adds diagnostic logging that aids debugging. Acceptable trade-off.                                                                                                                                          |
| **2** — `loadSoul` outer          | `catchAllDefect` only _(per researcher Option C)_                  | `catchAll`(WARNING) + `catchAllDefect`(ERROR)    | **One extra combinator.** The `catchAll` catches both unexpected typed errors (e.g., `PlatformError` from `@effect/platform`) AND `SoulLoadError` from `catchTags`. The safety-net role is valid, but double-capturing `SoulLoadError` is redundant. |
| **3** — `loadAllSouls` per-soul   | `s/catchAllCause/catchAllDefect`                                   | Same — `catchAllDefect` replaces `catchAllCause` | ✅ Minimal. One-word change.                                                                                                                                                                                                                         |
| **4** — `loadAllSouls` outer      | `catchAllDefect` only _(per researcher Option B)_                  | `catchAll`(WARNING) + `catchAllDefect`(ERROR)    | **One extra combinator.** Same redundant double-catch as Site 2.                                                                                                                                                                                     |

**Finding:** Sites 2 and 4 include a `catchAll` handler that double-catches the `SoulLoadError` just produced by `catchTags`. This is the most significant simplicity concern.

---

## 2. Is the code still easy to read and understand?

**Yes.** The `.pipe()` chains read top-to-bottom in a clear order: `catchTags` → `catchAll` → `catchAllDefect`. Each handler has a single responsibility. The `Effect.gen` wrappers, while verbose for simple handlers, are standard Effect-TS boilerplate and consistent across all sites.

One readability concern:

- **Line 281 (`loadSoul` catchAll):** The log message says `"Unexpected error loading soul"` but this handler fires for BOTH unexpected typed errors (truly unexpected) AND `SoulLoadError` from `catchTags` (expected). A reader seeing "Unexpected error" in a log would be misled when the error is actually the routine `"Soul 'foo' not found."` re-wrapped. Consider rephrasing to `"Error loading soul (unhandled type)"` or similar if the `catchAll` stays.

- **Line 375 (`loadAllSouls` catchAll):** Same issue — `"Unexpected error loading all souls"` fires when the body's `"No souls found in any search path."` `SoulLoadError` flows through. This is not an "unexpected" error; it's the standard empty-set case.

---

## 3. Are there any redundant catch patterns?

**Yes — Sites 2 and 4 have a partially redundant `catchAll`.**

The flow in Sites 2 (`loadSoul`, line 281) and 4 (`loadAllSouls`, line 375):

```
Body error (typed)
  → catchTags catches known tags, re-fails as SoulLoadError
    → catchAll catches the SoulLoadError from catchTags  ← REDUNDANT
      → wraps in another SoulLoadError with getErrorMessage(error)
        → caller receives double-wrapped SoulLoadError
```

The specific message IS preserved via `getErrorMessage(error)` (line 289, 383), so no information is lost. But the `catchAll` serves dual purpose:

| Purpose                                                        | Necessary?                                          |
| -------------------------------------------------------------- | --------------------------------------------------- |
| Safety net for unexpected typed errors (e.g., `PlatformError`) | ✅ Yes — these aren't in `catchTags`                |
| Re-catching `SoulLoadError` from `catchTags`                   | ❌ No — `SoulLoadError` could flow through directly |

A more minimal approach (Option C from research) would remove the `catchAll` and handle unexpected typed errors more precisely (e.g., `catchTag("SystemError", ...)` or `Effect.mapError` inside the body). This would eliminate the double-catch entirely.

**Current effect:** No information loss, but one extra wrapping level on every `loadSoul`/`loadAllSouls` error path.

**Site 3 (`loadSoul` per-soul, line 339–348):** No redundancy. `catchAll` catches `SoulLoadError` (expected), `catchAllDefect` catches defects. Both are distinct and necessary.

**Line 336 (`fs.exists` guard):** Bare `Effect.catchAll(() => Effect.succeed(false))` — no defect separation. This is a pre-existing pattern (not part of the 4 changes). It's a pragmatic exception as documented in the research, but a future cleanup could add `catchAllDefect` for consistency.

---

## 4. Is the error message formatting consistent?

**Mostly consistent, with minor inconsistencies.**

### Log message format comparison

| Handler                                | Log format                                                                 | Error detail style                      |
| -------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------- |
| Site 1 catchAll (line 418)             | `[loader] resolveSoulPath failed for "${name}": ${getErrorMessage(error)}` | **Inlined** in message string           |
| Site 2 catchAll (line 283)             | `[loader] Unexpected error loading soul "${name}"`, `String(error)`        | **Separate arg** to `Effect.logWarning` |
| Site 3 inner catchAll (line 342)       | `[loader] Failed to load soul "${entry}": ${e.message}`                    | **Inlined** in message string           |
| Site 3 inner catchAllDefect (line 350) | `[loader] Defect loading soul "${entry}"`, `Cause.pretty(...)`             | Separate arg                            |
| Site 4 catchAll (line 377)             | `[loader] Unexpected error loading all souls`, `String(error)`             | Separate arg                            |
| All catchAllDefect sites               | `[loader] Defect ...`, `Cause.pretty(Cause.die(defect))`                   | Consistent ✅                           |

**Inconsistencies:**

1. **Separate arg vs inline** (line 283, 377 vs line 342, 418): Sites 2 and 4 pass `String(error)` as a second argument to `Effect.logWarning`, while Sites 1 and 3 inline the error message. Effect-TS's logger concatenates arguments with a space separator, so both work. But this creates different log output formats depending on which code path fired.

2. **`getErrorMessage` vs direct `.message`** (line 342): Site 3's per-soul `catchAll` uses `e.message` directly instead of `getErrorMessage(e)`. Since `SoulLoadError` is a `Data.TaggedError` with a `.message` field, the result is equivalent. But it's a missed opportunity for consistency.

3. **"Unexpected" qualifier** (lines 283, 377): As noted in §2, the word "Unexpected" is misleading when the caught error is actually the routine `SoulLoadError` from `catchTags`.

---

## 5. Are there any unnecessary abstractions or indirections?

**No.** The code uses:

- `getErrorMessage` helper (line 34) — simple, 3 lines, reused at 5 call sites. Appropriate abstraction.
- `Cause.pretty(Cause.die(defect))` — standard Effect-TS pattern for defect formatting. Used consistently at all 4 defect sites.
- `Effect.gen(function* () { ... })` wrappers — standard Effect-TS pattern. Even simple `return null` handlers use this, which adds boilerplate but is idiomatic and consistent.

No unnecessary layers of indirection.

---

## 6. Is the `getErrorMessage` helper still used consistently?

**Mostly yes. One missed call site.**

| Site                                          | Uses `getErrorMessage`?          | Line    |
| --------------------------------------------- | -------------------------------- | ------- |
| Site 1 catchAll (log)                         | ✅                               | 419     |
| Site 2 catchTags (ManifestParseError message) | ✅                               | 269     |
| Site 2 catchTags (FileSystemError message)    | ✅                               | 276     |
| Site 2 catchAll (SoulLoadError message)       | ✅                               | 289     |
| **Site 3 catchAll (log)**                     | **Uses `e.message` directly** ❌ | **342** |
| Site 4 catchAll (SoulLoadError message)       | ✅                               | 383     |

**Finding:** Line 342 uses `e.message` instead of `getErrorMessage(e)`. Since `SoulLoadError` is a `Data.TaggedError` with a concrete `.message` field, the result is identical. Not a bug — a consistency nit.

---

## 7. Could any catch block be simplified while preserving correctness?

**Yes — three sites could be simplified.**

### Site 1 (lines 416–428): Replace two handlers with `Effect.option`

Current (29 lines):

```typescript
const res =
  yield *
  resolveSoulPath(soulName).pipe(
    Effect.catchAll((error) =>
      Effect.gen(function* () {
        yield* Effect.logDebug(
          `[loader] resolveSoulPath failed for "${soulName}": ${getErrorMessage(error)}`,
        );
        return null as string | null;
      }),
    ),
    Effect.catchAllDefect((defect) =>
      Effect.gen(function* () {
        yield* Effect.logError(
          `[loader] Defect in resolveSoulPath for "${soulName}"`,
          Cause.pretty(Cause.die(defect)),
        );
        return null as string | null;
      }),
    ),
  );
```

Alternative (8 lines, preserves logging):

```typescript
const res = yield * Effect.option(resolveSoulPath(soulName));
const cacheKey = Option.match(resOpt, {
  onNone: () => soulName,
  onSome: (path) => pathSvc.basename(path),
});
```

This is shorter, more idiomatic, and preserves interrupt safety. However, the current approach adds diagnostic logging (DEBUG for expected failures, ERROR for defects). If logging is valued, the current approach is defensible — it's more explicit about what's happening.

**Simplification possible but requires discarding logging at this site.** Accept either way.

### Sites 2 (lines 281–293) and 4 (lines 375–387): Remove `catchAll`, keep only `catchAllDefect`

The `catchAll` on Sites 2 and 4 serves as a safety net for unexpected typed errors. It could be removed if those errors are handled more precisely:

- Add `Effect.catchTag("SystemError", ...)` after `catchTags` to handle `@effect/platform` platform errors
- Or add `Effect.mapError` inside the `Effect.gen` body to convert `PlatformError` → `FileSystemError` (consistent with how `readJsonFile`/`readTextFile` already work)

After that, only `catchAllDefect` is needed after `catchTags`. This would:

- Eliminate the double-catch of `SoulLoadError` from `catchTags`
- Remove the misleading "Unexpected error" log messages
- Let specific messages flow through directly

**Simplification recommended but not required.** The safety net pattern is also valid; it just adds one wrapping level.

---

## 8. Is the overall structure of the error handling still coherent?

**Yes.** The four-site pattern follows a clear architecture:

```
[Boundary]        [Interior]          [Fallback]
catchTags  ───→   catchAll     ───→   catchAllDefect
(known tags)      (typed safety net)  (defects only)
  │                 │                  │
  └──→ SoulLoadError                   └──→ SoulLoadError
       (specific msg)                       (defect msg)
```

- `catchTags` handles the 4 known internal error types (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`) — lines 252–279
- `catchAll` catches remaining typed errors (safety net) — lines 281–293
- `catchAllDefect` catches unexpected defects — lines 295–306
- Interrupts propagate through untouched ✅
- All paths converge on `SoulLoadError` as the single consumer-facing error type ✅
- `getErrorMessage` is used to extract human-readable messages ✅
- Logging levels: DEBUG for expected resolution failures (Site 1), WARNING for typed errors (Sites 2, 3, 4), ERROR for defects (all sites) ✅

The structure is coherent and follows Effect-TS best practices for interior-code error handling.

---

## Additional Observations

### A. `Cause.pretty(Cause.die(defect))` — consistent but allocates

All four defect handlers use `Cause.pretty(Cause.die(defect))` for formatting. This is correct and consistent. Each invocation allocates a `Cause.Die` leaf just for pretty-printing. On error paths only, so no performance concern. ✅

### B. `fs.exists` guard at line 336 — pre-existing inconsistency

Line 336:

```typescript
const hasSoul = yield * fs.exists(soulJsonPath).pipe(Effect.catchAll(() => Effect.succeed(false)));
```

This bare `catchAll` was not part of the 4 changes. It remains as a pragmatic `fs.exists` guard. It doesn't separate defects from typed errors — a defect in `fs.exists` would be silently converted to `false`. This is a pre-existing issue, not introduced by this PR.

### C. No `SoulLoadError` instanceof check in `catchAll` (Sites 2, 4)

One way to eliminate the double-catch without removing the safety net would be an instanceof-style check inside `catchAll`:

```typescript
Effect.catchAll((error) => {
  // Forward SoulLoadError directly without re-wrapping
  if (/* error is SoulLoadError */) return Effect.fail(error);
  // Wrap unexpected errors
  return Effect.fail(new SoulLoadError({ ... }));
})
```

However, Effect-TS `Data.TaggedError` classes are not JS `Error` subclasses unless explicitly extending `Error`. Checking `error instanceof SoulLoadError` may not work reliably — it depends on `Data.TaggedError`'s prototype chain. This approach would introduce coupling to the error class prototype and is not recommended. The current approach (accepting the double-wrapping) is simpler and more robust.

---

## Verdict

| Criterion                                | Rating                                        | Key Issue                                                                  |
| ---------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------- |
| 1. Minimum necessary improvement         | ⚠️ Acceptable (+1 combinator on 2 of 4 sites) | Sites 2, 4 could use `catchAllDefect` only                                 |
| 2. Easy to read and understand           | ✅ Good                                       | Clear `.pipe()` chains, single responsibilities                            |
| 3. Redundant catch patterns              | ⚠️ Minor                                      | Sites 2, 4 double-catch `SoulLoadError` from `catchTags`                   |
| 4. Error message formatting consistent   | ⚠️ Minor                                      | Mixed inline vs. separate-arg logging; "Unexpected" qualifier misleading   |
| 5. Unnecessary abstractions/indirections | ✅ None                                       | `getErrorMessage` and `Cause.pretty(Cause.die(defect))` appropriate        |
| 6. `getErrorMessage` used consistently   | ⚠️ Minor                                      | Site 3 line 342 uses `e.message` instead                                   |
| 7. Catch blocks simplifiable             | ⚠️ Possible                                   | Sites 2, 4 — remove `catchAll` if unexpected errors are handled explicitly |
| 8. Overall structure coherent            | ✅ Yes                                        | Consistent 3-layer pattern across all sites                                |

**Overall: Good.** The implementation is correct, tests pass, and the code follows a coherent pattern. The main simplicity concern is the partially redundant `catchAll` on Sites 2 and 4, which adds a wrapping level to every error path. If a future iteration wants to tighten this, removing the `catchAll` and adding explicit `catchTag("SystemError", ...)` or `Effect.mapError` for platform errors would eliminate the double-catch entirely.
