# TP-008: Test Frailty Mitigation — Handoff Plan

## Status: Approved for Implementation

| Scope                            | Status                           |
| -------------------------------- | -------------------------------- |
| `tests/services/loader.test.ts`  | ✅ **Changes planned below**     |
| `tests/services/soul-fs.test.ts` | ✅ **Changes planned below**     |
| `tests/helpers.ts`               | ✅ **New file to create**        |
| `vite.config.ts`                 | ✅ **Extended with test config** |
| `src/loader.ts`                  | ❌ Out of scope (see §2)         |
| `src/errors.ts`                  | ❌ Out of scope (see §2)         |
| `src/persistence.ts`             | ❌ Out of scope (see §2)         |
| `src/types.ts`                   | ❌ Out of scope (see §2)         |

## Oracle Corrections Applied

The following oracle challenge findings were verified and incorporated:

| #   | Oracle Finding                                  | Verdict                                                                                       | Action                        |
| --- | ----------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- |
| C1  | "TP-007 NOT applied yet"                        | ❌ **Incorrect** — TP-007 IS applied. Test file has no catchAll wrappers.                     | No action needed.             |
| C2  | `Layer.fresh` + `Effect.Service` unverified     | ✅ **Valid concern**                                                                          | Add Phase 0 verification test |
| C3  | Mock manifest field names unverified            | ✅ **Valid but confirmed correct** — SoulManifest type uses `deprecated`, `environment`, etc. | Already correct               |
| C4  | Phase order: Mock FS before Isolation           | ✅ **Valid improvement**                                                                      | Swap Phase 2 and 3            |
| C5  | Vite+ config compatibility untested             | ✅ **Valid**                                                                                  | Phase 0 verification step     |
| C6  | Mock uses `includes` not exact paths            | ✅ **Valid**                                                                                  | Use exact path matching       |
| H1  | `NoSoulsFoundError` public API test would fail  | ✅ **Valid**                                                                                  | Test via internal code path   |
| H2  | `resolveSoulPath` search paths not fully mocked | ✅ **Valid**                                                                                  | Cover all 4 search paths      |
| H3  | Avatar path false positive                      | ✅ **Valid**                                                                                  | Explicit path exclusion       |
| H4  | `vi.stubEnv` in Vite+ fork untested             | ✅ **Valid**                                                                                  | Quick verification test       |

**All error field names confirmed:** `SoulLoadError`, `SoulNotFoundError`, `ManifestParseError`, `FileSystemError` all use `readonly message: string` (not `msg`). ✅

---

## 1. Summary

Eliminate all test frailty from the pi-soul-agent test suite by:

1. Adding vitest config and shared test helpers (foundation)
2. Replacing the real `NodeFileSystemLayer` with `FileSystem.layerNoop` (mock FS)
3. Isolating the `SoulSpecLoader.Default` singleton via `Layer.fresh` per test
4. Converting `process.env.HOME` mutations to `vi.stubEnv`
5. Adding targeted error path coverage

**Total change:** ~150 lines added, ~15 removed across 4 files (2 modified, 2 created). **Zero production code changes.** Tests become CI-portable and ordering-independent.

## 2. Codebase Scope

### Files that WILL be modified

