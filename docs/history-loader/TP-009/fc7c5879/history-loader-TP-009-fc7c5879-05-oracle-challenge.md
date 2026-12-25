# Oracle Challenge: Phase 1 Error Handling Findings for `src/loader.ts`

**Reviewer:** Oracle (forked-context consistency check)
**Date:** 2026-05-16
**Sources cross-referenced:** `src/loader.ts` (386 lines), `tests/services/loader.test.ts` (293 lines), `src/errors.ts`, `src/services/soul-fs.ts`, Effect v3.21.2 source

---

## Inherited Decisions (from Phase 1)

- Sites 1–5 in `src/loader.ts` have interrupt-swallowing issues (Scout 02)
- Sites 2 and 4 have a message-loss bug where `catchAllCause` re-captures `SoulLoadError` from `catchTags` (Tradeoffs 03)
- Site 3 should replace `catchAllCause` with `catchAllDefect` for per-soul best-effort (Scout 02, Tradeoffs 03)
- Site 1 should use `Effect.option + Option.match` instead of bare `catchAll` (Tradeoffs 03)
- Site 5 (`fs.exists` catchAll) is justified by project convention (Scout 02, Tradeoffs 03)
- All error-path tests check `_tag === "SoulLoadError"` and `typeof message === "string"` only
- The installed Effect version is v3.21.2 (not v4), so v3 API names apply

## Conflicts: Where Phase 1 Contradicts Itself and Reality

### CONFLICT 1 [Critical]: Scout misclassifies Site 1 — `catchAll` does NOT catch defects or interrupts

**Claimed (Scout 02, Site 1):**

> "What it swallows: ALL causes — Fail (SoulNotFoundError, platform errors), Die (defects/bugs), AND Interrupt (fiber cancellation)."
> Severity: **HIGH**

**Reality:** `Effect.catchAll` catches only **typed `Fail` errors**. It does NOT catch `Die` (defects) or `Interrupt` (fiber cancellation).

Verified against Effect v3.21.2 source at `node_modules/effect/src/Effect.ts`, line 6099–6224: `catchAll` docs explicitly state it handles "all errors" (typed channel `E`), while `catchAllCause` handles "unrecoverable defects" too. The JSDoc for `catchAllDefect` explicitly says: _"does not handle expected errors (like those from Effect.fail) or execution interruptions (like those from Effect.interrupt)."_ — confirming only `catchAllCause` catches interrupts.

**Impact:** The scout's HIGH severity for Site 1 is **inflated**. Line 348's `Effect.catchAll(() => Effect.succeed(null))` is actually safe for interrupt/defect propagation. The only issue is missing logging and non-idiomatic style. **Should be LOW severity, style-only.**

The scout's error repeats the exact "#1 mistake" the researcher-external (01) warns about: confusing `catchAll` capabilities with `catchAllCause`.

### CONFLICT 2 [Critical]: Defect re-throw contradiction — researcher-external vs scout/tradeoffs

**Researcher-external (01, Finding 4)** recommends re-throwing defects in per-soul iteration:

```typescript
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] Defect loading soul "${entry}"`, defect);
    return yield* Effect.die(defect); // re-throw — defects should not be swallowed
  }),
);
```

**Scout (02) and Tradeoffs (03)** recommend returning `null`, NOT re-throwing:

```typescript
Effect.catchAllDefect((defect) =>
  Effect.gen(function* () {
    yield* Effect.logError(`[loader] Defect loading soul "${entry}"`, String(defect));
    return null as SoulManifest | null; // skip, don't crash
  }),
);
```

**Impact:** The researcher-external's pattern would **crash the entire `loadAllSouls` operation** on a defect in a single soul, contradicting the best-effort semantics the scout and tradeoffs advocate. This is a genuine design choice not flagged by Phase 1. The existing code silently swallows defects (returns `null`), which is also wrong per Effect best practices. The correct choice depends on whether `loadAllSouls` should be crash-proof (defect → skip) or fail-fast (defect → crash). Phase 1 must resolve this.

### CONFLICT 3 [Medium]: Researcher-external Finding 5 code does not compile

**Claimed (Researcher-external 01, Finding 5):**

```typescript
Effect.catchAllCause((cause) => {
  if (Cause.isInterruptType(cause)) {
    yield * Effect.logDebug("[loader] Interrupted during soul loading");
    return yield * Effect.interruptAs(Cause.fiberId(cause));
  }
  // ...
});
```

**Reality:** `yield*` is only valid inside a generator function (`function*`). The arrow function `(cause) => { ... }` is NOT a generator — this code **will not compile**. The correct form requires `Effect.gen(function* () { ... })` wrapper.

The existing code in `src/loader.ts` correctly wraps in `Effect.gen(function* () { ... })`. The researcher's proposed code is the one with the error.

**Impact:** If this code is copy-pasted into implementation, it will fail TypeScript compilation. Must be corrected.

### CONFLICT 4 [Minor]: Tradeoffs doc wrong line number for getSoul

**Claimed (Tradeoffs 03, Site 1):**

> "Location: `getSoul` function, around line 168."

**Reality:** Line 168 in `src/loader.ts` is `if (files.identity) {` — deep inside `loadSoul`'s body in the level >= 2 section. The actual `getSoul` function starts at line ~344. The `resolveSoulPath` `catchAll` is at line 348.

**Impact:** Minor — doesn't affect analysis quality, but indicates the tradeoffs doc's author may have been working from a different file version or mis-read the line count.

### CONFLICT 5 [Minor]: Scout states wrong file length

**Claimed (Scout 02):** `src/loader.ts` spans "1–378" lines.

**Reality:** `src/loader.ts` is **386 lines** (`wc -l`).

---

## Additional Issues Phase 1 Missed

### MISS 1: No analysis of Logger layer dependency

All three research documents propose `Effect.logWarning` / `Effect.logError` calls, but **none check whether the Logger layer is provided** in the application's composition root. In Effect v3, `Effect.log*` silently no-ops without a `Logger` layer. If the tests use `FileSystem.layerNoop` without a `Logger.Default` layer, the log statements in tests are untested.

Verified: The test helpers use `FileSystem.layerNoop` and `NodePathLayer` but do NOT provide a `Logger.Default` or `Logger.pretty` layer. This means the proposed log statements would silently produce no output in tests. The tests PASS but don't verify logging behavior.

### MISS 2: `fs.exists` catchAll at line 282 — correct but for wrong reason

The scout says Site 5 is "justified by project convention" per the `effect-fs-exists-catchall-skip` card. This is true, but the reasoning is subtly wrong. The scout correctly notes that `catchAll` catches typed errors only and not defects/interrupts, but then still flags it as "Low severity" rather than "No issue." Since `fs.exists` from `@effect/platform/FileSystem` only produces typed `PlatformError` (specifically `SystemError`), the `catchAll` is **semantically perfect** here — it converts `PlatformError` into `false`, while defects and interrupts propagate naturally. There is NO issue with this site.

### MISS 3: No verification of `Effect.option` behavior with `Die` and `Interrupt`

The tradeoffs doc recommends `Effect.option` for Site 1 but doesn't verify its behavior with `Die` and `Interrupt`. Verified from Effect v3.21.2 source (line ~16000): `Effect.option` documentation states "unrecoverable errors, also referred to as defects, are not captured and will still result in failure." The example shows `Effect.option(Effect.die("Boom!"))` producing a `Die` cause in the `Exit.Failure`. This confirms the recommendation is correct.

### MISS 4: Test comments document the bug as expected behavior

Three test comments explicitly acknowledge the `catchAllCause` wrapping as normal:

- Test 9 (malformed JSON): _"then catchAllCause wraps it with a generic message"_
- Test 10 (empty directory): _"then catchAllCause wraps with generic message"_
- Test 11 (permission denied): _"→ caught by catchAllCause → SoulLoadError with generic message"_

These comments document the message-loss bug as **intended behavior**. After fixing the message-loss bug (removing `catchAllCause` double-catch), these comments would be **misleading** even though the tests still pass. They should be updated.

### MISS 5: No analysis of Effect API compatibility

Phase 1 proposes `Effect.partition` and `Effect.allSuccesses` as alternative iteration patterns, but doesn't check if these APIs exist in the installed Effect version (v3.21.2). Verified: Both exist in `node_modules/effect/dist/dts/Effect.d.ts`. However, converting `loadAllSouls` to use them would require significant restructuring (the current loop has dedup logic with `seen` set, sequential filesystem calls, and best-effort per-soul semantics). The `catchAll + catchAllDefect` fix is the minimal, safe change.

---

## Assumption Changes

| Assumption                                                              | Phase 1 Position                       | Revised Position                                                                  |
| ----------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| Site 1 (`getSoul` catchAll) is HIGH severity (interrupt/defect swallow) | Scout 02: HIGH                         | **LOW** — `catchAll` doesn't catch defects or interrupts. Style-only improvement. |
| Site 5 (`fs.exists` catchAll) has any safety issue                      | Scout 02: Low                          | **None** — `catchAll` is correct here. Only typed `PlatformError` is caught.      |
| Defect handling in per-soul iteration (Site 3)                          | Contradictory: re-throw vs return null | **Needs decision** — crash vs skip for defects in `loadAllSouls`                  |
| Researcher-external Finding 5 code is correct                           | Assumed correct                        | **Doesn't compile** — missing `Effect.gen` wrapper                                |
| Tradeoffs doc getSoul location                                          | "Around line 168"                      | **Wrong** — getSoul is at line ~344                                               |
| File length                                                             | 378 lines (Scout 02)                   | **386 lines**                                                                     |

---

## Pivot Rationale

The primary inherited decision that must be revised is the **severity assessment of Site 1**. The scout classified it as HIGH severity based on a misunderstanding of `catchAll` capabilities. `Effect.catchAll` does NOT catch `Die` or `Interrupt` — only typed `Fail` errors. Site 1's line 348 `catchAll` is safe for interrupt/defect propagation.

**The HIGH severity should be reassigned to the `catchAllCause` sites (2, 3 [catchAllCause portion], 4)**, and Site 1 should be LOW severity (style improvement: add logging or use `Effect.option`).

Additionally, the **contradiction on defect re-throw** (Finding 4) needs resolution before implementation can proceed. The researcher-external's re-throw semantics crashes the loop; the scout/tradeoffs' `null` return is best-effort. This is a product decision, not a technical one.

---

## Uncertainty

1. **Logger layer composition**: Unverified whether the application provides `Logger.Default` at startup. Without it, all `Effect.log*` calls are silent. This affects the value of adding logging in error handlers.

2. **PlatformError tag inventory**: The exact `_tag` values from `@effect/platform` `FileSystem` errors in v0.96.0 haven't been verified. The tradeoffs doc recommends `Effect.mapError` for direct `fs.*` calls, but the exact error tag(s) to map need confirmation.

3. **`Effect.catchAllDefect` with `Cause.isRuntimeException`**: The researcher-external recommends using `Cause.pretty(cause)` in `catchAllDefect` handlers, but `catchAllDefect` receives the raw `unknown` defect, not a `Cause`. The `Cause.pretty` function takes a `Cause<unknown>`, not a raw defect. This might need `Cause.pretty(Cause.die(defect))` or `String(defect)` instead.

4. **Test coverage of interrupt scenarios**: None of the 12 tests verify interrupt propagation through error boundaries. Adding such tests would require fiber interruption infrastructure (e.g., `Effect.interrupt` + `Effect.timeout` or manual fiber forking). This is a coverage gap.

---

## Blocking Questions

1. **Design decision: defect re-throw vs skip in `loadAllSouls` per-soul handler.** Should a `Die` (defect) in one soul crash the entire `loadAllSouls` operation, or should it be logged and skipped (returning null)?

2. **Is the `getSoul` cache-key fallback (Site 1) worth touching at all?** Given that `Effect.catchAll` is safe (no defect/interrupt risk), the only improvements are stylistic: adding `Effect.option` or adding a `Effect.logDebug` call. Is this a priority?

3. **Should Platform Error tags be mapped in `loadSoul`'s body?** The `fs.exists` and `fs.readDirectory` calls inside `resolveSoulPath` can produce `PlatformError` (`SystemError`). After removing `catchAllCause` (Sites 2, 4), these would escape unhandled. Should we add `Effect.mapError` to convert them to `FileSystemError`, or keep them as an outer safety net?

---

## Summary of Verdicts

| Doc               | Claim                              | Verdict                                    | Severity |
| ----------------- | ---------------------------------- | ------------------------------------------ | -------- |
| Scout 02          | Site 1 swallows Die + Interrupt    | **WRONG** — `catchAll` doesn't catch those | Critical |
| Scout 02          | Site 1 severity: HIGH              | **INFLATED** — should be LOW               | Critical |
| Scout 02          | File is 378 lines                  | **WRONG** — 386 lines                      | Minor    |
| Tradeoffs 03      | getSoul at ~line 168               | **WRONG** — at ~line 344                   | Minor    |
| Researcher-ext 01 | Finding 5 code compiles            | **WRONG** — missing Effect.gen             | Medium   |
| Researcher-ext 01 | Finding 4 re-throws defect in loop | **CONTRADICTS** scout/tradeoffs            | Critical |
| All 3             | Message-loss bug                   | **VERIFIED**                               | Real     |
| All 3             | Interrupt swallow by catchAllCause | **VERIFIED**                               | Real     |
| All 3             | Platform error gap                 | **VERIFIED**                               | Real     |
| All 3             | Tests pass with fixes              | **VERIFIED**                               | OK       |
| All 3             | Logger dependency                  | **NOT CHECKED**                            | Gap      |
