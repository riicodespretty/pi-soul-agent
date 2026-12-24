# TP-005-v2: Revised New API Surface on `src/loader.ts`

> Version 2 — incorporating Scout, Researcher, and Oracle challenge findings.

---

## 1. What the Change Should Do

**Goal:** Replace the existing 4-method public API (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`) on `SoulSpecLoader` with a cleaner 4-method API (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) that fixes three design problems identified by codebase auditing:

| Problem                          | Current behavior                                                                                                                     | New behavior                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| **Cache granularity**            | Cache key = `"${userInput}:${level}"` — same soul via "dev" vs "developer" = 2 entries, `souls × levels` blowup                      | Cache key = `path.basename(resolvedDir)` — all inputs for same soul map to one entry           |
| **Loading vs reading conflated** | `load()` does everything (I/O + parse + cache + filter). Repeat calls hit cache but same soul at different levels re-reads from disk | Split: `loadSoul` (I/O + cache write), `getSoul` (cache read + filter). Own concerns separated |
| **console.\* mixed with Effect** | 7 `console.debug`/`console.error` calls inside Effect pipelines (side effects, not typed)                                            | All `Effect.log*` — typed, composable, respects logging config                                 |

### New Public API Methods

| Method                       | Signature                                                   | What it does                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `loadSoul(soulName, level?)` | `Effect<SoulManifest, SoulLoadError, FileSystem \| Path>`   | Resolves path, parses manifest, reads content files up to requested `level` (default 3), caches. Returns the manifest.                   |
| `loadAllSouls(level?)`       | `Effect<SoulManifest[], SoulLoadError, FileSystem \| Path>` | Crawls all `SOUL_SEARCH_PATHS`, calls `loadSoul` for each (default level 1). Best-effort per soul.                                       |
| `getSoul(soulName, level?)`  | `Effect<SoulManifest, SoulLoadError, never>`                | Pure cache lookup. Returns level-filtered manifest. Default level = 2. Fails with `SoulLoadError` if not cached.                         |
| `listSouls(level?)`          | `Effect<SoulManifest[], SoulLoadError, never>`              | Pure cache lookup. Returns level-filtered manifests for all cached souls. Default level = 1. Returns `[]` on empty cache (not an error). |

### New Private Helpers

| Helper                           | Purpose                                | Notes                                                        |
| -------------------------------- | -------------------------------------- | ------------------------------------------------------------ |
| `expandHomeDir(p)`               | Expand `~` to home dir                 | Thin wrapper `const expandHomeDir = expandHome`              |
| `resolveSoulPath(soulName)`      | Resolve name/path → directory path     | Reuses existing 3-step logic (direct, search, partial match) |
| `parseManifest(data)`            | Parse raw JSON → typed `SoulManifest`  | References imported `parseManifest` from soul-fs.ts          |
| `filterByLevel(manifest, level)` | Return level-filtered copy of manifest | Spread + override pattern — no mutations, no type assertions |

---

## 2. Key Design Decisions (Resolved)

### A. `loadSoul` accepts optional `level` parameter

**Decision:** `loadSoul(soulName, level = 3)` — accepts optional `level` (default 3).

**Rationale:**

- `loadAllSouls()` called at level 1 (lightweight crawl) vs `loadSoul("dev")` at level 3 (full read) gives consumers control
- Cache stores whatever level was loaded. `getSoul` can only filter **down** from cached level — calling `getSoul("dev", 3)` after `loadSoul("dev", 1)` returns a manifest with only level-1 fields populated (content fields = undefined). This is structurally valid since all content fields are `string | undefined`.
- If a caller needs level 3 after loading level 1, they call `loadSoul("dev", 3)` which re-reads from disk and overwrites the cache entry.

```typescript
const loadSoul = (soulName: string, level: number = 3) => {
  return Effect.gen(function* () {
    const soulPath = yield* resolveSoulPath(soulName);
    const cacheKey = yield* Path.Path.pipe(Effect.map((p) => p.basename(soulPath)));

    const manifestPath = `${soulPath}/soul.json`;
    const raw = yield* readJsonFile<Record<string, unknown>>(fs, manifestPath);
    const manifest = parseManifest(raw);

    // Read content files up to requested level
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

    // Cache stores whatever level was loaded
    yield* Ref.update(cache, (m) => new Map(m).set(cacheKey, { cachedLevel: level, ...manifest }));

    return manifest;
  });
};
```

**Note on cache metadata:** The cache entry should include `cachedLevel` so `getSoul` can check if the requested level is available and fail gracefully if not.

### B. Backward-compat `load` shim: cache-first

**Decision:** The shim checks `getSoul` cache first, only calls `loadSoul` on miss.

```typescript
const load = (soulPath: string, level: number = 2) => {
  return Effect.gen(function* () {
    // Try cache first (fast path)
    const cached = yield* getSoul(soulPath, level).pipe(
      Effect.catchAll(() => Effect.succeed(null as SoulManifest | null)),
    );
    if (cached) return cached;

    // Cache miss — load from disk
    return yield* loadSoul(soulPath, level).pipe(
      Effect.map((manifest) => filterByLevel(manifest, level)),
      // ... error remapping same as v1 plan
    );
  });
};
```

**Rationale:** Preserves existing repeat-call performance (current code checks cache first). Avoids the "every /soul command re-reads all 9 files" trap identified by the oracle.

### C. `getSoul` cache miss: fail with `SoulLoadError`

**Decision:** Pure cache lookup, fail on miss. No auto-load.

```typescript
const getSoul = (soulName: string, level: number = 2) => {
  return Effect.gen(function* () {
    const currentCache = yield* Ref.get(cache);
    const entry = currentCache.get(soulName);
    if (!entry) {
      return yield* Effect.fail(
        new SoulLoadError({
          message: `Soul "${soulName}" not loaded yet. Call loadSoul() or loadAllSouls() first.`,
          soulName,
        }),
      );
    }
    if (entry.cachedLevel < level) {
      return yield* Effect.fail(
        new SoulLoadError({
          message: `Soul "${soulName}" was loaded at level ${entry.cachedLevel}, cannot serve level ${level}. Call loadSoul("${soulName}", ${level}) first.`,
          soulName,
        }),
      );
    }
    return filterByLevel(entry.manifest, level);
  });
};
```

**Error contract:** `Effect<SoulManifest, SoulLoadError, never>` — cache-only, no I/O requirements.

**Respected user requirement:** "getSoul should also only retrieve from soul cache map."

### D. Cache key: `path.basename(resolvedDir)`

**Decision:** Derive cache key from resolved directory's basename via `Path.Path` service.

```typescript
import { Path } from "@effect/platform";

// Inside the service effect:
const pathSvc = yield * Path.Path;

// In loadSoul:
const soulPath = yield * resolveSoulPath(soulName);
const cacheKey = pathSvc.basename(soulPath); // e.g. "developer", "my-soul"
```

**Normalization scenarios:**

| Input to `loadSoul`           | Resolved path                 | Cache key     |
| ----------------------------- | ----------------------------- | ------------- |
| `"developer"`                 | `~/.pi/agent/souls/developer` | `"developer"` |
| `"dev"` (partial match)       | `~/.pi/agent/souls/developer` | `"developer"` |
| `"/home/user/custom/my-soul"` | `/home/user/custom/my-soul`   | `"my-soul"`   |
| `"./souls/dev"`               | `/cwd/souls/dev`              | `"dev"`       |

**Note on `resolveSoulPath` return value:** Currently `resolveSoulPath` returns the directory path (e.g., `~/.pi/agent/souls/developer`). The partial-match fallback returns `matches[0]` but this could be a soul name, not a full path. The `path.basename()` call handles both cases:

- Full path: `/home/user/.pi/agent/souls/developer` → `"developer"`
- Name only: `"developer"` → `"developer"` (same)

### E. Cache key collision: first-found-wins + warning log

**Decision:** Document "first-found-wins" behavior explicitly. Log a `Effect.logDebug` warning when shadowing is detected.

```typescript
// In getAllSoulsInternal:
if (seen.has(entry)) {
  yield *
    Effect.logDebug(
      `[loader] Soul "${entry}" in "${resolvedBase}" shadows earlier discovery (first path wins)`,
    );
  continue;
}
```

**Rationale:** Current behavior inherits. Adding a warning log makes shadowing detectable during development. Changing to multi-tenancy (scoped cache keys) would break the `getSoul("name")` contract since callers wouldn't know which scope to use.

### F. `listSouls` / `getSoul` asymmetry

**Decision:** Accept the asymmetry, document the rationale.

- `getSoul("foo")` on cache miss → `SoulLoadError`: "Getting a specific soul that isn't loaded is an application error — the caller forgot `loadSoul`."
- `listSouls()` on empty cache → `[]`: "Listing souls when none are loaded is a normal state — no souls have been loaded yet."

This mirrors conventional APIs: `Map.get(key)` returns undefined/fails on missing key; `Map.values()` returns empty iterator on empty map.

### G. Concurrent fiber safety: accept the race

**Decision:** Document that simultaneous `loadSoul` calls may both perform I/O. The race is harmless (static files, last-write-wins on cache). No deduplication guard needed.

```typescript
// WARNING: No in-flight load deduplication. If two fibers simultaneously
// call loadSoul("developer"), both will perform disk I/O. The last fiber
// to update the cache wins. This is acceptable because soul files are
// static and the race is harmless.
```

### H. `Effect.log*` migration

**Decision:** Replace all 7 `console.*` calls with `Effect.log*`. Validated: `LoggerLayer` already wired in extension entry point. Debug logs visible with `PI_EXTENSIONS_DEBUG=1`. `Effect.log*` degrades gracefully without a logger.

| Current                                 | Migration                       |
| --------------------------------------- | ------------------------------- |
| `console.debug` (expected error)        | `yield* Effect.logDebug(...)`   |
| `console.error` (die-type defect)       | `yield* Effect.logError(...)`   |
| `console.debug` (catchAllCause non-die) | `yield* Effect.logWarning(...)` |

### I. Zero silent swallowing

**Decision:** Never use `Effect.catchAllCause(() => Effect.succeed(default))`. All `catchAllCause` blocks must log the error AND re-fail with `SoulLoadError`. The existing anti-pattern in `getSoulOffers` (lines 54-55, 57-58) and `findMatchingSouls` (line 335-339) should be addressed if touched by the refactor, but are not in scope for the new API.

---

## 3. Revised API Surface

### Service Structure

```
SoulSpecLoader (Effect.Service)
├── State:
│   └── cache = Ref<Map<string, { manifest: SoulManifest; cachedLevel: number }>>
│
├── Private helpers:
│   ├── expandHomeDir(p)             — thin wrapper
│   ├── resolveSoulPath(soulName)    — 3-step resolver (existing, unchanged)
│   ├── getSoulOffers(soulName)      — partial match + all souls (existing, unchanged)
│   ├── filterByLevel(manifest, level) → filtered copy
│   ├── getAllSoulsInternal()        — crawl paths (existing)
│   ├── findMatchingSoulsInternal()  — regex filter (existing)
│   └── loadInternal()               — removed (replaced by loadSoul + getSoul)
│
├── NEW Public API:
│   ├── loadSoul(soulName, level=3)  → disk → cache → manifest
│   ├── loadAllSouls(level=1)        → crawl → loadSoul each → best-effort
│   ├── getSoul(soulName, level=2)   → cache → filter → fail if miss
│   └── listSouls(level=1)           → cache dump → filter each
│
├── Backward-compat shims:
│   ├── load(soulPath, level=2)      → cache? → loadSoul → filter → error remap
│   ├── getAllSouls()                → getAllSoulsInternal → error remap (scan disk)
│   ├── enumerateSouls()             → loadAllSouls → best-effort wrap
│   └── findMatchingSouls(pattern)   → getAllSoulsInternal → regex → error remap
│
└── return { getSoul, loadAllSouls, listSouls, loadSoul, load, getAllSouls, enumerateSouls, findMatchingSouls } as const;
```

### TypeScript Signatures

```typescript
// Cache entry
interface CacheEntry {
  readonly manifest: SoulManifest;
  readonly cachedLevel: number;
}

// New public methods
declare const loadSoul: (
  soulName: string,
  level?: number, // default 3
) => Effect.Effect<SoulManifest, SoulLoadError, FileSystem | Path>;

declare const loadAllSouls: (
  level?: number, // default 1
) => Effect.Effect<SoulManifest[], SoulLoadError, FileSystem | Path>;

declare const getSoul: (
  soulName: string,
  level?: number, // default 2
) => Effect.Effect<SoulManifest, SoulLoadError, never>;

declare const listSouls: (
  level?: number, // default 1
) => Effect.Effect<SoulManifest[], SoulLoadError, never>;

// Backward-compat (unchanged signatures)
declare const load: (
  soulPath: string,
  level?: number, // default 2
) => Effect.Effect<SoulManifest, SoulLoadError, FileSystem | Path>;

declare const getAllSouls: () => Effect.Effect<string[], SoulLoadError, FileSystem | Path>;
declare const enumerateSouls: () => Effect.Effect<EnumeratedSoul[], never, FileSystem | Path>;
declare const findMatchingSouls: (
  pattern: RegExp,
) => Effect.Effect<string[], never, FileSystem | Path>;
```

---

## 4. `filterByLevel` Implementation

```typescript
function filterByLevel(manifest: SoulManifest, level: number): SoulManifest {
  return {
    ...manifest,
    soul_content: level >= 2 ? manifest.soul_content : undefined,
    identity_content: level >= 2 ? manifest.identity_content : undefined,
    agents_content: level >= 3 ? manifest.agents_content : undefined,
    style_content: level >= 3 ? manifest.style_content : undefined,
    heartbeat_content: level >= 3 ? manifest.heartbeat_content : undefined,
    user_template_content: level >= 3 ? manifest.user_template_content : undefined,
    examples_good_content: level >= 3 ? manifest.examples_good_content : undefined,
    examples_bad_content: level >= 3 ? manifest.examples_bad_content : undefined,
    // avatar_path always included (path reference, not persona content)
  };
}
```

**Type safety:** Spread `{ ...manifest }` preserves all readonly fields from the source. Overriding `soul_content` with `string | undefined` is valid since the field type is `string | undefined`. No type assertions needed. `tsc --noEmit --strict` compiles successfully.

**Mutation safety:** Creates a new object per call. Does not mutate the cached manifest. Nested objects (author, compatibility, files) are shared references — acceptable since they are never mutated by consumers.

---

## 5. Backward-Compat Shim Strategy

### `load` shim (cache-first)

```typescript
const load = (soulPath: string, level: number = 2) => {
  return Effect.gen(function* () {
    // Fast path: check cache first
    const maybeCached = yield* getSoul(soulPath, level).pipe(
      Effect.catchAll(() => Effect.succeed(null as SoulManifest | null)),
    );
    if (maybeCached) return maybeCached;

    // Slow path: load from disk
    const manifest = yield* loadSoul(soulPath);
    return filterByLevel(manifest, level);
  }).pipe(
    // Error remapping (same as current load)
    Effect.catchTags({
      SoulNotFoundError: (e) =>
        Effect.gen(function* () {
          yield* Effect.logDebug(`[loader] Soul not found: ${soulPath}`);
          const offers = yield* getSoulOffers(e.soulPath);
          const message = offers
            ? formatSoulOffers(e.soulPath, offers)
            : `Soul "${soulPath}" not found.`;
          return yield* Effect.fail(
            new SoulLoadError({ message, soulName: e.soulPath, offers: offers ?? undefined }),
          );
        }),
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
        yield * Effect.logError(`[loader] Defect loading soul "${soulPath}"`, Cause.pretty(cause));
      } else {
        yield *
          Effect.logWarning(
            `[loader] Unexpected error loading soul "${soulPath}"`,
            Cause.pretty(cause),
          );
      }
      return Effect.fail(
        new SoulLoadError({ message: "Error loading soul: Unexpected error", cause }),
      );
    }),
  );
};
```

### `getAllSouls` shim (disk scan, unchanged logic)

```typescript
const getAllSouls = () => {
  return getAllSoulsInternal().pipe(
    Effect.catchTags({
      NoSoulsFoundError: () => {
        yield * Effect.logDebug("[loader] No souls found in any search path");
        return Effect.fail(
          new SoulLoadError({
            message: "No souls found. Create a souls/ directory with soul.json files.",
          }),
        );
      },
    }),
    Effect.catchAllCause((cause) => {
      if (Cause.isDieType(cause)) {
        yield * Effect.logError(`[loader] Defect listing souls: ${Cause.pretty(cause)}`);
      } else {
        yield *
          Effect.logWarning(`[loader] Unexpected error listing souls: ${Cause.pretty(cause)}`);
      }
      return Effect.fail(
        new SoulLoadError({ message: "Error listing souls: Unexpected error", cause }),
      );
    }),
  );
};
```

### `enumerateSouls` shim (delegates to `loadAllSouls` at level 1)

```typescript
const enumerateSouls = () => {
  return Effect.gen(function* () {
    const manifests = yield* loadAllSouls(1).pipe(
      Effect.catchAll(() => Effect.succeed([] as SoulManifest[])),
    );
    return manifests.map((m) => ({
      _tag: "loaded" as const,
      name: m.name,
      manifest: m,
    }));
  });
};
```

**Note:** `loadAllSouls(1)` calls `loadSoul(name, 1)` for each discovered soul — one `soul.json` read per soul. This matches the current I/O profile (level 1 only) while populating the cache with level-1 manifests for future `getSoul` calls.

### `findMatchingSouls` shim (unchanged logic, Effect.log\* migration)

```typescript
const findMatchingSouls = (pattern: RegExp) => {
  return findMatchingSoulsInternal(pattern).pipe(
    Effect.catchAllCause((cause) => {
      yield *
        Effect.logWarning(
          `[loader] Error searching souls with pattern ${pattern}: ${Cause.pretty(cause)}`,
        );
      return Effect.succeed([] as string[]);
    }),
  );
};
```

---

## 6. Cache Design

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
// In loadSoul:
const soulPath = yield * resolveSoulPath(soulName);
const pathSvc = yield * Path.Path;
const cacheKey = pathSvc.basename(soulPath);

// In getSoul / listSouls: the caller's soulName IS the cache key
// (since loadSoul normalizes it via basename)
```

