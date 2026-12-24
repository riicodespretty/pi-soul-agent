Research complete. I wrote the comprehensive research brief to `/Users/pc/Developer/projects/pi-soul-agent/docs/TP-010/de209a3f/01-researcher-external.md`, updated the progress file, and saved two memex cards with key learnings for future sessions.

**Key findings summary:**

1. **Exhaustive catchTags**: Not natively enforced — `catchTag`/`catchTags` narrow the error union but don't require full coverage (Issue #6023 open since Feb 2026). `Effect.catch` (v4's `catchAll`) remains the only way to guarantee `never`.

2. **Platform errors catchable by tag**: `BadArgument` and `SystemError` both have `_tag` fields. However, `SystemError.reason` (11-variant literal for `NotFound`, `PermissionDenied`, etc.) is NOT dispatchable via `catchTag` — you need `catchIf` with a type predicate or manual discrimination inside `catchAll`.

3. **No "already wrapped" check**: Effect has no runtime check for double-wrapping. The idiomatic prevention is architectural — a two-tier error design (internal specific errors → public unified type via `catchTags` at the boundary).

4. **`catchAll` removal tradeoff**: Removing `catchAll` gains "pure" compile-time error tracking but loses runtime safety. If a new error variant appears (e.g., new `@effect/platform` error type), it silently propagates — no compiler error catches this gap. The Effect team's own docs show `catchTag + catch` chains as deliberate, not anti-pattern.

5. **DRY pattern**: `Data.TaggedError.fromCause()` (PR #3935, merged) directly eliminates the `new SoulLoadError({message:..., cause:...})` repetition. `SoulLoadError.fromCause({ message: "..." })` returns a `(cause: unknown) => SoulLoadError` function usable with `Effect.mapError`.
