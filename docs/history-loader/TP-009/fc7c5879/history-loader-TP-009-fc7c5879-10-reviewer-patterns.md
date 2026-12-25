# Review: Error Handling Patterns in `src/loader.ts`

**TP-009** · 2026-05-16
**Scope:** `src/loader.ts` — error handling pattern correctness
**Status:** ✅ All 8 checks passed with 1 minor note

---

## Checklist Results

### 1. ✅ Every `catchAllCause` site properly replaced

| Site                                   | Lines   | Old Pattern                          | New Pattern                                   | Status |
| -------------------------------------- | ------- | ------------------------------------ | --------------------------------------------- | ------ |
| **S1** — `getSoul` → `resolveSoulPath` | 415–432 | bare `catchAll(() => succeed(null))` | `catchAll`(DEBUG) + `catchAllDefect`(ERROR)   | ✅     |
| **S2** — `loadSoul` outer              | 281–303 | `catchAllCause` + `Cause.isDieType`  | `catchAll`(WARNING) + `catchAllDefect`(ERROR) | ✅     |
| **S3** — `loadAllSouls` per-soul       | 340–353 | `catchAll` + `catchAllCause`         | `catchAll`(WARNING) + `catchAllDefect`(ERROR) | ✅     |
| **S4** — `loadAllSouls` outer          | 375–397 | `catchAllCause` + `Cause.isDieType`  | `catchAll`(WARNING) + `catchAllDefect`(ERROR) | ✅     |

Additionally, `fs.exists` guard at line 336 uses bare `catchAll(() => Effect.succeed(false))`. This is a platform-call guard in a tight loop, not a domain error handler. It uses `catchAll` (typed errors only), so defects and interrupts still propagate. **Acceptable pragmatic exception.**

### 2. ✅ `Cause.isDieType` removed — no remaining `catchAllCause`

Zero `catchAllCause` instances remain in `src/loader.ts`. The `Cause.isDieType` guard has been removed entirely (was used exclusively inside the two former `catchAllCause` blocks). The `Cause` import is retained for `Cause.die` and `Cause.pretty` in `catchAllDefect` handlers — correct usage.

### 3. ✅ Logging levels appropriate

| Handler                                              | Log Level               | Rationale                                                                                                                      |
| ---------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **S1** `catchAll` (resolveSoulPath typed errors)     | `logDebug` (line 418)   | Path resolution failure is a routine, recoverable condition — just falls back to raw soulName for cache key. DEBUG is correct. |
| **S1** `catchAllDefect` (resolveSoulPath defects)    | `logError` (line 426)   | Unexpected programming defect. ERROR is correct.                                                                               |
| **S2** `catchAll` (loadSoul unexpected typed errors) | `logWarning` (line 283) | Errors that escape `catchTags` are unexpected business conditions. WARNING is correct.                                         |
| **S2** `catchAllDefect` (loadSoul defects)           | `logError` (line 297)   | Programming defects. ERROR is correct.                                                                                         |
| **S3** `catchAll` (per-soul typed failure)           | `logWarning` (line 342) | Expected per-soul load failure — skip and continue. WARNING is correct.                                                        |
| **S3** `catchAllDefect` (per-soul defect)            | `logError` (line 350)   | Unexpected defect. ERROR is correct.                                                                                           |
| **S4** `catchAll` (outer typed error)                | `logWarning` (line 377) | Unexpected typed error at boundary. WARNING is correct.                                                                        |
| **S4** `catchAllDefect` (outer defect)               | `logError` (line 391)   | Programming defect at boundary. ERROR is correct.                                                                              |

All levels follow the convention: **WARNING/DEBUG for typed errors (Fail), ERROR for unexpected defects (Die).**

### 4. ✅ No remaining bare `catchAll(() => succeed(null))` or `catchAllCause(() => succeed(null))`

The only bare `catchAll(() => ...)` remaining is line 336:

```typescript
const hasSoul = yield * fs.exists(soulJsonPath).pipe(Effect.catchAll(() => Effect.succeed(false)));
```

This is a **platform guard** (protecting against `fs.exists` failures in a tight loop), not a domain error handler. It uses `catchAll` (typed errors only), so defects and interrupts still propagate. The researcher identified this as a pragmatic exception — confirmed acceptable.

### 5. ✅ Interrupt propagation preserved everywhere

All 4 domain error handler sites use `catchAll` + `catchAllDefect`. Neither combinator catches `Interrupt`:

- `Effect.catchAll` — catches only typed `Fail` causes
- `Effect.catchAllDefect` — catches only `Die` causes
- Fiber cancellation signals (`Interrupt`) pass through all handlers untouched

The `fs.exists` guard at line 336 uses `catchAll` only — interrupts also propagate through.

**Result:** Interrupt propagation is fully restored compared to the original code where `catchAllCause` silently swallowed them (especially critical in the per-soul loop at Site 3).

### 6. ✅ `Effect.logDebug` used correctly (no special Logger requirements)

`Effect.logDebug` appears once at line 418 (Site 1, `catchAll` handler for `resolveSoulPath`). It is a standard Effect built-in — no special `Logger` layer required. The default `ConsoleLogger` provided by `Effect.run*` handles it. If DEBUG level is not configured, the log is silently filtered — acceptable for diagnostics.

### 7. ✅ Error message formatting consistent