### Lifecycle

| Operation                    | Cache read                      | Cache write                                     |
| ---------------------------- | ------------------------------- | ----------------------------------------------- |
| `loadSoul("dev", 2)`         | No                              | Yes — key `"developer"`, level 2 manifest       |
| `loadSoul("dev", 3)`         | No                              | Yes — overwrites key `"developer"` with level 3 |
| `getSoul("developer", 2)`    | Yes — finds `"developer"`       | No                                              |
| `getSoul("developer", 3)`    | Yes — checks `cachedLevel >= 3` | No                                              |
| `listSouls(1)`               | Yes — iterates all entries      | No                                              |
| `loadAllSouls(1)`            | No                              | Yes — one entry per discovered soul             |
| `enumerateSouls()`           | No (delegates to loadAllSouls)  | Yes (via loadAllSouls)                          |
| `load("dev", 2)` — fast path | Yes — checks `getSoul` first    | No (if cached)                                  |
| `load("dev", 2)` — slow path | No                              | Yes (delegates to loadSoul)                     |

### Cache Upgrade

A soul cached at level 1 can be "upgraded" by calling `loadSoul("dev", 3)` — it overwrites the cache entry with a level-3 manifest. This is how a `/soul developer` command after `list_souls` works efficiently: `list_souls` loads everything at level 1 (fast), then `/soul developer` triggers `load("developer", 2)` which checks cache → finds `"developer"` at level 1 → cache miss for level 2 → calls `loadSoul("developer", 3)` → re-reads from disk → cache now has level 3.

