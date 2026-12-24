# Synthesis: Phase 1 Findings for Error Handling in `src/loader.ts`

**TP-009** · 2026-05-16 · Synthesised from `01-researcher-external.md`, `02-scout-local.md`, `03-researcher-tradeoffs.md`

---

## 1. What We Know — Confirmed Facts with Evidence

### A. Effect-TS catch combinator semantics (authoritative, cross-verified)

| Combinator       | Catches                                   | Lets through        | Appropriate at                       |
| ---------------- | ----------------------------------------- | ------------------- | ------------------------------------ |
| `catchAll`       | `Fail<E>` (typed errors)                  | `Die`, `Interrupt`  | Everywhere — interior + boundaries   |
| `catchAllDefect` | `Die` only                                | `Fail`, `Interrupt` | Interior code (alongside `catchAll`) |
| `catchAllCause`  | Everything (`Fail` + `Die` + `Interrupt`) | Nothing             | **System boundaries only**           |

**Sources:**

- Effect Official docs: _"There is no sensible way to recover from defects. The functions we're about to discuss should be used only at the boundary between Effect and an external system."_ [Unexpected Errors](https://effect.website/docs/error-management/unexpected-errors/)
- agentskills/SKILL.md: _"`catchAll` does NOT catch defects — this is the #1 error handling mistake."_ [GitHub](https://github.com/trancong12102/agentskills/blob/main/effect-advanced/SKILL.md)
- DeepWiki Cause & Error Handling: comprehensive catch combinator table. [DeepWiki](https://deepwiki.com/Effect-TS/effect/2.4-cause-and-error-handling)

### B. The interior vs boundary rule applies to all four sites

Three of four `catchAllCause` usages (Sites 2, 3, 4) are in **interior code** — they occur inside middleware functions or per-item loops, not at the outermost system boundary. Only the outer `loadSoul`/`loadAllSouls` pipe edges could arguably be called boundaries. The authoritative guidance is: interior code must never use `catchAllCause` because it silently absorbs fiber cancellation signals. Use `catchAll` + `catchAllDefect` instead.

### C. Logging severity is well-established

| Cause variant                    | Log level                                          | Rationale                         |
| -------------------------------- | -------------------------------------------------- | --------------------------------- |
| `Fail` (typed/expected)          | `Effect.logWarning`                                | Anticipated business condition    |
| `Die` (defect/bug)               | `Effect.logError`                                  | Programming bug, impossible state |
| `Interrupt` (fiber cancellation) | Not caught in interior code; `DEBUG` at boundaries | Interrupts must propagate         |

### D. Effect's built-in iteration patterns

For best-effort per-soul collection, Effect provides:

- **`Effect.partition`** → `[failures[], successes[]]`, error channel is `never`
- **`Effect.forEach` with `{ mode: "either" }`** → `Either<E, A>[]`
- **`Effect.allSuccesses`** → collects only successes, ignores failures
- **`Effect.option`** → wraps `Fail` into `Option.none`, propagates `Die` + `Interrupt`

### E. `Cause.isDieType` is a leaf guard (misses composite causes)

All three sources agree: `Cause.isDieType(cause)` matches only a `Die` singleton leaf. If a cause is composed (`Sequential`, `Parallel`) containing a `Die` in a branch, `isDieType` returns `false`. The recursive `Cause.isDie(cause)` checks all branches. The recommended fix (switch to `catchAllDefect` for Sites 2-4) makes this distinction moot.

---

## 2. What the Local Codebase Implies — Constraints and Patterns

### Five error-handling sites in `src/loader.ts`

| Site  | Location                               | Lines   | Current pattern                        | Verdict                             |
| ----- | -------------------------------------- | ------- | -------------------------------------- | ----------------------------------- |
| **1** | `getSoul` — `resolveSoulPath` fallback | 347–349 | `catchAll(() => succeed(null))`        | ❌ Swallows `Die` + `Interrupt`     |
| **2** | `loadSoul` — outer pipe                | 237–254 | `catchAllCause` with `Cause.isDieType` | ❌ Message-loss + interrupt swallow |
| **3** | `loadAllSouls` — per-soul iteration    | 285–301 | `catchAll` + `catchAllCause`           | ❌ Should use `catchAllDefect`      |
| **4** | `loadAllSouls` — outer pipe            | 317–334 | `catchAllCause` with `Cause.isDieType` | ❌ Same as Site 2                   |
| **5** | `loadAllSouls` — `fs.exists` guard     | 280–282 | `catchAll(() => succeed(false))`       | ✅ Justified per project convention |

### The double-catch message-loss bug (Sites 2 and 4)

Both researchers independently confirmed this bug. The flow:

```
Body fails with ManifestParseError("Failed to parse /path/soul.json", ...)
  → catchTags catches ManifestParseError, re-fails as SoulLoadError("Error parsing soul manifest: ...")
    → catchAllCause catches this SoulLoadError (it's a Fail leaf in the Cause)
      → logs "[loader] Unexpected error ..." at WARNING level
        → re-fails with SoulLoadError("Error loading soul: Unexpected error")
          → SPECIFIC MESSAGE LOST
```

The test file comments at lines 192-199 and 233-239 explicitly acknowledge this loss: _"then catchAllCause wraps it with a generic message"_. However, the tests never assert the specific message content — they only check `_tag === "SoulLoadError"` and `typeof result.message === "string"`. After the fix, the specific messages (`"Soul X not found."`, `"Error parsing soul manifest: ..."`) will flow through unchanged.

The tradeoffs researcher identified the root cause: **both `catchAllCause` and `catchAll` have this double-catching problem** when placed after `catchTags` handlers that re-fail with `SoulLoadError`. Only `catchAllDefect` is safe because it only catches `Die` leaves.

### Platform error gap

`loadSoul`'s body calls `@effect/platform` `fs.exists`, `fs.readDirectory`, `fs.readFileString` directly. These can fail with `PlatformError` (`_tag: "SystemError"`). The current `catchTags` maps `"FileSystemError"` (the custom error from `readJsonFile` / `readTextFile`) but **not** `"SystemError"` (the platform error). If the recommended fix removes `catchAllCause` / `catchAll`, these platform errors would escape to the caller.

**Remedy:** Map platform errors inside the `Effect.gen` body using `Effect.mapError` to convert them to `FileSystemError` — already done in `readJsonFile` and `readTextFile`. This pattern needs to be extended to the direct `fs.*` calls in `loadSoul`.

### Interrupt swallowing is the consistent cross-cutting issue

All four production sites (1-4) silently convert fiber interruption into either `null` (Sites 1, 3) or a generic `SoulLoadError` (Sites 2, 4). None of the 4 error-path tests verify interrupt propagation. This means:

1. If a fiber is interrupted during `loadSoul`, the interruption is swallowed → `SoulLoadError`
2. If a fiber is interrupted during `loadAllSouls` iteration, each per-soul handler swallows it → loop continues → either produces results or `SoulLoadError("No souls found")`
3. If `getSoul`'s `resolveSoulPath` is interrupted, it's silently lost → fallback cache key

### Test file constraints

- All 4 error-path tests use `Effect.flip` → correct per `effect-ts-testing-error-patterns-from-source`
- All assert `_tag === "SoulLoadError"` → matches the centralized design (single consumer-facing error type)
- All assert `typeof result.message === "string"` → verifies the contract
- **No tests assert on** `cause`, `soulName`, `offers` fields — despite being defined in `SoulLoadError`
- **No tests verify** interrupt propagation through any boundary
- **No tests assert** the specific message content — they are message-agnostic

The test imports use `SystemError` directly from `@effect/platform/FileSystem` — confirming the platform error tag is `"SystemError"`.

---

## 3. Tradeoffs and Risks

### Site 1: `getSoul` cache-key fallback

**Current:** `catchAll(() => succeed(null))`

**Options:**

| Option                                   | Interrupt safe | Logging           | Complexity | Verdict            |
| ---------------------------------------- | -------------- | ----------------- | ---------- | ------------------ |
| A — Current (`catchAll`)                 | ❌             | None              | Minimal    | ❌ Anti-pattern    |
| B — `catchAll` + `catchAllDefect`        | ✅             | Debug + Error     | Medium     | ⚠️ Over-engineered |
| **C — `Effect.option` + `Option.match`** | ✅             | None (acceptable) | Low        | **✅ Recommended** |

**Recommendation:** Option C. `Effect.option` wraps only `Fail` leaves; `Die` and `Interrupt` propagate. `Option.match` cleanly expresses "resolution failure is not a problem here." No logging needed because the downstream `loadSoul` produces its own error.

**Risk:** Trivial change, low risk. If the cache is ever expected to work despite unrecoverable path resolution defects, this changes behaviour (defects now propagate). That's correct behaviour.

### Site 2: `loadSoul` outer handler

**Current:** `catchTags` → `catchAllCause` with `Cause.isDieType`

**Options:**

| Option                            | Interrupt safe | Message loss            | Complexity | Verdict              |
| --------------------------------- | -------------- | ----------------------- | ---------- | -------------------- |
| A — Current (`catchAllCause`)     | ❌             | ❌ Generic message      | Low        | ❌ Two bugs          |
| **B — `catchAllDefect` only**     | ✅             | ✅ Specific preserved   | Low        | **✅ Recommended**   |
| C — `catchAll` + `catchAllDefect` | ✅             | ❌ Still double-catches | Medium     | ❌ Same message loss |

**Recommendation:** Option B. After `catchTags`, the error type narrows to `SoulLoadError` plus any unhandled typed errors. `SoulLoadError` from `catchTags` is already correct — no need to catch it again. Only `catchAllDefect` is needed to catch unexpected defects.

**Must also:** Map platform `SystemError` to `FileSystemError` inside the `Effect.gen` body using `Effect.mapError` on direct `fs.*` calls. Otherwise, removing `catchAllCause`/`catchAll` would let `PlatformError` escape.

**Risk:** Medium — requires adding `Effect.mapError` on direct `fs.*` calls in the `loadSoul` body. If missed, `PlatformError` becomes a consumer-facing unhandled error.

**Disagreement note:** The scout's assessment labelled Site 2 as "Medium" severity, while the tradeoffs researcher flags it as a named bug (message loss) requiring structural change. Both agree on the fix direction, but severity differs.

### Site 3: `loadAllSouls` per-soul iteration

**Current:** `catchAll` + `catchAllCause`

**Options:**

| Option                                     | Interrupt safe | Defect handling        | Complexity | Verdict            |
| ------------------------------------------ | -------------- | ---------------------- | ---------- | ------------------ |
| A — Current (`catchAll` + `catchAllCause`) | ❌             | Catches + returns null | Low        | ❌ Swallows        |
| **B — `catchAll` + `catchAllDefect`**      | ✅             | Catches + logs ERROR   | Minimal    | **✅ Recommended** |

**Recommendation:** Option B. The only change: `catchAllCause` → `catchAllDefect`. This is the highest-value fix because it affects the tight per-item loop where interrupt swallowing is most dangerous.

**Risk:** Near-zero. `catchAllDefect` correctly catches defects and lets interrupts propagate. The loop shuts down immediately on interrupt instead of silently continuing.

### Site 4: `loadAllSouls` outer handler

**Current:** `catchAllCause` with `Cause.isDieType`

**Options:**

| Option                        | Interrupt safe | Message loss       | Complexity | Verdict            |
| ----------------------------- | -------------- | ------------------ | ---------- | ------------------ |
| A — Current (`catchAllCause`) | ❌             | ❌ Generic message | Low        | ❌ Two bugs        |
| **B — `catchAllDefect` only** | ✅             | ✅ No double-catch | Low        | **✅ Recommended** |

**Recommendation:** Option B. Same logic as Site 2. After the body produces correct `SoulLoadError` values, the outer handler only needs defect safety. `SoulLoadError("No souls found in any search path.")` flows through. Interrupts propagate.

**Risk:** Low. The body's `Effect.fail(new SoulLoadError(...))` at the empty-results guard is now the final error — it reaches the caller directly.

---

## 4. Gaps and Assumptions

### Confirmed gaps (identified by ≥2 sources)

| Gap                                       | Details                                                                                                                                                                            | Sources                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **Message-loss bug not runtime-verified** | The double-catch analysis is code-inferred. A small test passing a `SoulNotFoundError` through `loadSoul` and asserting the final `SoulLoadError.message` would confirm.           | Tradeoffs §Gaps, Scout §Error contracts |
| **No interrupt-propagation tests**        | None of the 4 error-path tests verify that interrupts propagate through boundaries. New tests needed after the fix.                                                                | Scout §Coverage gap, External §Gaps     |
| **Platform error tag inventory**          | Exact `_tag` values for `@effect/platform` `FileSystem` errors (confirmed: `"SystemError"`) need verification against the project's specific `@effect/platform` version.           | Tradeoffs §Gaps, External §Gaps         |
| **Logger layer dependency**               | `Effect.logWarning`/`logError` require a `Logger` layer — silent no-op otherwise. The boundary handlers should verify the logger layer is provided at the application entry point. | External §Gaps                          |

### Assumptions (stated explicitly)

| Assumption                                                                                                              | Basis                                                                                                           | Risk if wrong                                                                            |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The project is on Effect v3 (uses v3 combinator names). The v4 rename (`catchAll` → `catch`, etc.) is not yet relevant. | Codebase uses v3 names. Patterns are unchanged in v4.                                                           | Low — v3 names are the current source of truth. Migration to v4 is a rename-only change. |
| `Effect.option` wraps `Fail` only (not `Die` or `Interrupt`).                                                           | [Effect Expected Errors docs](https://effect.website/docs/error-management/expected-errors/#option)             | Medium — if behaviour differs in the local version, Site 1 fix would be wrong.           |
| `catchAllDefect` catches `Die` leaves regardless of cause composition.                                                  | [Effect Unexpected Errors docs](https://effect.website/docs/error-management/unexpected-errors/#catchalldefect) | Low — this is the documented behaviour.                                                  |
| The `"SystemError"` tag from `@effect/platform` is the only unhandled platform error type.                              | Confirmed in test imports.                                                                                      | Medium — if platform adds new error tags, they'd escape.                                 |

### Design questions left open

1. **Should `loadSoul`'s direct `fs.*` calls be wrapped with `Effect.mapError` inside the body, or should there be a separate `catchTag("SystemError", ...)` after `catchTags`?** The tradeoffs researcher recommends `Effect.mapError` (centralised, already done for `readJsonFile`). The scout didn't identify this gap. This needs a decision during implementation.

2. **Should `Cause.isDieType` be replaced with `Cause.isDie` at boundary handlers?** The switch to `catchAllDefect` (which handles composition correctly) makes this moot for Sites 2-4. But if any `Cause` guards remain, they should use the recursive form.

3. **Should the per-soul pattern (Site 3) switch to `Effect.partition` or `Effect.allSuccesses`?** The external researcher suggests these as superior patterns, but the tradeoffs researcher recommends a minimal `catchAll` → `catchAllDefect` change. The scout seconds the minimal change. **Consensus: minimal change for now; consider `Effect.partition` if further iteration work is done.**

---

## 5. The Recommended Next Move — Specific Changes to `src/loader.ts`

### Change 1: Site 3 (per-soul iteration) — Highest value, minimal risk

**File:** `src/loader.ts`, lines 297–301

Replace `Effect.catchAllCause` with `Effect.catchAllDefect`:

```typescript
// Current (lines 297-301):
Effect.catchAllCause((cause) =>
  Effect.gen(function* () {
    yield* Effect.logWarning(
      `[loader] Unexpected failure loading soul "${entry}"`,
      Cause.pretty(cause),
    );
    return null as SoulManifest | null;
  }),
),

// Replacement:
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] Defect loading soul "${entry}"`, String(defect));
    return null as SoulManifest | null;
  }),
),
```

**Rationale:** `catchAllDefect` preserves interrupt propagation in the tightest loop. Typed errors (`SoulLoadError`) are already handled by the preceding `catchAll`. This is the single highest-impact fix.

### Change 2: Site 1 (`getSoul` cache-key fallback) — Simple, clean

**File:** `src/loader.ts`, lines 347–349

Replace `catchAll(() => succeed(null))` with `Effect.option` + `Option.match`:

```typescript
// Current (lines 347-349):
const res =
  yield *
  resolveSoulPath(soulName).pipe(Effect.catchAll(() => Effect.succeed(null as string | null)));

// Replacement (add import for Option at top of file):
import { Option } from "effect";
// ...
const resOpt = yield * Effect.option(resolveSoulPath(soulName));
const cacheKey = Option.match(resOpt, {
  onNone: () => soulName,
  onSome: (path) => pathSvc.basename(path),
});
```

**Note:** Remove the unused `const res` variable; `resOpt` replaces it. The `cacheKey` variable declaration stays the same shape.

### Change 3: Site 2 (`loadSoul` outer handler) — Structural change

**File:** `src/loader.ts`, lines 237–254

Replace `catchAllCause` with `catchAllDefect`:

```typescript
// Remove this entire block (lines 237-254):
Effect.catchAllCause((cause) =>
  Effect.gen(function* () {
    if (Cause.isDieType(cause)) {
      yield* Effect.logError(
        `[loader] Defect loading soul "${soulName}"`,
        Cause.pretty(cause),
      );
    } else {
      yield* Effect.logWarning(
        `[loader] Unexpected error loading soul "${soulName}"`,
        Cause.pretty(cause),
      );
    }
    return yield* Effect.fail(
      new SoulLoadError({ message: "Error loading soul: Unexpected error", cause }),
    );
  }),
),

// Replace with:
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

**Must also (prerequisite):** Add `Effect.mapError` on direct `fs.*` calls inside the `loadSoul` body to convert `PlatformError`/`SystemError` to `FileSystemError`. Without this, platform errors would escape the `catchTags` block and become unhandled.

Example for `fs.exists` and `fs.readDirectory` calls in `loadSoul`:

```typescript
// Before (plain fs.* call):
const exists = yield * fs.exists(soulPath);

// After (with mapError):
const exists =
  yield *
  fs.exists(soulPath).pipe(
    Effect.mapError(
      (e) =>
        new FileSystemError({
          message: `Failed to check path "${soulPath}": ${e.message}`,
          path: soulPath,
          cause: e,
        }),
    ),
  );
```

### Change 4: Site 4 (`loadAllSouls` outer handler) — Structural change

**File:** `src/loader.ts`, lines 317–334

Replace `catchAllCause` with `catchAllDefect` (same pattern as Change 3):

```typescript
// Remove this block (lines 317-334):
Effect.catchAllCause((cause) =>
  Effect.gen(function* () {
    if (Cause.isDieType(cause)) {
      yield* Effect.logError("[loader] Defect loading all souls", Cause.pretty(cause));
    } else {
      yield* Effect.logWarning(
        "[loader] Unexpected error loading all souls",
        Cause.pretty(cause),
      );
    }
    return yield* Effect.fail(
      new SoulLoadError({
        message: "Error loading souls: Unexpected error",
        cause,
      }),
    );
  }),
),

// Replace with:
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
```

### Post-fix verification

After applying Changes 1–4:

1. **Run existing tests** — all 4 error-path tests should pass with no message-content assertions broken (they assert only `_tag` and `typeof message === "string"`). The specific messages from `catchTags` (`"Soul X not found."`, `"Error parsing soul manifest: ..."`, etc.) now flow through to the caller.

2. **Manual message inspection** — ideally add a quick assertion capturing the `message` value to confirm the specific message is preserved. Example:

   ```typescript
   // After fix, assert specific message preserved — not generic
   const result = yield * Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
   expect(result.message).toContain("not found");
   ```

3. **Audit `Cause.isDieType` / `Cause.isDie` references** — after removing the two `catchAllCause` blocks, the only remaining `Cause` import usage should be in the per-soul handler (Site 3, once replaced with `catchAllDefect` which doesn't use `Cause` guards). If `Cause` is no longer used, remove the import.

---

## Disagreements Between Sources

| Topic                                          | Scout says                                       | Tradeoffs researcher says                                         | Resolution                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Site 2 severity                                | **Medium** — masks cancellation                  | **Named bug** — message loss requires structural fix              | Both are correct; message-loss bug elevates severity. The structural fix (replace `catchAllCause` with `catchAllDefect`) fixes both issues.                                                                                                                                                                                                                                               |
| `Cause.isDieType` leaf guard                   | Not flagged as an issue                          | Explicitly flagged as missing `Die` in composite causes           | Tradeoffs researcher more thorough. Both agree the fix (switch to `catchAllDefect`) makes this moot.                                                                                                                                                                                                                                                                                      |
| Platform error gap                             | Not identified                                   | Explicitly identified (`SystemError` vs `FileSystemError`)        | Tradeoffs researcher deeper on this. Must be addressed in implementation.                                                                                                                                                                                                                                                                                                                 |
| Site 1 recommended fix                         | `Effect.option`                                  | `Effect.option` + `Option.match`                                  | Same recommendation, tradeoffs researcher provides the specific `Option.match` code.                                                                                                                                                                                                                                                                                                      |
| Per-soul pattern upgrade                       | Minimal fix (`catchAllCause` → `catchAllDefect`) | Minimal fix + suggests `Effect.partition` as superior longer-term | **Agreement** on minimal fix now, partition later.                                                                                                                                                                                                                                                                                                                                        |
| Outer boundary (Sites 2, 4) interrupt handling | "Add `Cause.isInterruptType` propagation"        | "Remove `catchAllCause`, use `catchAllDefect` only"               | **Disagreement** on approach. Scout recommends augmenting the existing `catchAllCause` with interrupt check. Tradeoffs researcher recommends removing `catchAllCause` entirely. **Tradeoffs analysis is deeper** — identifies the message-loss bug that augmenting wouldn't fix. **Recommendation: follow the tradeoffs researcher** (remove `catchAllCause`, use `catchAllDefect` only). |

---

## Execution Order (Recommended)

1. **Change 3 (per-soul iteration)** — simplest, highest impact, zero prerequisites
2. **Change 1 (cache-key fallback)** — trivial, independent
3. **Prerequisite for Changes 2+4: Add `Effect.mapError` on direct `fs.*` calls in `loadSoul` body** — prevents platform error escape
4. **Change 2 (loadSoul outer)** — after platform errors are mapped
5. **Change 4 (loadAllSouls outer)** — after previous changes settle
6. **Run tests, add message-content assertion, verify no `Cause` import left**
