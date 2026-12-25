# Synthesis: Phase 1 Findings for DRY/Optimization of `src/loader.ts`

Date: 2026-05-16
Context: TP-010 commit de209a3f
Sources: 01-researcher-external.md, 02-scout-local.md, 03-researcher-tradeoffs.md
Target: `src/loader.ts` (current as of this date, 395 lines)

---

## 1. What We Know — Confirmed Redundancies

All line numbers refer to the current `src/loader.ts`.

### 1.1 Double-Wrap Bug (P0 — correctness)

**`loadSoul` (lines 219–274):** The `catchAll` at lines 249–261 catches `SoulLoadError` produced by `catchTags` (lines 220–248) and wraps it in _another_ `SoulLoadError`. Since `catchTags` handles every typed error the inner `Effect.gen` can produce (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`), the `catchAll` only ever receives `SoulLoadError`. The consumer sees 2–3 nested `SoulLoadError` layers before reaching the root cause.

| Original error       | catchTags produces             | catchAll wraps again                                                                                      | Consumer sees                               |
| -------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `SoulNotFoundError`  | `SoulLoadError` (line 223–226) | `SoulLoadError { message: "Error loading soul: Soul \"x\" not found.", cause: SoulLoadError }` (line 256) | 2× SoulLoadError                            |
| `ManifestParseError` | `SoulLoadError` (line 236–239) | Same outer wrap                                                                                           | 2× SoulLoadError + ManifestParseError cause |

**`loadAllSouls` (lines 278–364):** The zero-results block (line 333) already produces `SoulLoadError`. The outer `catchAll` at lines 340–350 catches that `SoulLoadError` and wraps it in another `SoulLoadError { message: "Error loading souls: ..." }`. Same double-wrap, same consumer impact.

### 1.2 Duplicate Directory Scanning (Medium — DRY)

`loadAllSouls` body (lines 280–319) and `getAllSoulsInternal` (lines 115–136) both:

- Iterate `SOUL_SEARCH_PATHS`
- Call `expandHomeDir(base)`
- Check `fs.exists(resolvedBase)`
- Call `fs.readDirectory(resolvedBase)`
- Maintain a `seen` Set for deduplication
- Check each entry for `soul.json`

~15 lines of near-identical logic. The only difference: `loadAllSouls` wraps `fs.exists(soulJsonPath)` in `catchAll` (line 304) for robustness; `getAllSoulsInternal` does not. **This discrepancy means `getAllSoulsInternal` could throw on an unreadable directory entry, while `loadAllSouls` handles it gracefully.**

### 1.3 catchAllDefect Boilerplate — 4× Repetition (Medium — DRY)

Sites: lines 263–274, 314–321, 352–362, 387–394. ~85% identical structure:

```typescript
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] <message>`, Cause.pretty(Cause.die(defect)));
    return <null | yield* Effect.fail(new SoulLoadError({ message: "...", cause: defect }))>;
  }),
),
```

Only the message string and return type differ. Lines 263–274 vs 352–362 are byte-for-byte identical except for the message content.

### 1.4 `Cause.pretty(Cause.die(defect))` — 4× Repetition

Identical expression at lines 267, 318, 356, 391. Standard Effect-TS idiom, but repeated literally.

### 1.5 `new SoulLoadError({...})` — 8 Constructor Calls