---

## 7. Error Handling Strategy

### Error Type Contract

| Method                     | Error channel   | Requirements         |
| -------------------------- | --------------- | -------------------- |
| `loadSoul`                 | `SoulLoadError` | `FileSystem \| Path` |
| `loadAllSouls`             | `SoulLoadError` | `FileSystem \| Path` |
| `getSoul`                  | `SoulLoadError` | `never`              |
| `listSouls`                | `SoulLoadError` | `never`              |
| `load` (shim)              | `SoulLoadError` | `FileSystem \| Path` |
| `getAllSouls` (shim)       | `SoulLoadError` | `FileSystem \| Path` |
| `enumerateSouls` (shim)    | `never`         | `FileSystem \| Path` |
| `findMatchingSouls` (shim) | `never`         | `FileSystem \| Path` |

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

### Cache-Miss Error Messages

```
getSoul("dev") with empty cache:
  SoulLoadError: Soul "dev" not loaded yet. Call loadSoul() or loadAllSouls() first.

getSoul("dev", 3) with level-1 cached entry:
  SoulLoadError: Soul "dev" was loaded at level 1, cannot serve level 3.
  Call loadSoul("dev", 3) first.

getSoul("dev", 3) with level-2 cached entry:
  SoulLoadError: Soul "dev" was loaded at level 2, cannot serve level 3.
  Call loadSoul("dev", 3) first.
```

