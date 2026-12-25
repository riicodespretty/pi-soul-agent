# Context Builder: Phase 2 — Ground-Truth Analysis for `src/loader.ts`

**Date:** 2026-05-16
**Source:** Direct inspection of `src/loader.ts` (433 lines), `src/errors.ts`, `src/services/soul-fs.ts`, and cross-referencing against all 5 Phase 1 documents.

---

## 1. Source File Anatomy

`src/loader.ts` — 433 lines total. The file defines `SoulSpecLoader` as an `Effect.Service` with 4 public methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) and 2 internal helpers (`resolveSoulPath`, `getAllSoulsInternal`).

### Structural Map

| Lines   | Symbol                              | Role                                                                                |
| ------- | ----------------------------------- | ----------------------------------------------------------------------------------- |
| 1–37    | Imports + constants + types         | Module deps, `SOUL_SEARCH_PATHS`, `CacheEntry` interface                            |
| 39–57   | `getErrorMessage` + `filterByLevel` | Pure-functional helpers                                                             |
| 59–63   | `SoulSpecLoader` service start      | `fs`, `pathSvc`, `cache` (Ref) initialization                                       |
| 66      | `expandHomeDir` alias               | `const expandHomeDir = expandHome` — unnecessary alias                              |
| 69–107  | `resolveSoulPath`                   | 3× `fs.exists` calls — PlatformError leaks                                          |
| 109–138 | `getAllSoulsInternal`               | 2× `fs.exists` + 1× `fs.readDirectory` — PlatformError leaks                        |
| 146–218 | `loadSoul` gen body                 | Uses `readJsonFile`/`readTextFile` (wrapped) + 1× direct `fs.exists` (avatar check) |
| 220–248 | `loadSoul` catchTags                | Maps 4 internal error types → SoulLoadError                                         |
| 249–261 | `loadSoul` catchAll                 | Catches SoulLoadError + PlatformError, re-wraps both                                |
| 263–274 | `loadSoul` catchAllDefect           | Catches defects, wraps in SoulLoadError                                             |
| 283–337 | `loadAllSouls` gen body             | Duplicates `getAllSoulsInternal` dir-scanning + per-soul loading                    |
| 340–351 | `loadAllSouls` outer catchAll       | Catches SoulLoadError + PlatformError, re-wraps                                     |
| 352–365 | `loadAllSouls` outer catchAllDefect | Catches defects, wraps in SoulLoadError                                             |
| 375–411 | `getSoul`                           | Cache-first lookup, calls resolveSoulPath + loadSoul on miss                        |
| 417–423 | `listSouls`                         | Cache-only listing (no error paths)                                                 |
| 426–433 | Service return + close              | Wires 4 methods into service shape                                                  |

### Impure-to-Pure Layering (Per Oracle Verification)

| Layer                                | Error types produced                          | Wrapped?                 |
| ------------------------------------ | --------------------------------------------- | ------------------------ |
| `fs.exists` (direct)                 | `PlatformError` (BadArgument \| SystemError)  | ❌ Raw leak              |
| `fs.readDirectory` (direct)          | `PlatformError` (BadArgument \| SystemError)  | ❌ Raw leak              |
| `readJsonFile` → `fs.readFileString` | `PlatformError` → mapped to `FileSystemError` | ✅ Wrapped in soul-fs.ts |
| `readTextFile` → `fs.readFileString` | `PlatformError` → mapped to `FileSystemError` | ✅ Wrapped in soul-fs.ts |

---

## 2. Evidence Verification: What the Planning Docs Got Right vs Wrong

### CONFIRMED ✓ — with exact line numbers

