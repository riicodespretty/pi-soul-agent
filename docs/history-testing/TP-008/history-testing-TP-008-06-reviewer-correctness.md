-e # Correctness & Regressions Review (TP-008)

**Run:** 23e26809
**Date:** 2026-05-15
**Agent:** reviewer (correctness angle)

---

Now I have all the evidence needed. Here is my complete review:

---

## Review: TP-008 Implementation — Correctness and Regressions

### 1. Mock FS accuracy — search path coverage

**File:** `tests/helpers.ts:44-57`, `src/loader.ts:9-14`

**Finding: Correct** — The mock maps `~/.pi/agent/souls` → `/Users/test/.pi/agent/souls` with `MOCK_DIRS` entries for each ancestor directory. The other three search paths (`~/.openclaw/souls/clawsouls`, `.pi/souls`, `./souls`) have no entries in `MOCK_DIRS`, so `fs.exists` returns `false` for them and the code correctly continues/skips them (`src/loader.ts:113-114`, `src/loader.ts:270-271`).

Verdict: **CORRECT** — No missing paths. Mock accurately models a system with only `~/.pi/agent/souls` present.

---

### 2. `SystemError` construction — field names

**File:** `tests/helpers.ts:79-85`, `tests/services/loader.test.ts:180-186`, `tests/services/loader.test.ts:237-244`

Checked against the source type at `node_modules/@effect/platform/dist/dts/Error.d.ts`:

```typescript
SystemError_base: {
  _tag: "SystemError"
  reason: "AlreadyExists" | "BadResource" | "Busy" | "InvalidData" | "NotFound" | "PermissionDenied" | ...
  module: "Clipboard" | "Command" | "FileSystem" | "KeyValueStore" | "Path" | "Stream" | "Terminal"
  method: string
  description?: string
  syscall?: string
  pathOrDescriptor?: string | number
  cause?: unknown
}
```

All three construction sites use:

- `module: "FileSystem"` — valid literal ✓
- `method: <string>` — valid ✓
- `reason: "NotFound"` / `"PermissionDenied"` — valid literal union members ✓
- `description: <string>` — valid optional string ✓
- `pathOrDescriptor: <string>` — valid optional string|number ✓

The error propagation chain (`soul-fs.ts:224-229` `readJsonFile` → `src/loader.ts:229-234` catchTags → `SoulLoadError`) is correct: `FileSystemError.cause` is the `SystemError`, and `getErrorMessage(e.cause)` (`src/loader.ts:25-28`) returns `e.cause.message` since `SystemError` extends `Error`.

Verdict: **CORRECT**

---

### 3. `vi.stubEnv("HOME", "/Users/test")` at module scope

**File:** `tests/services/loader.test.ts:12`

**Risk: MEDIUM** — `vi.stubEnv` is called at module level (outside any `describe`/`it`) with **no cleanup** (no `afterAll(() => vi.unstubAllEnvs())` or `afterEach`).

- Vitest default pool (threads) with worker isolation usually prevents cross-file leakage.
- However, the sibling file `tests/services/soul-fs.test.ts` uses the defensive pattern: `vi.stubEnv` inside `it` + `afterEach(() => vi.unstubAllEnvs())` at line 13-15. The `loader.test.ts` pattern is inconsistent and fragile.
- If vitest config ever adds `pool: 'forks'` with `fileParallelism: true` or changes the isolation settings, the module-level stub could leak.

**Suggested fix:** Add `afterAll(() => { vi.unstubAllEnvs(); })` to `loader.test.ts`, or wrap the `vi.stubEnv` inside `beforeAll` + `afterAll`.

**Severity: MEDIUM**

---

### 4. Test 3 ordering independence — `Layer.fresh` verification

**File:** `tests/services/loader.test.ts:56`, `src/loader.ts:59-63`

**Finding: Correct** — `Effect.Service` at `src/loader.ts:59` creates a `Default` layer backed by an `Effect.gen` block that creates a new `Ref.make<Map>(new Map())` at line 63. `Layer.fresh(SoulSpecLoader.Default)` creates a new instance of the layer every time it's provided. Each test's `.pipe(Effect.provide(Layer.fresh(SoulSpecLoader.Default)), ...)` gets its own isolated `Ref<Map>` cache.

Mental model verification: Test 2 runs before Test 3 → Test 3's fresh layer has empty `Ref<Map>` → `listSouls(1)` returns `[]` → `souls.length === 0` → assertion passes. Order-independent. ✓

Verdict: **CORRECT** — `Layer.fresh` guarantees per-test cache isolation.

---

### 5. `vi.stubEnv` + mock FS interaction

**File:** `tests/services/loader.test.ts:12`, `src/services/soul-fs.ts:36-47`

**Finding: Correct** — `vi.stubEnv("HOME", "/Users/test")` at `loader.test.ts:12` modifies `process.env.HOME` before any test runs. When `expandHome` (`soul-fs.ts:36`) is called from `resolveSoulPath` or `getAllSoulsInternal`, it calls `resolveOsHomeDir(process.env)` at line 43 which reads the stubbed value. The mock FS paths are hard-coded to `/Users/test/...` matching the expanded value.