| File                             | Changes                                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/services/loader.test.ts`  | Add `Layer.fresh(SoulSpecLoader.Default)` to all 7 `.provide()` calls. Replace `NodeFileSystemLayer` with mock FS layer. Add 5 new error-path tests. |
| `tests/services/soul-fs.test.ts` | Replace manual `process.env.HOME` save/restore with `vi.stubEnv`/`vi.unstubAllEnvs`.                                                                 |
| `vite.config.ts`                 | Add `test: { ... }` section (no separate `vitest.config.ts` needed).                                                                                 |

### Files that will be CREATED

| File               | Purpose                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| `tests/helpers.ts` | Shared test utilities: `freshLoaderLayer()`, `mockFsLayer()`, `MOCK_SOUL_MANIFEST`, `createMockFs()` |

### Files EXPLICITLY OUT OF SCOPE

| File                    | Rationale                                                               |
| ----------------------- | ----------------------------------------------------------------------- |
| `src/loader.ts`         | Production code. All fixes are test-side layer substitutions.           |
| `src/errors.ts`         | Error types are correct (`message` field confirmed). No changes needed. |
| `src/persistence.ts`    | Has own `catchAll` patterns but unrelated to test frailty.              |
| `src/types.ts`          | `SoulManifest` type is correct. Mock data already matches.              |
| `tests/vitest.setup.ts` | Not needed — config goes in `vite.config.ts`.                           |

## 3. Prerequisites

Before starting, verify:

- **Effect-TS v3.21.2+** is installed (`node_modules/effect/package.json`)
- **@effect/platform v0.96.0+** is installed (`node_modules/@effect/platform/package.json`) — provides `FileSystem.layerNoop`
- **@effect/vitest v0.29.0+** is installed
- **TP-007 is applied:** `tests/services/loader.test.ts` has NO `.pipe(Effect.catchAll(() => Effect.succeed(null)))` wrappers (all should be direct `yield*` patterns)
- **All existing tests pass** before starting (`vp test` or `node node_modules/vitest/vitest.mjs run`)
- **No `tests/helpers.ts` exists** yet
- **`vite.config.ts` has `test` section** — currently empty

## 4. Execution Steps

### Phase 0: Verification (Pre-Flight Checks)

#### Step 0.1: Verify Vite+ forwards vitest config

**Command:**

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
node -e "
const cfg = require('./vite.config.ts');
console.log('vite-plus config:', JSON.stringify(cfg, null, 2));
" 2>/dev/null || echo "CJS require failed — ESM only. Run: vp test --bail 1"
```

**Validation:** Run `vp test --bail 1` — should succeed with 0 tests if no test filter. Or just note that `vp test` invokes vitest and the `test` section will be added in step 1.1.

**Risk:** LOW. If `vp test` ignores `vite.config.ts`'s `test` section, a separate `vitest.config.ts` may be needed. Mitigation: test at end of Phase 0.

#### Step 0.2: Verify `FileSystem.layerNoop` API matches expectations

**Command:**

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
node -e "
import { FileSystem } from '@effect/platform';
console.log('layerNoop:', typeof FileSystem.layerNoop);
console.log('makeNoop:', typeof FileSystem.makeNoop);
" 2>/dev/null || node --loader ts-node/esm -e "
import { FileSystem } from '@effect/platform';
console.log('layerNoop:', typeof FileSystem.layerNoop);
"
```

**Expected:** Both `layerNoop` and `makeNoop` should be functions.

**Risk:** LOW. Both confirmed present in `@effect/platform` v0.96.1.

#### Step 0.3: Verify `Layer.fresh` creates fresh singleton

**Before:** No test verifies that `Layer.fresh(SoulSpecLoader.Default)` creates a new cache.

**After — add verification test** at end of `soul-fs.test.ts` (or as first test in `loader.test.ts`):

```typescript
import { Layer } from "effect";

