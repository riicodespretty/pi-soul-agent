# TP-003: Validation Strategy, Edge Cases & Test Plan

**Generated:** 2026-05-15
**Source:** Complete codebase read at `/Users/pc/Developer/projects/pi-soul-agent`
**State:** TP-001-002 migration complete with 1 critical + 8 significant known regressions

---

## Table of Contents

1. [Known Regressions (from TP-001-002 reviews)](#1-known-regressions)
2. [Unit Test Priorities](#2-unit-test-priorities)
3. [Integration Test Pattern](#3-integration-test-pattern)
4. [Mock FileSystem](#4-mock-filesystem)
5. [Runtime Smoke Test](#5-runtime-smoke-test)
6. [Edge Cases (exhaustive table)](#6-edge-cases-exhaustive-table)
7. [Validation Commands](#7-validation-commands)
8. [Risk Escalation: Fix vs Defer](#8-risk-escalation)
9. [Fixture Data](#9-fixture-data)

---

## 1. Known Regressions (from TP-001-002 reviews)

These must be **fixed before TP-003 testing can pass** — they are active regressions, not new test cases.

### 🔴 CRITICAL (blocking)

| #   | File:Line         | Issue                                                                                                                    | Fix                                                                                   |
| --- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| R1  | `events.ts:94-95` | `before_agent_start` replaces system prompt entirely instead of appending to `event.systemPrompt`                        | Change to `event.systemPrompt + "\n\n---\n" + soulPrompt` per reference `soul.ts:961` |
| R2  | `events.ts:88`    | Dynamic import `Effect.sync(() => import("./system-prompt"))` is broken — accesses `buildSystemPrompt` on Promise object | Use static `import { buildSystemPrompt } from "./system-prompt"` at top of file       |

### 🔴 SIGNIFICANT (must fix for TP-003)

| #   | File:Line                     | Issue                                                                                     | Fix                                                                              |
| --- | ----------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| R3  | `commands.ts:27-34`           | `/souls` command uses `console.log()` instead of `ctx.ui.notify()`                        | Replace with `ctx.ui.notify(message, "info")` per `soul.ts:975`                  |
| R4  | `commands.ts:138,163,183-184` | `/soul` command uses `console.log()`/`console.error()` instead of `ctx.ui.notify()`       | Replace all with `ctx.ui.notify()` per reference                                 |
| R5  | `commands.ts:182-184`         | `/soul` command has **zero error suggestion handling**                                    | Add "Did you mean?" / soul listing suggestions per `soul.ts:1095-1122`           |
| R6  | `events.ts:35`                | `session_start` uses `console.debug()` instead of `ctx.ui.notify()`                       | Replace with `ctx.ui.notify()` with `hasUI` guard per `soul.ts:918-919`          |
| R7  | `events.ts:51-56`             | `resources_discover` promptPaths order reversed (global-first vs project-local-first)     | Reorder to: `.pi/souls`, `./souls`, `~/.pi/agent/souls`, `~/.openclaw/clawsouls` |
| R8  | `tools.ts:237`                | `soul_info` returns `details: { soul: soul.name }` (string) instead of full manifest      | Change to `details: { soul }` per `soul.ts:868`                                  |
| R9  | `loader.ts:28-34`             | `resolveSoulPath` doesn't try absolute/relative paths directly before searching soul dirs | Add direct path check (as directory or `soul.json`) per `soul.ts:256-259`        |

### 🟡 MODERATE

| #   | File:Line        | Issue                                                                         | Fix                                                                                       |
| --- | ---------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| R10 | `loader.ts`      | No JSON field mapping (camelCase→snake_case) for manifest fields              | Add field aliasing per `soul.ts:342-482`                                                  |
| R11 | `events.ts`      | `session_start` not filtered to `"startup"`/`"new"` reasons                   | Add `if (event.reason !== "startup" && event.reason !== "new") return;` per `soul.ts:905` |
| R12 | `events.ts`      | `session_start` silent when no active soul but souls available                | Add notification per `soul.ts:932-941`                                                    |
| R13 | `commands.ts:64` | `--level=N` syntax not supported (only `--level N`)                           | Add alternate regex per `soul.ts:1027`                                                    |
| R14 | `commands.ts:69` | No level clamping in `parseSoulCommandArgs` (already clamped in loader.ts:86) | Add `Math.max(1, Math.min(3, level))` to `parseSoulCommandArgs`                           |

### 🟢 TYPE-LEVEL (tsc --noEmit blockers)

| #   | File:Line                                         | Issue                                                                         | Fix                                                                            |
| --- | ------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| T1  | `loader.ts:2`, `persistence.ts:2`, `soul-fs.ts:1` | TS2488: `import { FileSystem } from "@effect/platform"` is namespace, not Tag | Change to `import { FileSystem } from "@effect/platform/FileSystem"`           |
| T2  | `commands.ts:8`, `events.ts:8`, `tools.ts:8`      | TS2314: `ManagedRuntime<any>` needs 2 type args                               | Change to `ManagedRuntime<any, any>` or infer from runtime                     |
| T3  | Multiple files                                    | TS2322 cascade from T1                                                        | Auto-resolves when T1 fixed                                                    |
| T4  | `events.ts:2`                                     | TS2305: `ResourcesDiscoverResult` not exported from package                   | Define inline type as already done (present in current code)                   |
| T5  | `commands.ts`, `events.ts`, `tools.ts`            | 14x `restrict-template-expressions` (`error` is `unknown`)                    | Wrap `${error}` → `${String(error)}` (already partially fixed in current code) |
| T6  | `commands.ts:99-100`                              | TS7006: implicit `any` in filter/map                                          | Add `: string` annotations                                                     |
| T7  | `persistence.ts:54-57`                            | `try-catch` inside `Effect.gen`                                               | Refactor to `Effect.try`                                                       |

---

## 2. Unit Test Priorities

### Priority 1: `buildSystemPrompt` — `src/system-prompt.ts`

**Why first:** Pure function, zero dependencies, no Effect/IO. Fastest to test and validate.
**Lines:** 15-98
**Signature:** `(manifest: SoulManifest, level?: number, includeIdentity?: boolean) => string`

Test cases:

```typescript
// Minimal manifest (virtual-only — no environment section)
const MIN_MANIFEST: SoulManifest = {
  spec_version: "0.5",
  name: "test",
  display_name: "Test Soul",
  version: "1.0.0",
  description: "A test persona",
  author: { name: "tester" },
  license: "MIT",
  tags: ["test"],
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
```

| Test                               | Input                                                                         | Expected                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Level 1 only                       | `buildSystemPrompt(MIN_MANIFEST, 1)`                                          | Contains `# Test Soul`, description, no Persona section                         |
| Level 2 with soul_content          | `buildSystemPrompt({...MIN_MANIFEST, soul_content: "I am..."}, 2)`            | Contains `## Persona\n\nI am...`                                                |
| Level 2 with includeIdentity=false | `buildSystemPrompt({...MIN_MANIFEST, identity_content: "Name: X"}, 2, false)` | No Identity section                                                             |
| Level 3 with all content           | Full manifest with all fields                                                 | Persona, Identity, Style, Agent, Heartbeat, User Template, Calibration sections |
| Embodied agent                     | environment="embodied", has hardware/safety                                   | Adds `Environment`, hardware capabilities, safety contact policy                |
| Disclosure summary                 | manifest with `disclosure.summary`                                            | Summary text appended after description                                         |
| No optional files                  | Level 3 with no soul_content/agents/etc                                       | No empty sections                                                               |

### Priority 2: `expandHome` — `src/services/soul-fs.ts`

**Why second:** Sync boundary function, no Effect dependencies, pure string transformation.
**Lines:** 10-15
**Signature:** `(p: string) => string`

| Test           | Input                | Expected                                          |
| -------------- | -------------------- | ------------------------------------------------- |
| Tilde alone    | `"~"`                | `process.env.HOME`                                |
| Tilde path     | `"~/.pi/agent"`      | `/home/user/.pi/agent` (or actual HOME)           |
| Absolute path  | `"/usr/local/share"` | `"/usr/local/share"` (unchanged)                  |
| Relative path  | `"./souls"`          | `"./souls"` (unchanged)                           |
| No tilde       | `"/home/other/file"` | `"/home/other/file"` (unchanged)                  |
| Embedded tilde | `"/tmp/~user"`       | `"/tmp/~user"` (unchanged, ~user is not expanded) |
| Empty string   | `""`                 | `""`                                              |

### Priority 3: Error Classes — `src/types.ts`

**Lines:** 163-178

| Test                                                                                  | Expected                        |
| ------------------------------------------------------------------------------------- | ------------------------------- |
| `new SoulNotFoundError({ soulPath: "x" })` is `Data.TaggedError("SoulNotFoundError")` | `_tag === "SoulNotFoundError"`  |
| `new ManifestParseError({ path: "x", cause: new Error("bad json") })`                 | has `.cause` of the parse error |
| `new FileSystemError({ path: "x", cause: new Error("permission") })`                  | has `.cause`                    |
| `SoulLoadError` is union of all three                                                 | Type-level test                 |

### Priority 4: Level Clamping — `src/loader.ts` and `src/commands.ts`

**Lines:** loader.ts:86, commands.ts:86

The CLI parser (`parseSoulCommandArgs`) does NOT clamp (commands.ts:86 raw assignment). The loader method signature accepts any `number` but the cache key uses it directly.

| Test                                 | Input          | Expected                                     |
| ------------------------------------ | -------------- | -------------------------------------------- |
| level = 10 in `parseSoulCommandArgs` | `"--level 10"` | Should clamp to 3 (but current code doesn't) |
| level = 0 in `parseSoulCommandArgs`  | `"--level 0"`  | Should clamp to 1 (but current code doesn't) |
| level = -5 in `parseSoulCommandArgs` | `"--level -5"` | Should clamp to 1 (but current code doesn't) |

---

## 3. Integration Test Pattern

### Architecture

The project uses `Effect.Service` which auto-generates a `Default` layer requiring `FileSystem`. The test pattern is:

```typescript
import { Effect, Layer } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import { SoulSpecLoader } from "./src/loader";
import { ActiveSoulPersistence } from "./src/persistence";

// Use the built-in FileSystem.layerNoop for testing
// This creates a minimal mock that doesn't crash on unused methods
const testFs = FileSystem.makeNoop({
  exists: (path: string) => Effect.succeed(true),
  readDirectory: (path: string) => Effect.succeed(["test-soul"]),
  readFileString: (path: string) => {
    if (path.endsWith("soul.json")) {
      return Effect.succeed(JSON.stringify(MOCK_SOUL_MANIFEST));
    }
    if (path.endsWith("SOUL.md")) return Effect.succeed("# I am a test soul\n\nI help test.");
    if (path.endsWith("IDENTITY.md")) return Effect.succeed("Name: TestBot\nRole: tester");
    return Effect.fail(new Error("ENOENT"));
  },
  writeFileString: (_path: string, _data: string) => Effect.void,
  makeDirectory: (_path: string, _options?: any) => Effect.void,
  remove: (_path: string, _options?: any) => Effect.void,
});

// Provide the mock to the loader
const testLayer = Layer.provide(SoulSpecLoader.Default, Layer.succeed(FileSystem, testFs));

// Test effect
const loadTestSoul = Effect.gen(function* () {
  const loader = yield* SoulSpecLoader;
  return yield* loader.load("test-soul", 2);
});

const result = await Effect.runPromise(Effect.provide(loadTestSoul, testLayer));
```

### Integration test scenarios

| Test                                       | Description                                                        |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `SoulSpecLoader.load("test-soul", 2)`      | Happy path: loads manifest + level 2 content                       |
| `SoulSpecLoader.getActiveSouls()`          | Returns non-empty list when dirs have soul.json                    |
| `ActiveSoulPersistence.save("mytest", 2)`  | Writes active-soul.json with correct fields                        |
| `ActiveSoulPersistence.load()`             | Returns `Option.some` with saved data                              |
| `ActiveSoulPersistence.clear()`            | Removes file (no-op in mock)                                       |
| Persistence → load → save → load roundtrip | `save("x", 2)` then `load()` returns `Some({soul: "x", level: 2})` |

---

## 4. Mock FileSystem

### Using `FileSystem.makeNoop` (RECOMMENDED)

`@effect/platform/FileSystem` exports `makeNoop` at line 358 of the `.d.ts`:

```typescript
export declare const makeNoop: (fileSystem: Partial<FileSystem>) => FileSystem;
```

This is the **simplest** approach: provide only the methods your test needs. Unused methods return sensible defaults (no-op).

### Minimum mock methods required

| Method            | SoulSpecLoader | ActiveSoulPersistence | Used in                                                       |
| ----------------- | -------------- | --------------------- | ------------------------------------------------------------- |
| `exists`          | ✅             | ✅                    | Loader: `resolveSoulPath`, `getAllSouls`; Persistence: `load` |
| `readFileString`  | ✅             | ✅                    | Loader: `readJsonFile`, `readTextFile`; Persistence: `load`   |
| `readDirectory`   | ✅             | ❌                    | Loader: `getAllSouls`                                         |
| `writeFileString` | ❌             | ✅                    | Persistence: `save`                                           |
| `makeDirectory`   | ❌             | ✅                    | Persistence: `save` (mkdir parent dir)                        |
| `remove`          | ❌             | ✅                    | Persistence: `clear`                                          |

### Mock implementation (complete)

```typescript
import { Effect } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";

// Map of path→content for in-memory file system
type MemoryFs = Map<string, string>;

function createTestFs(files: MemoryFs, dirs: string[]): FileSystem.FileSystem {
  return FileSystem.makeNoop({
    exists: (path: string) => Effect.succeed(files.has(path) || dirs.includes(path)),
    readFileString: (path: string) => {
      const content = files.get(path);
      if (content !== undefined) return Effect.succeed(content);
      return Effect.fail(new Error(`ENOENT: ${path}`));
    },
    readDirectory: (path: string) => {
      if (dirs.includes(path)) {
        // Return directory names that have children in our file map
        const entries = new Set<string>();
        for (const filePath of files.keys()) {
          if (filePath.startsWith(path + "/")) {
            const rest = filePath.slice(path.length + 1);
            const dirName = rest.split("/")[0];
            entries.add(dirName);
          }
        }
        return Effect.succeed(Array.from(entries));
      }
      return Effect.fail(new Error(`ENOENT: ${path}`));
    },
    writeFileString: (_path: string, _data: string) => Effect.void,
    makeDirectory: (_path: string, _options?: any) => Effect.void,
    remove: (_path: string, _options?: any) => Effect.void,
  });
}
```

### Path resolution for `expandHome`

Note that `expandHome` is a **sync** function (not Effect). It reads `process.env.HOME` directly. In tests it will use the actual user's home directory. For exact path matching, either:

1. Set `process.env.HOME` before tests and restore after
2. Accept that expanded paths will match expanded paths in the loader

The test FS should accept paths in their **expanded** form (since `expandHome` is called before FileSystem calls).

---

## 6. Edge Cases (Exhaustive Table)

| #    | Edge Case                                                                                             | Where                               | Expected Behavior                                                                | Current Status                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| EC1  | **Empty souls dir** — all 4 search paths exist but contain no `soul.json` files                       | `loader.ts:185-216` (`getAllSouls`) | Returns `[]`                                                                     | ✅ Correct — iterates entries, only includes if `soul.json` exists                          |
| EC2  | **Corrupt soul.json** — invalid JSON                                                                  | `soul-fs.ts:27-33` (`readJsonFile`) | Returns `ManifestParseError` with cause                                          | ✅ Correct — `Effect.try` catches, returns `ManifestParseError`                             |
| EC3  | **Missing optional files** — `soul.json` says `files.identity = "IDENTITY.md"` but file doesn't exist | `loader.ts:109-113`                 | `identity_content = undefined`, no crash                                         | ✅ Correct — `Effect.catchAll(() => Effect.succeed(undefined))`                             |
| EC4  | **Duplicate soul names** across search paths                                                          | `loader.ts:202-204` (`getAllSouls`) | First occurrence wins, deduplicated via `Set`                                    | ✅ Correct                                                                                  |
| EC5  | **Permission error on dir** — can't read a search path                                                | `loader.ts:199`                     | Skipped via `Effect.catchAll(() => Effect.succeed([]))`                          | ✅ Correct                                                                                  |
| EC6  | **Cache key mismatch** — load at level 1, then load at level 3                                        | `loader.ts:73`                      | Cache key is `${soulPath}:${level}`, so level 1 and 3 are separate cache entries | ✅ Correct — different keys, no collision                                                   |
| EC7  | **--level=10** (unclamped)                                                                            | `commands.ts:86`                    | Should clamp to 3                                                                | ❌ **BUG** — no clamping in `parseSoulCommandArgs`                                          |
| EC8  | **Tilde in path** — `~/.pi/agent/souls`                                                               | `soul-fs.ts:10-15` (`expandHome`)   | Expands to `/home/user/.pi/agent/souls`                                          | ✅ Correct                                                                                  |
| EC9  | **Concurrent access** — multiple `load()` calls simultaneously                                        | `loader.ts:18` (`Ref.make<Map>()`)  | `Ref.modify` is atomic in Effect                                                 | ✅ Correct — Effect's `Ref` is atomic                                                       |
| EC10 | **Soul name with special chars** — like `"my.soul"` or `"test_soul"`                                  | `loader.ts:50-52`                   | Regex match works, directory lookup handles dots/underscores                     | ⚠️ Untested but should work                                                                 |
| EC11 | **SoulNotFoundError in tool** — tool execute catches and provides suggestions                         | `tools.ts:60-105`                   | Returns "Did you mean?" with up to 5 matches                                     | ✅ Present — but missing "showing first 5 of N" suffix (minor)                              |
| EC12 | **SoulNotFoundError in command** — `/soul` with invalid name                                          | `commands.ts:214-245`               | Should return "Did you mean?"                                                    | ❌ **REGRESSION R5** — no suggestion handling in commands                                   |
| EC13 | **Active-soul.json missing** — persistence.load when file doesn't exist                               | `persistence.ts:49-51`              | Returns `Option.none()`                                                          | ✅ Correct                                                                                  |
| EC14 | **Active-soul.json corrupt** — invalid JSON                                                           | `persistence.ts:54-62`              | Returns `Option.none()` + validation check                                       | ✅ Correct and better than reference                                                        |
| EC15 | **Corrupt active-soul.json valid JSON but wrong shape** — missing `soul` field                        | `persistence.ts:58-62`              | Type guard checks `soul` is string, `level` is number ✅ / falls through ✅      | ✅ Correct                                                                                  |
| EC16 | **Empty soul name** — `load("", 2)`                                                                   | `loader.ts:24-61`                   | Should return `SoulNotFoundError`                                                | ⚠️ Untested — regex `new RegExp("", "i")` matches everything, but `exists("")` likely fails |
| EC17 | **Nested /soul path** — absolute path to a soul dir                                                   | `loader.ts:27-37`                   | Tries as path first, then searches                                               | ✅ Present in current code                                                                  |
| EC18 | **Typo in /soul command** — `/soul develoepr`                                                         | `commands.ts:214-245`               | Should show "Did you mean developer?"                                            | ❌ **REGRESSION R5**                                                                        |
| EC19 | **Session preload on reconnect** — `session_start` with `reason: "reconnect"`                         | `events.ts:23`                      | Should skip (reference only preloads on `"startup"`/`"new"`)                     | ❌ **REGRESSION R11**                                                                       |
| EC20 | **before_agent_start without active soul** — no persisted soul                                        | `events.ts:108`                     | Should return undefined (no-op)                                                  | ✅ Correct — `Option.isNone` guard                                                          |
| EC21 | **Multiple resources_discover calls** — handler side-effect-free                                      | `events.ts:74-92`                   | Pure synchronous return, no mutation                                             | ✅ Correct                                                                                  |
| EC22 | **Non-directory entry in souls dir** — file called `soul.json` at top level                           | `loader.ts:201-202`                 | `readDirectory` returns all entries; each checked for `soul.json` subpath        | ⚠️ Only checks `soul.json` inside subdir, not entry itself                                  |
| EC23 | **Home dir env fallback** — `process.env.HOME` unset                                                  | `soul-fs.ts:11`                     | Falls back to `USERPROFILE`, then `/home/user`                                   | ✅ Correct                                                                                  |
| EC24 | **Avatar file missing** — `files.avatar` set but file doesn't exist                                   | `loader.ts:167-173`                 | `avatar_path` stays `undefined`                                                  | ✅ Correct — checks `fs.exists` first                                                       |
| EC25 | **VRAM double-load** — load same soul+level twice                                                     | `loader.ts:72-77`                   | Second call returns cached value                                                 | ✅ Correct                                                                                  |

---

## 7. Validation Commands

### TypeScript compilation

```bash
# Strict type check (must pass 0 errors)
npx tsc --noEmit --strict

# Using vp check (runs tsc + linter)
vp check
```

### Running tests

```bash
# Run all tests
vp test

# Run specific test file (vitest syntax)
vp test -- src/system-prompt.test.ts

# Watch mode for dev
vp test -- --watch
```

### Runtime smoke tests (bun/node)

```bash
# Smoke test: verify the extension module imports without crashing
# Needs a stub for pi-coding-agent ExtensionAPI
bun -e "
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
const mockPi = { registerTool: () => {}, registerCommand: () => {}, on: () => {}, sendMessage: () => {} } as unknown as ExtensionAPI;
const ext = await import('./.pi/extensions/soul.ts');
ext.default(mockPi);
console.log('Extension loaded OK');
"
```

### Fixture creation

```bash
# Create test fixture: minimal valid soul.json
mkdir -p /tmp/test-fixtures/valid-soul
cat > /tmp/test-fixtures/valid-soul/soul.json << 'EOF'
{
  "specVersion": "0.5",
  "name": "test-soul",
  "displayName": "Test Soul",
  "version": "1.0.0",
  "description": "A test soul for validation",
  "author": { "name": "tester" },
  "license": "MIT",
  "tags": ["test"],
  "category": "testing",
  "compatibility": { "models": [], "frameworks": [] },
  "allowed_tools": [],
  "recommended_skills": [],
  "files": { "soul": "SOUL.md" },
  "deprecated": false,
  "environment": "virtual",
  "interaction_mode": "text",
  "sensors": [],
  "actuators": []
}
EOF
echo "I am a test soul" > /tmp/test-fixtures/valid-soul/SOUL.md

# Create corrupt fixture
mkdir -p /tmp/test-fixtures/corrupt-soul
echo "not valid json" > /tmp/test-fixtures/corrupt-soul/soul.json
```

---

## 8. Risk Escalation

### Must fix in TP-003 (blockers for test pass)

| Risk                                    | Reason                                  | Priority    |
| --------------------------------------- | --------------------------------------- | ----------- |
| **R1** — System prompt replacement      | Agent loses ALL base instructions       | 🔴 Must fix |
| **R2** — Broken dynamic import          | `before_agent_start` crashes at runtime | 🔴 Must fix |
| **T1** — FileSystem import path         | 70% of type errors cascade from this    | 🔴 Must fix |
| **T2** — ManagedRuntime type args       | 3 files with compile errors             | 🔴 Must fix |
| **R3-R5** — UI notification in commands | User sees no output from /souls, /soul  | 🔴 Must fix |
| **R6** — session_start notification     | User sees no auto-load feedback         | 🔴 Must fix |

### Strongly recommended in TP-003

| Risk                                   | Reason                                 | Priority    |
| -------------------------------------- | -------------------------------------- | ----------- |
| **R7** — resources_discover path order | May affect prompt discovery priority   | 🟡 Strongly |
| **R8** — soul_info details regression  | Tool consumers may break               | 🟡 Strongly |
| **R9** — Absolute path resolution      | Tool description says "path" supported | 🟡 Strongly |
| **R13-R14** — --level=N + clamping     | Feature parity gap                     | 🟡 Strongly |

### Defer to TP-004

| Risk                                    | Reason                                   | Priority |
| --------------------------------------- | ---------------------------------------- | -------- |
| **R10** — camelCase→snake_case mapping  | Edge case; most specs use one convention | 🟢 Defer |
| **R11** — session_start all events      | Non-breaking, just extra preloads        | 🟢 Defer |
| **R12** — souls-available notification  | Nice-to-have, no user impact             | 🟢 Defer |
| **R15** — "showing first 5 of N" suffix | Cosmetic, minor                          | 🟢 Defer |

---

## 9. Fixture Data

### Minimal valid soul.json (for tests)

```json
{
  "spec_version": "0.5",
  "name": "test-soul",
  "display_name": "Test Soul",
  "version": "1.0.0",
  "description": "A test soul for validation testing",
  "author": { "name": "Test Author" },
  "license": "MIT",
  "tags": ["test"],
  "category": "testing",
  "compatibility": { "models": [], "frameworks": [] },
  "allowed_tools": [],
  "recommended_skills": [],
  "files": { "soul": "SOUL.md", "identity": "IDENTITY.md" },
  "deprecated": false,
  "environment": "virtual",
  "interaction_mode": "text",
  "sensors": [],
  "actuators": []
}
```

### Minimal SoulManifest TypeScript object (for unit tests)

```typescript
const MINIMAL_MANIFEST: SoulManifest = {
  spec_version: "0.5",
  name: "test-soul",
  display_name: "Test Soul",
  version: "1.0.0",
  description: "A test persona",
  author: { name: "Test Author" },
  license: "MIT",
  tags: ["test"],
  category: "testing",
  compatibility: { models: [], frameworks: [] },
  allowed_tools: [],
  recommended_skills: [],
  files: { soul: "SOUL.md" },
  deprecated: false,
  environment: "virtual",
  interaction_mode: "text",
  sensors: [],
  actuators: [],
  soul_content: undefined,
  identity_content: undefined,
  agents_content: undefined,
  style_content: undefined,
  heartbeat_content: undefined,
  user_template_content: undefined,
  examples_good_content: undefined,
  examples_bad_content: undefined,
  avatar_path: undefined,
};
```

### Debug environment variable

```bash
# Enable debug logging in the extension
export PI_EXTENSIONS_DEBUG=1
```