| Finding                                                                    | Lines                                                                           | Source                       |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------- |
| `expandHomeDir` alias is unnecessary                                       | 66                                                                              | All docs concur              |
| `loadSoul` has `catchTags` → `catchAll` → `catchAllDefect` chain           | 220–274                                                                         | Scout §1, Synthesis §1.1     |
| `loadAllSouls` has `catchAll` → `catchAllDefect`                           | 340–365                                                                         | Scout §1, Synthesis §1.1     |
| Zero-results produces `SoulLoadError` then gets caught by outer `catchAll` | 333–337, 340–351                                                                | Scout §1b                    |
| `catchAllDefect` appears in 4 locations                                    | 263–274, 314–324, 352–365, 389–397                                              | Scout §3a                    |
| 9 `new SoulLoadError({...})` call sites                                    | 222–226, 230–232, 236–239, 243–246, 256–259, 270–273, 333–336, 345–348, 359–362 | Scout §3b                    |
| 3 structural patterns for SoulLoadError                                    | `{message,soulName}` (1×), `{message}` (2×), `{message,cause}` (6×)             | Scout §3b                    |
| `Cause.pretty(Cause.die(defect))` at 4 locations                           | 267, 318, 356, 391                                                              | Scout §3c                    |
| `loadAllSouls` duplicates `getAllSoulsInternal` dir-scanning               | 283–296 vs 109–129                                                              | Scout §4a                    |
| "Unexpected" labels on lines 252, 343                                      | 252, 343                                                                        | Scout §2c                    |
| `readJsonFile`/`readTextFile` **are** wrapped to FileSystemError           | soul-fs.ts: `Effect.mapError`                                                   | Oracle (implicit)            |
| `fromCause` is **NOT** available                                           | Effect v3.21.2 — no `fromCause` anywhere                                        | Context Builder verification |
| `SoulLoadError.message` is a required `string` field                       | errors.ts: `readonly message: string`                                           | Oracle §Conflict 2           |

### CORRECTED ✗ — by oracle analysis, verified by context builder

| Incorrect Claim                                              | Source              | Correction                                                                                                                 | Verification                                                                |
| ------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| "catchTags covers every error the body can produce"          | Scout §1            | ❌ **Wrong.** `PlatformError` leaks from 7 direct `fs.*` calls that bypass `readJsonFile`/`readTextFile` wrapping          | Direct fs.\* calls at lines 72, 77, 85, 116, 119, 124, ~210                 |
| "Removing catchAll would be fine"                            | Scout §1 (implicit) | ❌ **Wrong.** Removing `catchAll` would leak `PlatformError` to consumers                                                  | `loadSoul` error channel after catchTags still has `PlatformError` in union |
| "`e.message` on line 310 is a crash risk"                    | Scout §2a           | ❌ **False positive.** `e` is typed as `SoulLoadError` which has `message: string` as required                             | errors.ts line 27: `readonly message: string`                               |
| "4 identical catchAllDefect blocks"                          | Scout §3a           | ⚠️ **Overcount.** 2 structural patterns: fail-with-error (lines 263–274, 352–365) and return-null (lines 314–324, 389–397) | Direct code comparison                                                      |
| "`Data.TaggedError.fromCause()` is the preferred DRY helper" | Researcher §5       | ❌ **Not available** in Effect v3.21.2                                                                                     | `grep -r "fromCause" node_modules/effect/` returned no results              |

### CONFLICTS ESTABLISHED BY THE ORACLE (verified correct)

| Issue                                                  | Status                                                                                                     | Impact                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `PlatformError` leak from direct `fs.*` calls          | **Confirmed.** 7 call sites                                                                                | `catchAll` **must not be removed** — it's the only handler for PlatformError |
| Double-wrap IS a bug but only for `SoulLoadError` path | **Confirmed.** `catchAll` catches both SoulLoadError (double-wrap) and PlatformError (correct single-wrap) | Fix must distinguish between these cases                                     |
| `e.message` on line 310 is safe                        | **Confirmed.** Never undefined                                                                             | No fix needed — this is a false positive                                     |
| `fromCause` unavailable                                | **Confirmed.** Effect 3.21.2                                                                               | Use custom `soulLoadError()` helper instead                                  |

---

## 3. Error Type Enumeration

### Internal Error Types (in errors.ts)

| Error                | `_tag`                 | Fields                                          | Produced Where                          |
| -------------------- | ---------------------- | ----------------------------------------------- | --------------------------------------- |
| `SoulNotFoundError`  | `"SoulNotFoundError"`  | `message: string, soulPath: string`             | resolveSoulPath line 97-102             |
| `NoSoulsFoundError`  | `"NoSoulsFoundError"`  | (none)                                          | getAllSoulsInternal line 132-134        |
| `ManifestParseError` | `"ManifestParseError"` | `message: string, path: string, cause: unknown` | readJsonFile in soul-fs.ts              |
| `FileSystemError`    | `"FileSystemError"`    | `message: string, path: string, cause: unknown` | readJsonFile/readTextFile in soul-fs.ts |

