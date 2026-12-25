# Research: DRY/Optimization Tradeoffs — `src/loader.ts` Error Handling

Date: 2026-05-16
Context: TP-010 commit de209a3f, parallel research pass for researcher agent

---

## 1. Double-Wrap Elimination (Sites 2 & 4)

### Observed Pattern

Both `loadSoul` and `loadAllSouls` wrap their inner `Effect.gen` blocks with consecutive `catchAll` + `catchAllDefect` layers. `loadSoul` additionally has a `catchTags` layer before the `catchAll`.

**Critical finding — `loadSoul` has a latent double-wrap bug:**

```
Inner Effect (error: SoulNotFoundError | NoSoulsFoundError | ManifestParseError
               | FileSystemError | SystemError | BadArgument)
  → catchTags (maps 4 tagged errors → SoulLoadError)
  → catchAll (catches SoulLoadError + SystemError + BadArgument)
     → wraps AGAIN as SoulLoadError { cause: SoulLoadError }
  → catchAllDefect
```

Every known error in `loadSoul` gets double-wrapped: first in `catchTags` (to `SoulLoadError`), then immediately caught by `catchAll` and wrapped in a _second_ `SoulLoadError` with message `"Error loading soul: <first SoulLoadError message>"`. The outer error's `.cause` points to the inner `SoulLoadError`, which is redundant and obscures the real root cause chain. The final message is `"Error loading soul: Soul ... not found"` instead of the cleaner `"Soul ... not found"`.

`loadAllSouls` does NOT have this double-wrap issue (no `catchTags` before `catchAll`), but shares the same structural pattern.

### Option A: Remove `catchAll`, Add `catchTag("SystemError")` + `catchTag("BadArgument")`

| Dimension              | Assessment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **Medium-High.** If a _non-tagged_ error (e.g., a raw `Error` thrown in a sync boundary) reaches this layer, it becomes an unhandled error. `catchAllDefect` only catches `Die` defects, not `Fail` errors — so the error propagates up uncaught. Risk increases if any future refactor introduces a new error type without updating `catchTags`. Safer if all `@effect/platform` calls are verified to only produce `SystemError` or `BadArgument` — but this is an implicit coupling to platform internals. |
| **Readability**        | **High.** Explicit error-type handlers communicate intent clearly. No "catch everything" black hole.                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Lines saved**        | ~4 lines (the catchAll block). Adds ~6 lines (two catchTag handlers). Net: +2 lines.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Future maintenance** | **Brittle.** Every new error type from the platform or inner services needs a `catchTag` entry here. Easy to forget. Violates "fail-fast for unexpected errors" only if the fallthrough-to-defect is acceptable — but `catchAllDefect` doesn't catch `Fail` errors, so unknown `Fail` errors become unhandled runtime crashes.                                                                                                                                                                                |
| **Verdict**            | ⚠️ Risky unless paired with a proof that all possible errors are tagged and enumerated. Not recommended without a `catchAll` safety net or `catchAllCause` as final fallback.                                                                                                                                                                                                                                                                                                                                 |

### Option B: Keep `catchAll` + Add `instanceof SoulLoadError` Passthrough

```typescript
Effect.catchAll((error) =>
  Effect.gen(function* () {
    if (error instanceof SoulLoadError) {
      return yield* Effect.fail(error);  // passthrough, no re-wrap
    }
    yield* Effect.logWarning(`[loader] Unexpected error...`, String(error));
    return yield* Effect.fail(
      new SoulLoadError({ message: `Error loading soul: ${getErrorMessage(error)}`, cause: error }),
    );
  }),
),
```

| Dimension              | Assessment                                                                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **Low.** `instanceof SoulLoadError` is reliable — `Data.TaggedError` produces real `Error` subclasses. The passthrough eliminates the double-wrap in `loadSoul` for all known-error paths. Unknown/unexpected errors still get wrapped + logged. Falls back gracefully. |
| **Readability**        | **Good.** The guard is self-documenting ("if already a SoulLoadError, don't wrap again"). Slightly more cognitive overhead than Option A, but the logic is clear.                                                                                                       |
| **Lines saved**        | ~0 (adds 3 lines for the guard).                                                                                                                                                                                                                                        |
| **Future maintenance** | **Robust.** Any new error type — tagged or not — is handled correctly: already-wrapped errors pass through, everything else gets wrapped once. No coupling to platform error enumerations.                                                                              |
| **Verdict**            | ✅ **Best option for correctness.** Directly fixes the double-wrap bug with minimal risk.                                                                                                                                                                               |

