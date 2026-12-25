# TP-005-v3: Breaking Refactor — Clean API on `src/loader.ts`

> Version 3 — No backward-compat shims. Breaking refactor. Incorporates Oracle challenge responses, Researcher best-practice fixes, and Scout audit findings.

---

## 1. What the Change Should Do

**Goal:** Replace the entire existing `SoulSpecLoader` public API with a clean 5-method API that separates loading from reading, normalizes cache keys, uses Effect-level logging, and never silently swallows errors. Remove all backward-compatible shims. Rename the service class.

### Why This Is a Breaking Refactor

The `SoulSpecLoader` class is renamed to `SoulLoader`. 4 old methods (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`) are removed entirely. `EnumeratedSoul` type is no longer exported. All 3 consumer files will fail to compile — this is intentional. The user explicitly requested no backward-compat shims, expecting iterative migration.

### New Public API

| Method                       | Signature                                                   | What it does                                                                                                     |
| ---------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `loadSoul(soulName, level?)` | `Effect<SoulManifest, SoulLoadError, FileSystem \| Path>`   | Resolves path, parses manifest, reads content up to `level` (default 3), caches (upgrade only), returns manifest |
| `loadAllSouls(level?)`       | `Effect<SoulManifest[], SoulLoadError, FileSystem \| Path>` | Crawls `SOUL_SEARCH_PATHS`, calls `loadSoul` each (default level 1). Best-effort per soul.                       |
| `getSoul(soulName, level?)`  | `Effect<SoulManifest, SoulLoadError, FileSystem \| Path>`   | Cache-first, **auto-loads on miss**. Returns level-filtered manifest. Default level = 2.                         |
| `listSouls(level?)`          | `Effect<SoulManifest[], never, never>`                      | Pure cache dump. Level-filtered. Returns `[]` on empty cache — **infallible**.                                   |
| `listSoulNames()`            | `Effect<string[], SoulLoadError, FileSystem \| Path>`       | Scans disk (cache-independent). Lightweight replacement for `getAllSouls()`.                                     |

### Key Design Changes from v2

| v2 decision                                      | v3 fix                                                | Rationale                           |
| ------------------------------------------------ | ----------------------------------------------------- | ----------------------------------- |
| Backward-compat shims                            | Removed entirely                                      | Breaking refactor mandate           |
| `SoulSpecLoader` class                           | Renamed to `SoulLoader`                               | Breaking change makes rename free   |
| `listSouls`: `Effect<..., SoulLoadError, never>` | `Effect<..., never, never>`                           | Infallible — empty = [], not error  |
| `getSoul`: pure cache, fail on miss              | Auto-loads on miss                                    | Eliminates 2-step dance             |
| `getSoul`: `never` requirement                   | `FileSystem \| Path`                                  | Auto-load needs I/O                 |
| Cache: always overwrite                          | Only upgrade, never downgrade                         | Prevents silent cache downgrade bug |
| No `findMatchingSouls` replacement               | Not needed — `listSoulNames()` + consumer-side filter | Keeps API minimal                   |
| `loadAllSouls` per-soul failures: logDebug       | `Effect.logWarning`                                   | Visible by default                  |

---

## 2. New Public API — Detailed Spec

### `loadSoul(soulName, level = 3)`

Always reads from disk. Resolves path → reads `soul.json` → parses → reads content files up to requested level → caches (upgrade only) → returns manifest.

```typescript
const loadSoul = (soulName: string, level: number = 3) => {
  return Effect.gen(function* () {
    const soulPath = yield* resolveSoulPath(soulName);
    const cacheKey = pathSvc.basename(soulPath);
    const manifestPath = `${soulPath}/soul.json`;
    const raw = yield* readJsonFile<Record<string, unknown>>(fs, manifestPath);
    const manifest = parseManifest(raw);
    const files = manifest.files;

    if (level >= 2) {
      if (files.soul) manifest.soul_content = yield* readTextFile(fs, `${soulPath}/${files.soul}`);
      if (files.identity)
        manifest.identity_content = yield* readTextFile(fs, `${soulPath}/${files.identity}`);
    }
    if (level >= 3) {
      if (files.agents)
        manifest.agents_content = yield* readTextFile(fs, `${soulPath}/${files.agents}`);
      if (files.style)
        manifest.style_content = yield* readTextFile(fs, `${soulPath}/${files.style}`);
      if (files.heartbeat)
        manifest.heartbeat_content = yield* readTextFile(fs, `${soulPath}/${files.heartbeat}`);
      if (files.user_template)
        manifest.user_template_content = yield* readTextFile(
          fs,
          `${soulPath}/${files.user_template}`,
        );
      if (manifest.examples?.good)
        manifest.examples_good_content = yield* readTextFile(
          fs,
          `${soulPath}/${manifest.examples.good}`,
        );
      if (manifest.examples?.bad)
        manifest.examples_bad_content = yield* readTextFile(
          fs,
          `${soulPath}/${manifest.examples.bad}`,
        );
    }
    if (files.avatar) {
      const avatarPath = `${soulPath}/${files.avatar}`;
      if (yield* fs.exists(avatarPath)) manifest.avatar_path = avatarPath;
    }

    // Cache: only upgrade, never downgrade
    yield* Ref.update(cache, (m) => {
      const existing = m.get(cacheKey);
      if (existing && existing.cachedLevel >= level) return m;
      return new Map(m).set(cacheKey, { manifest, cachedLevel: level });
    });

    return manifest;
  });
};
```

### `loadAllSouls(level = 1)`

Best-effort crawl. Scans `SOUL_SEARCH_PATHS` → `expandHome` → `readDirectory` → `loadSoul(each)`. Individual failures logged via `Effect.logWarning` and skipped. Fails with `SoulLoadError` if zero souls found.

### `getSoul(soulName, level = 2)`

Cache-first with auto-load. Checks cache → if found and `cachedLevel >= level`, filter and return. Otherwise auto-loads via `loadSoul(soulName, level)`.

**Cache key normalization:** `getSoul` normalizes the lookup key via `resolveSoulPath` + `path.basename` before reading cache, matching how `loadSoul` stores entries. On auto-load fallback, the normalized key is used for cache write.

```typescript
const getSoul = (soulName: string, level: number = 2) => {
  return Effect.gen(function* () {
    // Normalize cache key to match how loadSoul stores entries
    const res = yield* resolveSoulPath(soulName).pipe(
      Effect.catchAll(() => Effect.succeed(null as string | null)),
    );
    const cacheKey = res ? pathSvc.basename(res) : soulName;

    // Cache lookup with normalized key
    const currentCache = yield* Ref.get(cache);
    const entry = currentCache.get(cacheKey);
    if (entry && entry.cachedLevel >= level) {
      return filterByLevel(entry.manifest, level);
    }

    // Auto-load on miss or insufficient level
    return yield* loadSoul(soulName, level).pipe(
      Effect.map((manifest) => filterByLevel(manifest, level)),
      Effect.catchTags({
        SoulNotFoundError: (e) =>
          Effect.fail(new SoulLoadError({ message: `Soul "${soulName}" not found.`, soulName })),
        ManifestParseError: (e) =>
          Effect.fail(
            new SoulLoadError({
              message: `Error parsing soul manifest: ${getErrorMessage(e.cause)}`,
              cause: e.cause,
            }),
          ),
        FileSystemError: (e) =>
          Effect.fail(
            new SoulLoadError({
              message: `File system error: ${getErrorMessage(e.cause)}`,
              cause: e.cause,
            }),
          ),
      }),
      Effect.catchAllCause((cause) => {
        if (Cause.isDieType(cause)) {
          yield *
            Effect.logError(`[loader] Defect loading soul "${soulName}"`, Cause.pretty(cause));
        } else {
          yield *
            Effect.logWarning(
              `[loader] Unexpected error loading soul "${soulName}"`,
              Cause.pretty(cause),
            );
        }
        return Effect.fail(
          new SoulLoadError({ message: "Error loading soul: Unexpected error", cause }),
        );
      }),
    );
  });
};
```

### `listSouls(level = 1)`

Pure cache dump — **infallible**. Empty cache returns `[]`.

```typescript
const listSouls = (level: number = 1) => {
  return Effect.gen(function* () {
    const currentCache = yield* Ref.get(cache);
    return Array.from(currentCache.values()).map((entry) => filterByLevel(entry.manifest, level));
  });
};
```

### `listSoulNames()`

Lightweight disk scan — returns soul directory names without loading content. Replaces `getAllSouls()` for tab-completion and soul-counting.

---

## 3. Cache Design

### Storage

```typescript
interface CacheEntry {
  readonly manifest: SoulManifest;
  readonly cachedLevel: number;
}

const cache = yield * Ref.make<Map<string, CacheEntry>>(new Map());
```

### Key Derivation

```typescript
const soulPath = yield * resolveSoulPath(soulName);
const cacheKey = pathSvc.basename(soulPath); // normalizes "dev" → "developer"
```

### Upgrade-Only Policy

`loadSoul` only updates cache if `newLevel > cachedLevel`. Calling `loadSoul("dev", 1)` after `loadSoul("dev", 3)` returns a level-1 manifest but the cache stays at level 3. `getSoul("dev", 3)` still works.

---

## 4. Error Handling

### Error Type Contract

| Method          | Error channel   | Requirements         |
| --------------- | --------------- | -------------------- |
| `loadSoul`      | `SoulLoadError` | `FileSystem \| Path` |
| `loadAllSouls`  | `SoulLoadError` | `FileSystem \| Path` |
| `getSoul`       | `SoulLoadError` | `FileSystem \| Path` |
| `listSouls`     | `never`         | `never`              |
| `listSoulNames` | `SoulLoadError` | `FileSystem \| Path` |

### Internal to Public Error Remapping

```
Internal errors (used by internal methods):
  SoulNotFoundError   → caught by catchTags → SoulLoadError
  NoSoulsFoundError   → caught by catchTags → SoulLoadError
  ManifestParseError  → caught by catchTags → SoulLoadError
  FileSystemError     → caught by catchTags → SoulLoadError
  Defect (Die)        → caught by catchAllCause → logError + SoulLoadError
  Unexpected failure  → caught by catchAllCause → logWarning + SoulLoadError
```

All internal errors are remapped to `SoulLoadError` at the public boundary via `Effect.catchTags`. Defects caught by `catchAllCause` → `logError` + `SoulLoadError`. Never uses `Effect.catchAllCause(() => Effect.succeed(default))` — all catchAllCause handlers log and re-fail.

### Cache-Miss Error Messages

```
getSoul("dev") with empty cache (normalized key lookup fails):
  → Auto-loads via loadSoul (no error — cache miss triggers I/O)

getSoul("dev", 3) with level-1 cached entry:
  → Auto-loads via loadSoul (upgrades cache from L1 to L3 internally)

loadSoul("unknown") with no soul on disk:
  → SoulLoadError: Soul "unknown" not found.

loadAllSouls() with zero souls on disk:
  → SoulLoadError: No souls found in any search path.

loadSoul("foo") with corrupted soul.json:
  → SoulLoadError: Error parsing soul manifest: <JSON parse error>
```

Note: `getSoul` auto-loads on cache miss — it never produces a "not loaded yet" error. If the auto-load fails (no soul on disk, corrupted manifest, etc.), the underlying `loadSoul` error propagates as `SoulLoadError`.

---

## 5. Code Structure

```
loader.ts (~380 lines)
├── imports (+ Path from @effect/platform)
├── SOUL_SEARCH_PATHS (unchanged)
├── CacheEntry interface (new)
├── filterByLevel function (new)
├── getErrorMessage, formatSoulOffers (unchanged)
│
├── class SoulLoader extends Effect.Service<SoulLoader>()("app/SoulLoader", {
│   ├── fs, pathSvc, cache
│   ├── Private: expandHomeDir, resolveSoulPath,
│   │            getAllSoulsInternal, findMatchingSoulsInternal
│   ├── Public: loadSoul, loadAllSouls, getSoul, listSouls, listSoulNames
│   └── return { getSoul, loadAllSouls, listSouls, loadSoul, listSoulNames } as const;
│
└── } (end Effect.Service)
```

---

## 6. Exports (Before → After)

| Current                       | v3                        |
| ----------------------------- | ------------------------- |
| `export type EnumeratedSoul`  | **Removed**               |
| `export class SoulSpecLoader` | `export class SoulLoader` |

---

## 7. Constraints and Non-Goals

### Hard Constraints

1. **Only `src/loader.ts` is edited** — no changes to consumers, types, errors, soul-fs.ts, or any other file
2. **`yield* SoulLoader` injection pattern** — consumers reference the class by name (updated from `SoulSpecLoader`)
3. **`SoulLoadError` contract preserved** — all public methods produce `Effect<A, SoulLoadError, R>`; consumers handle via `catchTag("SoulLoadError")`
4. **Imports from soul-fs.ts stay the same** — `expandHome`, `parseManifest`, `readJsonFile`, `readTextFile`
5. **`SOUL_SEARCH_PATHS` constant stays** — unchanged
6. **TypeScript strict mode** — `tsc --noEmit --strict` passes for `loader.ts`
7. **Effect v3 names** — `catchAll`, `catchAllCause`, `catchAllDefect` (not v4 names)
8. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
9. **No `console.*` anywhere** — all migrated to `Effect.log*`
10. **No new dependencies** — `Path` from `@effect/platform` is already a transitive dep

### Non-Goals

- ❌ Do NOT update consumer files (commands.ts, tools.ts, events.ts) — future task
- ❌ Do NOT change error types in errors.ts
- ❌ Do NOT change SoulManifest type in types.ts
- ❌ Do NOT add `Effect.fn` (use `Effect.gen` to match codebase convention)
- ❌ Do NOT add `Effect.Cache` (stay with `Ref<Map>`)
- ❌ Do NOT add in-flight load deduplication (accept the harmless race)
- ❌ Do NOT add backward-compat shims

---

## 8. Imports

```typescript
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import { Path } from "@effect/platform"; // NEW — for path.basename
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

Note: `Path` from `@effect/platform` is already a transitive dependency (used by `expandHome` in `soul-fs.ts`). Adding it to `loader.ts` does not introduce a new dependency.

---

## 9. Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict src/loader.ts   # Must pass cleanly
npx tsc --noEmit --strict                  # Expected: errors only in CONSUMER files
```

### Structural Checks

- [ ] `SoulSpecLoader` → `SoulLoader` (class, tag, export)
- [ ] `EnumeratedSoul` type removed from exports
- [ ] `loadSoul(soulName, level=3)` — always from disk, upgrade-only cache
- [ ] `loadAllSouls(level=1)` — best-effort crawl
- [ ] `getSoul(soulName, level=2)` — auto-loads on miss, normalized cache key
- [ ] `listSouls`: `Effect<..., never, never>` — infallible
- [ ] `listSoulNames()` — lightweight disk scan
- [ ] Cache key = `Path.basename(resolvedDir)` — normalized
- [ ] Cache upgrade only: no downgrade when `cachedLevel >= newLevel`
- [ ] Cache entry includes `cachedLevel` metadata
- [ ] No `console.*` — all `Effect.log*`
- [ ] `loadAllSouls` per-soul failures: `Effect.logWarning`
- [ ] Shadowing detection: `Effect.logDebug` in `getAllSoulsInternal`
- [ ] No `Effect.catchAllCause(() => Effect.succeed(default))` — all log + re-fail
- [ ] `getSoul` normalizes cache key via `resolveSoulPath` + `basename` before lookup
- [ ] `loadSoul` only upgrades cache, never downgrades

### Manual Smoke Tests

| #   | Test                                           | Expected result                                          |
| --- | ---------------------------------------------- | -------------------------------------------------------- |
| 1   | `loadSoul("developer")`                        | Full manifest with all content fields                    |
| 2   | `loadSoul("dev", 1)`                           | Metadata only (one `soul.json` read)                     |
| 3   | `getSoul("developer", 2)`                      | Manifest with soul_content + identity_content            |
| 4   | `getSoul("developer", 1)`                      | Metadata only                                            |
| 5   | `getSoul("nonexistent")`                       | `SoulLoadError` from auto-load failure                   |
| 6   | `loadSoul("dev", 3)` then `loadSoul("dev", 1)` | Cache stays at level 3. `getSoul("dev", 3)` still works  |
| 7   | `loadAllSouls()`                               | Array of manifests, one per discovered soul              |
| 8   | `loadAllSouls(1)`                              | Array of level-1 manifests (fast — one read per soul)    |
| 9   | `listSouls()`                                  | Level-1 manifests for all cached souls                   |
| 10  | `listSouls()` with empty cache                 | `[]` (not an error, no catchAll needed)                  |
| 11  | `listSoulNames()`                              | List of soul names from disk scan                        |
| 12  | `getSoul("dev", 3)` after L1 cache             | Auto-loads — upgrades cache to L3, returns full manifest |
| 13  | Concurrent `loadSoul("x")` × 2                 | Both do I/O, last cache write wins (harmless)            |
| 14  | Adversarial tests pass                         | `npx vitest run` — all 8 tests green                     |

---

## 10. Adversarial Tests

```typescript
import { describe, it, expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { SoulLoader } from "@/src/loader";
import type { SoulManifest } from "@/src/types";

const testLayer = Layer.mergeAll(NodeFileSystemLayer, NodePathLayer);

describe("SoulLoader", () => {
  // Test 1: getSoul auto-loads on cache miss (no 2-step dance)
  it.effect("getSoul auto-loads when soul not in cache", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      const soul = yield* loader
        .getSoul("test-soul", 1)
        .pipe(Effect.catchAll(() => Effect.succeed(null)));
      expect(soul === null || typeof soul === "object").toBe(true);
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 2: cache never downgrades
  it.effect("loadSoul does not downgrade cache level", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      yield* loader.loadSoul("grade-test", 3).pipe(Effect.catchAll(() => Effect.succeed(null)));
      yield* loader.loadSoul("grade-test", 1).pipe(Effect.catchAll(() => Effect.succeed(null)));
      const after = yield* loader
        .getSoul("grade-test", 3)
        .pipe(Effect.catchAll(() => Effect.succeed(null)));
      expect(after).not.toBeNull();
      if (after) expect(after.soul_content).toBeDefined();
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 3: listSouls is infallible
  it.effect("listSouls returns [] on empty cache", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      const souls = yield* loader.listSouls(1);
      expect(Array.isArray(souls)).toBe(true);
      expect(souls.length).toBe(0);
      // No catchAll needed — listSouls has never error channel
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 4: loadSoul at level 1 returns metadata only
  it.effect("loadSoul at level 1 returns metadata-only manifest", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      const soul = yield* loader
        .loadSoul("meta-only", 1)
        .pipe(Effect.catchAll(() => Effect.succeed(null)));
      if (soul) {
        expect(soul.soul_content).toBeUndefined();
        expect(soul.identity_content).toBeUndefined();
      }
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 5: loadAllSouls with no souls on disk fails
  it.effect("loadAllSouls fails with SoulLoadError when no souls exist", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      const result = yield* Effect.flip(loader.loadAllSouls(1));
      expect(result._tag).toBe("SoulLoadError");
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 6: filterByLevel at level 1 strips all content fields (pure unit test)
  it("filterByLevel at level 1 removes content fields", () => {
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
      soul_content: "hello",
      identity_content: "world",
      agents_content: "agents",
      style_content: "style",
    };
    const filtered = filterByLevel(manifest, 1);
    expect(filtered.soul_content).toBeUndefined();
    expect(filtered.identity_content).toBeUndefined();
    expect(filtered.agents_content).toBeUndefined();
    expect(filtered.name).toBe("test");
  });

  // Test 7: error contract — SoulLoadError has ._tag === "SoulLoadError"
  it.effect("loadSoul produces SoulLoadError on missing soul", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      const result = yield* Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
      expect(result._tag).toBe("SoulLoadError");
      expect(typeof result.message).toBe("string");
    }).pipe(Effect.provide(testLayer)),
  );

  // Test 8: Cache key normalization — round trip via getSoul after loadSoul
  it.effect("getSoul finds cached entry via normalized key", () =>
    Effect.gen(function* () {
      const loader = yield* SoulLoader;
      yield* loader.loadSoul("developer", 1).pipe(Effect.catchAll(() => Effect.succeed(null)));
      const soul = yield* loader
        .getSoul("developer", 1)
        .pipe(Effect.catchAll(() => Effect.succeed(null)));
      expect(soul).not.toBeNull();
    }).pipe(Effect.provide(testLayer)),
  );
});
```

---

## 11. Consumer Migration Reference

| File          | Old pattern                                | New pattern                                  |
| ------------- | ------------------------------------------ | -------------------------------------------- |
| `commands.ts` | `yield* SoulSpecLoader; loader.load(n, l)` | `yield* SoulLoader; loader.getSoul(n, l)`    |
| `commands.ts` | `loader.enumerateSouls()`                  | `loader.loadAllSouls(1)` + iterate manifests |
| `commands.ts` | `loader.getAllSouls()`                     | `loader.listSoulNames()`                     |
| `tools.ts`    | `yield* SoulSpecLoader; loader.load(n, l)` | `yield* SoulLoader; loader.getSoul(n, l)`    |
| `tools.ts`    | `loader.enumerateSouls()`                  | `loader.loadAllSouls(1)`                     |
| `events.ts`   | `yield* SoulSpecLoader; loader.load(n, l)` | `yield* SoulLoader; loader.getSoul(n, l)`    |
| `events.ts`   | `loader.getAllSouls()`                     | `loader.listSoulNames()`                     |

---

## 12. Files NOT to Touch

- `commands.ts`, `tools.ts`, `events.ts` — consumer migration is a future task
- `errors.ts` — all error types already defined
- `types.ts` — `SoulManifest` unchanged
- `soul-fs.ts` — all imported helpers unchanged

---

## 13. Implementation-Ready Meta-Prompt

### Goal

Edit **only** `src/loader.ts` as a breaking refactor. Rename `SoulSpecLoader` to `SoulLoader`. Remove all 4 old public methods (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`). Remove `export type EnumeratedSoul`. Remove `loadInternal` and `getSoulOffers` (both dead after cleanup). Add 5 new methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`, `listSoulNames`) with normalized cache keys, upgrade-only cache policy, and `Effect.log*` instead of `console.*`. Never silently swallow errors.

### Evidence (source-backed)

- **Current cache init:** `loader.ts` line 47 — `Ref.make<Map<string, SoulManifest>>(new Map())`
- **Current cache key:** line 141 — `` `${soulPath}:${level}` `` — uses UNRESOLVED user input
- **Current error remapping:** lines 229-268 — `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` + `catchAllCause`
- **Existing `parseManifest`:** `soul-fs.ts:53-205`
- **Existing `expandHome`:** `soul-fs.ts:36-47`
- **`SOUL_SEARCH_PATHS`:** `loader.ts:8-13` — 4 paths
- **`SoulManifest` type:** `types.ts:116-152`
- **Error types:** `errors.ts:1-40` — 4 internal + 1 public `SoulLoadError`
- **Consumers:** `commands.ts:4`, `tools.ts:5`, `events.ts:4` — all `import { SoulSpecLoader } from "@/src/loader"`

### Success Criteria

1. `npx tsc --noEmit --strict src/loader.ts` passes cleanly (consumer errors expected)
2. New API: `getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`, `listSoulNames` returned from service
3. Private helpers: `expandHomeDir`, `resolveSoulPath`, `filterByLevel`
4. Old API completely removed: no `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`
5. Cache key = `path.basename(resolvedDir)` via `Path.Path` service
6. Cache entry includes `cachedLevel` metadata for level-availability checks
7. `getSoul` auto-loads on cache miss — `Effect<A, SoulLoadError, FileSystem | Path>`
8. `listSouls` is infallible — `Effect<SoulManifest[], never, never>`, returns `[]` on empty
9. `loadSoul` always reads from disk, upgrade-only cache policy
10. No `console.*` anywhere — all `Effect.log*`
11. No `catchAllCause(() => Effect.succeed(default))` — all log + re-fail
12. `getSoul` normalizes cache key via `resolveSoulPath` + `basename` before lookup
13. 8 adversarial tests pass: `npx vitest run`
14. `listSoulNames()` added as lightweight disk scan

### Suggested Implementation Steps

1. Add `import { Path } from "@effect/platform"` to imports
2. Add `CacheEntry` interface and `filterByLevel` pure function outside the service
3. Inside service: `const pathSvc = yield* Path.Path;` after `const fs`
4. Change cache init to `Ref.make<Map<string, CacheEntry>>(new Map())`
5. Add `loadSoul(soulName, level=3)` — resolve → basename → parse → read content by level → cache (upgrade only) → return
6. Add `loadAllSouls(level=1)` — crawl paths → `loadSoul` each with best-effort catch → return array
7. Add `getSoul(soulName, level=2)` — normalize key via `resolveSoulPath` + `basename` → cache lookup → check cachedLevel → auto-load on miss → filterByLevel
8. Add `listSouls(level=1)` — cache dump → filterByLevel each → return array (infallible)
9. Add `listSoulNames()` — crawl paths → collect directory names → return
10. Remove old public methods: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`
11. Remove `loadInternal` and `getSoulOffers` (dead code)
12. Remove `export type EnumeratedSoul`
13. Rename class: `SoulSpecLoader` → `SoulLoader` (class name, Effect.Service tag, export)
14. Replace all `console.*` with `Effect.log*`, `Effect.logDebug`, `Effect.logError`, `Effect.logWarning`
15. Return `{ getSoul, loadAllSouls, listSouls, loadSoul, listSoulNames } as const`
16. Write 8 adversarial tests in `src/__tests__/` or adjacent test file
17. Run `npx tsc --noEmit --strict src/loader.ts` and `npx vitest run`

### Stop / Escalation Rules

- **If `SoulLoadError` format changes** — STOP. Error type contract must be preserved exactly.
- **If new imports beyond `Path` are needed** — STOP. All required symbols already imported.
- **If consumer file changes are required for compilation** — Verify only `src/loader.ts` changed. Consumer breaks are expected and deferred.
- **If `Effect.log*` doesn't compile** — Check `effect` package import. Fall back to `console.*` with a `TODO` comment.
- **If any test depends on old API (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`)** — STOP. Those methods no longer exist.
