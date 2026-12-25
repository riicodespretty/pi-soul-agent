# Simplicity & Maintainability Review — `src/loader.ts` DRY Changes

**Review scope:** Changes between `6476f61..de209a3f` in `src/loader.ts` (433 → 439 lines, +6 net)
**Base report:** 08-worker-implementation.md
**Scout baseline:** 02-scout-local.md (10 findings, 2 high-severity)

---

## 1. Are the DRY improvements genuinely simplifying, or adding abstraction overhead?

**Verdict: Genuinely simplifying.** Three categories:

### ✅ `soulLoadError()` helper (lines 33–36)

A 4-line factory function:

```ts
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}
```

Before: each call site required 4–7 lines of boilerplate:

```ts
Effect.fail(
  new SoulLoadError({
    message: `File system error: ${getErrorMessage(e.cause)}`,
    cause: e.cause,
  }),
),
```

After: 1 line:

```ts
Effect.fail(soulLoadError(`File system error: ${getErrorMessage(e.cause)}`, e.cause));
```

No abstraction overhead — it's a pure function with two positional parameters. The spread pattern (`...(cause ? { cause } : {})`) is well-documented by JSDoc. Used at 7 call sites (lines 244, 247, 251, 260, 269, 371, 379, 388), making the catchTags blocks significantly denser.

### ✅ `catchAll` → `catchTags` specificity (lines 252–272, 372–392)

Before: a single over-broad `catchAll` catching everything after `catchTags` had already handled it, producing a double-wrap bug.
After: explicit `SystemError` and `BadArgument` handlers. Each handler is ~8 lines (log + fail), the same length as the old single `catchAll`. Net line count unchanged, but _type safety_ is better — the compiler now enforces exhaustive tag coverage.

### ⚠️ `flatMap` for zero-results check (lines 367–372)

This is a **stylistic trade-off, not a simplification**. Discussed in §4.

---

## 2. Is the error handling pipeline still easy to read and follow?

**Yes, it's clearer than before.**

### Before (loadSoul)

```
gen body → catchTags (4 tags) → catchAll (generic, "Unexpected error") → catchAllDefect
```

The reader had to wonder: _"What errors reach the catchAll? Are they double-wrapped?"_

### After (loadSoul)

```
gen body → catchTags (6 tags, exhaustive) → catchAllDefect
```

The error channel is closed by `catchTags`. The `catchAllDefect` handles only defects (`Die`), not `Fail`. This is the textbook Effect error-handling pattern — easy to reason about.

### After (loadAllSouls)

```
gen body → flatMap (zero-check) → catchTags (2 tags) → catchAllDefect
```

One minor readability concern: the `flatMap` zero-check sits **before** `catchTags`. If a reader scans top-down through the pipeline, they hit the zero-check before the error handlers. This ordering is correct (the zero-check produces `SoulLoadError`, not `PlatformError`), but could be slightly surprising to someone expecting all error handling at the end. This is a minor point — the pipeline is still readable.

### Per-soul catchAll (lines 309–322)

Unchanged except for `getErrorMessage(e)`. Still clear: log warning, return null to skip.

---

## 3. Are new functions/helpers well-named and necessary?

| Function                         | Lines | Verdict                                                                                                                                            |
| -------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `soulLoadError(message, cause?)` | 33–36 | ✅ Well-named. Reads naturally: "create a soul load error". `cause?` as second parameter is intuitive. JSDoc clearly documents the spread pattern. |

**Necessity check:** Before the helper, `SoulLoadError` construction followed 3 structural patterns (scout finding 3b). Pattern C (`{ message, cause }`) appeared 6 times, each requiring 4–7 boilerplate lines. The helper eliminates this repetition. Without it, the catchTags blocks would have been 30–40% longer and harder to scan.

**Missed opportunity:** The helper does not cover the `soulName` variant (Pattern A, 1 occurrence at line 239). This is correct — forcing `soulName` into the helper signature would add complexity for a single call site.

---

## 4. Is the flatMap zero-results check clearer than the original gen-body check?

**Original** (gen body, removed):

```ts
if (results.length === 0) {
  return yield * Effect.fail(new SoulLoadError({ message: "No souls found..." }));
}
return results;
```

**New** (flatMap at line 367–372):

```ts
return results;
// ... then pipe:
Effect.flatMap((results) =>
  results.length > 0
    ? Effect.succeed(results)
    : Effect.fail(soulLoadError("No souls found in any search path.")),
);
```

**Verdict: Marginal regression.** The original was more immediately readable — the failure branch was right next to the results-building code. The flatMap approach separates the condition from the data flow, requiring the reader to mentally connect the `return results` with the `.pipe(Effect.flatMap(...))` below.

That said:

- It's idiomatic Effect pipeline composition.
- It reduces the gen body length (good for a already-long method).
- It's not a correctness problem.

**Not a blocker, but worth noting:** if the team values top-down readability over pipeline purity, reverting to the gen-body check would be a 3-line change.

---

## 5. Are log messages now consistent and informative?

**Yes — significantly improved.**