### Option C: Extract Shared Outer Error Handler Function

```typescript
function wrapSoulLoadError(opts: {
  context: string;
  logLabel: string;
}) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, SoulLoadError, R> =>
    effect.pipe(
      Effect.catchAll((error) => { ... }),
      Effect.catchAllDefect((defect) => { ... }),
    );
}
```

| Dimension              | Assessment                                                                                                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **Depends on implementation.** If the extracted function includes the `instanceof SoulLoadError` passthrough from Option B, risk is low. Without it, the double-wrap is preserved.                                                                       |
| **Readability**        | **Mixed.** On one hand, the pattern is named and centralized. On the other, the function signature requires generic type parameters (`A, E, R`) which adds ceremony. Callers must read the abstraction to understand error handling behavior.            |
| **Lines saved**        | ~10–15 (two sites × 8 lines each → one site × 10 lines = net -6 to -10).                                                                                                                                                                                 |
| **Future maintenance** | **Good for consistency** — all error-wrapping uses the same logging format, same defect handling. Risk: the abstraction hides differences (e.g., `loadSoul` needs the passthrough check, `loadAllSouls` doesn't). One-size-fits-all may need parameters. |
| **Verdict**            | ⚠️ Useful as a _supplement_ to Option B, not a replacement. Best applied AFTER the passthrough fix, then extract the common tail. Premature extraction without fixing the double-wrap first preserves the bug.                                           |

### Recommendation for #1

**Primary: Option B** (passthrough check). It directly fixes the correctness bug with minimal code change and no type-level gymnastics.

**Secondary: Option C** (extract shared handler) — only if the `loadAllSouls` handler is also extracted and the `loadSoul` passthrough is included. Worth ~6–10 saved lines, but not urgent.

---

## 2. Log Message Standardization

### Observed Inconsistencies

| Location                               | Log level    | Error format                                                              | Error arg                                    |
| -------------------------------------- | ------------ | ------------------------------------------------------------------------- | -------------------------------------------- |
| loadSoul catchAll                      | `logWarning` | `"Unexpected error loading soul \"${soulName}\""`                         | `String(error)` as 2nd arg                   |
| loadSoul catchAllDefect                | `logError`   | `"Defect loading soul \"${soulName}\""`                                   | `Cause.pretty(Cause.die(defect))` as 2nd arg |
| loadAllSouls catchAll                  | `logWarning` | `"Unexpected error loading all souls"`                                    | `String(error)` as 2nd arg                   |
| loadAllSouls catchAllDefect            | `logError`   | `"Defect loading all souls"`                                              | `Cause.pretty(Cause.die(defect))` as 2nd arg |
| loadAllSouls per-soul catchAll         | `logWarning` | `"Failed to load soul \"${soulName}\": ${e.message}"`                     | (interpolated in string)                     |
| loadAllSouls per-soul catchAllDefect   | `logError`   | `"Defect loading soul \"${soulName}\""`                                   | `Cause.pretty(Cause.die(defect))` as 2nd arg |
| getSoul resolveSoulPath catchAll       | `logDebug`   | `"resolveSoulPath failed for \"${soulName}\": ${getErrorMessage(error)}"` | (interpolated in string)                     |
| getSoul resolveSoulPath catchAllDefect | `logError`   | `"Defect in resolveSoulPath for \"${soulName}\""`                         | `Cause.pretty(Cause.die(defect))` as 2nd arg |

Issues:

1. **Inconsistent log level usage**: `logWarning` for expected errors (good), `logError` for defects (good), but `logDebug` for the `resolveSoulPath` fallthrough in `getSoul` — is this debug-worthy or warning-worthy? A resolution failure that triggers fuzzy-match is normal flow, so `logDebug` may be correct, but it's inconsistent.
2. **Error as 2nd arg vs interpolated**: Effect's logger receives structured metadata when error is passed as 2nd arg. Interpolating into the message string loses this.
3. **Message templates inconsistent**: `"Unexpected error..."` vs `"Failed to load..."` vs `"Defect..."` — three different templates for conceptually the same two categories (expected errors, defects).

### Option A: All Sites Use Inlined `${getErrorMessage(error)}`

```typescript
yield * Effect.logWarning(`[loader] Failed to load soul "${entry}": ${getErrorMessage(e)}`);
```

| Dimension              | Assessment                                                                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None.** String interpolation preserves existing behavior.                                                                                                                               |
| **Readability**        | **Good.** Self-contained, easy to grep.                                                                                                                                                   |
| **Lines saved**        | 0 (inline change, same line count).                                                                                                                                                       |
| **Future maintenance** | **Poor for observability.** Error as string loses structured metadata. If logs are ingested into a structured system (ELK, Datadog, etc.), the error field won't be queryable separately. |
| **Verdict**            | ❌ Prefer structured logging (Option B) for observability.                                                                                                                                |

### Option B: All Sites Pass Error as Separate Arg to `Effect.logWarning`/`Effect.logError`

```typescript
yield *
  Effect.logWarning(
    `[loader] Failed to load soul "${entry}"`,
    getErrorMessage(error), // or error itself if Effect.Logger handles Error objects
  );
```

| Dimension              | Assessment                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None** for `logWarning`/`logError` — they accept variadic message args. Effect's default Logger concatenates with space, so the message appears as `"[loader] Failed to load soul "dev" Error: ENOENT"` — acceptable. |
| **Readability**        | **Slightly worse** — message template looks incomplete without the error (the error is a separate arg, making the log statement two conceptual parts). But this is standard Effect-TS idiom.                            |
| **Lines saved**        | 0.                                                                                                                                                                                                                      |
| **Future maintenance** | **Better for structured logging.** If a structured logger layer is provided, `logWarning(msg, StructuredData)` will render the error as a structured field instead of inline text.                                      |
| **Verdict**            | ✅ **Best for observability.** Aligns with Effect's logging design. Minor readability tradeoff for better structured data.                                                                                              |

### Option C: Extract Log Helper

```typescript
function logSoulError(context: string, soulName: string | undefined, error: unknown): Effect<void> {
  return Effect.logWarning(`[loader] ${context}`, String(error));
}

function logSoulDefect(
  context: string,
  soulName: string | undefined,
  defect: unknown,
): Effect<void> {
  return Effect.logError(`[loader] ${context}`, Cause.pretty(Cause.die(defect)));
}
```

| Dimension              | Assessment                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None.** Pure effect function, no state.                                                                                                                                                                                                                                                                   |
| **Readability**        | **Good for consistency** — forces uniform message format. Slightly worse for local reasoning (must jump to helper to see exact log output).                                                                                                                                                                 |
| **Lines saved**        | ~4–6 (shared template logic centralized).                                                                                                                                                                                                                                                                   |
| **Future maintenance** | **Best for consistency.** All log messages use the same prefix, same level mapping, same error formatting. Changing format is a one-line change. Risk: loss of per-site log message nuance (is it "Failed to load", "Unexpected error", or "Error loading"?). Mitigation: pass the template as a parameter. |
| **Verdict**            | ✅ **Best for consistency.** Combine with Option B's structured passing for maximum benefit.                                                                                                                                                                                                                |

### Recommendation for #2

**Combine Options B + C.** Extract `logSoulError` / `logSoulDefect` helpers that accept structured error args. This gives:

- Consistent log level use (Warning for expected, Error for defects)
- Structured error passing (not string interpolation)
- Single source of truth for message prefix format (`[loader]`)
- Per-site message differentiation via the `context` parameter

---

## 3. `catchAllDefect` DRY

### Observed Pattern

The `catchAllDefect` handler appears in **5 locations** with identical structure:

```typescript
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] <message>`, Cause.pretty(Cause.die(defect)));
    return yield* Effect.fail(
      new SoulLoadError({ message: "<message>", cause: defect }),
    );
  }),
),
```

Variations:

- `loadSoul` pipe: `"Defect loading soul \"${soulName}\""` (message includes `soulName`)
- `loadAllSouls` pipe: `"Defect loading all souls"` (no `soulName`)
- `loadAllSouls` per-soul inner: `"Defect loading soul \"${entry}\""` (local var name differs)
- `getSoul` inner catchAllDefect (resolveSoulPath): `"Defect in resolveSoulPath for \"${soulName}\""` (different context)
- `getSoul` pipe: (no standalone catchAllDefect — relies on loadSoul's)

### Option A: Keep Duplicated Blocks (Defense-in-Depth)

| Dimension              | Assessment                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None.** Each block is independently correct. No shared code means no risk of one site breaking another.                                                                 |
| **Readability**        | **Poor for DRY concerns** — ~5 lines × 5 sites = 25 lines of near-identical code. Reader must mentally diff each one to find the differences (just the message string).   |
| **Lines saved**        | 0 (baseline).                                                                                                                                                             |
| **Future maintenance** | **Risky for consistency.** If the defect handling pattern changes (e.g., adding structured metadata to the SoulLoadError), all 5 sites must be updated. Easy to miss one. |
| **Verdict**            | Acceptable for a small codebase, but the codebase is growing. Defects should be rare — the duplication is noise that makes real differences harder to spot.               |

### Option B: Extract Shared Defect Handler Factory

```typescript
function handleDefect(message: string) {
  return <A>(defect: unknown): Effect.Effect<A, SoulLoadError> =>
    Effect.gen(function* () {
      yield* Effect.logError(`[loader] ${message}`, Cause.pretty(Cause.die(defect)));
      return yield* Effect.fail(new SoulLoadError({ message, cause: defect }));
    });
}

