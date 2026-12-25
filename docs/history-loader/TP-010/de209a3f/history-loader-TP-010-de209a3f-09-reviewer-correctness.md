# Review: Correctness and Regressions — DRY Changes in `src/loader.ts`

**Date:** 2026-05-16
**Base commit:** de209a3f
**Target file:** `src/loader.ts` (now 439 lines, +6 net)
**Previous steps:** 07-handoff-plan.md → 08-worker-implementation.md

---

## Review Scope

Verify that the DRY/correctness changes (removing `catchAll`, adding `catchTags` for `SystemError`/`BadArgument`, extracting `soulLoadError()` helper) are correct and regression-free.

---

## Findings

### 1. ✅ Empty-results `SoulLoadError` still produced in `loadAllSouls`

The zero-results check was moved from inside the `Effect.gen` body (old lines ~333–336) to a `.pipe(Effect.flatMap(...))` step. Both are functionally equivalent:

**Before:** inside gen body, after the results loop:

```typescript
if (results.length === 0) {
  return yield * Effect.fail(new SoulLoadError({ message: "No souls found in any search path." }));
}
```

**After:** as a pipeline step at `loader.ts:336–340`:

```typescript
Effect.flatMap((results: SoulManifest[]) =>
  results.length > 0
    ? Effect.succeed(results)
    : Effect.fail(soulLoadError("No souls found in any search path.")),
),
```

The `flatMap` only runs on the success channel, and it produces `SoulLoadError` on empty results. **Behavior preserved.** ✅

---

### 2. ✅ Removing `catchAll` from `loadSoul` — no unhandled typed errors

#### Error sources traced

All `yield*` calls in the `loadSoul` body (`loader.ts:196–226`) and their error types:

| Source                           | Error types                                                            | Location            |
| -------------------------------- | ---------------------------------------------------------------------- | ------------------- |
| `resolveSoulPath(soulName)`      | `SoulNotFoundError`, `NoSoulsFoundError`, `SystemError`, `BadArgument` | `loader.ts:197`     |
| `readJsonFile(fs, manifestPath)` | `FileSystemError`, `ManifestParseError`                                | `loader.ts:203`     |
| `readTextFile(fs, ...)` × 10     | `FileSystemError`                                                      | `loader.ts:206–225` |
| `fs.exists(avatarFullPath)`      | `SystemError`, `BadArgument`                                           | `loader.ts:228`     |

#### catchTags handlers covering every error type (`loader.ts:234–262`)

| catchTags key        | Coverage                                                     | New?    |
| -------------------- | ------------------------------------------------------------ | ------- |
| `SoulNotFoundError`  | Maps to `SoulLoadError` (with `soulName`)                    | No      |
| `NoSoulsFoundError`  | Maps to `SoulLoadError` via `soulLoadError()`                | No      |
| `ManifestParseError` | Maps to `SoulLoadError` via `soulLoadError()`                | No      |
| `FileSystemError`    | Maps to `SoulLoadError` via `soulLoadError()`                | No      |
| `SystemError`        | Logs WARNING + maps to `SoulLoadError` via `soulLoadError()` | **Yes** |
| `BadArgument`        | Logs WARNING + maps to `SoulLoadError` via `soulLoadError()` | **Yes** |

After `catchTags`, error channel is `SoulLoadError` only. Then `catchAllDefect` (`loader.ts:263–274`) handles defects → `SoulLoadError`.

**No unhandled typed errors.** ✅

#### Verification: `PlatformError` has exact 2 variants

Confirmed from `node_modules/@effect/platform/src/Error.ts`:

```typescript
export type PlatformError = BadArgument | SystemError;
```

Only two variants exist. Both are handled in `catchTags`. ✅

---

### 3. ✅ Removing `catchAll` from `loadAllSouls` — no unhandled typed errors

#### Error sources in the gen body (`loader.ts:320–330`)

| Source                                      | Error types                  | Wrapped?                                                                 |
| ------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| `fs.exists(resolvedBase)`                   | `SystemError`, `BadArgument` | No                                                                       |
| `fs.readDirectory(resolvedBase)`            | `SystemError`, `BadArgument` | No                                                                       |
| `fs.exists(soulJsonPath)`                   | `SystemError`, `BadArgument` | **Yes** — `.pipe(Effect.catchAll(() => Effect.succeed(false)))` swallows |
| `loadSoul(entry, level)` → `catchAll`       | `SoulLoadError` → null       | **Yes** — per-soul catchAll logs and returns null                        |
| `loadSoul(entry, level)` → `catchAllDefect` | defect → null                | **Yes** — per-soul catchAllDefect logs and returns null                  |

#### Pipeline after gen body (`loader.ts:331–365`)

| Step                                             | What it does                             | Error contribution   |
| ------------------------------------------------ | ---------------------------------------- | -------------------- |
| `Effect.flatMap`                                 | Empty check → `SoulLoadError` or success | Adds `SoulLoadError` |
| `Effect.catchTags({ SystemError, BadArgument })` | Logs WARNING + maps to `SoulLoadError`   | Both handled         |
| `Effect.catchAllDefect`                          | Logs ERROR + maps to `SoulLoadError`     | Defects handled      |

After the full pipeline: **error channel is `SoulLoadError` only.** ✅

---

### 4. ✅ `SystemError` and `BadArgument` still properly caught and wrapped

Both are caught in `catchTags` in both functions:

**`loadSoul`** (`loader.ts:249–262`):

