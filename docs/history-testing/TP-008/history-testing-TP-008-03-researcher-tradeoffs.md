# Research: Practical Tradeoffs for Effect-TS Test Frailty Mitigation

**Date:** 2026-05-15
**Context:** pi-soul-agent using Effect-TS v3.21+, @effect/vitest v0.29+, @effect/platform-node
**Agent:** researcher (2ef2ecbe)
**Tests analyzed:** `tests/services/loader.test.ts` (143 lines), `tests/services/soul-fs.test.ts` (97 lines)
**Source analyzed:** `src/loader.ts`, `src/services/soul-fs.ts`, `src/errors.ts`

---

## Issue A: Singleton Cache (`SoulSpecLoader.Default`) — Shared `Ref<Map>` Across Tests

**Problem:** `SoulSpecLoader` is an `Effect.Service` (implicit singleton). The `cache: Ref<Map>` is created once when the layer is first built and shared across all tests via `Effect.provide(SoulSpecLoader.Default)`. Test 3 (`listSouls returns []`) breaks if tests run in different order because earlier tests populate the cache.

### Options Comparison

| Approach                                                                         | Code Change                                                     | Risk                                                           | Confidence | Key Tradeoff                                                                             | Recommended?             |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------- | ------------------------ |
| **1. `Layer.fresh`** — wrap `SoulSpecLoader.Default` in `Layer.fresh()` per test | ~3 chars per test (`Layer.fresh(...)`)                          | **Low** — no production changes, pure composition change       | ⭐⭐⭐⭐⭐ | Most idiomatic Effect-TS; creates a new cache instance per test; zero production changes | **✅ YES — Recommended** |
| **2. `Layer.scoped`** — wrap layer in scope for per-test lifecycle               | Moderate — requires restructuring Service to be scoped          | **Medium** — changes production code interface                 | ⭐⭐⭐     | Overkill — service has no resource acquisition/release                                   | No                       |
| **3. Cache reset method** — expose `resetCache()` on service                     | Small: ~3 lines in Service + 1 line in `beforeEach`/`afterEach` | **Low** — but adds production API surface that shouldn't exist | ⭐⭐⭐     | Works with singleton but adds production API for testing                                 | No                       |
| **4. `Ref.set(cache, new Map())` in afterEach**                                  | ~4 lines in test file                                           | **Low** — no production changes                                | ⭐⭐⭐     | Hacky; race condition risk if tests ever parallelize                                     | Weak no                  |
| **5. `Layer.build` + `Effect.provide`** — build fresh layer per test             | Moderate                                                        | **Low**                                                        | ⭐⭐⭐⭐   | Complete isolation but more boilerplate than `Layer.fresh`                               | No                       |

### Winner: `Layer.fresh`