| Aspect                   | Pattern                           | Evidence                                     |
| ------------------------ | --------------------------------- | -------------------------------------------- |
| Log prefix               | `[loader] `                       | Lines 283, 297, 342, 350, 377, 391, 418, 426 |
| Soul name quoting        | `"${soulName}"`                   | Lines 255, 295, 302, 342, 350                |
| Unknown error extraction | `getErrorMessage(error)`          | Lines 269, 276, 288, 382, 418                |
| Defect formatting        | `Cause.pretty(Cause.die(defect))` | Lines 298, 351, 392, 427                     |
| Typed error logging      | `String(error)`                   | Lines 284, 377                               |

All `SoulLoadError` message constructions follow the pattern:

- `"${noun} ${verb}: ${detail}"` for error conditions (e.g., `"Error loading soul: ${getErrorMessage(error)}"`)
- `"Defect ${gerund} ${context}"` for defects (e.g., `"Defect loading soul "${soulName}"`)

### 8. ✅ `SoulLoadError` produced with correct structure everywhere

`SoulLoadError` type (`src/errors.ts`):

```
Data.TaggedError("SoulLoadError")<{
  readonly message: string;
  readonly soulName?: string;
  readonly offers?: { matches: string[]; all: string[] };
  readonly cause?: unknown;
}>
```

| Site                                  | Line | `message`                                 | `soulName` | `cause`      |
| ------------------------------------- | ---- | ----------------------------------------- | ---------- | ------------ |
| S2 `catchTags` — `SoulNotFoundError`  | 255  | ✅ `"Soul "${soulName}" not found."`      | ✅         | —            |
| S2 `catchTags` — `NoSoulsFoundError`  | 262  | ✅ `"No souls found in any search path."` | —          | —            |
| S2 `catchTags` — `ManifestParseError` | 268  | ✅ `"Error parsing soul manifest: ..."`   | —          | ✅ `e.cause` |
| S2 `catchTags` — `FileSystemError`    | 275  | ✅ `"File system error: ..."`             | —          | ✅ `e.cause` |
| S2 `catchAll`                         | 288  | ✅ `"Error loading soul: ..."`            | —          | ✅ `error`   |
| S2 `catchAllDefect`                   | 302  | ✅ `"Defect loading soul "${soulName}"`   | ✅         | ✅ `defect`  |
| S4 body                               | 367  | ✅ `"No souls found in any search path."` | —          | —            |
| S4 `catchAll`                         | 382  | ✅ `"Error loading souls: ..."`           | —          | ✅ `error`   |
| S4 `catchAllDefect`                   | 396  | ✅ `"Defect loading all souls"`           | —          | ✅ `defect`  |

All instances include the required `message` field. `cause` is present when wrapping another error. `soulName` is present when soul context is available. ✅

---

## Additional Finding: Minor Double-Wrap (Note, Not Blocker)

The `catchAll` after `catchTags` in both `loadSoul` (lines 281–290) and `loadAllSouls` outer (lines 375–384) catches the `SoulLoadError` produced by the preceding handlers and wraps it in a **new** `SoulLoadError`:

```
loadSoul chain:
  catchTags → SoulLoadError({message: "Soul 'foo' not found.", soulName: "foo"})
    → catchAll → SoulLoadError({message: "Error loading soul: Soul 'foo' not found.", cause: ...})

loadAllSouls outer chain:
  body → SoulLoadError({message: "No souls found in any search path."})
    → catchAll → SoulLoadError({message: "Error loading souls: No souls found in any search path.", cause: ...})
```

**This is NOT message loss** — the specific information is preserved in both the `message` string (via `getErrorMessage`) and the `cause` field. This is a significant improvement over the original bug where `catchAllCause` produced `"Error loading soul: Unexpected error"` with no specific info.

However, it is **redundant wrapping**. The `catchAll` is intended as a safety net for unexpected typed errors that escape `catchTags`, not for the errors that `catchTags` explicitly re-maps. A future improvement could check if the error is already a `SoulLoadError` and re-fail it as-is:

```typescript
Effect.catchAll((error) => {
  if (error instanceof SoulLoadError) {
    return Effect.fail(error); // pass through — already mapped
  }
  // ... wrap unexpected errors
});
```

This is a minor elegance concern, not a correctness issue. All 12 tests pass, and the error contract (`_tag === "SoulLoadError"`, `typeof message === "string"`) is satisfied.

---

## Summary

| Check                                            | Result                                          |
| ------------------------------------------------ | ----------------------------------------------- |
| 1. `catchAllCause` replaced                      | ✅ 4/4 sites                                    |
| 2. `Cause.isDieType` usage                       | ✅ Removed (no `catchAllCause` remains)         |
| 3. Logging levels                                | ✅ All correct (DEBUG/WARNING/ERROR)            |
| 4. Bare `catchAll(null)` / `catchAllCause(null)` | ✅ None remaining (1 acceptable platform guard) |
| 5. Interrupt propagation                         | ✅ Fully preserved                              |
| 6. `Effect.logDebug` usage                       | ✅ Correct, no special Logger needed            |
| 7. Message formatting                            | ✅ Consistent across all sites                  |
| 8. `SoulLoadError` structure                     | ✅ Correct at all construction sites            |
| **Type check**                                   | ✅ No errors in `loader.ts`                     |
| **Tests**                                        | ✅ 12/12 pass                                   |

**Overall: Error handling patterns are correct.**
