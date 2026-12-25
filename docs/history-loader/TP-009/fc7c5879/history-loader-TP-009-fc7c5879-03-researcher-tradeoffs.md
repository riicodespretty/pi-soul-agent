# Research: Error Handling Tradeoffs in `src/loader.ts`

## Summary

Analysis of four error-handling sites in `src/loader.ts` reveals three issues: (1) `catchAllCause` in Sites 2 and 4 re-captures `SoulLoadError` already handled by `catchTags`, losing specific error messages; (2) all four sites use error combinators (`catchAllCause` or `catchAll`) that catch fiber interruptions; (3) `Cause.isDieType` is a leaf guard that misses defects inside composite causes. The recommended approach uses `catchAllDefect` only after `catchTags` (Sites 2, 4) to avoid double-catching re-mapped errors, `catchAll + catchAllDefect` for per-soul best-effort collection (Site 3), and `Effect.option` for cache-key fallback (Site 1), each preserving interrupt propagation while maintaining equivalent recovery semantics.

---

## Site 1: `getSoul` — `resolveSoulPath` error used only for cache-key normalization

**Location:** `getSoul` function, around line 168

**Current code:**

```typescript
const res =
  yield *
  resolveSoulPath(soulName).pipe(Effect.catchAll(() => Effect.succeed(null as string | null)));
const cacheKey = res ? pathSvc.basename(res) : soulName;
```

**Analysis:** The `catchAll` here converts any `resolveSoulPath` failure into a `null` cache key, falling back to bare `soulName`. A failure here does NOT short-circuit `getSoul` — `loadSoul(soulName, level)` is called afterward and will produce its own `SoulLoadError` if the soul truly doesn't exist. This is a **non-recovery** catch: the error has meaning only for cache-key derivation, not for the caller.

The `resolveSoulPath` function can fail with `SoulNotFoundError` (soul not found), `NoSoulsFoundError` (no souls at all), or platform errors from `fs.exists`/`fs.readDirectory`.

### Options

**Option A (current):** `Effect.catchAll(() => Effect.succeed(null))`

