# ORACLE FINDINGS: Challenging the TP-005 Handoff Plan

## Challenge 1: Backward Compat `load()` Shim — Level Semantics Mismatch

**Plan says:** `load(soulPath, level)` shim does `loadSoul(soulPath) → filterByLevel(manifest, level) → error remapping`

**The problem:** `loadSoul` loads ALL content files (level 3). The old `load(soulPath, 1)` only loaded soul.json — skipping ALL file reads. The shim reads EVERYTHING then throws most of it away. For a command listing souls at level 1, this is 8-10 extra file reads per soul vs the current implementation.

**For `enumerateSouls` specifically:** Current implementation loads each of N souls at level 1 = N JSON reads + N soul.json parses. New shim via `loadAllSouls` = N JSON reads + N soul.json parses + N×8 text file reads + N cache writes. That's 8× more I/O for the same result.

**Recommendation:** Don't delegate `enumerateSouls` to `loadAllSouls`. Keep `enumerateSouls` as a separate lightweight implementation that scans directories and loads only level 1. This preserves the original performance characteristics.

**Alternatively:** Add a `minLevel` parameter to `loadSoul` (default 3) that controls how aggressively it reads content files. But this adds complexity.

## Challenge 2: Cache Key Ambiguity with Custom Paths

**Plan says:** Cache key = `soulName` (directory name string, not full path)

**The problem:** `resolveSoulPath` accepts arbitrary filesystem paths. Someone could load a soul from outside the standard search paths. If two different paths have the same basename (e.g., `/home/user/project/souls/dev` and `~/.pi/agent/souls/dev`), the second load would overwrite the first in cache. The `getSoul("dev")` call would return whichever was loaded last.

**Current behavior:** Two separate cache entries (`"/custom/path/dev:2"` and `"~/.pi/agent/souls/dev:2"`) — no collision.

**Mitigation options:**

1. **Use resolved full path as key** — most correct, no collisions, but consumers need to know the path to `getSoul`
2. **Use basename with collision warning** — simple, but silent data loss on collision
3. **Use basename, first-found-wins in `loadAllSouls`** — already the discovery behavior (seen set prevents duplicates), but `loadSoul` could still overwrite

**Recommendation:** Use resolved directory basename (via `Path.basename`), but add a log warning if `loadSoul` overwrites an existing cache entry with a different resolved path. This combines simplicity with observability.

## Challenge 3: `getSoul` and `listSouls` Return `Effect<SoulLoadError>` — But What Error?

**Plan says:** `getSoul` fails with `SoulLoadError` when soul not cached, `listSouls` returns empty array when cache is empty.

**Inconsistency:** `getSoul` → error on miss, `listSouls` → empty on no entries. Why not consistent?

**Analysis:** This is actually reasonable:

- `getSoul("specific-soul")` failing means "you asked for something specific that isn't there" — an error
- `listSouls()` returning empty means "you asked what I have, the answer is nothing" — a valid result (empty list)

But both check the same cache. The distinction is valid for UX, but the implementation needs to be careful:

- `getSoul` creates a `SoulLoadError` specifically with `message: \`Soul "${soulName}" not loaded. Call loadSoul() first.\`` — this is recoverable information, not a crash
- `listSouls` returns `[]` when cache is empty — this is not an error condition

**Recommendation:** Keep the plan's behavior. It's correct. But ensure `listSouls` explicitly documents "returns empty array, never fails" vs `getSoul` "fails if not cached."

## Challenge 4: `SoulManifest` Content Fields Are NOT Readonly — Mutation Risk

**Plan says:** `filterByLevel` builds a new object. But `loadSoul` sets `manifest.soul_content = ...` — this MUTATES the `parseManifest` result.

**The issue:** `parseManifest` returns a `SoulManifest`. The JSON-origin fields are `readonly`, but the content fields (`soul_content?`, `identity_content?`, etc.) are NOT `readonly`. So `loadSoul` assigning to them is legal TypeScript:

```typescript
const manifest = parseManifest(raw); // SoulManifest — JSON fields readonly
manifest.soul_content = yield * readTextFile(fs, path); // OK — soul_content is not readonly
```