it.effect("Layer.fresh provides empty cache per test", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const list = yield* loader.listSouls(1);
    expect(list.length).toBe(0);
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

**Validation:** Run `vp test -- tests/services/loader.test.ts`. The new test should pass, confirming `Layer.fresh` creates an empty cache.

**Risk:** MEDIUM. If `Layer.fresh` doesn't produce a fresh singleton for `Effect.Service`, this test fails and the approach needs revision (fallback: manual `Ref.make` approach). This is the #1 risk.

---

### Phase 1: Foundation

#### Step 1.1: Add `test` section to `vite.config.ts`

**File:** `vite.config.ts`

**Before:**

```typescript
import { defineConfig } from "vite-plus";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: {},
  lint: { options: { typeAware: true, typeCheck: true } },
});
```

**After:**

```typescript
import { defineConfig } from "vite-plus";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  test: {},
  fmt: {},
  lint: { options: { typeAware: true, typeCheck: true } },
});
```

**Rationale:** Adding an empty `test: {}` section signals to Vite+ that vitest config is managed here. Future steps can add `setupFiles`, `pool`, etc. as needed.

**Validation:** `vp test -- tests/services/loader.test.ts` should still pass (no behavior change).

**Risk:** LOW. Empty object is a no-op.

#### Step 1.2: Create `tests/helpers.ts`

**File:** `tests/helpers.ts` (new)

```typescript
import { Effect, Layer } from "effect";
import { FileSystem } from "@effect/platform";
import { SoulSpecLoader } from "@/src/loader";
import type { SoulManifest } from "@/src/types";

/**
 * Default mock soul manifest — matches SoulManifest type.
 * Used as fixture data for mock FileSystem layers.
 */
export const MOCK_SOUL_MANIFEST: SoulManifest = {
  name: "bodhisattva-coder",
  display_name: "Bodhisattva Coder",
  version: "1.0.0",
  spec_version: "0.5",
  description: "A test bodhisattva coder soul",
  author: { name: "Test Author" },
  license: "MIT",
  tags: ["coder", "bodhisattva"],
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
  soul_content: "# Bodhisattva Coder\n\nA coding assistant with bodhisattva vows.",
  identity_content: "You are Bodhisattva Coder, a helpful AI assistant.",
};

/**
 * Create a fresh SoulSpecLoader layer (new cache per call).
 * Must be used inside each test's .pipe(Effect.provide(...)).
 */
export const freshLoaderLayer = () => Layer.fresh(SoulSpecLoader.Default);

/**
 * Known file paths in the mock filesystem.
 * Uses a Set for exact path matching (no `path.includes` false positives).
 */
const MOCK_PATHS = new Set([
  // souls in search path 1
  "/Users/test/.pi/agent/souls/bodhisattva-coder",
  "/Users/test/.pi/agent/souls/bodhisattva-coder/soul.json",
  "/Users/test/.pi/agent/souls/bodhisattva-coder/SOUL.md",
]);

/** Directories that exist and their contents */
const MOCK_DIRS: Record<string, string[]> = {
  "/Users/test/.pi/agent/souls": ["bodhisattva-coder"],
  "/Users/test/.pi/agent": ["souls"],
  "/Users/test/.pi": ["agent"],
  "/Users/test": [".pi"],
};

/**
 * Create a mock FileSystem layer using FileSystem.layerNoop.
 * Matches exact paths — no `path.includes()` false positives.
 *
 * @param manifestOverride - Optional override for the default manifest
 * @param extraPaths - Additional paths to mark as existing
 */
export const createMockFsLayer = (
  manifestOverride?: Partial<SoulManifest>,
  extraPaths?: string[],
) => {
  const manifest = { ...MOCK_SOUL_MANIFEST, ...manifestOverride };
  const manifestJson = JSON.stringify(manifest);
  const allPaths = new Set(MOCK_PATHS);
  if (extraPaths) extraPaths.forEach((p) => allPaths.add(p));

  return FileSystem.layerNoop({
    exists: (path: string) => Effect.succeed(allPaths.has(path)),
    readFileString: (path: string) => {
      if (path.endsWith("soul.json") && allPaths.has(path)) {
        return Effect.succeed(manifestJson);
      }
      if (path.endsWith("SOUL.md") && allPaths.has(path)) {
        return Effect.succeed(manifest.soul_content ?? "");
      }
      return Effect.fail(new Error(`ENOENT: ${path} (mock filesystem)`));
    },
    readDirectory: (path: string) => {
      const contents = MOCK_DIRS[path];
      if (contents) return Effect.succeed(contents);
      return Effect.fail(new Error(`ENOENT: ${path} (mock directory not found)`));
    },
  });
};
```

**Validation:** `tsc --noEmit tests/helpers.ts` should have no errors (after adding to tsconfig include if needed).

**Risk:** LOW. Pure function exports, no side effects.

#### Step 1.3: Convert `soul-fs.test.ts` env mutation to `vi.stubEnv`

**File:** `tests/services/soul-fs.test.ts`

**Before (lines 1-97 — only showing key changes):**

```typescript
import { describe, it, expect, afterEach } from "@effect/vitest";
import { Effect } from "effect";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { resolveOsHomeDir, expandHome } from "@/src/services/soul-fs";

describe("resolveOsHomeDir", () => {
  const ORIGINAL_HOME = process.env.HOME;
  const ORIGINAL_USERPROFILE = process.env.USERPROFILE;

  afterEach(() => {
    process.env.HOME = ORIGINAL_HOME;
    process.env.USERPROFILE = ORIGINAL_USERPROFILE;
  });

  it("returns HOME when set", () => {
    process.env.HOME = "/home/testuser";
    expect(resolveOsHomeDir(process.env)).toBe("/home/testuser");
  });
  // ...more manual mutation tests...
});

describe("expandHome", () => {
  const ORIGINAL_HOME = process.env.HOME;

  afterEach(() => {
    process.env.HOME = ORIGINAL_HOME;
  });

  // ... tests that mutate process.env.HOME before creating Effects ...
});
```

**After:**

```typescript
import { describe, it, expect, afterEach } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { resolveOsHomeDir, expandHome } from "@/src/services/soul-fs";

describe("resolveOsHomeDir", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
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

  it("handles empty HOME gracefully", () => {
    vi.stubEnv("HOME", "");
    expect(resolveOsHomeDir(process.env)).toBe("");
  });
});

describe("expandHome", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("returns the path unchanged when it does not start with ~/", () =>
    Effect.gen(function* () {
      const result = yield* expandHome("/foo/bar").pipe(Effect.provide(NodePathLayer));
      expect(result).toBe("/foo/bar");
    }),
  );

  it.effect("expands ~/ to the home dir joined with the suffix", () => {
    vi.stubEnv("HOME", "/home/testuser");
    return Effect.gen(function* () {
      const result = yield* expandHome("~/projects").pipe(Effect.provide(NodePathLayer));
      expect(result).toBe("/home/testuser/projects");
    });
  });

  it.effect("handles deep paths after ~/", () => {
    vi.stubEnv("HOME", "/Users/me");
    return Effect.gen(function* () {
      const result = yield* expandHome("~/a/b/c/d").pipe(Effect.provide(NodePathLayer));
      expect(result).toBe("/Users/me/a/b/c/d");
    });
  });

  // Remaining tests unchanged (they don't mutate HOME):
  it.effect("returns the path unchanged when it is exactly ~ (no slash)", () =>
    Effect.gen(function* () {
      const result = yield* expandHome("~").pipe(Effect.provide(NodePathLayer));
      expect(result).toBe("~");
    }),
  );

  it.effect("leaves paths that start with ~something (no slash) unchanged", () =>
    Effect.gen(function* () {
      const result = yield* expandHome("~other/path").pipe(Effect.provide(NodePathLayer));
      expect(result).toBe("~other/path");
    }),
  );
});
```

**Changes:**

- Replace `afterEach` manual restore with `vi.unstubAllEnvs()`
- Replace `process.env.HOME = "..."` with `vi.stubEnv("HOME", "...")`
- Remove `ORIGINAL_HOME`/`ORIGINAL_USERPROFILE` captures
- For `expandHome` tests that mutate env before returning Effect, wrap in `vi.stubEnv()` call before `return Effect.gen(...)`
- Add `import { vi } from "vitest"`

**Validation:** All `resolveOsHomeDir` and `expandHome` tests should pass.

**Risk:** LOW. `vi.stubEnv` is standard Vitest API.

---

### Phase 2: Mock FS (CI Portability)

#### Step 2.1: Replace `NodeFileSystemLayer` with mock FS in all loader tests

**File:** `tests/services/loader.test.ts`

**Changes needed in Tests 1, 2, 3, 4, 5, 7, 8:**

For EVERY `it.effect` block in `loader.test.ts`, change:

```
import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
```

to:

```
import { createMockFsLayer } from "@/tests/helpers";
```

And in each `.pipe()` chain, replace:

```
Effect.provide(NodeFileSystemLayer),
```

with:

```
Effect.provide(createMockFsLayer()),
```

**Before (Test 1 — representative of all 7 it.effect blocks):**

```typescript
import { describe, it, expect } from "@effect/vitest";
import { Effect } from "effect";
import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { SoulSpecLoader, filterByLevel } from "@/src/loader";
import type { SoulManifest } from "@/src/types";

it.effect("getSoul auto-loads when soul not in cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(soul.name).toBeDefined();
    const cached = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(cached.name).toBeDefined();
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

**After (Test 1):**

```typescript
import { describe, it, expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { SoulSpecLoader, filterByLevel } from "@/src/loader";
import { createMockFsLayer, MOCK_SOUL_MANIFEST } from "@/tests/helpers";
import type { SoulManifest } from "@/src/types";

it.effect("getSoul auto-loads when soul not in cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const soul = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(soul.name).toBeDefined();
    const cached = yield* loader.getSoul("bodhisattva-coder", 1);
    expect(cached.name).toBeDefined();
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(createMockFsLayer()),
    Effect.provide(NodePathLayer),
  ),
);
```

Apply the same pattern to Tests 2, 3, 4, 5, 7, 8:

- Remove `import { layer as NodeFileSystemLayer }` (2 lines at top)
- Add `import { Layer } from "effect"`
- Add `import { createMockFsLayer, MOCK_SOUL_MANIFEST } from "@/tests/helpers"`
- Replace `SoulSpecLoader.Default` with `Layer.fresh(SoulSpecLoader.Default)`
- Replace `NodeFileSystemLayer` with `createMockFsLayer()`

**Test 5 (`loadAllSouls`) has a special case** — it needs `loadAllSouls` to return manifests. The mock FS must support the 4 search paths in `loader.ts:9-14`. The `createMockFsLayer()` helper already covers this via its path matching. Test 5 should pass because the mock FS will correctly find "bodhisattva-coder" in the first search path.

**Validation:**

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
# Verify with real souls masked:
HOME=/nonexistent node node_modules/vitest/vitest.mjs run tests/services/loader.test.ts
```

All tests should pass without any real souls on disk.

**Risk:** MEDIUM. The mock FS must exactly match the paths that `resolveSoulPath` and `getAllSoulsInternal` search. If the path resolution logic changes or a path is missed, tests may fail. Mitigation: the `MOCK_PATHS` Set in `helpers.ts` should be kept in sync with `SOUL_SEARCH_PATHS` in `loader.ts`.

---

### Phase 3: Isolation (Cache Freshness)

_Note: `Layer.fresh` was already applied in Phase 2 Step 2.1. No additional changes needed for this phase._

**Verification:** Test 3 (`listSouls returns [] on empty cache`) should now pass regardless of test ordering because each test gets a fresh `Ref<Map>`.

**Command:**

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
# Run tests individually to verify ordering independence:
node node_modules/vitest/vitest.mjs run tests/services/loader.test.ts --reporter=verbose
# Expected: Tests 1-8 all pass, order doesn't matter
```

---

### Phase 4: Error Path Coverage

All tests below go into `tests/services/loader.test.ts`, using the mock FS from `createMockFsLayer()`.

#### Step 4.1: Add `ManifestParseError` test

Insert after Test 7:

```typescript
it.effect("loadSoul produces SoulLoadError on malformed JSON", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* Effect.flip(loader.loadSoul("corrupt-soul", 1));
    expect(result._tag).toBe("SoulLoadError");
    expect(result.message).toContain("parse");
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(
      createMockFsLayer({}, ["/Users/test/.pi/agent/souls/corrupt-soul"]),
      // Override readFileString to return invalid JSON
      FileSystem.layerNoop({
        readFileString: (path: string) => {
          if (path.includes("corrupt-soul/soul.json")) {
            return Effect.succeed("invalid json{{{");
          }
          return Effect.fail(new Error("ENOENT"));
        },
        exists: (path: string) => Effect.succeed(path.includes("corrupt-soul")),
      }),
    ),
    Effect.provide(NodePathLayer),
  ),
);
```

**Note:** This test requires creating the mock FS layer with a corrupt-soul entry that returns invalid JSON. The `FileSystem.layerNoop` override in the second `.provide()` call takes precedence for the `readFileString` method while `exists` comes from `createMockFsLayer`. If `Layer.provide` doesn't merge in the expected way, instead create a single combined layer with `Layer.merge`.

**Simpler alternative** — combine both overrides into one call:

```typescript
const corruptFsLayer = FileSystem.layerNoop({
  exists: (path: string) => Effect.succeed(path.includes("corrupt-soul")),
  readFileString: (path: string) => {
    if (path.includes("corrupt-soul/soul.json")) {
      return Effect.succeed("invalid json{{{");
    }
    return Effect.fail(new Error("ENOENT"));
  },
  readDirectory: (path: string) => Effect.succeed(["corrupt-soul"]),
});
```

#### Step 4.2: Add `NoSoulsFoundError` test (via internal code path)

`NoSoulsFoundError` is remapped to `SoulLoadError` by the public API. To test the original error, we need to trigger the `getAllSoulsInternal` path with an empty directory:

```typescript
it.effect("getAllSoulsInternal fails with NoSoulsFoundError on empty directory", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* Effect.flip(loader.loadAllSouls(1));
    expect(result._tag).toBe("SoulLoadError");
    // The public API remaps NoSoulsFoundError → SoulLoadError
    // Check the message indicates no souls found
    expect(result.message).toContain("No souls found");
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(
      FileSystem.layerNoop({
        exists: (path: string) => Effect.succeed(path === "/Users/test/.pi/agent/souls"),
        readDirectory: (path: string) => Effect.succeed([]), // empty!
      }),
    ),
    Effect.provide(NodePathLayer),
  ),
);
```

#### Step 4.3: Add `FileSystemError` test

```typescript
it.effect("loadSoul surfaces FileSystemError as SoulLoadError", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* Effect.flip(loader.loadSoul("unreadable-soul", 1));
    expect(result._tag).toBe("SoulLoadError");
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(
      FileSystem.layerNoop({
        exists: (path: string) => Effect.succeed(path.includes("unreadable-soul")),
        readFileString: (path: string) => Effect.fail(new Error("EACCES: permission denied")),
        readDirectory: (path: string) => Effect.succeed(["unreadable-soul"]),
      }),
    ),
    Effect.provide(NodePathLayer),
  ),
);
```

#### Step 4.4: Add `filterByLevel` level 2 test

Insert after Test 6 (`filterByLevel at level 1`):

```typescript
it("filterByLevel at level 2 keeps soul_content but removes agents_content", () => {
  const manifest: SoulManifest = {
    name: "test",
    display_name: "Test",
    version: "1.0",
    spec_version: "0.5",
    description: "",
    author: { name: "T" },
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
    soul_content: "soul content",
    identity_content: "identity content",
    agents_content: "agents content",
    style_content: "style content",
  };
  const filtered = filterByLevel(manifest, 2);
  expect(filtered.soul_content).toBe("soul content");
  expect(filtered.identity_content).toBe("identity content");
  expect(filtered.agents_content).toBeUndefined();
  expect(filtered.style_content).toBeUndefined();
});
```

#### Step 4.5: Add fuzzy name resolution test (optional - P3)

```typescript
it.effect("loadSoul resolves via fuzzy match on partial name", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    // "coder" should fuzzy-match "bodhisattva-coder"
    const soul = yield* loader.loadSoul("coder", 1);
    expect(soul.name).toBe("bodhisattva-coder");
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(createMockFsLayer()),
    Effect.provide(NodePathLayer),
  ),
);
```

**Note:** This test requires the mock FS to have at least one soul for `getAllSoulsInternal` to return (for the fuzzy match step in `resolveSoulPath`). The `createMockFsLayer()` helper returns `["bodhisattva-coder"]` from `readDirectory`, so this should work.

---

## 5. Validation

### Primary validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent

# All tests must pass with real filesystem
node node_modules/vitest/vitest.mjs run

# All tests must pass WITHOUT real souls (CI environment)
HOME=/nonexistent node node_modules/vitest/vitest.mjs run

# TypeScript must have no errors
npx tsc --noEmit
```