---

## 8. Code Structure

```
loader.ts (~370 lines)
├── imports (same as current + Path from @effect/platform)
├── SOUL_SEARCH_PATHS (unchanged)
├── EnumeratedSoul type (unchanged)
├── getErrorMessage, formatSoulOffers (unchanged)
├── CacheEntry interface (new)
├── filterByLevel function (new — outside service, pure)
│
├── SoulSpecLoader Effect.Service:
│   ├── fs = yield* FileSystem
│   ├── pathSvc = yield* Path.Path
│   ├── cache = yield* Ref.make<Map<string, CacheEntry>>(new Map())
│   │
│   ├── ── Private helpers ──
│   ├── expandHomeDir = expandHome
│   ├── resolveSoulPath (existing, unchanged)
│   ├── getSoulOffers (existing, unchanged)
│   ├── getAllSoulsInternal (existing, unchanged)
│   ├── findMatchingSoulsInternal (existing, unchanged)
│   │
│   ├── ── NEW Public API ──
│   ├── loadSoul(soulName, level=3)     → disk → cache → return
│   ├── loadAllSouls(level=1)            → crawl → loadSoul each → best-effort
│   ├── getSoul(soulName, level=2)       → cache → filterByLevel → fail if miss
│   ├── listSouls(level=1)               → cache dump → filterByLevel each
│   │
│   ├── ── Backward compat shims ──
│   ├── load(soulPath, level=2)          → cache? → loadSoul → filter → error remap
│   ├── getAllSouls()                    → getAllSoulsInternal → error remap
│   ├── enumerateSouls()                → loadAllSouls → best-effort wrap
│   └── findMatchingSouls(pattern)      → findMatchingSoulsInternal → error remap
│   │
│   └── return { getSoul, loadAllSouls, listSouls, loadSoul, load, getAllSouls, enumerateSouls, findMatchingSouls } as const;
```

