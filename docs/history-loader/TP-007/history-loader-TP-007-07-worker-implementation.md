The memex tool has a frontmatter issue; that's separate from the task. Let me deliver the final summary.

---

## Implemented TP-007: Replace `catchAll(() => succeed(null))` Anti-Pattern in Tests

**Changed file:** `tests/services/loader.test.ts`

### Summary of changes

| Test                              | Lines   | Change                                                         | Wrappers Removed | Assertions Removed  | `!` Removed            |
| --------------------------------- | ------- | -------------------------------------------------------------- | ---------------- | ------------------- | ---------------------- |
| **1** — getSoul auto-loads        | 10–23   | Direct `yield*` for both `getSoul` calls                       | 2                | 2× `not.toBeNull()` | 2 (`soul!`, `cached!`) |
| **2** — loadSoul cache downgrade  | 26–38   | Direct `yield*` for `loadSoul(3)`, `loadSoul(1)`, `getSoul(3)` | 3                | 1× `not.toBeNull()` | 1 (`after!`)           |
| **4** — loadSoul level 1 metadata | 54–66   | Direct `yield*` for `loadSoul(1)`                              | 1                | 1× `not.toBeNull()` | 2 (`soul!` ×2)         |
| **5** — loadAllSouls              | 68–81   | Direct `yield*` for `loadAllSouls(1)`                          | 1                | 1× `Array.isArray`  | —                      |
| **8** — getSoul normalized key    | 130–143 | Direct `yield*` for `loadSoul(1)` and `getSoul(1)`             | 2                | 1× `not.toBeNull()` | 1 (`soul!`)            |
| **3, 6, 7**                       | —       | **No changes**                                                 | —                | —                   | —                      |

**Total:** 9 `catchAll` wrappers removed, 6 `not.toBeNull()` assertions removed, 1 `Array.isArray` assertion removed, 6 non-null `!` assertions dropped. No new code introduced.

### Validation

- ✅ `npm test -- tests/services/loader.test.ts` — **all 8 tests pass**
- ✅ `npx tsc --noEmit` — **zero type errors in the test file** (54 pre-existing errors in `src/` untouched)
- ✅ `bodhisattva-coder` soul confirmed on disk

### Files NOT touched

- `src/loader.ts` — out of scope (legitimate best-effort patterns)
- `src/persistence.ts` — out of scope (line 76 has a separate issue: catches interruptions)
- `src/commands.ts` — out of scope (production CLI code)

### Open risks/questions

1. **Test 3 ordering dependency (pre-existing):** `SoulSpecLoader.Default` is a singleton. Test 3 (`listSouls returns []`) sees cache entries from earlier tests if run order changes. Already passes in src-order execution, but would break under parallelization.
2. **CI env without soul fixtures:** Tests require `bodhisattva-coder` on disk. The error message is now diagnostic-quality (`SoulLoadError`) instead of `0 > 0`.

### Recommended next step

**TP-007 is complete.** Consider a follow-up for `src/persistence.ts:76` where `catchAll(() => succeed(Option.none()))` catches interruptions — replace with `Effect.option`.