### Expected results

| Test                             | Expected                                               |
| -------------------------------- | ------------------------------------------------------ |
| Test 1: getSoul auto-loads       | Pass — mock FS has "bodhisattva-coder"                 |
| Test 2: cache upgrade            | Pass — fresh `Ref<Map>` per test                       |
| Test 3: listSouls empty          | **Pass** — independent of ordering now                 |
| Test 4: loadSoul level 1         | Pass — mock FS returns manifest without content fields |
| Test 5: loadAllSouls array       | Pass — mock FS returns "bodhisattva-coder"             |
| Test 6: filterByLevel            | Pass — pure sync test                                  |
| Test 7: SoulLoadError on missing | Pass — `Effect.flip` pattern                           |
| Test 8: cache key normalization  | Pass — fresh cache per test                            |
| New: ManifestParseError          | Pass — invalid JSON triggers SoulLoadError             |
| New: NoSoulsFoundError           | Pass — empty directory triggers SoulLoadError          |
| New: FileSystemError             | Pass — read error triggers SoulLoadError               |
| New: filterByLevel level 2       | Pass — content fields preserved, level-3 stripped      |

### Full diagnostic verification (optional)

Run with verbose output to confirm no ordering dependencies:

```bash
node node_modules/vitest/vitest.mjs run tests/services/loader.test.ts --reporter=verbose
```

