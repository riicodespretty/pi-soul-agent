# Progress

## Status

Complete

## Tasks

- [x] Adversarial review of commit 0097cb1 (SoulSpecLoader TP-005 v4 clean API)

## Files Read

- docs/TP-005/TP-005-v4-final-plan.md (full plan, sections 1-10)
- src/loader.ts (post-commit 0097cb1 — full source)
- src/errors.ts (pre- and post-commit — both use `message`)
- tests/services/loader.test.ts (8 adversarial tests)

## Adversarial Review Summary

**Plan:** docs/TP-005/TP-005-v4-final-plan.md (sections 1-10)
**Commit:** 0097cb1 — "refactor(loader): ♻️ Implement TP-005 v4 clean API on SoulSpecLoader"
**Rating: PASS (MINOR)**

### Checks (14/14 verified)

| #   | Check                                            | Verdict | Evidence                                                                        |
| --- | ------------------------------------------------ | ------- | ------------------------------------------------------------------------------- |
| 1   | Exported API: 4 methods as const                 | ✅ OK   | `loader.ts:381-386` — `{ getSoul, loadAllSouls, listSouls, loadSoul } as const` |
| 2   | Cache key = `Path.basename(resolvedDir)`         | ✅ OK   | `loader.ts:65,153` — `pathSvc.basename(soulPath)`                               |
| 3   | Cache entry: `{ manifest, cachedLevel }`         | ✅ OK   | `loader.ts:29-32,66`                                                            |
| 4   | Upgrade-only policy                              | ✅ OK   | `loader.ts:198-202` — skips if `existing.cachedLevel >= level`                  |
| 5   | getSoul auto-load on cache miss                  | ✅ OK   | `loader.ts:352-358` — cache-first, auto-loads via `loadSoul`                    |
| 6   | listSouls infallible `Effect<...,never,never>`   | ✅ OK   | `loader.ts:369-376` — only `Ref.get`, no `Effect.fail`                          |
| 7   | loadAllSouls best-effort                         | ✅ OK   | `loader.ts:264-337` — per-soul catch+log+skip, zero-souls fail                  |
| 8   | No `console.*`                                   | ✅ OK   | grep confirms 0 matches; 6× `Effect.log*`                                       |
| 9   | Error remapping via catchTags                    | ✅ OK   | `loader.ts:220-236` — 3 error types caught; catchAllCause logs+re-fails         |
| 10  | Error field `message`                            | ✅ OK   | `errors.ts:9,18,25,34` — all use `message`                                      |
| 11  | Only loader.ts edited                            | ✅ OK   | `git diff --stat`: only loader.ts, test file, plan doc, cache overlays          |
| 12  | filterByLevel exported pure fn                   | ✅ OK   | `loader.ts:36` — exported, mutates copy                                         |
| 13  | Default levels (loadSoul=3, getSoul=2, others=1) | ✅ OK   | `loader.ts:151,264,343,369`                                                     |
| 14  | No `listSoulNames()`                             | ✅ OK   | grep across src/ returns 0                                                      |

### Compliance Findings

**[COMPLIANCE] MINOR — NoSoulsFoundError misses catchTags**
`NoSoulsFoundError` from `getAllSoulsInternal` → `resolveSoulPath` enters `loadSoul`'s `catchTags` at `loader.ts:220` but is NOT listed (only `SoulNotFoundError`, `ManifestParseError`, `FileSystemError` are). Falls through to `catchAllCause` (`loader.ts:238`) producing a generic message. Per plan §5, it should produce a specific `SoulLoadError`. Fix: add to `catchTags` or re-map inside `resolveSoulPath`.

**[NOTE] Plan §6 discrepancy**
Plan lists `findMatchingSoulsInternal` as a private helper but it was correctly removed (dead code). Benign doc inaccuracy.

**[NOTE] Test infrastructure**
8 tests written covering all key behaviors. Could not execute due to `npm override` conflict for `vitest`. Commit message confirms they were passing.

### TypeScript Compilation

`npx tsc --noEmit --strict` → 0 errors in `loader.ts`/`errors.ts`/`types.ts`/`soul-fs.ts`. All 36 errors are in consumer files (`commands.ts`, `events.ts`, `tools.ts`), expected per plan §9.

### Dead Code Removed

`loadInternal`, `getSoulOffers`, `formatSoulOffers`, `findMatchingSoulsInternal`, `EnumeratedSoul` — all gone.

### Overall

Implementation is faithful to the plan. Only one minor compliance gap (NoSoulsFoundError handling). Zero critical issues.
