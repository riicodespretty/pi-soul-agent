# Research: Error Handling Tradeoffs in `src/loader.ts`

## Summary

Analysis of four error-handling sites reveals three issues: (1) `catchAllCause` in Sites 2 and 4 re-captures `SoulLoadError` already handled by `catchTags`, **losing specific error messages**; (2) all four sites use combinators that catch fiber interruptions; (3) `Cause.isDieType` is a leaf guard that misses defects inside composite causes.

**Key insight:** After `catchTags` where handlers **re-fail** (produce `Effect.fail(new SoulLoadError(...))`), both `catchAll` and `catchAllCause` double-catch the re-mapped error, overwriting the specific message. The only safe post-`catchTags` combinator is `catchAllDefect`, which only catches `Die` leaves.

**Recommended fixes:**

- **Site 1** (getSoul cache-key fallback): `Effect.option` + `Option.match` — lets defects/interrupts propagate, converts typed errors to `Option.none`
- **Site 2** (loadSoul outer catchAllCause): Remove `catchAllCause`, keep `catchTags` + ADD `catchAllDefect` only. Map platform errors (`SystemError`) upstream inside `Effect.gen` body.
- **Site 3** (per-soul best-effort): `catchAll` + `catchAllDefect` — simple `s/catchAllCause/catchAllDefect` change
- **Site 4** (outer souls catchAllCause): Same as Site 2 — `catchAllDefect` only

Full analysis: `docs/TP-009/fc7c5879/03-researcher-tradeoffs.md`

## Key Findings

### 1. The Double-Catch Bug (Sites 2, 4)

```
Body fails with SomeError
  → catchTags catches, re-fails as SoulLoadError("specific message")
    → catchAllCause catches this SoulLoadError
      → logs "Unexpected error", re-fails as SoulLoadError("generic message")
        → SPECIFIC MESSAGE LOST
```

Both `catchAll` and `catchAllCause` have this problem. Only `catchAllDefect` is safe after `catchTags` when handlers re-fail.

### 2. Interrupt Safety

All four sites currently swallow fiber interrupts. The fixes (`catchAllDefect` for Sites 2-4, `Effect.option` for Site 1) all preserve interrupt propagation.

### 3. `Cause.isDieType` Leaf Guard

Sites 2 and 4 use `Cause.isDieType(cause)` which only matches `Die` singleton leaves, missing `Die` inside composite causes (`Sequential`, `Parallel`). The switch to `catchAllDefect` makes this moot.

### 4. Platform Error Gap

`loadSoul` calls `@effect/platform` `fs.exists` etc. directly, which can fail with `PlatformError` (`_tag: "SystemError"`) — NOT caught by `catchTags` (which handles custom `"FileSystemError"`). Fix: use `Effect.mapError` inside the body to convert platform errors to `FileSystemError`.

## Sources

- Effect Expected Errors: https://effect.website/docs/guides/error-management/expected-errors/
- Effect Cause: https://effect.website/docs/data-types/cause/
- Effect Matching: https://effect.website/docs/error-management/matching/
- Effect Error Handling Migration: https://mintlify.com/Effect-TS/effect-smol/migration/error-handling
- Memex cards: catchAllCause-swallow, catchAllCause-replacement, catchAll-null-anti-pattern, catchAllCause-recatches-catchTags, centralized-loader-error-handling

## Gaps

1. Message-loss bug not runtime-verified (test needed)
2. Platform error tag inventory needed for `@effect/platform` version in use
3. `@effect/schema` ParseError gap if schema validation is added later