| Before                                           | After                                                                                                                        | Quality change                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `"Unexpected error loading soul \"{soulName}\""` | `"File system error loading soul \"{soulName}\""` (SystemError) / `"Bad argument loading soul \"{soulName}\""` (BadArgument) | ✅ More specific. "Unexpected" was misleading since only handled errors reached catchAll. |
| `"Unexpected error loading all souls"`           | `"File system error loading souls"` / `"Bad argument loading souls"`                                                         | ✅ Same improvement                                                                       |
| `"Failed to load soul \"{entry}\": {e.message}"` | `"Failed to load soul \"{entry}\": {getErrorMessage(e)}"`                                                                    | ✅ Defensive — handles non-Error types                                                    |

All log messages now follow the `[loader] <action>: <details>` pattern. The second argument to `Effect.logWarning`/`Effect.logError` consistently uses `String(error)` or `Cause.pretty(Cause.die(defect))` — no more inline interpolation.

---

## 6. Is there any over-abstraction?

**No.** Two potential concerns, both dismissed:

### ❌ Not over-abstraction: `soulLoadError()` helper

- 4 lines of code, 3 lines of JSDoc
- Two clear parameters (message, optional cause)
- No config object, no builder pattern, no class
- Used at 7 sites — well justified

### ❌ Not over-abstraction: `SystemError`/`BadArgument` handlers are NOT extracted as shared helpers

These handlers appear 4 times (lines 254–272, 375–392) with near-identical structure. A reviewer could argue for a `handlePlatformError(tag, soulName?)` helper. However:

- Only 2 error types × 2 functions = 4 instances
- At ~8 lines each, duplication is ~20 lines total
- The labels differ per context, which would require a string parameter anyway
- Abstracting further would add indirection for marginal line savings

**The team correctly chose not to over-abstract here.**

---

## 7. Is the code more maintainable than before?

**Yes — with known deferred work.**

### What improved maintainability

| Improvement                                         | Why it helps                                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Exhaustive `catchTags` (no more generic `catchAll`) | Future changes to gen body won't silently bypass error handling. Adding a new `PlatformError` variant requires an explicit `catchTag`. |
| No double-wrap                                      | Consumers get one `SoulLoadError` layer. Stack traces are cleaner.                                                                     |
| Consistent error construction                       | 6/7 eligible sites use `soulLoadError()` — one pattern to learn, not three.                                                            |
| `getErrorMessage(e)` everywhere                     | Defensive against non-Error types.                                                                                                     |
| Specific log labels                                 | Faster debugging — error type is identifiable from the log message.                                                                    |

### What remains from the scout report (deferred, not addressed)

| Scout finding                                                       | Severity      | Affected lines                        |
| ------------------------------------------------------------------- | ------------- | ------------------------------------- |
| **4b** `expandHomeDir = expandHome` alias                           | Low (clarity) | Line 66                               |
| **4a** `loadAllSouls` duplicates `getAllSoulsInternal` dir scanning | Medium (DRY)  | Lines 289–339 vs 114–135              |
| **3a** `catchAllDefect` blocks duplicated 4×                        | Medium (DRY)  | Lines 272+, 314+, 392+, getSoul block |
| **3c** `Cause.pretty(Cause.die(defect))` repeated 4×                | Low (DRY)     | Lines 274, 318, 394, getSoul          |

These omissions are **acceptable for scope management** — the changes focused on the high-severity double-wrap bugs. But the overall DRY story is incomplete: the file still has structural duplication that a future pass should address.

### Future risk

The `catchTags` enumeration assumes `SystemError | BadArgument` are the only `PlatformError` variants. As noted in the implementation report (§Risks), a future `@effect/platform` release could add new variants. If that happens, the Effect compiler will flag the unhandled error at compile time (not silently swallow), so this is a **safe trade-off** — the type system enforces catch-up maintenance.

---

## Summary

| #   | Criterion                      | Rating                 | Key evidence                                                                                               |
| --- | ------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | Genuinely simplifying?         | ✅ Yes                 | `soulLoadError()` saves 3–5 lines per call site. `catchTags` eliminates double-wrap bugs.                  |
| 2   | Error pipeline readability?    | ✅ Yes                 | Clear `gen → catchTags(exhaustive) → catchAllDefect` flow. Easy to trace error paths.                      |
| 3   | Well-named functions?          | ✅ Yes                 | `soulLoadError(message, cause?)` is self-documenting. JSDoc explains the spread pattern.                   |
| 4   | flatMap clearer than gen-body? | ⚠️ Marginal regression | See §4. Idiomatic but slightly less obvious to top-down readers.                                           |
| 5   | Log messages consistent?       | ✅ Yes                 | Specific labels, consistent `[loader]` prefix, defensive `getErrorMessage()`.                              |
| 6   | Over-abstraction?              | ❌ No                  | Helper is minimal. Team correctly chose not to abstract SystemError/BadArgument handlers further.          |
| 7   | More maintainable?             | ✅ Yes, partially      | High-severity issues fixed. Medium-severity DRY items (dir scanning, catchAllDefect duplication) deferred. |

**Net assessment:** The changes improve maintainability by eliminating two double-wrap bugs, making error handling type-safe and explicit, and centralizing `SoulLoadError` construction. The only regression is the flatMap zero-results check (stylistic, not blocking). Four scout findings remain unaddressed, but these were correctly scoped as deferred work.
