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
- Cache stores whatever level was loaded. `getSoul` can only filter **down** from cached level — calling `getSoul("dev", 3)` after `loadSoul("dev", 1)` returns a manifest with only level-1 fields populated (content fields = undefined). This is structurally valid since all content fields are `string \| undefined`.
- If a caller needs level 3 after loading level 1, they call `loadSoul("dev", 3)` which re-reads from disk and overwrites the cache entry.

```typescript
const loadSoul = (soulName: string, level: number = 3) => {
  return Effect.gen(function* () {
    const soulPath = yield* resolveSoulPath(soulName);
    const pathSvc = yield* Path.Path;
    const cacheKey = pathSvc.basename(soulPath);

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

    // Cache stores the loaded manifest with its level metadata
    yield* Ref.update(cache, (m) => new Map(m).set(cacheKey, { manifest, cachedLevel: level }));

    return manifest;
  });
};
```

### B. Backward-compat `load` shim: cache-first

**Decision:** The shim checks `getSoul` cache first, only calls `loadSoul` on miss.

```typescript
const load = (soulPath: string, level: number = 2) => {
  return Effect.gen(function* () {
    // Fast path: check cache first
    const cached = yield* getSoul(soulPath, level).pipe(
      Effect.catchAll(() => Effect.succeed(null as SoulManifest | null)),
    );
    if (cached) return cached;

    // Slow path: load from disk
    return yield* loadSoul(soulPath, level).pipe(
      Effect.map((manifest) => filterByLevel(manifest, level)),
      // ... error remapping follows
    );
  }).pipe(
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

**Rationale:** Preserves existing repeat-call performance. Avoids the "every /soul command re-reads all files from disk" trap.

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

**Error contract:** `Effect<SoulManifest, SoulLoadError, never>` — cache-only, no I/O.

### D. Cache key: `path.basename(resolvedDir)`

**Decision:** Derive cache key from resolved directory's basename via `Path.Path` service.

| Input to `loadSoul`           | Resolved path                 | Cache key     |
| ----------------------------- | ----------------------------- | ------------- |
| `"developer"`                 | `~/.pi/agent/souls/developer` | `"developer"` |
| `"dev"` (partial match)       | `~/.pi/agent/souls/developer` | `"developer"` |
| `"/home/user/custom/my-soul"` | `/home/user/custom/my-soul`   | `"my-soul"`   |
| `"./souls/dev"`               | `/cwd/souls/dev`              | `"dev"`       |

### E. Cache key collision: first-found-wins + warning log

**Decision:** Document "first-found-wins" behavior explicitly. Log `Effect.logDebug` warning when shadowing is detected.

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

### F. `listSouls` / `getSoul` asymmetry

**Decision:** Accept the asymmetry, document the rationale.

- `getSoul("foo")` on cache miss → `SoulLoadError`: caller forgot `loadSoul`.
- `listSouls()` on empty cache → `[]`: no souls loaded yet is a normal state.

### G. Concurrent fiber safety: accept the race

**Decision:** Document that simultaneous `loadSoul` calls may both perform I/O. Harmless (static files, last-write-wins). No deduplication guard.

### H. `Effect.log*` migration

**Decision:** Replace all 7 `console.*` calls with `Effect.log*`. Validated: `LoggerLayer` already wired in extension entry point. Debug logs visible with `PI_EXTENSIONS_DEBUG=1`.

| Current                                 | Migration                       |
| --------------------------------------- | ------------------------------- |
| `console.debug` (expected error)        | `yield* Effect.logDebug(...)`   |
| `console.error` (die-type defect)       | `yield* Effect.logError(...)`   |
| `console.debug` (catchAllCause non-die) | `yield* Effect.logWarning(...)` |

### I. Zero silent swallowing

**Decision:** Never use `Effect.catchAllCause(() => Effect.succeed(default))`. All `catchAllCause` blocks must log the error AND re-fail with `SoulLoadError`.

---

## 3. Revised API Surface

### Service Structure

```
SoulSpecLoader (Effect.Service)
├── State:
│   └── cache = Ref<Map<string, CacheEntry>>
│
├── Private helpers:
│   ├── expandHomeDir(p)             — thin wrapper
│   ├── resolveSoulPath(soulName)    — 3-step resolver (existing, unchanged)
│   ├── getSoulOffers(soulName)      — partial match + all souls (existing, unchanged)
│   ├── filterByLevel(manifest, level) → filtered copy
│   ├── getAllSoulsInternal()        — crawl paths (existing)
│   ├── findMatchingSoulsInternal()  — regex filter (existing)
│   └── loadInternal()               — REMOVED (replaced by loadSoul + getSoul)
│
├── NEW Public API:
│   ├── loadSoul(soulName, level=3)  → disk → cache → manifest
│   ├── loadAllSouls(level=1)        → crawl → loadSoul each → best-effort
│   ├── getSoul(soulName, level=2)   → cache → filter → fail if miss
│   └── listSouls(level=1)           → cache dump → filter each
│
├── Backward-compat shims:
│   ├── load(soulPath, level=2)      → cache? → loadSoul → filter → error remap
│   ├── getAllSouls()                → getAllSoulsInternal → error remap
│   ├── enumerateSouls()             → loadAllSouls(1) → best-effort wrap
│   └── findMatchingSouls(pattern)   → findMatchingSoulsInternal → error remap
│
└── return { getSoul, loadAllSouls, listSouls, loadSoul, load, getAllSouls, enumerateSouls, findMatchingSouls } as const;
```

### TypeScript Signatures

```typescript
interface CacheEntry {
  readonly manifest: SoulManifest;
  readonly cachedLevel: number;
}