### Platform Error Types (from @effect/platform v0.96.1)

| Error         | `_tag`          | Fields                                       | Produced By                                                         |
| ------------- | --------------- | -------------------------------------------- | ------------------------------------------------------------------- |
| `BadArgument` | `"BadArgument"` | `message: string`                            | `fs.exists`, `fs.readDirectory`, `fs.readFileString` (invalid args) |
| `SystemError` | `"SystemError"` | `message: string, reason: SystemErrorReason` | Same — OS-level errors                                              |

### Consumer-Facing Error Type

| Error           | `_tag`            | Fields                                                                                          |
| --------------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `SoulLoadError` | `"SoulLoadError"` | `message: string` (required), `soulName?: string`, `offers?: {matches, all}`, `cause?: unknown` |

### Consumer Error Contract

- **`getSoul`**: `Effect<SoulManifest, SoulLoadError>` (via `loadSoul` fallback)
- **`loadSoul`**: `Effect<SoulManifest, SoulLoadError>`
- **`loadAllSouls`**: `Effect<SoulManifest[], SoulLoadError>`

This means the public API surface promises callers they'll never see `PlatformError`, `SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`, or unhandled defects. All must be caught and remapped within `SoulSpecLoader`.

---

## 4. PlatformError Leak Map

### Direct `fs.*` Calls — NOT Wrapped

| Function              | Line(s) | `fs.*` Call                      | Allows Wrap? |
| --------------------- | ------- | -------------------------------- | ------------ |
| `resolveSoulPath`     | 72      | `fs.exists(expandedDirect)`      | ❌ Direct    |
| `resolveSoulPath`     | 77      | `fs.exists(directWithJson)`      | ❌ Direct    |
| `resolveSoulPath`     | 85      | `fs.exists(exactPath)`           | ❌ Direct    |
| `getAllSoulsInternal` | 116     | `fs.exists(resolvedBase)`        | ❌ Direct    |
| `getAllSoulsInternal` | 119     | `fs.readDirectory(resolvedBase)` | ❌ Direct    |
| `getAllSoulsInternal` | 124     | `fs.exists(soulJsonPath)`        | ❌ Direct    |
| `loadSoul` body       | ~210    | `fs.exists(avatarFullPath)`      | ❌ Direct    |

### Wrapped `fs.*` Calls (via readJsonFile/readTextFile)

| Function        | Lines | Call                             | Wrapping                              |
| --------------- | ----- | -------------------------------- | ------------------------------------- |
| `loadSoul` body | ~200  | `readJsonFile(fs, manifestPath)` | `Effect.mapError` → `FileSystemError` |
| `loadSoul` body | ~207  | `readTextFile(fs, ...)`          | `Effect.mapError` → `FileSystemError` |
| `loadSoul` body | ~208  | Additional `readTextFile` calls  | Same wrapping                         |

**Total:** 7 unguarded, 6 guarded. The unguarded ones are why `catchAll` is necessary.

### Error Flow for `loadSoul`

```
Effect.gen body
  ├── resolveSoulPath: SoulNotFoundError | PlatformError (3x fs.exists)
  ├── readJsonFile: FileSystemError | ManifestParseError (wrapped)
  ├── readTextFile: FileSystemError (wrapped)
  └── fs.exists(avatar): PlatformError (direct)
       ↓
catchTags: SoulNotFoundError→SoulLoadError, NoSoulsFoundError→SoulLoadError,
           ManifestParseError→SoulLoadError, FileSystemError→SoulLoadError
       ↓
[Channel after catchTags: SoulLoadError | PlatformError]
       ↓
catchAll:
  ├── SoulLoadError → wrapped again! ★ BUG ★ (double-wrap)
  └── PlatformError → SoulLoadError (correct, single wrap)
       ↓
catchAllDefect: Die → SoulLoadError (correct)
       ↓
[Final channel: SoulLoadError]
```

### Error Flow for `loadAllSouls`