// Usage: Effect.catchAllDefect(handleDefect(`Defect loading soul "${soulName}"`))
```

| Dimension | Assessment |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk** | **Low.** Pure function returning a handler. The `message` is captured at handler creation time, which is correct (the effect closure captures the current `soulName` at pipeline construction time). |
| **Readability** | **Good.** The factory name `handleDefect` communicates intent. The message is the only parameter — makes the differences explicit: `handleDefect("Defect loading soul \"${soulName}\"")` vs `handleDefect("Defect loading all souls")` vs `handleDefect("Defect in resolveSoulPath for \"${soulName}\"")`. |
| **Lines saved** | ~12 (5 sites × 5 lines → 5 sites × 2 lines + 5 lines for the factory = net -12). |
| **Future maintenance** | **Good.** One place to change the defect-to-SoulLoadError mapping. The message parameter preserves per-site flexibility. Risk: the generic `<A>` type means callers must provide a return type annotation if the pipeline expects a specific success type (e.g., `as SoulManifest                          | null`in the`loadAllSouls`per-soul handler). This can be mitigated by passing a`fallback` parameter or by making the factory return a broader type. |
| **Verdict** | ✅ **Best balance of DRY and flexibility.** Factory captures the invariant (defect → log + SoulLoadError) while parameterizing the variant (message text). |

### Option C: Extract `formatDefect(defect: unknown): string` Helper

```typescript
function formatDefect(defect: unknown): string {
  return Cause.pretty(Cause.die(defect));
}
```

| Dimension              | Assessment                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None.** Pure function, no side effects.                                                                                                                                             |
| **Readability**        | **Neutral.** A one-liner wrapper around `Cause.pretty(Cause.die(...))`. The `Cause.die` wrapping is already explicit — extracting it adds indirection without meaningful abstraction. |
| **Lines saved**        | ~0 (replaces one line with another).                                                                                                                                                  |
| **Future maintenance** | **Slight benefit** if the defect-formatting strategy changes (e.g., adding stack trace truncation). But `Cause.pretty` is the canonical Effect-TS approach — unlikely to change.      |
| **Verdict**            | ❌ Unnecessary abstraction. The `Cause.pretty(Cause.die(defect))` idiom is standard Effect-TS boilerplate, well-understood by Effect developers. Wrapping it adds a pointless lookup. |

### Recommendation for #3

**Option B** (extract `handleDefect` factory). Reduces 25 lines to ~15, centralizes the defect↔SoulLoadError mapping, and makes per-site message differences the only visible variance. Skip Option C — the `Cause.die`/`Cause.pretty` idiom is idiomatic Effect-TS and doesn't need wrapping.

---

## 4. Error Constructor DRY

### Observed Pattern

`new SoulLoadError({...})` appears in **7 locations** with variations:

| Location                                | Has `message` | Has `cause` | Has `soulName` | Message pattern                                            |
| --------------------------------------- | ------------- | ----------- | -------------- | ---------------------------------------------------------- |
| loadSoul catchTags (SoulNotFoundError)  | Yes           | No          | Yes            | `Soul "${soulName}" not found.`                            |
| loadSoul catchTags (NoSoulsFoundError)  | Yes           | No          | No             | `No souls found in any search path.`                       |
| loadSoul catchTags (ManifestParseError) | Yes           | `e.cause`   | No             | `Error parsing soul manifest: ${getErrorMessage(e.cause)}` |
| loadSoul catchTags (FileSystemError)    | Yes           | `e.cause`   | No             | `File system error: ${getErrorMessage(e.cause)}`           |
| loadSoul catchAll                       | Yes           | `error`     | No             | `Error loading soul: ${getErrorMessage(error)}`            |
| loadSoul catchAllDefect                 | Yes           | `defect`    | No             | `Defect loading soul "${soulName}"`                        |
| loadAllSouls catchAll                   | Yes           | `error`     | No             | `Error loading souls: ${getErrorMessage(error)}`           |
| loadAllSouls catchAllDefect             | Yes           | `defect`    | No             | `Defect loading all souls`                                 |
| loadAllSouls per-soul inner catchAll    | Yes           | No          | No             | (returns null, no SoulLoadError)                           |
| loadAllSouls final "no souls"           | Yes           | No          | No             | `No souls found in any search path.`                       |

### Option A: Extract `soulLoadError(message: string, cause?: unknown)` Helper

```typescript
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, ...(cause !== undefined ? { cause } : {}) });
}

