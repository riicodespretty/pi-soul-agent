# Worker Implementation: Error Handling Improvements in `src/loader.ts`

**TP-009** · 2026-05-16
**Scope:** `src/loader.ts` only — no changes to tests or any other file

---

## Summary

Implemented 4 targeted changes to replace `catchAllCause`/bare `catchAll` patterns with `catchAll` + `catchAllDefect` splits, preserving fiber interrupt propagation while maintaining equivalent recovery semantics and logging severity (WARNING for typed errors, ERROR for defects).

**All 12 existing tests pass** — error contracts unchanged:

- `_tag === "SoulLoadError"` ✓
- `typeof message === "string"` ✓
- `Effect.flip` usage preserved ✓

---

## Change 1: `getSoul` — `resolveSoulPath` error handling

**Lines:** ~348–363
**Before:** Bare `Effect.catchAll(() => Effect.succeed(null))` — no logging, no defect separation.
**After:** `Effect.catchAll` (Debug log typed errors) + `Effect.catchAllDefect` (Error log defects via `Cause.pretty(Cause.die(defect))`). Both return `Effect.succeed(null)`.

**Effect:** Expected `SoulNotFoundError`/`NoSoulsFoundError` now logged at DEBUG with the error message. Defects logged at ERROR. Interrupts propagate through naturally (neither `catchAll` nor `catchAllDefect` catches them).

---

## Change 2: `loadSoul` — outer error handler

**Lines:** ~237–268
**Before:** Single `Effect.catchAllCause` with `Cause.isDieType` discrimination — caught interrupts and had message-loss bug (re-captured `SoulLoadError` from `catchTags`, replacing specific messages with generic `"Error loading soul: Unexpected error"`).
**After:** `Effect.catchAll` (WARNING, wraps in `SoulLoadError` with `getErrorMessage(error)`) + `Effect.catchAllDefect` (ERROR, wraps in `SoulLoadError` with defect message).

**Effect:**

- Fixed message-loss bug: `catchTags`'s `SoulLoadError` messages (e.g., `"Soul 'foo' not found."`) now flow through to the caller without being overwritten.
- Interrupts propagate — not caught.
- Typed errors that escape `catchTags` (e.g. unhandled platform errors) are caught by `catchAll`, logged at WARNING, wrapped in `SoulLoadError`.
- Defects caught by `catchAllDefect`, logged at ERROR, wrapped in `SoulLoadError`.

---

## Change 3: `loadAllSouls` — per-soul error handler

**Lines:** ~297–307
**Before:** `Effect.catchAll` (typed `SoulLoadError`) + `Effect.catchAllCause` (everything else) — caught interrupts in per-soul loop.
**After:** `Effect.catchAll` (unchanged, catches `SoulLoadError`) + `Effect.catchAllDefect` (replaces `catchAllCause`, catches only defects).

**Effect:** Interrupts now propagate cleanly through per-soul iteration instead of being silently swallowed (logging warning and continuing). Defects logged at ERROR (was WARNING) and skipped. This is the highest-value fix — the tight per-soul loop is where interrupt swallowing is most dangerous.

---

## Change 4: `loadAllSouls` — outer error handler

**Lines:** ~319–348
**Before:** Same pattern as Change 2's `before` — `Effect.catchAllCause` with `Cause.isDieType` discrimination, message-loss bug.
**After:** Same pattern as Change 2's `after` — `Effect.catchAll` + `Effect.catchAllDefect`.

**Effect:** Specific message from body's `SoulLoadError({ message: "No souls found in any search path." })` now flows through directly. Interrupts propagate.

---

## Validation Summary

| Change                        | Compiles | Tests Pass | Notes                            |
| ----------------------------- | -------- | ---------- | -------------------------------- |
| 1 — `getSoul` resolveSoulPath | ✅       | ✅         | Logging added (DEBUG/ERROR)      |
| 2 — `loadSoul` outer          | ✅       | ✅         | Message-loss bug fixed           |
| 3 — `loadAllSouls` per-soul   | ✅       | ✅         | Interrupt propagation restored   |
| 4 — `loadAllSouls` outer      | ✅       | ✅         | Message-loss bug fixed           |
| **All changes**               | ✅       | ✅ (12/12) | Post-prettier formatting applied |

---

## Open Risks

1. **Platform error gap (pre-existing):** `loadSoul` body calls `fs.exists`, `fs.readDirectory`, `readJsonFile`, `readTextFile` directly. `readJsonFile` and `readTextFile` map errors to `FileSystemError` (caught by `catchTags`). `fs.exists` and `fs.readDirectory` can produce `PlatformError` (`SystemError`) — these would now fall through to the new `catchAll` handler (typed error catchall) which wraps them in `SoulLoadError` with `getErrorMessage(error)`. This is correct behaviour, but the error message format differs from `catchTags`-mapped errors. If specific `SystemError` messages are desired, add `Effect.mapError` on the direct `fs.*` calls.

2. **`Cause.pretty(Cause.die(defect))` wrapping:** `catchAllDefect` receives the raw `unknown` defect value, not a `Cause`. We wrap it with `Cause.die(defect)` to format via `Cause.pretty`. This adds a tiny allocation per defect. Acceptable for error paths.

3. **Logger layer dependency:** `Effect.log*` calls silently no-op without a `Logger` layer. The tests do _not_ provide a logger layer, so log output isn't verified in tests. Acceptable — these are diagnostics, not contract.

4. **No test coverage for interrupt propagation:** Existing tests don't verify that fiber interruptions flow through boundaries. Adding such tests would require `Effect.interrupt` + fiber forking infrastructure.

---

## Verification Commands

```bash
# Type check
npx tsc --noEmit --pretty 2>&1 | grep -E "loader\.ts" || echo "No errors in loader.ts"

# Run loader tests
node node_modules/vitest/vitest.mjs run tests/services/loader.test.ts --reporter=verbose

# Format check
npx prettier --check src/loader.ts
```

---

## Final File State

- `src/loader.ts` — 4 `catchAllCause` instances replaced (2 split into `catchAll` + `catchAllDefect`, 1 replaced with `catchAllDefect`, 1 bare `catchAll` split into `catchAll` + `catchAllDefect`)
- No unused imports — `Cause` still used for `Cause.die` and `Cause.pretty`; `NoSoulsFoundError` and `SoulNotFoundError` still used in `resolveSoulPath` and `getAllSoulsInternal`
- `Cause.isDieType` no longer referenced (removed from both `catchAllCause` blocks)
