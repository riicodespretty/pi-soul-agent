# Progress

## Status

Parallel researcher complete.

## Tasks

- [x] Research Effect-TS error handling best practices
- [x] Write findings to 01-researcher-external.md
- [x] Research error handling tradeoffs in src/loader.ts (four sites)
- [x] Write findings to 03-researcher-tradeoffs.md
- [x] Write routing copy to parallel-0/2-researcher/research.md

## Files Changed

- docs/TP-009/fc7c5879/01-researcher-external.md (created — research findings)
- docs/TP-009/fc7c5879/03-researcher-tradeoffs.md (created — per-site tradeoff analysis, 24KB)
- docs/TP-009/fc7c5879/parallel-0/2-researcher/research.md (created — routing copy)
- docs/TP-009/fc7c5879/progress.md (updated)

## Notes

Researcher-2 findings added: Four-site analysis of src/loader.ts error handling.

Key discoveries:

1. **Double-catch bug in Sites 2 & 4**: `catchTags` → `catchAllCause` double-catches re-mapped SoulLoadError. Both `catchAll` and `catchAllCause` have this problem. Only `catchAllDefect` is safe after catchTags when handlers re-fail.
2. **Site 1** (getSoul): `Effect.option` + `Option.match` recommended over bare `catchAll(null)`
3. **Site 3** (per-soul): `catchAll` + `catchAllDefect` — simple s/catchAllCause/catchAllDefect change
4. **`Cause.isDieType` leaf guard limitation**: Doesn't detect Die inside composite causes
5. **Platform error gap**: `@effect/platform` PlatformError (SystemError) not in catchTags — needs upstream mapping

Memex cards created/updated: `catchAllCause-recatches-catchTags-message-loss-bug`, `catchTags-then-catchAll-double-catch-re-map-bug`