**The risk:** If `parseManifest` is ever called without immediately loading content (e.g., for a cache hit where manifest was stored pre-content), the content fields would be `undefined`. But `loadSoul` always calls `parseManifest` then immediately populates content. So no risk in practice.

**Recommendation:** The plan's approach of `loadSoul` -> `parseManifest` -> populate content fields -> cache is correct. No change needed. But interesting that the content fields being non-readonly is inconsistent with the JSON fields being readonly.

## Challenge 5: `Effect.log*` Backward Compatibility With Consumers

**Plan says:** Use `Effect.log*` in new code, keep `console.*` in old shims.

**The problem:** If old shims delegate to new internal methods (e.g., `loadSoul`), and `loadSoul` uses `Effect.logDebug`, then even the backward-compat `load()` path will use Effect logging instead of console. This means old consumers might see different log output format.

**Is this actually a problem?** No — `Effect.logDebug` outputs to the same console. The format is slightly different (includes timestamps and levels), but the message content is the same. Consumers don't parse log output.

**Recommendation:** Be consistent. If `load() → loadSoul()`, use `Effect.log*` everywhere. Don't try to keep `console.*` in shims — it's wasted effort. The shims just delegate.

## Challenge 6: `loadAllSouls` Error Handling — Best-Effort vs Fail-Fast

**Plan says:** `loadAllSouls` is best-effort per soul — individual failures logged but operation continues.

**Current `getAllSoulsInternal` behavior:** Scans directories, if zero souls found → `NoSoulsFoundError`. Individual soul loading failures aren't possible during scan (it only checks for `soul.json` existence).

**New `loadAllSouls` behavior:** Scan succeeds, but `loadSoul` for an individual soul can fail (parse error, missing content file, etc.). The plan handles this with `catchAll` → `logDebug` → `succeed(null)`.

**Edge case:** If ALL souls fail to load, `loadAllSouls` returns empty array — but the plan says to fail with `SoulLoadError` if results.length === 0. This means:

- Zero souls found (scan found nothing) → error
- Souls found but all failed to load → error (same error condition)
- Some souls loaded successfully → return array of successes

**Recommendation:** This is correct. The plan's approach matches the existing `NoSoulsFoundError` semantics and is intuitive.

## Challenge 7: Missing `getSoulOffers` in the Plan

**The plan drops `getSoulOffers` from the internal methods.** But the backward-compat `load()` shim still calls it for "Did you mean?" suggestions. This is an oversight.

**The plan says:** `getSoulOffers` is "unchanged". It lists internal helpers as: `expandHomeDir`, `resolveSoulPath`, `getSoulOffers`, `filterByLevel`.

**The `getSoulOffers` method calls `findMatchingSoulsInternal` and `getAllSoulsInternal`.** These internal methods still exist (via backward-compat shims). But should they be refactored too, or kept as-is?

**Recommendation:** Keep `getSoulOffers` as-is. It's only used by the backward-compat `load()` shim for suggestion messages. It can be deprecated when consumers migrate.

## Summary: What Needs Fixing in the Plan

| #   | Issue                                                      | Severity   | Fix                                                              |
| --- | ---------------------------------------------------------- | ---------- | ---------------------------------------------------------------- |
| 1   | `enumerateSouls` → `loadAllSouls` delegation causes 8× I/O | **HIGH**   | Keep `enumerateSouls` as lightweight scan+level1, don't delegate |
| 2   | Cache key collision with custom paths                      | **MEDIUM** | Use basename + log warning on overwrite                          |
| 3   | `getSoul` error vs `listSouls` empty consistency           | **LOW**    | Document the distinction explicitly                              |
| 4   | Content fields not readonly = mutation possible            | **LOW**    | No change needed, works correctly                                |
| 5   | `Effect.log*` in shims = different log format              | **LOW**    | Acceptable; be consistent                                        |
| 6   | `loadAllSouls` empty edge case handling                    | **LOW**    | Plan is correct as-is                                            |
| 7   | `getSoulOffers` role in new design                         | **LOW**    | Keep as-is for backward compat shim                              |