```
Effect.gen body
  ├── fs.exists(resolvedBase): PlatformError (direct)
  ├── fs.readDirectory(resolvedBase): PlatformError (direct)
  ├── fs.exists(soulJsonPath): wrapped with catchAll→succeed(false)
  ├── loadSoul(entry, level): SoulLoadError (per-invocation)
  └── zero-results check: SoulLoadError (direct)
       ↓
catchAll:
  ├── SoulLoadError (from results check) → wrapped again! ★ BUG ★
  └── PlatformError (from fs.* calls) → SoulLoadError (correct)
       ↓
catchAllDefect: Die → SoulLoadError (correct)
       ↓
[Final channel: SoulLoadError]
```

---

## 5. Dependency Context

### Installed Versions

| Package            | Version | Notes                                                                                                |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------- |
| `effect`           | 3.21.2  | No `fromCause` available. `Data.TaggedError` is available.                                           |
| `@effect/platform` | 0.96.1  | `PlatformError = BadArgument \| SystemError`. `_tag` values are `"BadArgument"` and `"SystemError"`. |

### `SoulLoadError` Constructor Shape

```typescript
// From errors.ts
export class SoulLoadError extends Data.TaggedError("SoulLoadError")<{
  readonly message: string; // required — always present
  readonly soulName?: string; // optional
  readonly offers?: { matches: string[]; all: string[] }; // optional
  readonly cause?: unknown; // optional
}> {}
```

- `message` is a **required** field (string, never undefined)
- `cause` is **optional** — callers that set it use `{ message, cause }` shape
- `soulName` is **optional** — only 1 call site uses it (line 222–226)
- `extends Data.TaggedError` → `instanceof SoulLoadError` is reliable

### `getErrorMessage` Helper (line 39–41)

```typescript
function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
```