---

## 9. Constraints and Non-Goals

### Hard Constraints

1. **Only `src/loader.ts` is edited** — no changes to consumers, types, errors, soul-fs.ts, or any other file
2. **`yield* SoulSpecLoader` injection pattern must still work** — consumers reference the class
3. **`SoulLoadError` contract preserved** — consumers handle via `catchTag("SoulLoadError")`
4. **Imports from soul-fs.ts stay the same** — `expandHome`, `parseManifest`, `readJsonFile`, `readTextFile`
5. **`SOUL_SEARCH_PATHS` constant stays** — unchanged
6. **TypeScript strict mode** — `tsc --noEmit --strict` passes
7. **Effect v3 names** — `catchAll`, `catchAllCause`, `catchAllDefect` (not v4 names)
8. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
9. **No `console.*` in new code** — use `Effect.log*` in all NEW methods (existing shim code: migrated)
10. **No new dependencies** — only existing `effect`, `@effect/platform`, `@effect/platform-node`

### Non-Goals

- ❌ Do NOT update consumer files (commands.ts, tools.ts, events.ts) — future task
- ❌ Do NOT change error types in errors.ts
- ❌ Do NOT change SoulManifest type in types.ts
- ❌ Do NOT add tests
- ❌ Do NOT add `Effect.fn` pattern (use `Effect.gen` to match codebase convention)
- ❌ Do NOT add `Effect.Cache` (stay with `Ref<Map>`)
- ❌ Do NOT add in-flight load deduplication (accept the harmless race)
- ❌ Do NOT add `getCachedSoul` / `peekSoul` helper methods
- ❌ Do NOT change the `Effect.Service` pattern itself