declare const loadSoul: (
  soulName: string,
  level?: number,
) => Effect.Effect<SoulManifest, SoulLoadError, FileSystem | Path>;

declare const loadAllSouls: (
  level?: number,
) => Effect.Effect<SoulManifest[], SoulLoadError, FileSystem | Path>;

declare const getSoul: (
  soulName: string,
  level?: number,
) => Effect.Effect<SoulManifest, SoulLoadError, never>;

declare const listSouls: (level?: number) => Effect.Effect<SoulManifest[], SoulLoadError, never>;

// Backward-compat (unchanged signatures)
declare const load: (
  soulPath: string,
  level?: number,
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

**Type safety:** Spread `{ ...manifest }` preserves all readonly fields. Overriding `soul_content` with `string | undefined` is valid since the field type is `string | undefined`. No type assertions needed.

---

## 5. Cache Design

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
const pathSvc = yield * Path.Path;
const cacheKey = pathSvc.basename(soulPath);
```

### Lifecycle

| Operation                  | Cache read               | Cache write                       |
| -------------------------- | ------------------------ | --------------------------------- |
| `loadSoul("dev", 2)`       | No                       | Yes — key `"developer"`, level 2  |
| `loadSoul("dev", 3)`       | No                       | Yes — overwrites key with level 3 |
| `getSoul("developer", 2)`  | Yes — found              | No                                |
| `getSoul("developer", 3)`  | Yes — checks cachedLevel | No                                |
| `listSouls(1)`             | Yes — iterates all       | No                                |
| `loadAllSouls(1)`          | No                       | Yes — one per discovered soul     |
| `load("dev", 2)` fast path | Yes — getSoul first      | No (if cached)                    |
| `load("dev", 2)` slow path | No                       | Yes (via loadSoul)                |

### Cache Upgrade

A soul cached at level 1 can be upgraded by calling `loadSoul("dev", 3)`. `getSoul` will fail with a descriptive error if the cached level is insufficient, telling the caller what to do.

---

## 6. Error Handling Strategy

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

### Cache-Miss Error Messages

```
getSoul("dev") with empty cache:
  → Soul "dev" not loaded yet. Call loadSoul() or loadAllSouls() first.

getSoul("dev", 3) with level-1 cached entry:
  → Soul "dev" was loaded at level 1, cannot serve level 3.
     Call loadSoul("dev", 3) first.

getSoul("dev", 3) with level-2 cached entry:
  → Soul "dev" was loaded at level 2, cannot serve level 3.
     Call loadSoul("dev", 3) first.
```

---

## 7. Constraints and Non-Goals

### Hard Constraints

1. **Only `src/loader.ts` is edited** — no changes to consumers, types, errors, soul-fs.ts
2. **`yield* SoulSpecLoader` injection pattern must still work**
3. **`SoulLoadError` contract preserved** — consumers handle via `catchTag("SoulLoadError")`
4. **Imports from soul-fs.ts stay the same**
5. **`SOUL_SEARCH_PATHS` constant stays**
6. **TypeScript strict mode** — `tsc --noEmit --strict` passes
7. **Effect v3 names** — `catchAll`, `catchAllCause`, `catchAllDefect`
8. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
9. **No `console.*`** — all migrated to `Effect.log*`
10. **No new dependencies** — `Path` from `@effect/platform` already transitive

### Non-Goals

- ❌ Do NOT update consumer files — future task
- ❌ Do NOT change error types in errors.ts
- ❌ Do NOT change SoulManifest type in types.ts
- ❌ Do NOT add tests
- ❌ Do NOT add `Effect.fn` (use `Effect.gen`)
- ❌ Do NOT add `Effect.Cache` (stay with `Ref<Map>`)
- ❌ Do NOT add in-flight load deduplication
- ❌ Do NOT change the `Effect.Service` pattern

---

## 8. Imports

```typescript
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import { Path } from "@effect/platform"; // NEW
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

---

## 9. Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # Zero errors
```

### Structural Checks

- [ ] `getSoul` is pure cache lookup — no `FileSystem` usage, `Effect<A, SoulLoadError, never>`
- [ ] `loadSoul` always reads from disk, accepts optional `level` (default 3)
- [ ] `loadAllSouls` is best-effort per soul — failures log + skip
- [ ] `listSouls` returns `[]` on empty cache (not an error)
- [ ] `getSoul` fails with `SoulLoadError` on cache miss with descriptive message
- [ ] `getSoul` checks `cachedLevel >= requestedLevel` — fails if insufficient
- [ ] All new public methods produce `Effect<A, SoulLoadError, R>`
- [ ] No `console.*` anywhere — all `Effect.log*`
- [ ] Cache key = `Path.basename(resolvedDir)` not user input
- [ ] Cache value includes `cachedLevel`
- [ ] Backward-compat `load` shim checks `getSoul` cache first
- [ ] Backward-compat `enumerateSouls` delegates to `loadAllSouls(1)`
- [ ] No `Effect.catchAllCause(() => Effect.succeed(default))` — all log + re-fail
- [ ] Shadowing detection logs `Effect.logDebug` warning

---

## 10. Implementation-Ready Meta-Prompt

### Goal

Edit **only** `src/loader.ts` to add 4 new public methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) and keep the 4 existing methods as backward-compatible thin wrappers. Change cache semantics from per-level user-input keys to normalized `path.basename(resolvedDir)` keys. Use `Effect.log*` instead of `console.*` everywhere. Never silently swallow errors.

### Evidence (source-backed)

- **Current cache init:** `loader.ts` line 47 — `Ref.make<Map<string, SoulManifest>>(new Map())`
- **Current cache key:** line 141 — `` `${soulPath}:${level}` `` — uses UNRESOLVED user input
- **Current error remapping:** lines 229-268 — `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` + `catchAllCause`
- **Existing `parseManifest`:** `soul-fs.ts:53-205`
- **Existing `expandHome`:** `soul-fs.ts:36-47`
- **`SOUL_SEARCH_PATHS`:** `loader.ts:8-13`
- **`SoulManifest` type:** `types.ts:116-152`
- **Error types:** `errors.ts:1-40`
- **Consumers:** `commands.ts:4`, `tools.ts:5`, `events.ts:4`

### Success Criteria

1. `npx tsc --noEmit --strict` passes
2. New API: `getSoul`, `loadAllSouls`, `listSouls`, `loadSoul` returned
3. Private helpers: `expandHomeDir`, `resolveSoulPath`, `filterByLevel`
4. Old API present: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls` (shims)
5. Cache key = `path.basename(resolvedDir)` via `Path.Path`
6. Cache entry includes `cachedLevel`
7. `getSoul` is pure cache lookup — `Effect<A, SoulLoadError, never>`
8. `listSouls` returns `[]` on empty cache
9. `getSoul` fails on cache miss or insufficient cachedLevel
10. `loadSoul` always reads from disk, accepts optional `level` (default 3)
11. `loadAllSouls` accepts optional `level` (default 1)
12. Backward-compat `load` checks cache first
13. `enumerateSouls` delegates to `loadAllSouls(1)`
14. No `console.*` anywhere — all `Effect.log*`
15. No `catchAllCause(() => Effect.succeed(default))` — all log + re-fail
16. Shadowing detected logs `Effect.logDebug` warning

### Hard Constraints

1. **Only `src/loader.ts`** — no other files
2. **No new dependencies** — `Path` from `@effect/platform` (already transitive)
3. **Effect v3 names** — `catchAll`, `catchAllCause`, `catchAllDefect`
4. **`SoulLoadError` contract preserved** — all produce `Effect<A, SoulLoadError, R>`
5. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
6. **`strict: true`**
7. **`Effect.Service` pattern unchanged**

### Implementation Steps

1. Add `import { Path } from "@effect/platform"` to imports
2. Add `CacheEntry` interface
3. Add `filterByLevel` pure function
4. Inside service: `const pathSvc = yield* Path.Path;`
5. Change cache init to `Ref.make<Map<string, CacheEntry>>(new Map())`
6. Add `loadSoul(soulName, level=3)` — resolve → basename → parse → read content by level → cache → return
7. Add `loadAllSouls(level=1)` — crawl → loadSoul each (best-effort) → return array
8. Add `getSoul(soulName, level=2)` — cache lookup → check cachedLevel → filterByLevel → fail if miss
9. Add `listSouls(level=1)` — cache dump → filterByLevel each → return array
10. Rewrite `load` shim: check getSoul cache → on miss call loadSoul → filterByLevel → error remap
11. Keep `getAllSouls` shim: migrate console._ → Effect.log_
12. Rewrite `enumerateSouls` shim: delegate to `loadAllSouls(1)`
13. Keep `findMatchingSouls` shim: migrate console._ → Effect.log_
14. Update return — new methods first, then old ones
15. Add shadowing warning in `getAllSoulsInternal`
16. Replace all `console.*` with `Effect.log*`

### Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict
```

### Stop / Escalation Rules

- **`SoulLoadError` format must be preserved exactly** — STOP if shim changes it
- **No new imports beyond `Path`** — STOP if needed
- **Old API must compile unchanged** — STOP if consumers need changes
- **`Effect.log*` should compile** — fall back to `console.*` with TODO if not