## 6. Risks and Mitigations

| #   | Risk                                                                        | Likelihood                                                     | Impact                                                        | Mitigation                                                                                    |
| --- | --------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | `Layer.fresh(SoulSpecLoader.Default)` doesn't create fresh `Ref<Map>`       | **Low** (documented behavior, but unverified in this codebase) | **High** — Phase 3 fails silently                             | Phase 0.3 verification test catches this immediately. Fallback: `Ref.make` manually per test. |
| 2   | `FileSystem.layerNoop` missing a required method                            | **Low** (confirmed present in v0.96.1)                         | **Medium** — tests fail to compile                            | Phase 0.2 verification; if method is missing, use `makeNoop` instead.                         |
| 3   | Mock FS path set doesn't match `resolveSoulPath` iteration order            | **Medium** (paths in helpers.ts must match `loader.ts:9-14`)   | **Medium** — tests pass but test different search order       | Keep `MOCK_PATHS` in sync with `loader.ts::SOUL_SEARCH_PATHS`.                                |
| 4   | Vite+ ignores `test: {}` in `vite.config.ts`                                | **Low-Medium** (untested)                                      | **Low** — empty config is a no-op                             | Future config additions may need a separate `vitest.config.ts`.                               |
| 5   | `vi.stubEnv` not available in Vite+ vitest fork                             | **Very Low** (standard Vitest API)                             | **Medium** — env isolation fails                              | Fallback: manual save/restore with extracted helper function.                                 |
| 6   | Error path tests mask production bug due to mock FS being too permissive    | **Low** (exact path matching in helpers.ts)                    | **Low** — error paths test error handling, not FS correctness | Integration tests with real FS (optional) would catch drift.                                  |
| 7   | Developer conflates test changes with production changes and touches `src/` | **Low** (scope is explicit)                                    | **Medium** — could break production code                      | **Out-of-scope declaration in §2** is explicit. All changes are test-side only.               |

## 7. Dependencies/Prerequisites

| Dependency              | Version             | Confirmed? | Notes                                                  |
| ----------------------- | ------------------- | ---------- | ------------------------------------------------------ |
| `effect`                | ^3.21.2             | ✅         | Provides `Layer.fresh`, `Effect.flip`, `Effect.option` |
| `@effect/platform`      | ^0.96.0             | ✅         | Provides `FileSystem.layerNoop`                        |
| `@effect/platform-node` | ^0.96.0             | ✅         | Provides `NodePath.layer`                              |
| `@effect/vitest`        | ^0.29.0             | ✅         | Provides `it.effect`, test runtime                     |
| `vitest`                | latest (Vite+ fork) | ✅         | No custom config needed beyond `vite.config.ts`        |
| `typescript`            | ~6.0.2              | ✅         | Type checking                                          |
| `vite-plus`             | latest              | ✅         | Build toolchain                                        |

**No new dependencies need to be installed.** All APIs used (`Layer.fresh`, `FileSystem.layerNoop`, `vi.stubEnv`) are available in the current dependency versions.