---

## 10. Imports

Stays the same as current, with one addition:

```typescript
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import { Path } from "@effect/platform"; // NEW — for path.basename
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

Note: `Path` from `@effect/platform` is already a transitive dependency (used by `expandHome` in `soul-fs.ts` via `import { Path } from "@effect/platform"` on line 3 of that file). Adding it to `loader.ts` does not introduce a new dependency.

---

## 11. Validation

### Primary

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # Zero errors
```

### Structural Checks

- [ ] `getSoul` is pure cache lookup — no `FileSystem` usage in its Effect pipeline. Error channel: `SoulLoadError`. Requirement: `never`.
- [ ] `loadSoul` always reads from disk (doesn't check cache). Accepts optional `level` param (default 3).
- [ ] `loadAllSouls` is best-effort per soul — individual failures log + skip, don't abort crawl.
- [ ] `listSouls` returns `[]` on empty cache (not an error).
- [ ] `getSoul` fails with `SoulLoadError` on cache miss with descriptive message.
- [ ] `getSoul` checks `cachedLevel` vs requested level — fails with message if insufficient.
- [ ] All new public methods produce `Effect<A, SoulLoadError, R>` error channel.
- [ ] No `console.*` in any method — all replaced with `Effect.log*`.
- [ ] Cache key derived from `Path.basename(resolvedDir)` not user input.
- [ ] Cache value includes `cachedLevel` for level-availability checks.
- [ ] Backward-compat `load` shim checks `getSoul` cache first (fast path), falls through on miss.
- [ ] Backward-compat `enumerateSouls` delegates to `loadAllSouls(1)` — one `soul.json` read per soul.
- [ ] `Effect.log*` uses correct level: error→logError, debug→logDebug, unexpected→logWarning.
- [ ] No `Effect.catchAllCause(() => Effect.succeed(default))` — all catchAllCause handlers log + re-fail.
- [ ] Shadowing detection: `getAllSoulsInternal` logs `Effect.logDebug` when name collision detected.

### Manual Smoke Tests

| #   | Test                                          | Expected result                                          |
| --- | --------------------------------------------- | -------------------------------------------------------- |
| 1   | `loadSoul("developer")`                       | Full manifest with all content fields                    |
| 2   | `loadSoul("dev", 1)`                          | Metadata only (one `soul.json` read)                     |
| 3   | `getSoul("developer", 2)`                     | Manifest with soul_content + identity_content            |
| 4   | `getSoul("developer", 1)`                     | Metadata only                                            |
| 5   | `getSoul("nonexistent")`                      | `SoulLoadError`: not loaded yet                          |
| 6   | `getSoul("developer", 3)` after L1 load       | `SoulLoadError`: cached at level 1, cannot serve level 3 |
| 7   | `loadSoul("developer", 3)` after L1           | Overwrites cache. `getSoul("developer", 3)` now works    |
| 8   | `loadAllSouls()`                              | Array of manifests, one per discovered soul              |
| 9   | `loadAllSouls(1)`                             | Array of level-1 manifests (fast)                        |
| 10  | `listSouls()`                                 | Level-1 manifests for all cached souls                   |
| 11  | `listSouls()` with empty cache                | `[]` (not an error)                                      |
| 12  | `load("developer")` (backward compat)         | Same as before, level 2 manifest                         |
| 13  | `load("developer", 3)` (backward compat)      | Level 3 manifest                                         |
| 14  | `load("developer")` called twice              | Second call hits cache (fast path via getSoul)           |
| 15  | `getAllSouls()` (backward compat)             | List of soul names from disk scan                        |
| 16  | `enumerateSouls()` (backward compat)          | Array of EnumeratedSoul entries                          |
| 17  | `findMatchingSouls(/dev/i)` (backward compat) | Array of matching soul names                             |
| 18  | Concurrent `loadSoul("dev")` × 2              | Both do I/O, last cache write wins (harmless)            |

---

## 12. Risks

| Risk                                                               | Impact                                              | Mitigation                                                                    |
| ------------------------------------------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Cache key collision between search paths**                       | Silent incorrect resolution                         | First-found-wins documented + debug log on collision                          |
| **`loadSoul` always-disk on repeat** (resolved)                    | Redundant I/O per command                           | Backward-compat `load` shim checks `getSoul` cache first                      |
| **`enumerateSouls` 9× I/O** (resolved)                             | Latency for /souls command                          | `loadAllSouls(1)` — only reads `soul.json` per soul                           |
| **`Effect.log*` not visible**                                      | Silent debugging                                    | Default ConsoleLogger always works. Debug-level needs `PI_EXTENSIONS_DEBUG=1` |
| **`Path.basename` not in scope**                                   | Compilation error                                   | Add `Path` import from `@effect/platform` — already transitive dep            |
| **Cache entry level vs requested level mismatch**                  | `getSoul` returns partial data                      | `getSoul` checks `cachedLevel >= requestedLevel`, fails if not                |
| **`resolveSoulPath` returns name instead of path**                 | `path.basename("developer")` → `"developer"` (same) | Works correctly — basename of a name is the name itself                       |
| **Consumer behavior change from `load` to `loadSoul` + `getSoul`** | Two-step pattern in future code                     | Keep backward-compat shims; new consumers adopt the split naturally           |

---

## 13. Implementation-Ready Meta-Prompt

### Goal

Edit **only** `src/loader.ts` to add 4 new public methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) and keep the 4 existing methods as backward-compatible thin wrappers. Change cache semantics from per-level user-input keys to normalized `path.basename(resolvedDir)` keys. Use `Effect.log*` instead of `console.*` everywhere. Never silently swallow errors.