`process.env` is read at call-time, not import-time, so the module-level stub takes effect before any Effect runs. ✓

Verdict: **CORRECT** — No timing issue or stale-capture bug.

---

### 6. Test 5 (`loadAllSouls`) correctness

**File:** `tests/services/loader.test.ts:77-89`, `src/loader.ts:263-336`, `tests/helpers.ts:44-57`

**Finding: Correct** — Full trace against the mock:

1. `~/.pi/agent/souls` → expanded to `/Users/test/.pi/agent/souls` via `expandHome` + stubbed HOME
2. `fs.exists("/Users/test/.pi/agent/souls")` → `DIR_PATHS.has(...)` → `true` (line 60)
3. `fs.readDirectory("/Users/test/.pi/agent/souls")` → returns `["bodhisattva-coder"]` (line 53)
4. `fs.exists("/Users/test/.pi/agent/souls/bodhisattva-coder/soul.json")` → `MOCK_PATHS.has(...)` → `true` (line 47)
5. `loadSoul("bodhisattva-coder", 1)` → `resolveSoulPath` finds it, reads mock `soul.json`, level 1 strips content
6. Result: `[manifest]` with `name: "bodhisattva-coder"` and `soul_content: undefined`
7. Other three search paths skipped (`fs.exists` returns `false` for each)

All assertions pass: `result.length > 0` (→ 1), `result[0].name` defined, `result[0].soul_content` undefined. ✓

Verdict: **CORRECT**

---

### 7. Unused imports

**File:** `tests/services/loader.test.ts:3-4`

**Finding: Correct** — Both imports are used:

- `FileSystem` (line 3): Used in Tests 9, 10, 11 via `FileSystem.layerNoop({...})` at lines 169, 208, 230
- `SystemError` (line 4): Used in Test 9 (line 180) and Test 11 (line 238) via `new SystemError({...})`

Verdict: **NOT UNUSED** — Both are referenced in inline mock layers. No action needed.

---

### Additional observations

#### A. `readFileString` `path.endsWith` pattern in `createMockFsLayer` (LOW)

**File:** `tests/helpers.ts:90,93`

The mock matches files via `path.endsWith("soul.json")` and `path.endsWith("SOUL.md")`. This is guarded by `allPaths.has(path)` which prevents false positives. However, the `endsWith` + `allPaths` two-step is redundant — an exact path match would suffice and be more transparent.

**Severity: INFO** — Works correctly, slightly opaque pattern.

#### B. Test 10 comment inaccuracy (LOW)

**File:** `tests/services/loader.test.ts:196-198`

Comment says `NoSoulsFoundError — empty directory produces SoulLoadError`. The actual mechanism in `loadAllSouls` is the direct `SoulLoadError` at `src/loader.ts:310-312` (`results.length === 0`), not `NoSoulsFoundError` (which is only thrown by `getAllSoulsInternal` at line 130 and caught by `loadSoul`'s `catchTags`). The test behavior is correct — it asserts `result._tag === "SoulLoadError"` — but the comment conflates the two error paths.

**Suggested fix:** Reword comment to: `"loadAllSouls: empty search results → SoulLoadError directly"`.

**Severity: LOW**

#### C. No `vi.unstubAllEnvs` cleanup in `loader.test.ts` (MEDIUM — same as #3)

Already flagged above as item 3.

#### D. Inline mock `readDirectory` returns for ALL paths (LOW)

**File:** `tests/services/loader.test.ts:189, 211, 246`

Tests 9, 10, 11 use inline mocks where `readDirectory: (_path: string) => Effect.succeed(["corrupt-soul"])` returns the same result regardless of path. In these tests `readDirectory` is only called for `/Users/test/.pi/agent/souls`, so the behavior is correct. But if `getAllSoulsInternal` were modified to read other directories, these mocks would return incorrect results silently.

**Severity: INFO** — Not a problem now, but fragile under refactoring of `getAllSoulsInternal`.

---

### Summary

| #   | Concern                                      | Verdict                    | Severity   |
| --- | -------------------------------------------- | -------------------------- | ---------- |
| 1   | Mock FS search path coverage                 | Correct                    | —          |
| 2   | SystemError construction                     | Correct                    | —          |
| 3   | Module-level `vi.stubEnv` without cleanup    | Missing `afterAll` cleanup | **MEDIUM** |
| 4   | Test 3 ordering independence (`Layer.fresh`) | Correct                    | —          |
| 5   | `vi.stubEnv` + mock FS interaction           | Correct                    | —          |
| 6   | Test 5 (`loadAllSouls`) correctness          | Correct                    | —          |
| 7   | Unused imports                               | Both used                  | —          |
| A   | `endsWith` pattern in mock                   | Opaque but correct         | INFO       |
| B   | Test 10 comment inaccuracy                   | Misleading comment         | LOW        |
| C   | No env cleanup (same as #3)                  | —                          | MEDIUM     |
| D   | Inline `readDirectory` returns for all paths | Fragile                    | INFO       |

**No blockers.** The implementation is correct and handles all stated concerns. The only actionable finding is **#3/C**: `loader.test.ts` should add `afterAll(() => vi.unstubAllEnvs())` to match the defensive pattern used in `soul-fs.test.ts`.
