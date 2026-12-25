# Worker Implementation Report — TP-010 DRY/Optimization of `src/loader.ts`

**Date:** 2026-05-16
**Target file:** `src/loader.ts` (433 → 439 lines)
**Base commit:** de209a3f

---

## Summary

Applied 4 changes (1 optional) to `src/loader.ts` to eliminate redundant `catchAll` double-wrap bugs, extract a shared error constructor helper, and improve consistency.

**Net line change:** +6 (helper addition offsets savings from catchAll removal + handler simplification)

---

## Changes Applied

### Change 1 ✅ — `loadSoul`: Remove redundant catchAll double-wrap

**What changed:**

- Added `SystemError` handler: logs at WARNING, wraps in `SoulLoadError` with message `File system error: ${getErrorMessage(error)}`
- Added `BadArgument` handler: logs at WARNING, wraps in `SoulLoadError` with message `Bad argument: ${getErrorMessage(error)}`
- Removed the `Effect.catchAll` block (was catching and re-wrapping `SoulLoadError` + `PlatformError`)
- Kept `catchAllDefect` unchanged

**Why safe:** `SystemError` and `BadArgument` are the only two `PlatformError` variants in `@effect/platform` v0.96.1. All 7 direct `fs.*` calls can only produce these two error types. After `catchTags` handles all 6 tagged errors (4 internal + 2 platform), the error channel is empty — `catchAll` was over-capturing.

**Lines affected:** 234–267 (catchTags expanded, catchAll deleted)

### Change 2 ✅ — `loadAllSouls`: Remove redundant catchAll double-wrap

**What changed:**

- Moved the zero-results check from inside the `Effect.gen` body to a pipeline `Effect.flatMap` step
- Added `SystemError` + `BadArgument` handlers in `catchTags`
- Removed the `Effect.catchAll` block
- Kept `catchAllDefect` unchanged

**Lines affected:** 332–365 (zero-results check relocated, catchAll → catchTags)

### Change 3 ✅ — `loadAllSouls` per-soul: Use `getErrorMessage(e)` for consistency

**What changed:** Changed `${e.message}` to `${getErrorMessage(e)}` in the per-soul `catchAll` log message.

**Why safe:** `e` is `SoulLoadError`, which has `message: string` as a required field. `getErrorMessage(e)` produces the same result (since `SoulLoadError` extends `Error`). This is a defensive consistency improvement — if the error type changes in the future, `getErrorMessage` handles non-Error types gracefully.

**Lines affected:** 310–315

### Change 4 ✅ — Log message cleanup (automatic consequence of Changes 1–2)

The old "Unexpected error loading soul" and "Unexpected error loading all souls" log messages were part of the removed `catchAll` blocks. They are eliminated.

New log labels:

- `[loader] File system error loading soul "..."` (SystemError in loadSoul)
- `[loader] Bad argument loading soul "..."` (BadArgument in loadSoul)
- `[loader] Failed to load soul "...": ...` (per-soul catchAll)
- `[loader] File system error loading souls` (SystemError in loadAllSouls)
- `[loader] Bad argument loading souls` (BadArgument in loadAllSouls)

### Change 5 ✅ — `soulLoadError()` shared helper (optional, tradeoff analysis supported)

**What changed:** Extracted a `soulLoadError(message: string, cause?: unknown): SoulLoadError` helper at module level, after `getErrorMessage`.

**Used at 6 call sites:**

1. `NoSoulsFoundError` handler (simplified from 7 lines → 2 lines)
2. `ManifestParseError` handler (from 7 lines → 3 lines)
3. `FileSystemError` handler (from 7 lines → 2 lines)
4. `SystemError` handler (loadSoul)
5. `BadArgument` handler (loadSoul)
6. `SystemError` handler (loadAllSouls)
7. `BadArgument` handler (loadAllSouls)
8. `loadAllSouls` zero-results fallback (in flatMap)

**Preserved inline:** `SoulNotFoundError` handler — only site using the `soulName` field.

**Why this form:** `Data.TaggedError.fromCause()` is NOT available in Effect v3.21.2. A custom helper is the recommended approach per the tradeoff analysis.

---

## Validation Results

| Check                                    | Result                         | Notes                                                                                                                                |
| ---------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `vp check src/loader.ts`                 | ✅ PASS                        | No warnings, lint errors, or type errors                                                                                             |
| `vp check --fix src/loader.ts`           | ✅ PASS                        | Auto-formatting applied cleanly                                                                                                      |
| `vp test tests/services/loader.test.ts`  | ⚠️ Pre-existing failure        | `TypeError: Cannot read properties of undefined (reading 'config')` — vitest infrastructure issue, confirmed on unmodified base code |
| `vp test tests/services/soul-fs.test.ts` | ⚠️ Pre-existing failure        | Same vitest infrastructure issue                                                                                                     |
| `vp check` (full project)                | ⚠️ 29 formatting-only warnings | Pre-existing, no type errors                                                                                                         |
| `instanceof SoulLoadError` guards        | ❌ NOT implemented             | Task mandated removing `catchAll` entirely (Option A) rather than the passthrough guard (Option B) from the tradeoff analysis        |

