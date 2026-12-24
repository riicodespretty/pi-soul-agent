# TP-008: Test Frailty Audit & Isolation Strategy

## Context

Following TP-007 (which removed the `catchAll(() => succeed(null))` anti-pattern from tests), this TP conducts a broader audit of test frailty in the pi-soul-agent test suite. Two issues were raised:

1. **`SoulSpecLoader.Default` is a singleton** — tests share cache state via `Ref<Map>`, making Test 3 (`listSouls returns []`) dependent on execution order.
2. **Tests assume `bodhisattva-coder` exists on disk** — tests fail on CI or other machines without this soul installed.

## Research Method

Three parallel subagents (fresh context, no fork):

| Subagent                  | Angle               | Scope                                                                                                                                                     |
| ------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **researcher** (fbdc03ae) | External evidence   | Effect-TS official testing isolation patterns, `Layer.fresh`, `FileSystem.layerNoop`, `Effect.option`, `Layer.mock`, TestContext, vitest isolation        |
| **scout** (e3e92408)      | Local code context  | Full inventory of all test frailty issues — singleton state, env coupling, ordering deps, missing infra, error handling, coverage gaps, concurrency risks |
| **researcher** (2ef2ecbe) | Practical tradeoffs | Compare approaches for each frailty issue — migration cost, risk, confidence, recommended path                                                            |

## What We Know

### 31 distinct frailty findings across 7 categories

| Category                           | HIGH   | MEDIUM | LOW   | Total  |
| ---------------------------------- | ------ | ------ | ----- | ------ |
| 1. Singleton / Shared State        | 2      | 1      | 1     | 4      |
| 2. Environment Coupling            | 2      | 1      | 2     | 5      |
| 3. Test Ordering Dependencies      | 1      | 1      | 0     | 2      |
| 4. Missing Test Infrastructure     | 2      | 2      | 2     | 6      |
| 5. Error Handling Frailty          | 1      | 2      | 0     | 3      |
| 6. Missing Error Path Coverage     | 3      | 4      | 1     | 8      |
| 7. Concurrency / Parallelism Risks | 2      | 1      | 0     | 3      |
| **Total**                          | **13** | **12** | **6** | **31** |

**24 of 31 findings are new** (not captured in TP-007 docs). Only 7 were previously known.

### The 5 Critical Frailties (HIGH/HIGH)

| #   | Finding                                                          | File                       | Why Critical                                                                                 |
| --- | ---------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | `SoulSpecLoader.Default` singleton cache shared across all tests | `loader.test.ts` all tests | Test 3 breaks if execution order changes; tests cannot be parallelized                       |
| 2   | No cache reset mechanism (`beforeEach`/`afterEach`)              | `loader.test.ts`           | Cache is never cleared between tests — state leaks persist forever                           |
| 3   | Tests mutate `process.env.HOME` outside Effect context           | `soul-fs.test.ts:75-88`    | Race condition under parallel execution; env mutation before Effect creation                 |
| 4   | Tests depend on real filesystem souls                            | `loader.test.ts` multiple  | Fails on CI, other machines, or if soul directory is missing                                 |
| 5   | Shared cache + env mutation + no vitest config = zero guardrails | system-wide                | The combination means any parallel execution or reordering causes non-deterministic failures |

## What the Local Codebase Implies

### Singleton Architecture

`SoulSpecLoader` (src/loader.ts:59-386) is an `Effect.Service` — by design it creates a single shared `Ref<Map<string, CacheEntry>>`. This is correct for production (shared cache across requests), but causes test isolation problems. The fix must be test-side only: **no production code changes** should be needed.

### Environment Coupling Pattern

`resolveOsHomeDir` (src/services/soul-fs.ts:43) reads `process.env` directly — a synchronous boundary call that bypasses Effect's dependency injection. This is a legacy pattern predating the Effect-TS refactoring. Full idiomatic fix would refactor to Effect's `Config` layer, but `vi.stubEnv` is the pragmatic interim fix.

### Error Handling Architecture