- Uses `instanceof Error` for safe `.message` extraction
- Correctly handles non-Error types (returns `String(error)`)
- Already used at all sites except line 310 (which doesn't need it—verified false positive)

---

## 6. Key Pattern Observations

### Patterns to PRESERVE

| Pattern                                         | Rationale                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| Two-tier error architecture                     | Internal errors → `SoulLoadError` at boundary. Correct.                     |
| `catchAll` as safety net (with double-wrap fix) | Catches unanticipated `PlatformError`. Essential.                           |
| `catchAll` + `catchAllDefect` separation        | Distinguishes expected errors from bugs. Aligns with Effect best practices. |
| `Interrupt` intentionally unhandled             | No `catchAllCause` — fiber cancellation propagates correctly.               |
| Optional `cause` field on `SoulLoadError`       | Enables root-cause chaining when available.                                 |
| Cache upgrade-only policy (line ~213–217)       | Never downgrades cache level. Performance optimization.                     |
| `readJsonFile`/`readTextFile` wrapping pattern  | Converts `PlatformError` to domain errors at integration points.            |

### Patterns to FIX

| Anti-pattern                                             | Fix                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| `catchAll` re-wraps `SoulLoadError`                      | Add `instanceof SoulLoadError` passthrough guard                 |
| `catchAllDefect` duplicated 4× with ~85% identical code  | Extract `handleDefect` factory with parametrized return behavior |
| `new SoulLoadError({...})` 8× with 3 structural patterns | Extract `soulLoadError()` constructor helper                     |
| `const expandHomeDir = expandHome`                       | Remove alias, use `expandHome` directly                          |
| "Unexpected" label on expected error paths               | Fix labels: "Error" not "Unexpected" for catchAll handlers       |
| No guard on `getAllSoulsInternal` fs.exists              | ⏸ Deferred — needs `catchAll` added to `getAllSoulsInternal`     |

### Line-Numbered `SoulLoadError` Construction Summary

| #   | Line(s) | Pattern               | Before (message)                                                 | After (helper)                                        |
| --- | ------- | --------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | 222–226 | `{message, soulName}` | `` `Soul "${soulName}" not found.` ``                            | Keep inline (special case)                            |
| 2   | 230–232 | `{message}`           | `"No souls found in any search path."`                           | `soulLoadError("No souls found in any search path.")` |
| 3   | 236–239 | `{message, cause}`    | `` `Error parsing soul manifest: ${getErrorMessage(e.cause)}` `` | `soulLoadError(..., e.cause)`                         |
| 4   | 243–246 | `{message, cause}`    | `` `File system error: ${getErrorMessage(e.cause)}` ``           | `soulLoadError(..., e.cause)`                         |
| 5   | 256–259 | `{message, cause}`    | `` `Error loading soul: ${getErrorMessage(error)}` ``            | Use in fallback path only                             |
| 6   | 270–273 | `{message, cause}`    | `` `Defect loading soul "${soulName}"` ``                        | Replaced by `handleDefect`                            |
| 7   | 333–336 | `{message}`           | `"No souls found in any search path."`                           | `soulLoadError("No souls found in any search path.")` |
| 8   | 345–348 | `{message, cause}`    | `` `Error loading souls: ${getErrorMessage(error)}` ``           | Use in fallback path only                             |
| 9   | 359–362 | `{message, cause}`    | `"Defect loading all souls"`                                     | Replaced by `handleDefect`                            |

---

## 7. Critical Implementation Constraints

### CONSTRAINT 1: `fromCause` NOT available

Effect v3.21.2 does not have `Data.TaggedError.fromCause()`. The custom `soulLoadError()` helper must be used.

### CONSTRAINT 2: `catchAll` must NOT be removed

PlatformError leaks from 7 direct `fs.*` calls. The `catchAll` blocks are the only handler for these. The fix is an `instanceof SoulLoadError` passthrough guard, not removal.

### CONSTRAINT 3: Two `catchAllDefect` patterns, not one

- **Pattern A (fail)**: `loadSoul` (line 263–274), `loadAllSouls` outer (line 352–365) — logs defect then fails with `SoulLoadError`
- **Pattern B (null)**: `loadAllSouls` per-soul (line 314–324), `getSoul` (line 389–397) — logs defect then returns `null`

The `handleDefect` factory MUST handle both behaviors.

### CONSTRAINT 4: `e.message` on line 310 is SAFE

SoulLoadError.message is a required string. No fix needed. This is a false positive from the scout.

### CONSTRAINT 5: Directory scanning dedup is DEFERRED

`getAllSoulsInternal` lacks `catchAll` guard on `fs.exists(soulJsonPath)` (line 124) that `loadAllSouls` has (line 304). Merging without fixing would regress robustness. This is a follow-up, not part of this scope.

### CONSTRAINT 6: No other files may be modified

Scope is **ONLY** `src/loader.ts`. Changes to `errors.ts`, `soul-fs.ts`, or any other file are out of scope. If a helper would logically go in another file, it must be defined inline in `loader.ts`.

---

## 8. Phase 1 Document Corrections Summary

| Doc                | Finding                                         | Verdict                           | Reason                                             |
| ------------------ | ----------------------------------------------- | --------------------------------- | -------------------------------------------------- |
| Scout §1           | Double-wrap is purely redundant                 | ❌ Partially wrong                | PlatformError also flows through catchAll          |
| Scout §2a          | `e.message` crash risk on line 310              | ❌ False positive                 | SoulLoadError has required `message: string`       |
| Scout §3a          | 4 identical catchAllDefect blocks               | ⚠️ 2 patterns, not 1              | Fail vs return-null differ semantically            |
| Researcher §5      | `fromCause` is the DRY helper                   | ❌ Not available in Effect 3.21.2 | Must use custom helper instead                     |
| Tradeoffs §1A      | Remove catchAll, add catchTag                   | ❌ Risky, not recommended         | PlatformError enumeration is brittle               |
| Tradeoffs §1B      | `instanceof SoulLoadError` passthrough          | ✅ **Best option**                | Fixes double-wrap, preserves safety net            |
| Oracle §Conflict 1 | PlatformError leak entirely missed by scout     | ✅ **Confirmed**                  | 7 direct fs.\* call sites verified                 |
| Oracle §Conflict 2 | `e.message` false positive                      | ✅ **Confirmed**                  | SoulLoadError.message is required                  |
| Oracle §Conflict 3 | loadAllSouls catchAll also not purely redundant | ✅ **Confirmed**                  | Also catches PlatformError from direct fs.\* calls |
| Oracle §Conflict 4 | 2 patterns for catchAllDefect, not 1            | ✅ **Confirmed**                  | Verified against code                              |