| #   | Lines   | Pattern                 | Message                                                    |
| --- | ------- | ----------------------- | ---------------------------------------------------------- |
| 1   | 223–226 | `{ message, soulName }` | `Soul "${soulName}" not found.`                            |
| 2   | 230–232 | `{ message }`           | `No souls found in any search path.`                       |
| 3   | 236–239 | `{ message, cause }`    | `Error parsing soul manifest: ${getErrorMessage(e.cause)}` |
| 4   | 243–246 | `{ message, cause }`    | `File system error: ${getErrorMessage(e.cause)}`           |
| 5   | 256–259 | `{ message, cause }`    | `Error loading soul: ${getErrorMessage(error)}`            |
| 6   | 270–273 | `{ message, cause }`    | `Defect loading soul "${soulName}"`                        |
| 7   | 333–336 | `{ message }`           | `No souls found in any search path.` (duplicate of #2)     |
| 8   | 345–348 | `{ message, cause }`    | `Error loading souls: ${getErrorMessage(error)}`           |
| 9   | 359–362 | `{ message, cause }`    | `Defect loading all souls`                                 |

3 structural patterns: `{ message, soulName }` (1×), `{ message }` (2×, identical message), `{ message, cause }` (6×). The `{ message, cause }` pattern dominates.

### 1.6 `e.message` Used Instead of `getErrorMessage(e)` (Medium — crash risk)

Line 310: `yield* Effect.logWarning(\`[loader] Failed to load soul "${entry}": ${e.message}\`)`.

If `e` is not an `Error` instance (plain object, string, platform error), `e.message` evaluates to `undefined`, producing logs like `"[loader] Failed to load soul "foo": undefined"`. Every other site uses `getErrorMessage(error)` (lines 237, 244, 257, 346).

### 1.7 Unnecessary Alias `expandHomeDir = expandHome` (Low — clarity)

Line 66 creates a redundant alias for the imported `expandHome` function. Zero value, cognitive noise.

### 1.8 "Unexpected" Labels on Routine Errors (Low — misleading)

Lines 252, 341: Both `catchAll` blocks label errors as "Unexpected". But in `loadSoul`, the `catchAll` only fires for `SoulLoadError` from `catchTags` — which is produced only for **expected** error types. In `loadAllSouls`, the primary trigger is the zero-results check — a designed return path. "Unexpected" should be reserved for true defects.

---

## 2. What the Local Codebase Implies — Patterns Worth Preserving

### 2.1 Two-Tier Error Architecture

The `SoulSpecLoader` follows the canonical Effect-TS two-tier error design:

- **Internal errors** (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`) — specific, fine-grained, used internally
- **Public error** (`SoulLoadError`) — single consumer-facing type, produced at the boundary

This is the correct architecture. It should be preserved and strengthened, not weakened.

### 2.2 `catchAll` as Safety Net (with Fix)

The tradeoff research confirms that removing `catchAll` entirely is risky (new platform error types silently propagate). However, the current `catchAll` in `loadSoul` is over-capturing — it catches errors it already handled. The **instanceof passthrough guard** preserves the safety net while eliminating the double-wrap:

```typescript
if (error instanceof SoulLoadError) {
  return yield * Effect.fail(error);
}
```

This is the recommended fix: keep the `catchAll` but add the guard.

### 2.3 Distinction Between `catchAll` / `catchAllDefect` / `catchAllCause`

The codebase correctly separates:

- **`catchAll`** — expected/foreseeable typed errors → wrap as `SoulLoadError`
- **`catchAllDefect`** — programming bugs (Die cause) → log + wrap as `SoulLoadError`
- **Leaves `Interrupt` intentionally unhandled** — fiber cancellation propagates

This is the principled model from Effect-TS docs. Preserve it.

### 2.4 `SoulLoadError` Schema with Optional Fields

The error type (in `errors.ts`) has optional `soulName`, `offers`, and `cause` fields — this allows rich error reporting when context is available, and minimal construction when it isn't. The constructor helper should preserve this flexibility.

### 2.5 Cache Upgrade-Only Policy

`loadSoul`'s cache update (lines ~209–214) uses upgrade-only semantics: never downgrade an existing cache entry. This is a deliberate performance optimization. Not part of the error-handling scope but worth noting as a pattern to keep.

---

## 3. Tradeoffs and Risks — Which DRY Improvements Are Safe vs Risky

### 3.1 P0 — Double-Wrap Fix: SAFE

| Approach                                                      | Verdict                                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **Remove `catchAll` entirely**                                | ⚠️ Risky — removes safety net for unanticipated errors                     |
| **`instanceof SoulLoadError` passthrough**                    | ✅ **Recommended** — minimal change, zero behavioral risk for known paths  |
| **Add `catchTag("SystemError")` + `catchTag("BadArgument")`** | ❌ Brittle — couples to platform error enumeration, easy to miss additions |

**Risk:** Low. `Data.TaggedError` produces real `Error` subclasses with reliable instanceof. The passthrough only affects the double-wrap path; unknown errors still get wrapped + logged.

### 3.2 P1 — Extract `handleDefect` Factory: SAFE

**Approach:** Parametrize the 4× repeated `catchAllDefect` block:

```typescript
function handleDefect(message: string) {
  return <A>(defect: unknown): Effect.Effect<A, SoulLoadError> =>
    Effect.gen(function* () {
      yield* Effect.logError(`[loader] ${message}`, Cause.pretty(Cause.die(defect)));
      return yield* Effect.fail(new SoulLoadError({ message, cause: defect }));
    });
}
```

**Risk:** Low. Pure function, no state. The `message` is captured at construction time (correct). The `<A>` generic may require explicit return type annotations at call sites that expect a different success type (e.g., `null` in per-soul handlers) — mitigable with a `fallbackValue` parameter.

**Lines saved:** ~12 (5 sites × 5 lines → 5 sites × 2 lines + 5-line factory).

### 3.3 P2 — Extract `soulLoadError` Constructor Helper: SAFE

**Approach:**

```typescript
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}
```

**Risk:** None. Pure constructor wrapper. Does not affect behavior. The `soulName`-variant callers (#1) continue using the full constructor — that's fine.

**Lines saved:** ~5 (6 `{ message, cause }` sites go from 3 lines to 1).

### 3.4 P3 — Log Standardization: SAFE but Low Urgency

**Approach:** Extract `logSoulError(context, error)` and `logSoulDefect(context, defect)` helpers.

**Risk:** None for correctness — pure Effect functions.

**Tradeoff:** Loses per-site message nuance if over-generalized. Mitigated by passing context as parameter.

**Lines saved:** ~2. Effort-per-line-saved ratio is worse than P0–P2.

### 3.5 P? — Directory Scanning Deduplication: MODERATE RISK

**Approach:** Have `loadAllSouls` call `getAllSoulsInternal()` instead of duplicating the scanning logic.

**Risk:** Medium. `getAllSoulsInternal` lacks the `catchAll(() => Effect.succeed(false))` guard on `fs.exists(soulJsonPath)` that `loadAllSouls` has (line 304). If a single soul directory is unreadable (permission error on `exists`), `getAllSoulsInternal` would throw, while `loadAllSouls` would skip that entry. Merging without adding the guard to `getAllSoulsInternal` would regress robustness. Adding the guard is a one-line fix but changes `getAllSoulsInternal`'s contract (currently fails on unreadable entries; consumers of `getAllSoulsInternal` may rely on this behavior).

**Verdict:** Worth planning, but not a quick win. Requires merging `getAllSoulsInternal`'s guard-first and unifying behavior.

### 3.6 `expandHomeDir` Alias Removal: SAFE

Trivial one-line removal. No behavioral impact. The function name `expandHome` is already descriptive enough.

### 3.7 `Cause.pretty(Cause.die(defect))` Abstraction: NOT RECOMMENDED

Wrapping this standard Effect-TS idiom in a helper like `formatDefect(defect)` adds an unnecessary lookup. The idiom is well-understood by Effect developers and unlikely to change. This would be abstraction for abstraction's sake — skip it. (The handleDefect factory already bundles this call.)

### 3.8 Risk Matrix Summary

| Change                                   | Correctness Risk | Lines Saved | Effort | Priority | Verdict                  |
| ---------------------------------------- | ---------------- | ----------- | ------ | -------- | ------------------------ |
| #1B — `instanceof` passthrough guard     | Low              | -3          | 5 min  | **P0**   | ✅ Do first              |
| #3B — `handleDefect` factory             | Low              | ~12         | 10 min | **P1**   | ✅ Do second             |
| #4A — `soulLoadError` helper             | Low              | ~5          | 5 min  | **P2**   | ✅ Do third              |
| #2B+C — Log helpers                      | Low              | ~2          | 15 min | P3       | ⏸ Nice-to-have           |
| — Fix `e.message` → `getErrorMessage(e)` | None (crash fix) | 0           | 2 min  | **P0**   | ✅ Fix inline with #1B   |
| — Dir scanning dedup                     | Medium           | ~10         | 20 min | Future   | ⏸ Plan carefully         |
| — `expandHomeDir` alias                  | None             | 0           | 1 min  | P4       | ✅ Do alongside anything |
| — `Cause.die` abstraction                | None             | 0           | 2 min  | ❌ Avoid | Not worth it             |

---

## 4. Gaps and Assumptions

### 4.1 Unknown: Is `Data.TaggedError.fromCause()` Available?

The subagent researcher discovered `Data.TaggedError.fromCause()` (PR #3935), which produces a `(cause: unknown) => SoulLoadError` factory usable with `Effect.mapError`. **This is not yet verified** against the installed Effect-TS version. If available, it would be a more elegant alternative to the `soulLoadError` helper — or could supplement it.

**Recommended check:** `grep -r 'fromCause' node_modules/effect/dist/cjs/` or check the installed version's TypeScript declarations.

### 4.2 Unknown: Are There Consumers Pattern-Matching on Error Message Text?

The double-wrap changes the `loadSoul` error message from `"Soul ... not found"` to `"Error loading soul: Soul ... not found"`. If any consumer pattern-matches on the message string (e.g., `startsWith("Soul ")` instead of using `catchTag`), fixing the double-wrap could break them. A grep across consumer sites would confirm safety.

### 4.3 Unknown: Can `@effect/platform` Produce Errors Beyond Those Catchable by Tag?

The code uses `fs.exists`, `fs.readDirectory`, `readJsonFile`, `readTextFile`. If any of these can produce `SystemError` or `BadArgument` (the two platform error tags), then removing the `catchAll` safety net would leave these unhandled. The researcher confirmed that `SystemError` and `BadArgument` both have `_tag` fields and are catchable by `catchTags`. But `SystemError.reason` (11-variant literal) cannot be dispatched by `catchTag` — only by `catchIf` with a type predicate or manual discrimination inside `catchAll`.

**Assumption:** The `catchAll` safety net (with passthrough guard) remains the correct approach. Adding `catchTag("SystemError")` + `catchTag("BadArgument")` would be extra safety but requires enumerating all possible platform errors — coupling to `@effect/platform` internals.

### 4.4 Unknown: Does `SoulLoadError` Need a Separate `code` Field?

Some error-handling patterns use a string `code` field (e.g., `"NOT_FOUND"`, `"PARSE_ERROR"`) for machine-readable discrimination without message-string matching. The current `SoulLoadError` only has `message` and optional `soulName`/`cause`. This is an architectural question beyond the DRY scope — raising it as a consideration for future error-handling design.

### 4.5 Assumption: Internal Error Enumeration Is Stable

The `catchTags` block in `loadSoul` handles exactly 4 error types. This is correct if no new internal error types are added. If a future refactor introduces a 5th internal error type (e.g., `InvalidLevelError`), the `catchTags` block must be updated. The `catchAll` safety net would catch the oversight. The passthrough guard preserves this safety net.

### 4.6 Assumption: `Ref.update` with `new Map(m)` Is Intentional

The cache update at lines ~209–214 creates a new `Map` copy on every write. This is a deliberately immutable pattern (possibly for fiber-safety or snapshot semantics). The synthesis notes this as out of scope but worth flagging — if performance is a concern, `Ref.update` with `Map.prototype.set` (mutable, same performance characteristics) would be equivalent for `Ref` semantics.

---

## 5. Recommended Next Move — Specific Changes to `src/loader.ts`

### Step 1: Fix the Double-Wrap Bug (P0)

**In `loadSoul` (lines 249–261):** Add an `instanceof SoulLoadError` passthrough guard at the start of the `catchAll` handler.

```typescript
// Replace lines 249-261 with:
Effect.catchAll((error) =>
  Effect.gen(function* () {
    // Passthrough: don't re-wrap already-wrapped SoulLoadError
    if (error instanceof SoulLoadError) {
      return yield* Effect.fail(error);
    }
    yield* Effect.logWarning(
      `[loader] Unexpected error loading soul "${soulName}"`,
      String(error),
    );
    return yield* Effect.fail(
      new SoulLoadError({
        message: `Error loading soul: ${getErrorMessage(error)}`,
        cause: error,
      }),
    );
  }),
),
```

**In `loadAllSouls` (lines 340–350):** Same passthrough guard:

```typescript
// Replace lines 340-350 with:
Effect.catchAll((error) =>
  Effect.gen(function* () {
    if (error instanceof SoulLoadError) {
      return yield* Effect.fail(error);
    }
    yield* Effect.logWarning("[loader] Unexpected error loading all souls", String(error));
    return yield* Effect.fail(
      new SoulLoadError({
        message: `Error loading souls: ${getErrorMessage(error)}`,
        cause: error,
      }),
    );
  }),
),
```

### Step 2: Fix `e.message` → `getErrorMessage(e)` (P0)

**Line 310:** Change:

```typescript
yield * Effect.logWarning(`[loader] Failed to load soul "${entry}": ${e.message}`);
```

To:

```typescript
yield * Effect.logWarning(`[loader] Failed to load soul "${entry}"`, getErrorMessage(e));
```

(This also moves to structured logging with the error as a separate argument, which is the standard pattern used elsewhere in the file.)

### Step 3: Extract `handleDefect` Factory (P1)

Add a module-level helper function, then replace all 4 `catchAllDefect` blocks with calls to it.

```typescript
// Add near line 44 (after getErrorMessage):
/**
 * Creates a catchAllDefect handler that logs the defect and wraps it in a SoulLoadError.
 * Returns an Effect that fails with SoulLoadError.
 * For handlers that should return `null` instead of failing, pass a fallback value.
 */
function handleDefect(message: string): <A>(defect: unknown) => Effect.Effect<A, SoulLoadError>;
function handleDefect<T>(
  message: string,
  fallback: T,
): <A>(defect: unknown) => Effect.Effect<T | A, never>;
function handleDefect<T>(message: string, fallback?: T) {
  return <A>(defect: unknown): Effect.Effect<A | T, SoulLoadError | never> =>
    Effect.gen(function* () {
      yield* Effect.logError(`[loader] ${message}`, Cause.pretty(Cause.die(defect)));
      if (fallback !== undefined) {
        return fallback as T;
      }
      return yield* Effect.fail(new SoulLoadError({ message, cause: defect })) as A;
    });
}
```

**Replace site 1 (lines 263–274):**

```typescript
Effect.catchAllDefect(handleDefect(`Defect loading soul "${soulName}"`)),
```

**Replace site 2 (lines 314–321):**

```typescript
Effect.catchAllDefect(handleDefect(`Defect loading soul "${entry}"`, null as null)),
```

**Replace site 3 (lines 352–362):**

```typescript
Effect.catchAllDefect(handleDefect("Defect loading all souls")),
```

**Replace site 4 (lines 387–394):**

```typescript
Effect.catchAllDefect(handleDefect(`Defect in resolveSoulPath for "${soulName}"`, null as null)),
```

### Step 4: Extract `soulLoadError` Constructor Helper (P2)

```typescript
// Add after handleDefect:
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}
```

Replace the 6 `{ message, cause }` constructor calls:

- Lines 236–239: `Effect.fail(soulLoadError(\`Error parsing soul manifest: ${getErrorMessage(e.cause)}\`, e.cause))`
- Lines 243–246: `Effect.fail(soulLoadError(\`File system error: ${getErrorMessage(e.cause)}\`, e.cause))`
- Lines 256–259: Already modified by Step 1; keeps `new SoulLoadError(...)` for the fallback path
- Lines 270–273: Replaced by `handleDefect` in Step 3
- Lines 345–348: Already modified by Step 1
- Lines 359–362: Replaced by `handleDefect` in Step 3

Also replace the `{ message }` calls:

- Lines 230–232: `Effect.fail(soulLoadError("No souls found in any search path."))`
- Lines 333–336: `yield* Effect.fail(soulLoadError("No souls found in any search path."))`

The `{ message, soulName }` call at lines 223–226 keeps the inline constructor (special case).

### Step 5: Remove Unnecessary Alias (P4)

**Line 66:** Remove `const expandHomeDir = expandHome;` and replace all usages of `expandHomeDir` with the original imported `expandHome`.

Usages on lines 76, 81, 87, 120, 123, 288, 291 — straightforward search-and-replace.

### Step 6: Re-label "Unexpected" Messages (P3)

Change the `catchAll` log messages from `"Unexpected error loading soul"` to `"Error loading soul"` and from `"Unexpected error loading all souls"` to `"Error loading souls"`. These are not unexpected — they're the safety net doing its job.

### Step 7: Defer — Directory Scanning Deduplication

Plan a follow-up that merges `getAllSoulsInternal` into `loadAllSouls` (or vice versa). The critical preconditions:

1. Add the `catchAll` guard on `fs.exists` to `getAllSoulsInternal`
2. Verify no consumer of `getAllSoulsInternal` relies on throw-on-unreadable behavior
3. Test fuzzy-matching in `resolveSoulPath` still works (it calls `getAllSoulsInternal`)

---

## 6. File-Level Impact Summary

| Change                                        | Lines Changed | Net Δ         |
| --------------------------------------------- | ------------- | ------------- |
| #1B — passthrough in loadSoul catchAll        | ~13           | +3            |
| #1B — passthrough in loadAllSouls catchAll    | ~11           | +3            |
| Fix `e.message` → `getErrorMessage`           | 1             | 0             |
| #3B — `handleDefect` factory + 4 replacements | ~25 → ~15     | -10           |
| #4A — `soulLoadError` helper + 6 replacements | ~12 → ~8      | -4            |
| Remove `expandHomeDir` alias                  | ~7            | -1            |
| Re-label "Unexpected"                         | 2             | 0             |
| **Total (before dir dedup)**                  |               | **~−9 lines** |

---

## 7. Supervision Checklist

Before making changes, verify:

- [ ] `Data.TaggedError.fromCause()` availability in the installed Effect-TS version (may enable even cleaner refactoring)
- [ ] No external consumers pattern-match on `SoulLoadError.message` text
- [ ] `@effect/platform` FileSystem operations in use (`exists`, `readDirectory`, `readFileString`) only produce `SystemError` | `BadArgument` (confirm by reading docs or testing)
- [ ] The `Ref.update` with `new Map(m)` copy is intentional (out-of-scope note)