// Or with cause always:
function soulLoadError(message: string, cause?: unknown): SoulLoadError {
  return new SoulLoadError({ message, cause });
}
```

| Dimension              | Assessment                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **Low.** Pure constructor wrapper. The `cause` field is optional in SoulLoadError, so omitting it or passing `undefined` is valid.                                                                                                                  |
| **Readability**        | **Good.** `soulLoadError("Soul not found")` is more concise than `new SoulLoadError({ message: "Soul not found" })`. Removes visual noise of the object literal.                                                                                    |
| **Lines saved**        | ~2–4 per call site × 7 sites = ~14–28 characters saved per site. Total saved: ~7 lines (object literal boilerplate).                                                                                                                                |
| **Future maintenance** | **Good.** If `SoulLoadError` gains additional fields (e.g., `code`, `timestamp`), the helper can be updated once. Risk: callers that need `soulName` or other fields can't use the generic helper — but that's by design (those are special cases). |
| **Verdict**            | ✅ **Worth doing.** Low risk, improves consistency, reduces noise. The callers that need `soulName` (SoulNotFoundError handler) can still use `new SoulLoadError({...})` directly — the helper is for the common case.                              |

### Option B: Keep Inline

| Dimension              | Assessment                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **None.** Status quo.                                                                                                                                          |
| **Readability**        | **Acceptable.** `new SoulLoadError({ message: "...", cause: ... })` is explicit. No abstraction to understand.                                                 |
| **Lines saved**        | 0 (baseline).                                                                                                                                                  |
| **Future maintenance** | **Tedious.** 7 near-identical constructors to update if the error shape changes.                                                                               |
| **Verdict**            | Acceptable, but the repetition is low-value noise. The constructor is pure boilerplate — the only meaningful variance is `message` and whether `cause` is set. |

### Option C: `mapError`-Style Pipeline for Consistent Wrapping

```typescript
// Instead of catchTags returning new SoulLoadError:
Effect.catchTags({
  ManifestParseError: (e) => Effect.fail(soulLoadError("Error parsing manifest", e.cause)),
  ...
})
```

(This isn't really a separate option — it's how the code already works, just with or without the helper from Option A.)

A more radical Option C would be a single `mapError`-style transform that converts _all_ errors to `SoulLoadError` automatically:

```typescript
function asSoulLoadError(context: string) {
  return Effect.mapError((error: unknown) => {
    if (error instanceof SoulLoadError) return error;
    return new SoulLoadError({ message: `${context}: ${getErrorMessage(error)}`, cause: error });
  });
}
```

| Dimension              | Assessment                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Correctness risk**   | **Medium.** `Effect.mapError` is a different semantic from `Effect.catchAll` + re-fail — it transforms the error in place without the ability to log it or run additional effects. If logging is desired (`catchAll` logs each error), `mapError` alone won't suffice. Needs `catchAll` with both log + re-fail. |
| **Readability**        | **Good** for the wrapping part. But obscures the logging side-effect.                                                                                                                                                                                                                                            |
| **Lines saved**        | ~3 lines per site (no need for `Effect.gen` + `Effect.fail` wrapper in catchAll).                                                                                                                                                                                                                                |
| **Future maintenance** | **Limited.** `mapError` cannot run effects (logging). To log AND re-wrap, you need `catchAll` or `catchAndMapEffect`. Effect does have `Effect.tapError` + `Effect.mapError` combo, but that's two pipes.                                                                                                        |
| **Verdict**            | ⚠️ `mapError` alone is insufficient because logging is a required side-effect. `tapError` + `mapError` is possible but adds complexity. Not recommended over the simpler Option A helper.                                                                                                                        |

### Recommendation for #4

**Option A** (extract `soulLoadError` helper). It's a 3-line addition that eliminates ~14–28 characters of visual noise per call site. No behavioral change. The callers that need `soulName` or other optional fields continue using the full constructor — this is fine because those are the minority.

---

## Cross-Cutting Recommendations

### Priority Order

1. **Fix the double-wrap bug** (#1, Option B) — This is a correctness issue, not just DRY. Every known error in `loadSoul` gets wrapped twice, producing confusing error messages and breaking the `cause` chain.
2. **Extract `handleDefect` factory** (#3, Option B) — Second-highest impact: eliminates 15 lines of near-identical code, centralizes defect→SoulLoadError mapping.
3. **Extract `soulLoadError` constructor helper** (#4, Option A) — Low risk, immediate readability win.
4. **Standardize log messages** (#2, Options B+C) — Lowest urgency, highest value when a structured logger layer is introduced. The inconsistency doesn't cause bugs, but hurts observability.

### Lines Saved Summary

| Change                   | Gross saved | Net saved (after additions) |
| ------------------------ | ----------- | --------------------------- |
| #1B (passthrough guard)  | 0           | -3 (adds guard)             |
| #3B (defect factory)     | ~12         | ~7                          |
| #4A (constructor helper) | ~7          | ~5                          |
| #2B+C (log helpers)      | ~4          | ~2                          |
| **Total**                | **~23**     | **~11**                     |

### Risk Matrix

| Change                   | Correctness risk | Lines saved | Effort | Priority |
| ------------------------ | ---------------- | ----------- | ------ | -------- |
| #1B (passthrough)        | Low              | -3          | 5 min  | **P0**   |
| #3B (defect factory)     | Low              | 7           | 10 min | **P1**   |
| #4A (constructor helper) | Low              | 5           | 5 min  | **P2**   |
| #2B+C (log helpers)      | Low              | 2           | 15 min | P3       |

---

## Sources

- Kept: Effect-TS Error Handling Guide (effect.website) — canonical documentation confirming `catchTag`/`catchTags`/`catchAllDefect` semantics and the `Data.TaggedError` `instanceof` behavior
- Kept: Effect-TS Error Handling Patterns (mintlify) — pattern reference for catchAll + catchAllDefect separation
- Kept: `src/loader.ts` (local) — the actual code being analyzed, all redundancy patterns confirmed by direct read
- Kept: `src/errors.ts` (local) — confirmed `SoulLoadError` constructor shape and `Data.TaggedError` class hierarchy
- Kept: `memex` cards `centralized-loader-error-handling-pattern`, `effect-catchallcause-replacement-patterns`, `tp-005-v4-loader-refactor` — prior analysis context confirming the architecture and known issues

## Gaps

- **Not tested:** Whether the double-wrap in `loadSoul` produces a discernibly incorrect result for consumers. The outer `SoulLoadError.message` is `"Error loading soul: Soul ... not found"` instead of `"Soul ... not found"`. This may break consumers that pattern-match on error message text. A grep of consumer sites would confirm.
- **Not profiled:** Whether the extra `Cause.die`/`Cause.pretty` in each `catchAllDefect` has measurable overhead. Likely negligible, but `Cause.pretty` does format a stack trace.
- **Not confirmed:** Whether `@effect/platform`'s `FileSystem` can produce `SystemError` or `BadArgument` in the current call patterns (`exists`, `readDirectory`, `readFileString`). Doc check of `@effect/platform` would verify this.