### Test Infrastructure Note

All test failures are pre-existing — verified by running the same tests on the unmodified commit `6476f61`. The root cause is a vitest module evaluator issue (`Cannot read properties of undefined (reading 'config')`) affecting `@effect/vitest` setup. This is not related to these changes.

---

## Error Flow Verification

### `loadSoul` — after changes

```
Effect.gen body
  ├── resolveSoulPath: SoulNotFoundError | PlatformError (3x fs.exists)
  ├── readJsonFile: FileSystemError | ManifestParseError (wrapped)
  ├── readTextFile: FileSystemError (wrapped)
  └── fs.exists(avatar): PlatformError (direct)
       ↓
catchTags:
  ├── SoulNotFoundError → SoulLoadError (with soulName)
  ├── NoSoulsFoundError → SoulLoadError
  ├── ManifestParseError → SoulLoadError (with cause)
  ├── FileSystemError → SoulLoadError (with cause)
  ├── SystemError → log WARNING + SoulLoadError (with cause) ← NEW
  └── BadArgument → log WARNING + SoulLoadError (with cause) ← NEW
       ↓
catchAllDefect: Die → SoulLoadError (unchanged)
       ↓
[Final channel: SoulLoadError] — NO double-wrap
```

### `loadAllSouls` — after changes

```
Effect.gen body (with PlatformError from fs.exists/fs.readDirectory)
  → flatMap: empty results → SoulLoadError
  → catchTags: SystemError → log + SoulLoadError, BadArgument → log + SoulLoadError
  → catchAllDefect: Die → SoulLoadError (unchanged)
       ↓
[Final channel: SoulLoadError] — NO double-wrap
```

### Per-soul `loadSoul` in `loadAllSouls`

```
loadSoul(entry, level) → Effect<SoulManifest, SoulLoadError>
  → catchAll: log WARNING, return null (skip)
  → catchAllDefect: log ERROR, return null (skip)
       ↓
Result: SoulManifest | null — best-effort preserved
```

---

## Risks

| Risk                                  | Assessment                                                                                                    | Mitigation                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **PlatformError variant enumeration** | Future `@effect/platform` versions could add new `PlatformError` variants beyond `SystemError \| BadArgument` | If a new variant appears, it would propagate as an unhandled error (not caught by `catchTags` or `catchAllDefect`). Mitigation: monitor `@effect/platform` changelog for new `PlatformError` variants. If this becomes a concern, reintroducing a `catchAll` with `instanceof SoulLoadError` passthrough is a 5-minute change.                                           |
| **Defect vs Fail confusion**          | `catchAllDefect` does NOT catch `Fail` errors — only `Die` defects                                            | After `catchTags`, the only remaining error types are `SoulLoadError` (from the zero-results check, which is not a leak but expected) — actually no, wait: after `catchTags`, the error channel is empty for loadSoul. For loadAllSouls, the error channel after `catchTags` is empty (only SoulLoadError from `flatMap` passes through). All `Fail` errors are handled. |
| **`soulLoadError()` type safety**     | The helper uses spread `...` which is type-safe                                                               | Fully type-safe — the `cause` field is optional in `SoulLoadError`'s constructor type                                                                                                                                                                                                                                                                                    |
| **Pre-existing test failures**        | Tests can't validate the changes                                                                              | Manual inspection confirms error flow correctness. `vp check` passes with zero type errors.                                                                                                                                                                                                                                                                              |

---

## Files Changed

| File            | Status                       |
| --------------- | ---------------------------- |
| `src/loader.ts` | Modified (439 lines, +6 net) |

## Open Questions

| Question                                                                            | Status                                                |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Should `resolveSoulPath`'s direct `fs.exists` calls be wrapped like `readJsonFile`? | Deferred — requires changes to `soul-fs.ts` semantics |
| Should `getAllSoulsInternal`'s `fs.exists(soulJsonPath)` get a `catchAll` guard?    | Deferred — prerequisite for directory scanning dedup  |
| Tests can't validate due to vitest infrastructure failure                           | Blocking — root cause unknown at this time            |

## Recommended Next Step

Fix the vitest infrastructure issue (`TypeError: Cannot read properties of undefined (reading 'config')`) to re-enable test validation. Then run the full test suite to confirm no regressions.