```typescript
SystemError: (error) =>
  Effect.gen(function* () {
    yield* Effect.logWarning(
      `[loader] File system error loading soul "${soulName}"`,
      String(error),
    );
    return yield* Effect.fail(
      soulLoadError(`File system error: ${getErrorMessage(error)}`, error),
    );
  }),
BadArgument: (error) =>
  Effect.gen(function* () {
    yield* Effect.logWarning(
      `[loader] Bad argument loading soul "${soulName}"`,
      String(error),
    );
    return yield* Effect.fail(
      soulLoadError(`Bad argument: ${getErrorMessage(error)}`, error),
    );
  }),
```

**`loadAllSouls`** (`loader.ts:343–356`): Same pattern, with "souls" plural.

Both handlers:

1. Log a WARNING with the original error
2. Wrap in `SoulLoadError` via `soulLoadError()` (with cause preserved)

**No regressions.** ✅

---

### 5. ⚠️ Test assertions — all compatible, but can't execute

All 12 test assertions in `tests/services/loader.test.ts` are compatible with the changes:

| Test                   | Assertion                            | Compatible?                     |
| ---------------------- | ------------------------------------ | ------------------------------- |
| 7 — missing soul       | `result._tag === "SoulLoadError"`    | ✅ Same error type              |
| 7 — missing soul       | `typeof result.message === "string"` | ✅ `message` is required string |
| 9 — malformed JSON     | `result._tag === "SoulLoadError"`    | ✅ Same error type              |
| 9 — malformed JSON     | `typeof result.message === "string"` | ✅ `message` is required string |
| 10 — empty directory   | `result._tag === "SoulLoadError"`    | ✅ Same error type              |
| 10 — empty directory   | `typeof result.message === "string"` | ✅ `message` is required string |
| 11 — permission denied | `result._tag === "SoulLoadError"`    | ✅ Same error type              |
| 11 — permission denied | `typeof result.message === "string"` | ✅ `message` is required string |

**No test asserts on specific error message text**, so the message change from the double-wrap fix (e.g., `"Error loading soul: Soul \"x\" not found."` → `"Soul \"x\" not found."`) does not break any test.

**Cannot run tests** due to pre-existing vitest infrastructure issue (`TypeError: Cannot read properties of undefined (reading 'config')`) — confirmed on unmodified base commit. This is not caused by the changes.

---

### 6. ✅ Error channel is `SoulLoadError` only — no new error types

Traced all 4 public API methods:

| Method         | Final error channel | Evidence                                                                                       |
| -------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| `loadSoul`     | `SoulLoadError`     | `catchTags` handles 6 tags → `SoulLoadError`; `catchAllDefect` → `SoulLoadError`               |
| `loadAllSouls` | `SoulLoadError`     | `flatMap` → `SoulLoadError`; `catchTags` → `SoulLoadError`; `catchAllDefect` → `SoulLoadError` |
| `getSoul`      | `SoulLoadError`     | Inner `resolveSoulPath` errors swallowed by `catchAll`; `loadSoul` returns `SoulLoadError`     |
| `listSouls`    | `never`             | Pure cache read, no I/O                                                                        |

**No new error types introduced.** ✅

---

## Additional Observations

### A. Minor inconsistency: `catchAllDefect` blocks don't use `soulLoadError()` helper

The `catchAllDefect` handlers in both `loadSoul` (`loader.ts:263–274`) and `loadAllSouls` (`loader.ts:357–365`) still use the old constructor form:

```typescript
new SoulLoadError({
  message: `Defect loading soul "${soulName}"`,
  cause: defect,
});
```

Instead of the available `soulLoadError(message, cause)` helper. This is **cosmetic only** — no behavioral difference. The helper returns the same `SoulLoadError` instance shape. Not a regression. Recommend a follow-up if consistency matters.

### B. Error message change from double-wrap fix

The message in the `SoulNotFoundError` → `SoulLoadError` path changed from:

- Old: `"Error loading soul: Soul \"x\" not found."` (via catchAll wrapping)
- New: `"Soul \"x\" not found."` (direct from catchTags)

No test or consumer in the codebase asserts on message text (verified via grep). Low risk.

### C. Risk: Future `@effect/platform` variants

As noted in the implementation report, if a new `PlatformError` variant is added beyond `SystemError | BadArgument`, it would leak through the `catchTags` (not caught) and appear as an unhandled error type in TypeScript. This is an accepted risk — the current `@effect/platform` source confirms exactly 2 variants. Adding a `catchAll` with `instanceof SoulLoadError` guard would be more robust against future additions, but the current approach is cleaner and correct today.

---

## Summary

| Check                                        | Result             | Evidence                                                                                       |
| -------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| Empty-results `SoulLoadError` preserved      | ✅                 | `flatMap` at line 336–340 produces same error                                                  |
| `loadSoul` — no unhandled errors             | ✅                 | 6 catchTags tags cover all sources; `catchAllDefect` covers defects                            |
| `loadAllSouls` — no unhandled errors         | ✅                 | 2 catchTags tags cover all sources; per-soul errors swallowed                                  |
| `SystemError`/`BadArgument` caught & wrapped | ✅                 | Lines 249–262 (loadSoul), 343–356 (loadAllSouls)                                               |
| All 12 tests still valid                     | ✅ (can't execute) | Assertions compatible; failures pre-existing vitest infra issue                                |
| Error channel is `SoulLoadError` only        | ✅                 | All 4 methods traced; no new error types                                                       |
| `soulLoadError()` helper used consistently   | ⚠️                 | Used in 6 catchTags sites; **not** used in 2 catchAllDefect blocks (minor, no behavioral diff) |

**Verdict: No correctness regressions found. All changes are sound.** The error flow is correctly typed, all error sources are covered, and the public error contract (`SoulLoadError` only) is preserved.