6 production error types exist (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`, `SoulLoadError`, plus internal error remapping in `loadSoul`). Only `SoulLoadError._tag` is tested (1 test, partial). The error remapping pipeline (internal errors → `SoulLoadError`) has **zero test coverage** — this is a blind spot in production reliability.

### No Test Infrastructure

There is no `vitest.config.ts`, no setup file, no shared test helpers, no mock layers, no test fixtures directory. Every test file is self-contained and duplicates patterns. This is the root cause of most frailty — there's no central place to control test behavior.

## Tradeoffs and Risks

### Issue A: Singleton Cache — `Layer.fresh` is the clear winner

| Approach                                       | Risk   | Confidence | Verdict                                                              |
| ---------------------------------------------- | ------ | ---------- | -------------------------------------------------------------------- |
| `Layer.fresh(SoulSpecLoader.Default)` per test | Low    | ⭐⭐⭐⭐⭐ | **✅ RECOMMENDED** — idiomatic, zero prod changes, ~3 chars per test |
| Cache reset method on service                  | Low    | ⭐⭐⭐     | Adds prod API surface for testing — anti-pattern                     |
| `Ref.set(cache, new Map())` in afterEach       | Medium | ⭐⭐⭐     | Hacky, race condition risk                                           |
| `Layer.scoped`                                 | Medium | ⭐⭐⭐     | Overkill — service has no resource lifecycle                         |

**Applies to:** All 7 `Effect.provide(SoulSpecLoader.Default)` calls in `loader.test.ts`.

### Issue B: Real Filesystem Coupling — Mixed strategy recommended

| Approach                                     | Risk   | Confidence | Verdict                                                  |
| -------------------------------------------- | ------ | ---------- | -------------------------------------------------------- |
| `FileSystem.layerNoop` for unit tests        | Low    | ⭐⭐⭐⭐⭐ | **✅ PRIMARY** — official `@effect/platform` mock FS API |
| Test fixture directory for integration tests | Low    | ⭐⭐⭐⭐   | **✅ SECONDARY** — smoke tests against real FS           |
| Custom mock FS layer                         | Medium | ⭐⭐⭐     | Unnecessary — `layerNoop` exists                         |
| Inline fixtures via `Layer.succeed`          | Low    | ⭐⭐⭐     | Good for unit tests, skips FS code paths                 |

**Key insight:** `FileSystem.layerNoop` from `@effect/platform` is the official, built-in mock filesystem. It returns `Effect.fail` (not-found) by default and allows partial overrides. No external dependencies needed.

### Issue C: Environment Pollution — `vi.stubEnv` is simplest

| Approach                          | Risk   | Confidence | Verdict                                                   |
| --------------------------------- | ------ | ---------- | --------------------------------------------------------- |
| `vi.stubEnv` / `vi.unstubAllEnvs` | Low    | ⭐⭐⭐⭐⭐ | **✅ RECOMMENDED** — Vitest-native, auto-restored, scoped |
| Effect `Config` layer refactoring | Medium | ⭐⭐⭐⭐   | Idiomatic long-term fix but larger scope                  |

### Issue D: Missing Infrastructure — Add config + helpers

| Approach                                     | Risk | Confidence | Verdict            |
| -------------------------------------------- | ---- | ---------- | ------------------ |
| Extend `vite.config.ts` with test section    | Low  | ⭐⭐⭐⭐⭐ | **✅ RECOMMENDED** |
| Add `tests/helpers.ts` with shared utilities | Low  | ⭐⭐⭐⭐⭐ | **✅ RECOMMENDED** |

### Issue E: Error Coverage Gaps — ~80 lines of targeted tests

| Gap                                         | Effort    | Priority |
| ------------------------------------------- | --------- | -------- |
| `ManifestParseError` from invalid JSON      | ~10 lines | P1       |
| `NoSoulsFoundError` from empty search paths | ~15 lines | P1       |
| `FileSystemError` from unreadable file      | ~10 lines | P2       |
| `filterByLevel` level 2 test                | ~8 lines  | P2       |
| Fuzzy name resolution                       | ~15 lines | P3       |

## Gaps or Assumptions

1. **Vite+ compatibility:** The project uses Vite+ (`vp test`) which wraps vitest. Need to verify that adding vitest config (either `vitest.config.ts` or extending `vite.config.ts` with `test` section) works correctly with Vite+. If not, may need a different config approach.

2. **`@effect/platform` v0.96.0 `FileSystem.layerNoop` availability:** The current version should include `layerNoop` but API surface details (e.g., `readDirectory` options type) need confirmation against the installed version.

3. **`Layer.fresh` + `Effect.Service` interaction:** While documented behavior confirms `Layer.fresh` creates a non-memoized copy, the exact interaction with `Effect.Service`'s `effect:` constructor should be verified with a quick integration test (see Gaps section in 01-researcher-external-patterns.md).

4. **`Layer.mock` + `Effect.Service` compatibility:** Issue #5833 documents that `Layer.mock` requires ALL non-Effect properties including `_tag` from `Effect.Service`. This may complicate using `Layer.mock` for partial mocking of `SoulSpecLoader`.

## The Recommended Next Move

### Phase 1: Foundation (low risk, high confidence)

1. Add `vitest.config.ts` (or extend `vite.config.ts` with `test` property)
2. Create `tests/helpers.ts` — shared test utilities (`freshLoaderLayer`, `mockFsLayer`, `MOCK_SOUL_MANIFEST`)
3. Convert `soul-fs.test.ts` env mutation to `vi.stubEnv` / `vi.unstubAllEnvs`

### Phase 2: Isolation (core fragility fix)

4. Apply `Layer.fresh(SoulSpecLoader.Default)` to all tests in `loader.test.ts`
5. Verify Test 3 (`listSouls returns []`) passes regardless of ordering

### Phase 3: Mock FS (CI portability)

6. Create `MockFileSystemLayer` via `FileSystem.layerNoop` with fixture souls
7. Migrate `loader.test.ts` from `NodeFileSystemLayer` to `MockFileSystemLayer`
8. Verify tests pass with `HOME=/nonexistent` (no real souls needed)

### Phase 4: Error Coverage (production confidence)

9. Add `ManifestParseError` test (invalid JSON)
10. Add `NoSoulsFoundError` test (empty search paths)
11. Add `FileSystemError` test (unreadable file)
12. Add `filterByLevel` level 2 test

### Total Migration Cost

- **New files:** 2 (`tests/vitest.setup.ts`, `tests/helpers.ts`)
- **Modified files:** 2 (`tests/services/loader.test.ts`, `tests/services/soul-fs.test.ts`)
- **Lines added:** ~150 (config + helpers + mock FS + error tests)
- **Lines removed:** ~15 (manual env save/restore, boilerplate)
- **Production code changes:** **Zero**
- **Risk of test regression:** Low — all changes are test-side layer replacements
- **CI confidence:** High — tests no longer depend on developer's machine state

## Disagreements and Nuances

- **`Layer.fresh` vs cache reset:** All three subagents agree `Layer.fresh` is the right approach. No disagreement.
- **`FileSystem.layerNoop` vs custom mock:** The tradeoffs researcher flagged a potential Vite+ compatibility issue not raised by the external evidence researcher. The scout confirmed no mock layers exist today. The three findings are complementary.
- **Error coverage priority:** The scout identified 8 coverage gaps; the tradeoffs researcher recommended 5 as high-priority (~80 lines). Agreement on the top 3 (`ManifestParseError`, `NoSoulsFoundError`, `FileSystemError`).
- **Env mutation severity:** The scout rated `process.env.HOME` mutation as HIGH severity (race condition under parallel execution). The tradeoffs researcher agreed and recommended `vi.stubEnv`. Agreement.
- **`effect-memfs` community package:** The external evidence researcher mentioned it as an option; the tradeoffs researcher dismissed it in favor of `FileSystem.layerNoop`. The scout confirmed no such package is installed. Consensus: use `layerNoop`, avoid the external dependency.

---

**See subagent outputs:**

- [01-researcher-external-patterns.md](./history-testing-TP-008-01-researcher-external-patterns.md)
- [02-scout-codebase-inventory.md](./history-testing-TP-008-02-scout-codebase-inventory.md)
- [03-researcher-tradeoffs.md](./history-testing-TP-008-03-researcher-tradeoffs.md)