**Why:** `Layer.fresh` is the idiomatic Effect-TS mechanism for disabling layer memoization (see [Layer Memoization docs](https://effect.website/docs/requirements-management/layer-memoization/)). It creates a fresh, non-shared version of the layer every time it's provided. No production code changes. Minimal test code change.

```typescript
// BEFORE — shared singleton (Test 3 sees cache from Tests 1, 2)
it.effect("listSouls returns [] on empty cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const souls = yield* loader.listSouls(1);
    expect(souls.length).toBe(0);
  }).pipe(
    Effect.provide(SoulSpecLoader.Default), // shared singleton
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);

// AFTER — fresh layer per test (complete isolation)
it.effect("listSouls returns [] on empty cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const souls = yield* loader.listSouls(1);
    expect(souls.length).toBe(0);
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)), // fresh each time
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

**Key insight:** `Layer.fresh` wraps an existing layer and returns a new layer that is NOT memoized. Each `Effect.provide(Layer.fresh(...))` call creates a fresh cache instance. The `Ref<Map>` is re-created from scratch.

### Risk Analysis for Issue A

| Risk                                                                                                                                      | Mitigation                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| If `Layer.fresh` is applied inconsistently, cache leakage persists                                                                        | Apply universally across all tests, or use a shared helper |
| `@effect/vitest` `it.layer` pattern shares layers globally. If future refactor adopts `it.layer`, `Layer.fresh` interaction needs testing | Stick with `Effect.provide` pattern for now                |
| Layer memoization bypass increases allocation cost                                                                                        | Negligible — `Ref<Map>` creation is cheap, tests are ~10   |

---

## Issue B: Real Filesystem Coupling — "bodhisattva-coder" Must Exist on Disk

**Problem:** Tests 1, 2, 4, 5, 8 (`loader.test.ts`) depend on `SoulSpecLoader.Default` backed by real `NodeFileSystemLayer`. They resolve "bodhisattva-coder" from `~/.pi/agent/souls/` or similar paths on the developer's machine. Fails on CI, other machines, or if the soul directory is missing.

### Options Comparison

| Approach                                                                                    | Code Change                                            | Risk                                           | Confidence | Key Tradeoff                                                                                           | Recommended?                   |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| **1. `FileSystem.layerNoop`** (built-in mock FS)                                            | ~20-30 lines per mock setup                            | **Low** — uses existing `@effect/platform` API | ⭐⭐⭐⭐⭐ | Official, maintained, typed mock FS with `Partial<FileSystem>` override pattern; no extra dependencies | **✅ YES — Primary**           |
| **2. Custom mock FileSystem layer**                                                         | ~80-120 lines implementing full `FileSystem` interface | **Medium** — needs to match the full interface | ⭐⭐⭐     | Total control but high maintenance; unnecessary when `FileSystem.layerNoop` exists                     | No                             |
| **3. Test fixture directory** (check in `tests/fixtures/souls/bodhisattva-coder/soul.json`) | ~5 fixture files, 1 env setup line                     | **Low** — works with real FS layer             | ⭐⭐⭐⭐   | Best for integration/e2e tests; CI must clone fixtures                                                 | **✅ YES — Combined approach** |
| **4. Inline fixtures via `Layer.succeed`**                                                  | ~10 lines per test                                     | **Low**                                        | ⭐⭐⭐     | Bypasses FS entirely; doesn't test FS-reading code paths                                               | Conditional                    |
| **5. Combined approach** — mock FS for unit tests, real fixtures for integration            | ~30 lines mock setup + fixture files                   | **Low**                                        | ⭐⭐⭐⭐⭐ | Best coverage                                                                                          | **✅ YES — Recommended**       |

### Winner: `FileSystem.layerNoop` (Primary) + Fixture Directory (Integration)

**`FileSystem.layerNoop` from `@effect/platform` is the official testing mock.** It:

- Returns `Effect.fail` (not-found) for all FS operations by default
- Allows overriding specific methods with custom implementations
- Is type-safe via the `Partial<FileSystem>` parameter
- Has zero external dependencies beyond what's already installed (`@effect/platform` v0.96+)

```typescript
import { FileSystem } from "@effect/platform";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";

const SAMPLE_SOUL_MANIFEST = {
  name: "bodhisattva-coder",
  display_name: "Bodhisattva Coder",
  version: "1.0.0",
  spec_version: "0.5",
  description: "A coder bodhisattva",
  author: { name: "Test" },
  license: "MIT",
  tags: [],
  category: "general",
  compatibility: { models: [], frameworks: [] },
  allowed_tools: [],
  recommended_skills: [],
  files: { soul: "SOUL.md" },
  deprecated: false,
  environment: "virtual",
  interaction_mode: "text",
  sensors: [],
  actuators: [],
  soul_content: "hello",
  identity_content: "world",
};

const MockFileSystemLayer = FileSystem.layerNoop({
  exists: (path) => Effect.succeed(path.includes("bodhisattva-coder")),
  readFileString: (path) => {
    if (path.includes("soul.json")) {
      return Effect.succeed(JSON.stringify(SAMPLE_SOUL_MANIFEST));
    }
    if (path.includes("SOUL.md")) {
      return Effect.succeed("# Bodhisattva Coder Soul");
    }
    return Effect.fail(new FileSystemError({ message: "Not found", path, cause: null }));
  },
  readDirectory: (path) => Effect.succeed(["bodhisattva-coder"]),
});

// In test:
it.effect("getSoul auto-loads when soul not in cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(soul.name).toBe("bodhisattva-coder");
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(MockFileSystemLayer), // 🎯 mock FS instead of NodeFileSystemLayer
    Effect.provide(NodePathLayer),
  ),
);
```

### Risk Analysis for Issue B

| Risk                                                                                     | Mitigation                                                             |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `layerNoop` doesn't perfectly match real FS behavior (permissions, symlinks, edge cases) | Accept for unit tests; use real FS fixtures for integration tests      |
| Mock setup must be kept in sync with real manifest shape as SoulSpec evolves             | Use shared fixture constants; type-check against `SoulManifest`        |
| `resolveSoulPath` searches multiple directories — mock must handle all search paths      | Override `readDirectory` and `exists` comprehensively for search paths |

---

## Issue C: Environment Variable Pollution

**Problem:** `soul-fs.test.ts` mutates `process.env.HOME`/`process.env.USERPROFILE` with manual save/restore in `afterEach`. Unsafe if tests fail mid-execution, and `process.env` mutations are global.

### Options Comparison

| Approach                                                | Code Change                                                                                      | Risk                                                                          | Confidence | Key Tradeoff                                                                                 | Recommended?                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| **1. `vi.stubEnv` / `vi.unstubEnv`** (Vitest built-in)  | ~2 lines: `vi.stubEnv("HOME", "/home/testuser")` + `vi.unstubEnv()` in `afterEach`               | **Low** — Vitest-managed env stubs are scoped to the test file; auto-restored | ⭐⭐⭐⭐⭐ | Simplest, safest, Vitest-native; no Effect refactoring needed                                | **✅ YES — Recommended**     |
| **2. Effect's `Config` layer** — inject config directly | High: requires refactoring `resolveOsHomeDir` to get home from `Config` instead of `process.env` | **Medium** — production code changes                                          | ⭐⭐⭐⭐   | Most idiomatic for Effect long-term; but significant refactoring for a small testing benefit | No — overkill for this scope |
| **3. Keep manual save/restore, extract to helper**      | ~5 lines helper                                                                                  | **Low**                                                                       | ⭐⭐       | Still racy; manual; doesn't protect against unhandled rejections                             | No                           |

### Winner: `vi.stubEnv` / `vi.unstubEnv`

```typescript
import { afterEach } from "@effect/vitest";
import { vi } from "vitest";

describe("resolveOsHomeDir", () => {
  afterEach(() => {
    vi.unstubAllEnvs(); // single call restores all stubbed env vars
  });

  it("returns HOME when set", () => {
    vi.stubEnv("HOME", "/home/testuser");
    expect(resolveOsHomeDir(process.env)).toBe("/home/testuser");
  });

  it("returns USERPROFILE when HOME is not set", () => {
    vi.stubEnv("HOME", undefined);
    vi.stubEnv("USERPROFILE", "/Users/testuser");
    expect(resolveOsHomeDir(process.env)).toBe("/Users/testuser");
  });

  it("prefers HOME over USERPROFILE when both are set", () => {
    vi.stubEnv("HOME", "/home/testuser");
    vi.stubEnv("USERPROFILE", "/Users/testuser");
    expect(resolveOsHomeDir(process.env)).toBe("/home/testuser");
  });

  it("falls back to os.homedir() when neither HOME nor USERPROFILE is set", () => {
    vi.stubEnv("HOME", undefined);
    vi.stubEnv("USERPROFILE", undefined);
    expect(resolveOsHomeDir(process.env)).toBe(os.homedir());
  });
});
```

**Note:** `vi.stubEnv` works by intercepting `process.env` access at the Vitest level, not by mutating the actual environment. It is automatically scoped to the current test file and restored after each test.

### Risk Analysis for Issue C

| Risk                                                                                                       | Mitigation                                                                                         |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `vi.stubEnv` needs `vi` import from `vitest`, currently the test imports `afterEach` from `@effect/vitest` | Add `import { vi } from "vitest"` at top of file                                                   |
| `expandHome` tests use imperative mutation before returning Effect                                         | Replace with `vi.stubEnv` calls before the Effect, or wrap in `Effect.sync(() => vi.stubEnv(...))` |

---

## Issue D: No Vitest Config / Setup File

**Problem:** No `vitest.config.ts`, no `vitest.setup.ts`, no shared test utilities. Tests are self-contained but duplicate patterns across files.

### Options Comparison

| Approach                                                                     | Code Change                            | Risk                      | Confidence | Key Tradeoff                                                                     | Recommended?             |
| ---------------------------------------------------------------------------- | -------------------------------------- | ------------------------- | ---------- | -------------------------------------------------------------------------------- | ------------------------ |
| **1. Add minimal vitest config with `setupFiles`**                           | 1 file: `vitest.config.ts` (~10 lines) | **Low** — additive change | ⭐⭐⭐⭐⭐ | Enables centralized setup, global mocks, env config                              | **✅ YES — Recommended** |
| **2. Add shared test helpers** (e.g., `createTestLayer`, `withTestFixtures`) | 1 file: `tests/helpers.ts` (~30 lines) | **Low**                   | ⭐⭐⭐⭐⭐ | Reduces per-test boilerplate; centralizes mock FS creation, Layer.fresh wrapping | **✅ YES — Recommended** |
| **3. Add `Layer.fresh` utility** for per-test isolation                      | part of helpers file (~5 lines)        | **Low**                   | ⭐⭐⭐⭐   | Thin wrapper for ergonomics                                                      | Yes, as part of #2       |

### Winner: Vitest Config + Shared Test Helpers

```typescript
// tests/helpers.ts — shared test utilities
import { Effect, Layer } from "effect";
import { FileSystem } from "@effect/platform";
import { SoulSpecLoader } from "@/src/loader";
import type { SoulManifest } from "@/src/types";

/**
 * Create a test layer with a fresh SoulSpecLoader instance.
 * Each call creates a new cache.
 */
export const freshLoaderLayer = () => Layer.fresh(SoulSpecLoader.Default);

/**
 * Combine fresh loader layer with provided FS and Path layers.
 */
export const testLoaderLayer = (
  fsLayer: Layer.Layer<FileSystem.FileSystem, never, never>,
  pathLayer: Layer.Layer<never, never, never>,
) => freshLoaderLayer().pipe(Layer.provide(fsLayer), Layer.provide(pathLayer));

/**
 * Default mock soul manifest fixture.
 */
export const MOCK_SOUL_MANIFEST: SoulManifest = {
  name: "test-soul",
  display_name: "Test Soul",
  version: "1.0.0",
  spec_version: "0.5",
  description: "A test soul manifest",
  author: { name: "Tester" },
  license: "MIT",
  tags: [],
  category: "general",
  compatibility: { models: [], frameworks: [] },
  allowed_tools: [],
  recommended_skills: [],
  files: { soul: "SOUL.md" },
  deprecated: false,
  environment: "virtual",
  interaction_mode: "text",
  sensors: [],
  actuators: [],
};

/**
 * Create a mock FileSystem layer with default soul fixture.
 */
export const mockFsLayer = (overrides?: Partial<Parameters<typeof FileSystem.layerNoop>[0]>) =>
  FileSystem.layerNoop({
    exists: (path) => Effect.succeed(path.includes("test-soul")),
    readFileString: (path) =>
      path.includes("soul.json")
        ? Effect.succeed(JSON.stringify(MOCK_SOUL_MANIFEST))
        : Effect.fail(new Error(`File not found: ${path}`)),
    readDirectory: (path) => Effect.succeed(["test-soul"]),
    ...overrides,
  });
```

### Risk Analysis for Issue D

| Risk                                                                                          | Mitigation                                                                                                                                |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Vite+ overrides vitest config via `vite.config.ts` — adding `vitest.config.ts` might conflict | Extend existing `vite.config.ts` with `test` property instead of separate file; Vite+ `vp test` should pass through vitest config options |
| Shared helpers add indirection — test readability vs. DRY balance                             | Keep helpers thin; prefer composition over abstraction                                                                                    |

---

## Issue E: Error Path Coverage Gaps

### Current Error Coverage

| Error Type           | Tagged Class           | Defined In         | Tested?        | Test                                  |
| -------------------- | ---------------------- | ------------------ | -------------- | ------------------------------------- |
| `SoulNotFoundError`  | `"SoulNotFoundError"`  | `src/errors.ts:8`  | **Indirectly** | Test 7 (converted to `SoulLoadError`) |
| `NoSoulsFoundError`  | `"NoSoulsFoundError"`  | `src/errors.ts:14` | **No**         | Never directly tested                 |
| `ManifestParseError` | `"ManifestParseError"` | `src/errors.ts:17` | **No**         | Never directly tested                 |
| `FileSystemError`    | `"FileSystemError"`    | `src/errors.ts:24` | **No**         | Never directly tested                 |
| `SoulLoadError`      | `"SoulLoadError"`      | `src/errors.ts:35` | **Yes**        | Test 7 (`_tag` assertion)             |

### Coverage Gaps & Effort

| Gap                                                      | Effort    | Priority |
| -------------------------------------------------------- | --------- | -------- |
| `ManifestParseError` from invalid JSON                   | ~10 lines | **P1**   |
| `NoSoulsFoundError` from empty search paths              | ~15 lines | **P1**   |
| `FileSystemError` from unreadable file                   | ~10 lines | P2       |
| `filterByLevel` level 2 test                             | ~8 lines  | P2       |
| Fuzzy name resolution                                    | ~15 lines | P3       |
| Error remapping correctness (4 internal → SoulLoadError) | ~30 lines | P3       |

### Total gap-fill effort: ~80 lines, all in `loader.test.ts` using mock FS.

---

## Combined Recommended Strategy

### Implementation Order

```
Phase 1: Foundation (low risk, high confidence)
├── Step 1: Add vitest config with setupFiles          (Issue D)
├── Step 2: Extract shared test helpers                 (Issue D)
│   ├── freshLoaderLayer(), mockFsLayer(), MOCK_SOUL_MANIFEST
│   └── This is used by all subsequent steps
└── Step 3: Convert soul-fs.test.ts to vi.stubEnv       (Issue C)

Phase 2: Isolation (core fragility fix)
├── Step 4: Apply Layer.fresh to all loader.test.ts tests  (Issue A)
│   └── Changes: Wrap SoulSpecLoader.Default in Layer.fresh()
└── Step 5: Verify Test 3 (listSouls returns []) passes
            regardless of test ordering
            └── Can run: `npx vitest run --reorder`

Phase 3: Mock FS (CI portability)
├── Step 6: Create mock FileSystem layer with fixtures    (Issue B)
│   ├── Define MOCK_SOUL_MANIFEST in helpers.ts
│   ├── Create MockFileSystemLayer via FileSystem.layerNoop
│   └── Cover all search paths used by resolveSoulPath
├── Step 7: Migrate loader.test.ts to mock FS layer       (Issue B)
│   └── Replace NodeFileSystemLayer with MockFileSystemLayer
└── Step 8: Verify tests pass without real soul directory (Issue B)
    └── `unset HOME && npx vitest run` or similar

Phase 4: Coverage (error paths)
├── Step 9: Add ManifestParseError test                   (Issue E)
├── Step 10: Add NoSoulsFoundError test                   (Issue E)
├── Step 11: Add FileSystemError test                     (Issue E)
├── Step 12: Add filterByLevel level 2 test               (Issue E)
└── Step 13: Add fuzzy name resolution test               (Issue E)

Phase 5: Polish
├── Step 14: Remove process.env save/restore boilerplate  (cleanup)
├── Step 15: Document test patterns in AGENTS.md          (team docs)
└── Step 16: Add CI config to run tests on every push     (operational)
```

### Migration Cost: Total

| Metric                      | Estimate                                                              |
| --------------------------- | --------------------------------------------------------------------- |
| **New files**               | 2 (`tests/helpers.ts`, potential `vitest.config.ts`)                  |
| **Modified files**          | 2 (`tests/services/loader.test.ts`, `tests/services/soul-fs.test.ts`) |
| **Lines added**             | ~150 (config + helpers + mock FS + error tests)                       |
| **Lines removed**           | ~15 (manual env save/restore, duplicate boilerplate)                  |
| **Production code changes** | **Zero**                                                              |
| **Risk of test regression** | Low — all changes are test-side, replacing one layer with another     |
| **CI confidence**           | High — tests no longer depend on developer's machine state            |

### Key Open Questions

1. **Does the existing `vite.config.ts` (Vite+ based) support the `test` property from vitest?** Vite+ wraps vitest; need to verify that `defineConfig` from `vitest/config` works alongside `defineConfig` from `vite-plus`. If not, a separate `vitest.config.ts` should work.

2. **Will `FileSystem.layerNoop` from `@effect/platform` v0.96.0 support all required methods?** The interface includes `exists`, `readFileString`, `readDirectory`, and potentially `realPath`. Need to verify the method signatures match.

3. **Do the mock FS search paths need to match the exact production search logic?** The mock must support all paths that `resolveSoulPath` and `getAllSoulsInternal` iterate over, or the test needs to know which path the code will use.

### Sources Cited

- **Effect Layer Memoization docs** — Official documentation of `Layer.fresh` for disabling layer sharing. [Source](https://effect.website/docs/requirements-management/layer-memoization/)
- **`@effect/platform` FileSystem docs** — Documents `FileSystem.layerNoop` with `Partial<FileSystem>` for mocking. [Source](https://effect.website/docs/platform/file-system/)
- **`@effect/vitest` README** — Official testing patterns from the Effect team. [Source](https://github.com/Effect-TS/effect/blob/main/packages/vitest/README.md)
- **Effect Discord thread (#4616)** — Community discussion on per-test fresh layers; validates `Layer.fresh` as the intended mechanism. [Source](https://github.com/Effect-TS/effect/issues/4616)
- **Effect Testing Strategies guide** — Official best practices for test layers, mocks, and fixtures. [Source](https://effect-ts-effect-smol-1.mintlify.app/guides/testing)
- **TP-007 Oracle Audit (04-oracle-challenge.md)** — Detailed analysis of shared cache problem, Test 3 ordering dependency, and test infrastructure gaps.
- **TP-007 Synthesis (00-synthesis.md)** — Inventory of catchAll(null) usages and test structure.
