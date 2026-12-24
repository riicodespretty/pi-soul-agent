# Scout: Error Handling in `src/loader.ts` and `tests/services/loader.test.ts`

## Files Examined

| File                            | Lines | Purpose                                                         |
| ------------------------------- | ----- | --------------------------------------------------------------- |
| `src/loader.ts`                 | 1–378 | Soul loading service with cache, error remapping                |
| `tests/services/loader.test.ts` | 1–293 | Integration tests for loader                                    |
| `src/errors.ts`                 | 1–38  | Error class definitions                                         |
| Memex cards (6)                 | —     | Best practices: anti-pattern, replacements, centralized pattern |

---

## Error Handling Sites in `src/loader.ts`

### Site 1: `getSoul` — `resolveSoulPath` catchAll(null swallower)

**File:** `src/loader.ts`
**Lines:** 347–349
**Pattern:**

```typescript
const res =
  yield *
  resolveSoulPath(soulName).pipe(Effect.catchAll(() => Effect.succeed(null as string | null)));
```

**What it swallows:** ALL causes — `Fail<E>` (SoulNotFoundError, platform errors), `Die` (defects/bugs), AND `Interrupt` (fiber cancellation). Returns `null`, then `cacheKey = soulName` (unresolved name) as fallback.

**Assessment:**

- **VIOLATES** the `effect-catchallcause-swallow-anti-pattern` card — `Effect.catchAll(() => Effect.succeed(null))` is the named anti-pattern.
- **VIOLATES** `effect-ts-test-catchAll-production-vs-test-distinction` — even in production, this should use `Effect.option` (preserves `Die`+`Interrupt`) or `catchAll` + `catchAllDefect` split.
- The intent is reasonable (optional data fallback: "if we can't resolve, treat as cache miss"), but the implementation silently absorbs defects and interrupts.
- **Recommended fix:** `Effect.option` preserves defect/interrupt propagation. `Effect.option` catches `Fail` only, yielding `Option.none()`; defects and interrupts still propagate. If the caller needs to distinguish "not found" from "something went wrong", keep `catchAll` for typed errors but remove the interrupt swallow with `catchAllDefect`.

---

### Site 2: `loadSoul` — outer `catchAllCause`

**File:** `src/loader.ts`
**Lines:** 237–254
**Pattern:**

```typescript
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
```

**What it catches:** ALL causes reached after `catchTags` (SoulNotFoundError, NoSoulsFoundError, ManifestParseError, FileSystemError already caught at lines 217–236). Catches any remaining defects (`Die`), remaining unexpected typed errors, AND `Interrupt`.

**Does it handle Interrupt?** No. If `Cause.isInterruptType(cause)`, it falls into the `else` branch (logged as Warning), then converts to `SoulLoadError`. The interrupt is swallowed — the fiber doesn't resume interruption.

**Assessment:**

- **PARTIALLY VIOLATES** the `effect-catchallcause-replacement-patterns` card (Pattern 2: system-boundary catch-all).
- Correctly discriminates `Die` vs non-Die with appropriate log levels. Good.
- **Missing:** `Cause.isInterruptType` check. Should re-propagate interrupts:
  ```typescript
  if (Cause.isInterruptType(cause)) {
    return yield * Effect.interrupt;
  }
  ```
- The `else` branch also catches `Sequential` and `Parallel` composite causes — but for a `loadSoul` call these would only appear from composed effects inside the gen block. Logging as Warning and converting to SoulLoadError is reasonable for composite causes.
- Risk: If a fiber is interrupted during soul loading, the caller gets `SoulLoadError` instead of an interrupt signal. Downstream cancellation logic is broken.

---

### Site 3: `loadAllSouls` — per-soul` catchAll + catchAllCause` double-catch

**File:** `src/loader.ts`
**Lines:** 285–301
**Pattern:**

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

**Is it redundant?** No — the two catches serve different purposes:

- `catchAll` catches typed `Fail<E>` (here: `SoulLoadError` from `loadSoul`'s public API). Logs `e.message`.
- `catchAllCause` catches everything `catchAll` didn't cover: `Die` (defects) and `Interrupt`. Logs `Cause.pretty`.

But there IS a problem: `catchAllCause` should be `catchAllDefect` per the replacement pattern.

**Assessment:**

- **VIOLATES** the `effect-catchallcause-replacement-patterns` card (Pattern 1: per-soul iteration skips should use `catchAll` + `catchAllDefect`).
- The replacement card explicitly prescribes:
  ```typescript
  // Instead of catchAllCause, use:
  Effect.catchAll((error) => { log; return succeed(null); }),
  Effect.catchAllDefect((defect) => { log; return succeed(null); }),
  ```
- `catchAllDefect` only catches `Die` (defects) and preserves `Interrupt` propagation. The current `catchAllCause` swallows interrupts.
- `loadSoul` already has its own `catchAllCause` (Site 2) that converts everything to `SoulLoadError`, so the typed error from `catchAll` is always `SoulLoadError`. The remaining concerns are defects (should be caught by `catchAllDefect`) and interrupts (should NOT be caught).
- **Recommended fix:** Replace `catchAllCause` with `catchAllDefect`.

---

### Site 4: `loadAllSouls` — outer `catchAllCause`

**File:** `src/loader.ts`
**Lines:** 317–334
**Pattern:**

```typescript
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
```

**What it catches:** This is the outermost boundary for `loadAllSouls`. After the gen block finishes (which may have already emitted `SoulLoadError` at line 310–312 for empty results), this catches any remaining cause including the `SoulLoadError` from the gen block, plus any defects or interrupts that occurred during the iteration.

**Does it handle Interrupt?** No. Identical issue to Site 2.

**Assessment:**

- **PARTIALLY VIOLATES** — same analysis as Site 2.
- The gen block itself can fail with `SoulLoadError` at line 310–312 (empty results). This `catchAllCause` then catches that `SoulLoadError` (now as `Fail` inside the cause) and converts it to a _different_ `SoulLoadError` with a generic message. This means the specific "No souls found in any search path." message is replaced by "Error loading souls: Unexpected error" when caught by this outer handler. **This may be intentional** (uniform error wrapping) but it loses the specific message.
- Missing interrupt propagation: same as Site 2.
- **Recommended fix:** Add `Cause.isInterruptType` propagation before log/fail.

---

### Site 5: `loadAllSouls` — `fs.exists` catchAll

**File:** `src/loader.ts`
**Lines:** 280–282
**Pattern:**

```typescript
const hasSoul = yield * fs.exists(soulJsonPath).pipe(Effect.catchAll(() => Effect.succeed(false)));
```

**Is this justified?** Yes — per the `effect-fs-exists-catchall-skip` memex card, this is the established project pattern. `fs.exists` from `@effect/platform/FileSystem` can throw `PlatformError` or `SystemError` when the path exists but is inaccessible (permission denied, broken symlink). Treating any failure as "doesn't exist" is the correct best-effort behavior for directory iteration.

**Assessment:**

- **FOLLOWS** the `effect-fs-exists-catchall-skip` pattern — explicitly justified by project convention.
- However, still technically swallows `Interrupt` (though this is extremely unlikely during `fs.exists`). The practical risk is near-zero.
- The `catchAll` correctly handles typed errors from `fs.exists` (which are `Fail<PlatformError | SystemError>`, not defects).
- **Minor note:** For absolute purity, `catchAllDefect` could be chained separately, but this is unnecessary complexity for an `fs.exists` guard in an iteration loop.

---

## Error Contracts in `tests/services/loader.test.ts`

### Test 7: Missing soul (line 135–145)

```typescript
const result = yield * Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

### Test 9: Malformed JSON (line 192–229)

```typescript
const result = yield * Effect.flip(loader.loadSoul("corrupt-soul", 1));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

### Test 10: Empty directory (line 233–252)

```typescript
const result = yield * Effect.flip(loader.loadAllSouls(1));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

### Test 11: Permission denied (line 256–280)

```typescript
const result = yield * Effect.flip(loader.loadSoul("unreadable-soul", 1));
expect(result._tag).toBe("SoulLoadError");
expect(typeof result.message).toBe("string");
```

### Error contract summary

- All error-path tests use `Effect.flip` — **correct** per the `effect-ts-testing-error-patterns-from-source` card.
- All assert `_tag === "SoulLoadError"` — matches the `centralized-loader-error-handling-pattern` design (single consumer-facing error type).
- All assert `typeof result.message === "string"` — verifies the pre-formatted error message contract.
- Tests do NOT assert on `cause`, `soulName`, or `offers` fields — despite these being defined in the `SoulLoadError` type.

### Do any tests depend on specific `catchAll` behavior?

**No.** None of the tests:

- Assert that interrupts propagate through `catchAllCause` boundaries
- Assert which log level is used for defects vs expected errors
- Assert on the specific message content from `catchAllCause`'s generic message
- Mock or intercept the `catchAll`/`catchAllCause` behavior

All error tests exercise the full pipe chain (catchTags → catchAllCause → SoulLoadError) end-to-end via `Effect.flip`. They validate the final error shape, not intermediate handling.

---

## Coverage Gap

There are **no tests** that verify interrupt-propagation through any of the `catchAllCause` boundaries. This means:

1. If a fiber is interrupted during `loadSoul`, the interruption is swallowed and produces a `SoulLoadError` (Site 2). No test catches this.
2. If a fiber is interrupted during `loadAllSouls` iteration, the per-soul `catchAllCause` (Site 3) swallows it. No test catches this.
3. If `resolveSoulPath` is interrupted, `getSoul`'s `catchAll` (Site 1) swallows it silently. No test catches this.

---

## Summary Matrix

| Site | File               | Lines   | Pattern                                   | Violation                                           | Severity                                                  |
| ---- | ------------------ | ------- | ----------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| 1    | `src/loader.ts`    | 347–349 | `catchAll(() => succeed(null))`           | Swallows `Interrupt` + `Die` in getSoul             | **High** — cache-miss path, affects `getSoul` calls       |
| 2    | `src/loader.ts`    | 237–254 | `catchAllCause` with Cause discrimination | Missing interrupt propagation in loadSoul           | **Medium** — masks cancellation                           |
| 3    | `src/loader.ts`    | 285–301 | `catchAll` + `catchAllCause` double-catch | Should use `catchAllDefect` not `catchAllCause`     | **High** — per the replacement pattern card               |
| 4    | `src/loader.ts`    | 317–334 | `catchAllCause` with Cause discrimination | Missing interrupt propagation in loadAllSouls       | **Medium** — masks cancellation                           |
| 5    | `src/loader.ts`    | 280–282 | `fs.exists` catchAll                      | Justified by project convention; low practical risk | **Low** — acceptable per `effect-fs-exists-catchall-skip` |
| —    | `tests/...test.ts` | 135–280 | `Effect.flip` + `_tag` check              | No interrupt-propagation tests                      | **Medium** — coverage gap                                 |

**Consistent issue across all 5 production sites:** `Interrupt` is never explicitly handled. Three of the four `catchAllCause`/`catchAll` usages (Sites 1, 2, 3, 4) would silently convert a fiber interruption into a `null` value or a `SoulLoadError`, masking cancellation signals from the runtime.

**Most impactful fix:** Site 3 (per-soul in `loadAllSouls`) — replace `catchAllCause` with `catchAllDefect` to preserve interrupt propagation while still catching defects. This follows the exact replacement pattern from the `effect-catchallcause-replacement-patterns` card.

**Second most impactful:** Site 1 (getSoul `resolveSoulPath`) — use `Effect.option` to preserve `Die` + `Interrupt` propagation while still handling the expected `SoulNotFoundError`.