### Evidence (source-backed)

- **Current cache init:** `loader.ts` line 47 — `Ref.make<Map<string, SoulManifest>>(new Map())`
- **Current cache key:** line 141 — `` `${soulPath}:${level}` `` — uses UNRESOLVED user input
- **Current error remapping:** lines 229-268 — `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` + `catchAllCause`
- **Existing `parseManifest`:** `soul-fs.ts:53-205` — handles camelCase→snake_case, defaults, sensors/actuators
- **Existing `expandHome`:** `soul-fs.ts:36-47` — tilde expansion via `Path.Path`
- **`SOUL_SEARCH_PATHS`:** `loader.ts:8-13` — 4 paths
- **`SoulManifest` type:** `types.ts:116-152` — all fields + optional content fields
- **Error types:** `errors.ts:1-40` — 4 internal + 1 public `SoulLoadError`
- **Consumers:** `commands.ts:4`, `tools.ts:5`, `events.ts:4` — all `import { SoulSpecLoader } from "@/src/loader"`

### Success Criteria

1. `npx tsc --noEmit --strict` passes with zero errors
2. New API: `getSoul`, `loadAllSouls`, `listSouls`, `loadSoul` returned from service
3. Private helpers: `expandHomeDir`, `resolveSoulPath`, `filterByLevel`
4. Old API present: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls` (backward-compat shims)
5. Cache key = `path.basename(resolvedDir)` via `Path.Path` service (not user input, not raw name)
6. Cache entry includes `cachedLevel` metadata for level-availability checks
7. `getSoul` is pure cache lookup — `Effect<A, SoulLoadError, never>`, no `FileSystem` usage
8. `listSouls` returns `[]` on empty cache (not an error)
9. `getSoul` fails with `SoulLoadError` on cache miss or insufficient cachedLevel
10. `loadSoul` always reads from disk, accepts optional `level` param (default 3)
11. `loadAllSouls` accepts optional `level` param (default 1)
12. Backward-compat `load` shim checks `getSoul` cache first before calling `loadSoul`
13. `enumerateSouls` delegates to `loadAllSouls(1)` — lightweight crawl
14. No `console.*` anywhere — all migrated to `Effect.log*`
15. No `Effect.catchAllCause(() => Effect.succeed(default))` — all catchAllCause log + re-fail
16. Shadowing detected in `getAllSoulsInternal` logs `Effect.logDebug` warning

### Hard Constraints

1. **Only `src/loader.ts`** — no other file touched
2. **No new dependencies** — add `Path` from `@effect/platform` (already transitive)
3. **Effect v3 names** — `catchAll`, not `catch`; `catchAllCause`, not `catchCause`
4. **`SoulLoadError` contract preserved** — all public methods produce `Effect<A, SoulLoadError, R>`
5. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
6. **`strict: true`** — no implicit `any`, no unchecked index access
7. **`Effect.Service` pattern unchanged** — keep `effect: Effect.gen(function* () { ... })`

### Suggested Implementation Steps

1. Add `import { Path } from "@effect/platform"` to imports
2. Add `CacheEntry` interface outside the service (or inside, scoped)
3. Add `filterByLevel` pure function outside the service
4. Inside the service: `const pathSvc = yield* Path.Path;` after `const fs`
5. Change cache init to `Ref.make<Map<string, CacheEntry>>(new Map())`
6. Add `loadSoul(soulName, level=3)` — resolve path → `path.basename` → read JSON → parse → read content files based on level → cache → return
7. Add `loadAllSouls(level=1)` — crawl paths → `loadSoul` each with best-effort catch → return array
8. Add `getSoul(soulName, level=2)` — cache lookup → check cachedLevel → filterByLevel → fail if miss
9. Add `listSouls(level=1)` — cache dump → filterByLevel each → return array (empty if no entries)
10. Rewrite `load` as backward-compat shim: check `getSoul` cache → on miss call `loadSoul` → filterByLevel → error remapping
11. Keep `getAllSouls` shim: unchanged logic, migrate `console.*` → `Effect.log*`
12. Rewrite `enumerateSouls` shim: delegate to `loadAllSouls(1)` → map to `EnumeratedSoul[]`
13. Keep `findMatchingSouls` shim: unchanged logic, migrate `console.*` → `Effect.log*`
14. Update return statement — new methods first, then old ones
15. Add `pathSvc.basename()` call in `resolveSoulPath` or inline in cache key logic
16. Add `Effect.logDebug` warning in `getAllSoulsInternal` when `seen.has(entry)` (collision)
17. Replace all `console.debug`/`console.error` in old method error paths with `Effect.log*`

### Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # zero errors
```

### Stop / Escalation Rules

- **If `load` shim requires changes to consumer-facing error format** → STOP. `SoulLoadError` format must be preserved exactly.
- **If `loadAllSouls` crawl requires new imports beyond `Path`** → STOP. All needed imports already in file.
- **If any consumer file needs changes for compilation** → STOP. Old API must compile unchanged.
- **If `Path.basename` doesn't exist in Effect v3.x** → Use `pathSvc.basename` — check at `~/.effect/packages/effect/src/`. Fall back to extracting directory name via string operations.
- **If `Effect.log*` doesn't compile** → Check `effect` package import. Fall back to `console.*` with a `TODO` comment.

### Output Expectation

A single edited file: `src/loader.ts` with:

- New methods at the top of the return block
- Old methods as backward-compat shims below
- Private helpers in the closure scope
- `filterByLevel` as a local pure function
- `CacheEntry` interface for cache metadata
- All existing exports (`SoulSpecLoader`, `EnumeratedSoul`) preserved
- TypeScript strict mode passing
- All `console.*` migrated to `Effect.log*`