| Axis                  | Assessment                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ❌ — `catchAll` catches `Fail`, `Die`, AND `Interrupt` leaves. An interrupt during resolution silently becomes `null`.                                                                              |
| Logging clarity       | ❌ — zero logging. If resolution fails (e.g., permission denied), there's no trace.                                                                                                                 |
| Code readability      | ✅ — short, one-liner, intent is clear                                                                                                                                                              |
| Test compatibility    | ❌ — interrupts swallowed, errors lose their type signature                                                                                                                                         |
| Effect best practices | ❌ — `catchAll` for non-recovery is the wrong tool. Use `Effect.option` which preserves defects/interrupts ([source](https://effect.website/docs/guides/error-management/expected-errors/#option)). |

**Option B:** `cursor: default` — `Effect.catchAll` debug-log + `Effect.catchAllDefect` error-log

```typescript
const res =
  yield *
  resolveSoulPath(soulName).pipe(
    Effect.catchAll((error) => {
      Effect.logDebug(
        `[loader] resolveSoulPath failed for "${soulName}": ${getErrorMessage(error)}`,
      );
      return Effect.succeed(null as string | null);
    }),
    Effect.catchAllDefect((defect) => {
      Effect.logError(`[loader] Defect in resolveSoulPath for "${soulName}"`, defect);
      return Effect.succeed(null as string | null);
    }),
  );
```

| Axis                  | Assessment                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ✅ — `catchAll` catches `Fail`, `catchAllDefect` catches `Die`. Interrupts propagate.                                           |
| Logging clarity       | ✅ — clear levels: debug for expected failures, error for defects                                                               |
| Code readability      | ⚠️ — more verbose than needed for a cache-key fallback. Logs are noise since the error has no operational meaning at this site. |
| Test compatibility    | ✅ — interrupts propagate                                                                                                       |
| Effect best practices | ✅ — proper separation, but over-engineered for the use case                                                                    |

**Option C (recommended):** `Effect.option` + `Option.match`

```typescript
const resOpt = yield * Effect.option(resolveSoulPath(soulName));
const cacheKey = Option.match(resOpt, {
  onNone: () => soulName,
  onSome: (path) => pathSvc.basename(path),
});
```

| Axis                  | Assessment                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ✅ — `Effect.option` wraps only `Fail` leaves; `Die` and `Interrupt` propagate unchanged ([source](https://effect.website/docs/guides/error-management/expected-errors/#option)) |
| Logging clarity       | ⚠️ — no logging (acceptable: this is a cache-key fallback, not a user-facing error)                                                                                              |
| Code readability      | ✅ — clean `Option.match`, idiomatic functional pattern                                                                                                                          |
| Test compatibility    | ✅ — defects and interrupts propagate, typed errors become `Option.none`                                                                                                         |
| Effect best practices | ✅ — `Effect.option` is the recommended way to express "not found is not an error here"                                                                                          |

**Recommendation: Option C.** Minimal code change, interrupt-safe, and the `Option.match` cleanly communicates "resolution failure is not a problem at this call site." No logging is needed because the downstream `loadSoul` will produce its own error if the soul doesn't resolve.

[Source: `Effect.option` documentation](https://effect.website/docs/guides/error-management/expected-errors/#option) | [Source: `Option.match` documentation](https://effect.website/docs/data-types/option/#pattern-matching)

---

## Site 2: `loadSoul` — outer `catchAllCause` has a message-losing bug

**Location:** `loadSoul` function, after `catchTags`

**Current code (simplified):**

```typescript
.pipe(
  Effect.catchTags({
    SoulNotFoundError: (e) =>
      Effect.fail(new SoulLoadError({ message: `Soul "${soulName}" not found.`, soulName })),
    NoSoulsFoundError: (_e) =>
      Effect.fail(new SoulLoadError({ message: `No souls found in any search path.` })),
    ManifestParseError: (e) =>
      Effect.fail(new SoulLoadError({ message: `Error parsing soul manifest: ${getErrorMessage(e.cause)}`, cause: e.cause })),
    FileSystemError: (e) =>
      Effect.fail(new SoulLoadError({ message: `File system error: ${getErrorMessage(e.cause)}`, cause: e.cause })),
  }),
  Effect.catchAllCause((cause) =>
    Effect.gen(function* () {
      if (Cause.isDieType(cause)) {
        yield* Effect.logError(`[loader] Defect loading soul "${soulName}"`, Cause.pretty(cause));
      } else {
        yield* Effect.logWarning(`[loader] Unexpected error loading soul "${soulName}"`, Cause.pretty(cause));
      }
      return yield* Effect.fail(
        new SoulLoadError({ message: "Error loading soul: Unexpected error", cause }),
      );
    }),
  ),
)
```

**BUG: Message loss via double-catching.** The flow works as follows:

1. `readJsonFile` fails with `ManifestParseError({ message: "Failed to parse /path/soul.json", path, cause })`
2. `catchTags` catches `ManifestParseError`, calls handler, which produces `Effect.fail(new SoulLoadError({ message: "Error parsing soul manifest: ..." }))`
3. `catchAllCause` catches **this** `SoulLoadError` (it's a `Fail` leaf in the Cause tree)
4. `Cause.isDieType(cause)` → false (it's a `Fail`, not a `Die`)
5. Logs `[loader] Unexpected error loading soul "my-soul"` at WARNING level
6. Re-fails with `SoulLoadError({ message: "Error loading soul: Unexpected error" })`

Result: the specific message `"Error parsing soul manifest: ..."` is **lost**, replaced by the generic `"Error loading soul: Unexpected error"`. Same for `SoulNotFoundError`, `FileSystemError`, `NoSoulsFoundError`.

Additionally, fiber interrupts are caught, logged as warnings, and converted to `SoulLoadError`.

### Options

**Option A (current):** `catchAllCause` with `Cause.isDieType` discrimination

| Axis                  | Assessment                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ❌ — `catchAllCause` catches everything including interrupts                                                                                                     |
| Logging clarity       | ❌ — has message-loss bug. Interrupts logged as warnings (misleading).                                                                                           |
| Code readability      | ⚠️ — `Cause.isDieType` is a leaf guard, misses `Die` inside `Sequential`/`Parallel` composites ([source](https://effect.website/docs/data-types/cause/#guards)). |
| Test compatibility    | ❌ — interrupt → SoulLoadError; specific messages lost                                                                                                           |
| Effect best practices | ❌ — `catchAllCause` after `catchTags` that re-maps to the same error type causes double-catching                                                                |

**Option B (incorrect):** `catchAll` + `catchAllDefect`

```typescript
Effect.catchTags({...}),
Effect.catchAll((error) =>
  Effect.fail(new SoulLoadError({ message: `Unexpected: ${getErrorMessage(error)}`, cause: error })),
),
Effect.catchAllDefect(...),
```

| Axis                  | Assessment                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ✅ — `catchAllDefect` doesn't catch interrupts                                                                                                                 |
| Logging clarity       | ❌ — **still has message-loss bug.** `catchAll` catches ALL typed errors, including the `SoulLoadError` from `catchTags`. The specific message is overwritten. |
| Code readability      | ✅ — clear structure                                                                                                                                           |
| Test compatibility    | ❌ — SoulLoadError from catchTags gets overwritten                                                                                                             |
| Effect best practices | ❌ — same double-catch problem. `catchAll` catches `SoulLoadError` produced by `catchTags`.                                                                    |

**Option C (recommended):** `catchAllDefect` ONLY after `catchTags`

```typescript
Effect.catchTags({...}),
// Remaining typed errors (e.g., PlatformError from @effect/platform)
// must be handled with specific catchTag entries if they can occur.
// SoulLoadError from catchTags flows through WITHOUT being double-caught.
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] Defect loading soul "${soulName}"`, String(defect));
    return yield* Effect.fail(
      new SoulLoadError({
        message: `Defect loading soul "${soulName}": ${String(defect)}`,
        cause: defect,
      }),
    );
  }),
),
```

**Key insight:** After `catchTags`, the error type narrows to `SoulLoadError | <unhandled typed errors>`. The `SoulLoadError` from `catchTags` is **already correct** — it doesn't need to be caught again. Only defects need handling. Any remaining typed errors (like `@effect/platform` `PlatformError` from `fs.exists`/`fs.readDirectory`) need separate `catchTag` entries or should be mapped inside the `Effect.gen` body with `Effect.mapError`.

| Axis                  | Assessment                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ✅ — `catchAllDefect` only catches `Die` leaves. Interrupts propagate unchanged.                                        |
| Logging clarity       | ✅ — no message loss. Defects logged at ERROR. Typed errors from `catchTags` flow through with their specific messages. |
| Code readability      | ✅ — clean, minimal, idiomatic                                                                                          |
| Test compatibility    | ✅ — defects converted to SoulLoadError, interrupts propagate, typed messages preserved                                 |
| Effect best practices | ✅ — `catchAllDefect` is the correct safety net after tag-based re-mapping. No double-catch.                            |

### Handling remaining typed errors

The `loadSoul` body calls `fs.exists`, `fs.readDirectory`, etc. directly (not through `readJsonFile` which maps errors). These can fail with `@effect/platform` `PlatformError` (`_tag: "SystemError"`). This error is NOT caught by `catchTags` (which handles the custom `"FileSystemError"` tag, not the platform's `"SystemError"` tag).

Solutions ranked by preference:

1. **Map platform errors inside `Effect.gen` with `Effect.mapError`** — add `.pipe(Effect.mapError((e) => new FileSystemError(...)))` to every direct `fs.*` call in `loadSoul`. Then `catchTags` handles them. Best because it centralizes the mapping and prevents unexpected errors from escaping. Already done in `readJsonFile`/`readTextFile` — extend the pattern.

2. **Add `catchTag("SystemError", ...)` after `catchTags`** — quick fix but couples the error handling to platform internals. If the platform adds new error tags, they'd escape.

3. Use `catchAll` with a type guard that passes through `SoulLoadError` — TS type-narrowing dependent, more complex.

**Recommendation: Option C (for the catch-all part) + Solution 1 (for remaining typed errors).** Map platform errors inside the `Effect.gen` body to convert them to `FileSystemError`, so `catchTags` handles them uniformly.

[Source: Effect Cause leaf vs recursive guards](https://effect.website/docs/data-types/cause/#guards) | [Source: Effect.option for error-to-option conversion](https://effect.website/docs/guides/error-management/expected-errors/#option)

---

## Site 3: `loadAllSouls` — per-soul best-effort catch

**Location:** Inside the `for` loop in `loadAllSouls`

**Current code:**

```typescript
const result =
  yield *
  loadSoul(entry, level).pipe(
    Effect.catchAll((e) =>
      Effect.gen(function* () {
        yield* Effect.logWarning(`[loader] Failed to load soul "${entry}": ${e.message}`);
        return null as SoulManifest | null;
      }),
    ),
    Effect.catchAllCause((cause) =>
      Effect.gen(function* () {
        yield* Effect.logWarning(
          `[loader] Unexpected failure loading soul "${entry}"`,
          Cause.pretty(cause),
        );
        return null as SoulManifest | null;
      }),
    ),
  );
```

**Analysis:** This is a best-effort per-item collection pattern. One soul failing should not crash the loop. The current `catchAll` catches `SoulLoadError` (typed error from `loadSoul`) — correct. The `catchAllCause` catches defects AND interrupts — incorrect in a loop context.

If the whole `loadAllSouls` operation is interrupted (e.g., timeout, user cancellation), each soul's `catchAllCause` would catch the interrupt, log it as a warning, and return `null`. The loop continues processing remaining souls, and the entire function may complete with zero results, producing a misleading `SoulLoadError("No souls found in any search path.")`.

### Options

**Option A (current):** `catchAll` + `catchAllCause`

| Axis                  | Assessment                                                                       |
| --------------------- | -------------------------------------------------------------------------------- |
| Interrupt safety      | ❌ — `catchAllCause` catches interrupts in a loop, preventing clean cancellation |
| Logging clarity       | ⚠️ — good info, but interrupts logged as warnings (misleading)                   |
| Code readability      | ✅ — clear structure                                                             |
| Test compatibility    | ❌ — interrupt → null + loop continues                                           |
| Effect best practices | ❌ — `catchAllCause` in iteration is an anti-pattern                             |

**Option B (recommended):** `catchAll` + `catchAllDefect`

```typescript
const result =
  yield *
  loadSoul(entry, level).pipe(
    Effect.catchAll((e) =>
      Effect.gen(function* () {
        yield* Effect.logWarning(`[loader] Failed to load soul "${entry}": ${e.message}`);
        return null as SoulManifest | null;
      }),
    ),
    Effect.catchAllDefect((defect) =>
      Effect.gen(function* () {
        yield* Effect.logError(`[loader] Defect loading soul "${entry}"`, String(defect));
        return null as SoulManifest | null;
      }),
    ),
  );
```

`s/catchAllCause/catchAllDefect` — the only change needed.

| Axis                  | Assessment                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interrupt safety      | ✅ — `catchAllDefect` only catches `Die`. Interrupts propagate through `yield*` instantly.                                                                                               |
| Logging clarity       | ✅ — typed errors at WARNING, defects at ERROR. No interrupt logs.                                                                                                                       |
| Code readability      | ✅ — same structure, better semantics                                                                                                                                                    |
| Test compatibility    | ✅ — interrupts propagate cleanly                                                                                                                                                        |
| Effect best practices | ✅ — established pattern for best-effort iteration ([memex: `effect-catchallcause-replacement-patterns`](https://effect.website/docs/guides/error-management/expected-errors/#catchall)) |

**Recommendation: Option B.** Minimal change, interrupts propagate, defects logged at correct severity. This applies to both `catchAllCause` instances in the per-soul handler (note: there are two `catchAllCause`-like handlers in the current per-soul code — `catchAll` handles typed errors, `catchAllCause` handles the rest; replace only the `catchAllCause`).

[Source: `catchAllDefect` documentation](https://mintlify.com/Effect-TS/effect-smol/migration/error-handling)

---

## Site 4: `loadAllSouls` — outer `catchAllCause`

**Location:** After the `Effect.gen` body of `loadAllSouls`

**Current code:**

```typescript
.pipe(
  Effect.catchAllCause((cause) =>
    Effect.gen(function* () {
      if (Cause.isDieType(cause)) {
        yield* Effect.logError("[loader] Defect loading all souls", Cause.pretty(cause));
      } else {
        yield* Effect.logWarning("[loader] Unexpected error loading all souls", Cause.pretty(cause));
      }
      return yield* Effect.fail(
        new SoulLoadError({ message: "Error loading souls: Unexpected error", cause }),
      );
    }),
  ),
);
```

**Analysis:** Same class of bugs as Site 2:

1. **Message loss:** The body's `Effect.fail(new SoulLoadError({ message: "No souls found in any search path." }))` — produced when `results.length === 0` — is caught by `catchAllCause`. The `Cause.isDieType` check is false (it's a `Fail`), so it logs `[loader] Unexpected error loading all souls` at WARNING and replaces the specific message `"No souls found in any search path."` with the generic `"Error loading souls: Unexpected error"`.

2. **Interrupt swallow:** Fiber interrupts are caught, logged as warnings, and converted to `SoulLoadError`.

3. **`Cause.isDieType` leaf guard:** Only matches `Die` singleton leaf, misses defects in composite causes.

### Options

**Option A (current):** `catchAllCause` with `Cause.isDieType`

| Axis                  | Assessment                                                  |
| --------------------- | ----------------------------------------------------------- |
| Interrupt safety      | ❌ — catches interrupts                                     |
| Logging clarity       | ❌ — message-loss bug, interrupts logged as warnings        |
| Code readability      | ⚠️ — `Cause.isDieType` is a leaf guard                      |
| Test compatibility    | ❌ — message loss, interrupt → SoulLoadError                |
| Effect best practices | ❌ — `catchAllCause` over-broad after body has typed errors |

**Option B (recommended):** `catchAllDefect` only (no `catchAll`)

```typescript
.pipe(
  Effect.catchAllDefect((defect) =>
    Effect.gen(function* () {
      yield* Effect.logError("[loader] Defect loading all souls", String(defect));
      return yield* Effect.fail(
        new SoulLoadError({
          message: `Defect loading all souls: ${String(defect)}`,
          cause: defect,
        }),
      );
    }),
  ),
  // SoulLoadError from body ("No souls found in any search path.") flows through
  // Interrupts propagate
)
```

| Axis                  | Assessment                                                               |
| --------------------- | ------------------------------------------------------------------------ |
| Interrupt safety      | ✅ — `catchAllDefect` only catches `Die`                                 |
| Logging clarity       | ✅ — no message loss, defects at ERROR                                   |
| Code readability      | ✅ — minimal, clear                                                      |
| Test compatibility    | ✅ — messages preserved, interrupts propagate                            |
| Effect best practices | ✅ — `catchAllDefect` is the correct boundary for defect-only safety net |

**Recommendation: Option B.** Same logic as Site 2: after the body of `loadAllSouls` is already producing correct `SoulLoadError` values (and the per-soul iteration in Site 3 now handles individual soul failures), the outer handler only needs to catch defects. Typed errors and interrupts flow through.

---

## Cross-cutting Analysis

### Evaluation Summary Table

| Axis                             | Site 1 (getSoul)                 | Site 2 (loadSoul outer)                                 | Site 3 (per-soul)                          | Site 4 (outer souls)   |
| -------------------------------- | -------------------------------- | ------------------------------------------------------- | ------------------------------------------ | ---------------------- |
| **Current combinator**           | `catchAll` bare                  | `catchAllCause`                                         | `catchAll` + `catchAllCause`               | `catchAllCause`        |
| **Interrupt safety**             | ❌                               | ❌                                                      | ❌                                         | ❌                     |
| **Message-loss bug**             | N/A (no re-mapping)              | ✅ — yes                                                | N/A (logs only)                            | ✅ — yes               |
| **`Cause.isDieType` leaf guard** | N/A                              | ⚠️ — misses composite                                   | N/A                                        | ⚠️ — misses composite  |
| **Recommended fix**              | `Effect.option` + `Option.match` | `catchAllDefect` only (handle platform errors upstream) | `catchAll` + `catchAllDefect`              | `catchAllDefect` only  |
| **Fix type**                     | Replace                          | Remove `catchAllCause`, keep `catchTags`                | Replace `catchAllCause` → `catchAllDefect` | Remove `catchAllCause` |

### The Double-Catch Problem (Sites 2 and 4)

The pattern `Effect.catchTags(...)` → `Effect.catchAllCause(...)` has a fundamental flaw when `catchTags` handlers **re-fail** (produce `Effect.fail(new Error(...))`):

```
Body fails with SomeError
  → catchTags catches it, produces Effect.fail(new SoulLoadError("specific message"))
    → catchAllCause catches this SoulLoadError (it's a Fail leaf in the Cause)
      → logs "Unexpected error" and re-fails with SoulLoadError("generic message")
        → SPECIFIC MESSAGE LOST
```

Both `catchAllCause` and `catchAll` have this problem. The only safe post-`catchTags` combinator when handlers re-fail is `catchAllDefect`, which only catches `Die` leaves.

### `Cause.isDieType` vs `Cause.isDie`

Both Sites 2 and 4 use `Cause.isDieType(cause)` which matches only a `Die` singleton leaf. If a cause is `Sequential` (e.g., from `Effect.ensuring` where both sections fail) or `Parallel` (concurrent failures) containing a `Die`, `Cause.isDieType` returns `false`. The recursive `Cause.isDie(cause)` checks all branches of the cause tree. The recommended fix (switch to `catchAllDefect`) makes this distinction moot — `catchAllDefect` handles `Die` leaves correctly regardless of composition.

[Source: Cause guards — `isDieType` vs `isDie`](https://effect.website/docs/data-types/cause/#guards)

### Platform Error Handling Gap

The `loadSoul` body calls `@effect/platform` `fs.exists`, `fs.readDirectory`, etc. directly. These can fail with `PlatformError` (`_tag: "SystemError"`). The current `catchTags` maps `"FileSystemError"` (the custom error from `readJsonFile`/`readTextFile`) but NOT `"SystemError"` (the platform error). With the recommended fix of removing `catchAllCause`/`catchAll`, these platform errors would escape to the caller.

Two remediation approaches:

1. **(Recommended)** Map platform errors inside the `Effect.gen` body using `Effect.mapError` to convert them to `FileSystemError` — already done in `readJsonFile` and `readTextFile`. Extend to `fs.exists` and `fs.readDirectory` calls.
2. Add `Effect.catchTag("SystemError", ...)` after `catchTags` — quick but fragile if platform adds new error tags.

---

## Sources

### Kept

- **Effect Expected Errors** — Official guide on `catchAll`, `catchAllCause`, `catchTags`, `Effect.option`, `Effect.either`. https://effect.website/docs/guides/error-management/expected-errors/
- **Effect Cause** — Cause guards (`isDieType` vs `isDie`), composite causes, Cause.pretty. https://effect.website/docs/data-types/cause/
- **Effect Matching** — `Effect.match`, `Effect.matchCause`, `Option.match`. https://effect.website/docs/error-management/matching/
- **Effect Option** — `Option.match` and `Option.getOrElse`. https://effect.website/docs/data-types/option/
- **Effect Error Handling Migration (v3→v4)** — `catchAll` vs `catchAllCause` vs `catchAllDefect` rename table. https://mintlify.com/Effect-TS/effect-smol/migration/error-handling
- **Memex: `effect-catchallcause-swallow-anti-pattern`** — Documents `catchAllCause` swallowing defects and interrupts; established replacement patterns.
- **Memex: `effect-catchallcause-replacement-patterns`** — Concrete `catchAll` + `catchAllDefect` replacement patterns used in pi-soul-agent.
- **Memex: `effect-ts-catchAll-null-test-anti-pattern`** — Bare `catchAll(() => succeed(null))` anti-pattern analysis.
- **Memex: `catchall-null-anti-pattern-scout`** — Inventory of catchAll(null) instances including the four sites.
- **Memex: `adversarial-review-0097cb1-effect-ts-loader`** — Prior review confirmed per-soul `catchAllCause` as known issue.
- **Memex: `catchAllCause-recatches-catchTags-message-loss-bug`** — Analysis of the double-catch problem when catchTags handlers re-fail.
- **Memex: `centralized-loader-error-handling-pattern`** — Documentation of the unified SoulLoadError design.

### Dropped

- **deepwiki.com/Effect-TS/effect/2.4-cause-and-error-handling** — Community wiki, content covered by official docs.
- **dev.to/almaclaine/using-match-with-option-in-effect-35p7** — Community blog, official docs sufficient.
- **github.com/trancong12102/agentskills** — Third-party skill repo, not authoritative.
- **Effect Micro.ts API** — Micro API surface, not relevant.

---

## Gaps

1. **Message-loss bug not runtime-verified** — The double-catch analysis is inferred from code reading of the Cause tree at runtime. A small test passing a `SoulNotFoundError` through `loadSoul` and asserting the final `SoulLoadError.message` would confirm. Expected: message is `"Soul X not found."` with fix, `"Error loading soul: Unexpected error"` without.

2. **Platform error tag inventory needed** — The exact `_tag` values for `@effect/platform` `FileSystem` errors (`SystemError`, `BadArgument`, etc.) need verification against the project's `@effect/platform` version. Add `Effect.tapError` logging to identify which tags surface in practice.

3. **`@effect/schema` ParseError in readJsonFile** — `readJsonFile` uses `Effect.try` which catches synchronous throws from `JSON.parse`. If `@effect/schema` is introduced later for schema validation, `ParseError` would be an additional error type not in `catchTags`.

4. **Error message format normalization** — After the fix, error messages from different paths (catchTags, catchAllDefect) will have different formats. Could normalize to `[loader] <location>: <message>` consistently.

---
