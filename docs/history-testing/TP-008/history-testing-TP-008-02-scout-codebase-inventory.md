# Code Context — Test Frailty Inventory

**Generated:** 2026-05-15
**Project:** `/Users/pc/Developer/projects/pi-soul-agent/`
**Agent:** scout (e3e92408)
**Test files:** 2 files (37 `it.effect`/`it` tests across `loader.test.ts` and `soul-fs.test.ts`)

---

## Category 1: Singleton / Shared State

### Finding 1.1: `SoulSpecLoader.Default` is a shared singleton across all 8 tests in `loader.test.ts`

All 8 tests use `Effect.provide(SoulSpecLoader.Default)` (lines 19, 34, 48, 62, 77, 124, 138 in `loader.test.ts`). `SoulSpecLoader` (defined in `src/loader.ts:59-386`) is an `Effect.Service` wrapping a `Ref<Map<string, CacheEntry>>` (line 63). Since `Effect.Service` creates a single shared instance, **the cache is shared across all tests in the file**.

- **Severity: HIGH** — causes ordering dependency (see Category 3)
- **File:** `tests/services/loader.test.ts` (all tests)
- **Known/New:** Known — documented in TP-007/05-context-builder.md (risk #1)

### Finding 1.2: No cache reset mechanism exists

There is no `beforeEach`/`afterEach` that clears the `Ref<Map<>>`. The cache is never reset between tests.

- **Severity: HIGH** — amplifies the shared singleton problem
- **File:** `tests/services/loader.test.ts`
- **Known/New:** New discovery

### Finding 1.3: `ActiveSoulPersistence` is also an `Effect.Service` singleton

`src/persistence.ts:11-104` defines `ActiveSoulPersistence` as `Effect.Service` with no tests. If tests are added, they will face the same singleton issue.

- **Severity: LOW** (no tests exist yet)
- **File:** `src/persistence.ts`
- **Known/New:** New

### Finding 1.4: `os.homedir()` called directly in `expandHome` (non-mocked)

`src/services/soul-fs.ts:43` calls `resolveOsHomeDir(process.env)` inside an Effect. This reads the real `process.env` at runtime, making it impossible to test `expandHome` in isolation without mutating `process.env` globally.

- **Severity: MEDIUM**
- **File:** `src/services/soul-fs.ts:43`
- **Known/New:** New

---

## Category 2: Environment Coupling

### Finding 2.1: `process.env.HOME` mutated in `soul-fs.test.ts` — env mutation side effects

**File:** `tests/services/soul-fs.test.ts`, lines 12-47 and 55-97

Two `describe` blocks independently capture `ORIGINAL_HOME`, mutate `process.env.HOME`, and rely on `afterEach` to restore it. The `expandHome` tests (lines 75-88) also mutate `process.env.HOME` inside the test body (lines 76, 84) **outside the Effect context** — this is synchronous mutation before returning the Effect.

```typescript
// Line 75-81 — env mutation BEFORE the Effect is created:
process.env.HOME = "/home/testuser";
return Effect.gen(function* () {
  const result = yield* expandHome("~/projects").pipe(Effect.provide(NodePathLayer));
  expect(result).toBe("/home/testuser/projects");
});
```

- **Severity: HIGH** — under parallel execution, env mutations race between `resolveOsHomeDir` and `expandHome` test blocks
- **Known/New:** New

### Finding 2.2: Tests depend on souls existing on the real filesystem

**File:** `tests/services/loader.test.ts`

- `"bodhisattva-coder"` referenced 8 times across tests 1, 2, 4, 8
- All tests use `NodeFileSystemLayer` and `NodePathLayer` — real filesystem I/O
- Soul must exist in any of the 4 hardcoded search paths from `src/loader.ts:9-14`
- No test fixtures exist; no mock FileSystem layer exists

- **Severity: HIGH** — tests fail on any machine without `bodhisattva-coder` installed
- **Known/New:** Known — documented in TP-007/05-context-builder.md (risk #2)

### Finding 2.3: `expandHome` in `soul-fs.test.ts:91-96` depends on real OS `~other/path` resolution

The test at line 91-96 asserts that `~other/path` is returned unchanged. This depends on the `Path` service from `@effect/platform-node` which resolves relative to the real filesystem.

- **Severity: LOW** — likely portable but not isolated
- **Known/New:** New

### Finding 2.4: Hardcoded `~/.pi/agent/.active-soul.json` path in persistence

`src/persistence.ts:9` defines `ACTIVE_SOUL_PATH = "~/.pi/agent/.active-soul.json"`. No tests exist yet, but any future tests would need this soul path on disk.

- **Severity: LOW** (no tests yet)
- **Known/New:** New

### Finding 2.5: `os.homedir()` fallback in tests makes assertion fragile

`tests/services/soul-fs.test.ts:40`: `expect(resolveOsHomeDir(process.env)).toBe(os.homedir())` — this test passes only if neither `HOME` nor `USERPROFILE` is set, and the result must match the real `os.homedir()`.

- **Severity: LOW**
- **Known/New:** New

---

## Category 3: Test Ordering Dependencies

### Finding 3.1: Test 3 (`listSouls returns []`) MUST run first

**File:** `tests/services/loader.test.ts`, lines 40-52

```typescript
it.effect("listSouls returns [] on empty cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const souls = yield* loader.listSouls(1);
    expect(Array.isArray(souls)).toBe(true);
    expect(souls.length).toBe(0);
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

This test calls `listSouls` which returns cached entries (line 370-377 in `src/loader.ts`). Since the cache is a shared singleton (`SoulSpecLoader.Default`), Test 3 asserts `souls.length === 0` only if no previous test has populated the cache. It currently passes because tests execute in source order and Test 3 is the first `it.effect` block that provides `SoulSpecLoader.Default`. If another test runs first (e.g., Tests 1, 2, 4, 5, 7, or 8), they populate the cache with "bodhisattva-coder", and Test 3 will **fail**.

- **Severity: HIGH** — silent false negative if test order changes
- **Known/New:** Known — documented in TP-007/05-context-builder.md (risk #1)

### Finding 3.2: All tests share implicit state via the singleton cache

Tests 1, 2, 4, 8 all load "bodhisattva-coder" into the shared cache. Each test's expected behavior assumes a fresh cache. If a test runs after another that cached at level 3, test semantics shift subtly because `filterByLevel` is applied on read.

- **Severity: MEDIUM** — works but non-idiomatic; tests cannot be reordered without analysis
- **Known/New:** New (nuance not captured in prior docs)

---

## Category 4: Missing Test Infrastructure

### Finding 4.1: No vitest config, no setup file, no global test configuration

**File:** `vite.config.ts` (the only config file) — no `test:` section exists.

- **Severity: MEDIUM** — no ability to configure test parallelization, globals, setup/teardown, coverage, or environment
- **Known/New:** Known (TP-007/02-scout-codebase-inventory.md)

### Finding 4.2: No shared test layers

Each test in `loader.test.ts` repeats the same 3 `.provide()` calls inline:

```
Effect.provide(SoulSpecLoader.Default),
Effect.provide(NodeFileSystemLayer),
Effect.provide(NodePathLayer),
```

7 repetitions across the file.

- **Severity: LOW** — DRY violation, but not a correctness issue
- **Known/New:** Known

### Finding 4.3: No mock layers for FileSystem or Path

All tests use real filesystem I/O. There is no `Layer` that wraps an in-memory `FileSystem` for testing.

- **Severity: HIGH** — prevents isolated testing, causes environment coupling
- **Known/New:** New

### Finding 4.4: No test fixtures for soul manifests

No test fixture directory with `soul.json` files exists. No helper to create in-memory manifests.

- **Severity: HIGH** — all soul-dependent tests require real souls on disk
- **Known/New:** New

### Finding 4.5: No test utility/helper functions

No shared helpers for: creating isolated `SoulSpecLoader` instances, creating `SoulManifest` test data, setting up test FileSystem layers, common assertion patterns.

- **Severity: MEDIUM** — increases boilerplate and inconsistency
- **Known/New:** Known (TP-007/02-scout-codebase-inventory.md §9 mentions)

### Finding 4.6: `@effect/vitest/utils` not used

The `assertLeft`, `assertRight`, `assertFailure`, `assertSuccess` helpers from `@effect/vitest` are not imported.

- **Severity: LOW** — quality-of-life improvement opportunity
- **Known/New:** New

### Finding 4.7: No `Layer.fresh` or per-test cache isolation

`Effect.Service` creates a singleton by default. There's no mechanism to create a fresh `SoulSpecLoader` instance per test.

- **Severity: MEDIUM** — foundational to fixing the singleton issue
- **Known/New:** Known (TP-007/05-context-builder.md mentions Layer.fresh)

---

## Category 5: Error Handling Frailty

### Finding 5.1: 8 `catchAll(() => Effect.succeed(null))` in loader tests (KNOWN)

Count matches prior TP-007 inventory exactly. All in `loader.test.ts`:

| Line | Test                          | Pattern                         |
| ---- | ----------------------------- | ------------------------------- |
| 15   | Test 1: `getSoul` first call  | `catchAll(() => succeed(null))` |
| 21   | Test 1: `getSoul` second call | `catchAll(() => succeed(null))` |
| 37   | Test 2: `loadSoul(3)`         | `catchAll(() => succeed(null))` |
| 40   | Test 2: `loadSoul(1)`         | `catchAll(() => succeed(null))` |
| 43   | Test 2: `getSoul(3)`          | `catchAll(() => succeed(null))` |
| 73   | Test 4: `loadSoul(1)`         | `catchAll(() => succeed(null))` |
| 155  | Test 8: `loadSoul(1)`         | `catchAll(() => succeed(null))` |
| 158  | Test 8: `getSoul(1)`          | `catchAll(() => succeed(null))` |

- **Severity: HIGH**
- **Known/New:** Known — TP-007 inventory counts 8 instances

### Finding 5.2: 1 `catchAll(() => Effect.succeed([]))` in loader tests (KNOWN)

`loader.test.ts` line 90 (Test 5). If `loadAllSouls` fails, returns `[]`, then `result.length > 0` fails with "expected 0 to be greater than 0".

- **Severity: MEDIUM**
- **Known/New:** Known — TP-007 inventory counts 1 instance

### Finding 5.3: 4 `expect(x).not.toBeNull()` assertions mask error info

`loader.test.ts` lines 16, 22, 44, 74. These null-checks provide zero diagnostic info on failure.

- **Severity: MEDIUM**
- **Known/New:** Known — TP-007 inventory

### Finding 5.4: `soul-fs.test.ts` has no `catchAll` usage

The `soul-fs.test.ts` tests are all pure-function tests or infallible Effect tests.

- **Severity: NONE**
- **Known/New:** N/A

### Finding 5.5: Test 7 is the only correct error-handling pattern

`loader.test.ts` lines 117-128 uses `Effect.flip` correctly — the only test using an idiomatic error-path pattern.

- **Severity: NONE** (positive finding)
- **Known/New:** Known

---

## Category 6: Missing Error Path Coverage

### Finding 6.1: Only `SoulLoadError._tag` is tested — and only the `_tag` field

Test 7 (`loader.test.ts:117-128`) asserts `result._tag === "SoulLoadError"` and `typeof result.message === "string"`. Does NOT test: exact error message content, `soulName` field, `offers` field, `cause` field.

- **Severity: MEDIUM** — minimal coverage
- **Known/New:** New

### Finding 6.2: `SoulNotFoundError` has zero test coverage

This internal error is thrown by `resolveSoulPath` when a soul isn't found. Its message format and `soulPath` field are never tested.

- **Severity: MEDIUM** — the error that users will most commonly encounter
- **Known/New:** New

### Finding 6.3: `NoSoulsFoundError` has zero test coverage

Thrown by `getAllSoulsInternal` when no manifests are found. No test validates this error path.

- **Severity: LOW** — edge case; hard to trigger without removing all souls
- **Known/New:** New

### Finding 6.4: `ManifestParseError` has zero test coverage

Thrown by `readJsonFile` in `soul-fs.ts:218-219` when JSON parsing fails. No test validates this error's shape, `path` field, or `cause` propagation.

- **Severity: MEDIUM** — important error for malformed manifests
- **Known/New:** New

### Finding 6.5: `FileSystemError` has zero test coverage

Thrown by `readJsonFile` (line 228) and `readTextFile` (line 244) in `soul-fs.ts`, and by `ActiveSoulPersistence.save/clear` in `persistence.ts:41-49, 89-97`.

- **Severity: MEDIUM** — important for disk I/O failures
- **Known/New:** New

### Finding 6.6: Error remapping correctness untested

In `src/loader.ts:217-236`, `loadSoul` remaps 4 internal error types (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`) into `SoulLoadError`. No test verifies that each internal error produces the correct `SoulLoadError.message` format, the `cause` is propagated correctly, or the error message contains the soul name.

- **Severity: HIGH** — error contract is undocumented and untested
- **Known/New:** New

### Finding 6.7: `getSoul` error path never tested

`getSoul` (lines 344-363 in loader.ts) has a complex error path: it calls `resolveSoulPath` with a `catchAll` fallback to `null` (line 348), then falls through to `loadSoul`. This cascading error behavior is untested.

- **Severity: MEDIUM** — complex error logic with no coverage
- **Known/New:** New

### Finding 6.8: `loadAllSouls` error path never tested

`loadAllSouls` (lines 263-335 in loader.ts) has multiple catch handlers:

- `Effect.catchAll` per-soul (line 286) — logs and returns null
- `Effect.catchAllCause` per-soul (line 292) — logs and returns null
- `Effect.catchAllCause` entire operation (line 317) — converts to SoulLoadError

None of these paths are tested.

- **Severity: HIGH** — complex error handling with zero coverage
- **Known/New:** New

### Finding 6.9: `resolveSoulPath` error path never tested

`resolveSoulPath` (loader.ts:69-103) has a multi-step resolution: direct path check, path with soul.json, search paths iteration, fuzzy matching, then `SoulNotFoundError` fallthrough. Only the last step is tested (Test 7).

- **Severity: HIGH** — most complex resolution logic with minimal coverage
- **Known/New:** New

### Finding 6.10: No error message assertion testing

No test in the suite asserts on exact error message strings. Only Test 7 checks `typeof result.message === "string"`.

- **Severity: LOW** — messages are stable strings, less likely to break than data shapes
- **Known/New:** New

---

## Category 7: Concurrency / Parallelism Risks

### Finding 7.1: Shared singleton cache fails under parallel execution

Because `SoulSpecLoader.Default` is a singleton, if tests within the file are parallelized or this file runs concurrently with other files that use the same singleton, the shared `Ref<Map<>>` would cause races. Test 3 expects empty cache but another test already populated it; Test 2's upgrade-only policy depends on seeing specific cache state.

- **Severity: HIGH** — breaks with standard parallel test configuration
- **Known/New:** New

### Finding 7.2: `process.env.HOME` mutation races under parallel test file execution

`tests/services/soul-fs.test.ts` mutates `process.env.HOME` globally. If this file runs in parallel with any other test that reads `process.env.HOME`, the mutations will race.

- **Severity: HIGH** — classic parallel test race condition
- **Known/New:** New

### Finding 7.3: `expandHome` test 3 (line 75) leaves HOME mutated if test fails early

```typescript
process.env.HOME = "/home/testuser";  // line 76
return Effect.gen(function* () { ... });
```

If the `afterEach` doesn't run (e.g., early exit or synchronous rejection), `process.env.HOME` remains as `/home/testuser`.

- **Severity: MEDIUM** — possible state leak on error
- **Known/New:** New

### Finding 7.4: No test isolation boundaries

No `vitest.config.ts` settings for `pool`, `poolOptions`, `fileParallelism`, or `sequence` to control test execution order. No test-level isolation via `beforeEach`/`afterEach` for the cache or env vars beyond the soul-fs.ts `afterEach`.

- **Severity: MEDIUM** — no guardrails against parallel failure
- **Known/New:** New

---

## Summary Tables

### Frailty Count by Category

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

### Known vs New Findings

| Status               | Count  |
| -------------------- | ------ |
| Known (TP-007 docs)  | 7      |
| New (this inventory) | 24     |
| **Total**            | **31** |

### Files That Need Changes (Highest Priority)

| File                             | Lines                            | Issue                                                   |
| -------------------------------- | -------------------------------- | ------------------------------------------------------- |
| `tests/services/loader.test.ts`  | 15, 21, 37, 40, 43, 73, 155, 158 | 8 `catchAll(null)` anti-patterns (TP-007 scope)         |
| `tests/services/loader.test.ts`  | 90                               | 1 `catchAll([])` anti-pattern (TP-007 scope)            |
| `tests/services/loader.test.ts`  | 40-52 (Test 3)                   | Ordering dependency on shared singleton cache           |
| `tests/services/soul-fs.test.ts` | 75-88                            | Env mutation outside Effect context, race-prone         |
| `tests/services/soul-fs.test.ts` | 12-17, 55-59                     | Env mutation restore patterns fragile under parallel    |
| — (new)                          | —                                | Need mock FileSystem + Path layers for isolated testing |
| — (new)                          | —                                | Need test fixtures for soul manifests                   |
| — (new)                          | —                                | Need vitest config with pool/sequence settings          |

### Entry Points for Remediation

1. **Start with TP-007 scope** — Remove the 8 `catchAll(null)` + 1 `catchAll([])` from `loader.test.ts`.
2. **Then: Isolate the singleton cache** — Create per-test `SoulSpecLoader` instances or add `afterEach` cache clearing.
3. **Then: Mock the filesystem** — Use `FileSystem.layerNoop` from `@effect/platform` to eliminate environment coupling.
4. **Then: Add error path coverage** — Add tests for `SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`, and the error remapping in `loadSoul`.
