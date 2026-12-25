# TP-005: New API Surface on `src/loader.ts` — Final Handoff Plan

## 1. What the Change Should Do

**Goal:** Replace the existing 4-method public API (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`) on `SoulSpecLoader` with a cleaner 4-method API (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) that fixes two fundamental design problems:

| Problem                | Current behavior                                                                       | New behavior                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Cache granularity**  | Cache key = `"${soulPath}:${level}"` — same soul loaded at L1 and L3 = 2 cache entries | Cache key = soul name only, stores fully-loaded manifest (level 3). Level filtering applied on read   |
| **Loading vs reading** | `load()` does everything (path resolution + I/O + caching + level filtering)           | Split: `loadSoul` (I/O + cache), `getSoul` (cache read + filter), `loadAllSouls` (bulk crawl + cache) |

### New Public API Methods

| Method                      | Signature                                                   | What it does                                                                                                        |
| --------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `loadSoul(soulName)`        | `Effect<SoulManifest, SoulLoadError, FileSystem \| Path>`   | Resolves path, parses manifest, reads all content files (level 3), caches full manifest. Returns the full manifest. |
| `loadAllSouls()`            | `Effect<SoulManifest[], SoulLoadError, FileSystem \| Path>` | Crawls all `SOUL_SEARCH_PATHS`, calls `loadSoul` for each discovered soul. Returns array of manifests.              |
| `getSoul(soulName, level?)` | `Effect<SoulManifest, SoulLoadError, never>`                | Pure cache lookup. Returns level-filtered manifest. Default level = 2. Fails with `SoulLoadError` if not cached.    |
| `listSouls(level?)`         | `Effect<SoulManifest[], SoulLoadError, never>`              | Pure cache lookup. Returns level-filtered manifests for all cached souls. Default level = 1.                        |

### New Private Helpers

| Helper                      | Usage                                 | Notes                                                       |
| --------------------------- | ------------------------------------- | ----------------------------------------------------------- |
| `expandHomeDir(p)`          | Expand `~` to home dir                | Thin wrapper around `expandHome` from soul-fs.ts            |
| `resolveSoulPath(soulName)` | Resolve soul name → directory path    | Reuses existing logic                                       |
| `parseManifest(data)`       | Parse raw JSON → typed `SoulManifest` | References `parseManifest` from soul-fs.ts (not duplicated) |

### Level Filtering Semantics (for `getSoul` / `listSouls`)

| Level | What's included                                                                           |
| ----- | ----------------------------------------------------------------------------------------- |
| 1     | Metadata only — base SoulManifest fields, **no** `soul_content`, `identity_content`, etc. |
| 2     | Level 1 + `soul_content` + `identity_content`                                             |
| 3     | Full manifest — all content fields                                                        |

---

## 2. What the External Reference Teaches

### 2.1 SoulSpec v0.5 Progressive Disclosure

The spec defines exactly 3 levels. Current `loadInternal` is faithful to the spec. The new API preserves these semantics but applies them **on read** (filtering) rather than **on load** (loading only what's needed).

### 2.2 Effect-TS Pattern Reference

| Pattern                                 | How it applies                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **`Effect.Service`**                    | Existing pattern — class extends `Effect.Service<...>()(...)`. Internal closure-scoped methods + returned `{ ... } as const`  |
| **`Data.TaggedError`**                  | 4 internal errors + 1 public `SoulLoadError` already defined. New methods use same error remapping pattern                    |
| **`Effect.catchTags`**                  | Current `load` uses `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` — new methods follow same pattern |
| **`Effect.catchAllCause`**              | Final safety net for defects/interruptions. Use `Cause.pretty` for logging                                                    |
| **`Effect.log` instead of `console.*`** | Replace `console.debug` / `console.error` with `Effect.logDebug` / `Effect.logError`                                          |
| **`Ref<Map>` caching**                  | Current pattern is correct for static file content. Just change key semantics                                                 |

### 2.3 Consumer Boundary

Existing consumers (commands.ts, tools.ts, events.ts) use `runtime.runPromise()` with try-catch. The new loader API doesn't change that boundary — it only changes what's _inside_ the Effect pipeline. The `SoulLoadError` contract consumers already handle via `catchTag("SoulLoadError", ...)` remains unchanged.

---

## 3. What the Local Codebase Implies

### 3.1 Current Architecture

```
SoulSpecLoader (Effect.Service)
├── Internal (error-throwing, caught by public wrappers):
│   ├── getSoulOffers(soulName)              — partial match + full list for suggestions
│   ├── resolveSoulPath(soulName)            — direct path → search paths → partial match
│   ├── getAllSoulsInternal()                — crawl SOUL_SEARCH_PATHS, find soul.jsons
│   ├── findMatchingSoulsInternal(pattern)   — regex filter on getAllSoulsInternal
│   └── loadInternal(soulPath, level)        — resolve → parse → progressive read → cache
│
├── Public (error-remapping wrappers):
│   ├── load(soulPath, level=2)              — loadInternal + catchTags + catchAllCause
│   ├── getAllSouls()                        — getAllSoulsInternal + catchTags + catchAllCause
│   ├── enumerateSouls()                     — getAllSouls + per-soul load(1) with best-effort
│   └── findMatchingSouls(pattern)           — findMatchingSoulsInternal + catchAllCause
│
└── State: Ref<Map<string, SoulManifest>>   — key = "${path}:${level}"
```

### 3.2 Dependencies

Current imports that stay unchanged:

```typescript
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

**All imports are safe** — no circular deps. `events.ts` already imports `expandHome` from `soul-fs.ts` directly.

### 3.3 Consumer Inventory

| Consumer      | Methods used                            | Error handling              |
| ------------- | --------------------------------------- | --------------------------- |
| `commands.ts` | `load`, `getAllSouls`, `enumerateSouls` | `catchTag("SoulLoadError")` |
| `tools.ts`    | `load`, `enumerateSouls`                | `catchTag("SoulLoadError")` |
| `events.ts`   | `load`, `getAllSouls`                   | `catchTag("SoulLoadError")` |

### 3.4 Current Cache Problems

- Same soul loaded at L1 and L3 = two cache entries
- Cache miss on every new level request even if soul is already cached at a higher level
- Cache grows linearly with `souls × level` instead of `souls`

### 3.5 Type System Constraints

- `erasableSyntaxOnly: true` — no `enum` keyword
- `strict: true`, `noUnusedLocals`, `noUnusedParameters`
- `SoulManifest` content fields are `optional` — safe to omit at lower levels
- `SoulManifest` uses `readonly` — need to construct new object for filtering (not mutate)

### 3.6 Error Architecture

```
Internal errors:
  SoulNotFoundError   → soul path resolution failure
  NoSoulsFoundError   → no souls in any search path
  ManifestParseError  → JSON parse failure
  FileSystemError     → I/O failure

Public error (consumers handle this one):
  SoulLoadError       → re-mapped from all 4 above
```

---

## 4. Recommended Approach

### 4.1 Backward Compatibility Decision

**RECOMMENDATION: Add new API + keep old API as thin wrappers (not breaking callers).**

Rationale:

- 3 consumers exist with known injection patterns
- Shims are ~2 lines each
- Breaking callers creates compilation noise that makes testing the new API harder
- Adding shims costs nothing extra since `src/loader.ts` is the only file being edited

Old methods become thin wrappers:

```
load(soulPath, level)        → loadSoul(soulPath) → filterByLevel(manifest, level) + error remapping
getAllSouls()                → getAllSoulsInternal() + error remapping (scan disk, not cache)
enumerateSouls()             → loadAllSouls() + per-soul best-effort wrapping
findMatchingSouls(pattern)   → getAllSoulsInternal() + regex filter + error remapping
```

### 4.2 Cache Design

- **Key:** `soulName` (directory name string, not full path)
- **Storage:** Always store fully-loaded manifest (level 3). Level filtering happens on read.
- **Why soulName:** Consumers reference souls by name, a soul appears once regardless of search path, simplifies lookup

```typescript
// In the service effect:
const cache = yield * Ref.make<Map<string, SoulManifest>>(new Map());

// On load:
yield * Ref.update(cache, (m) => new Map(m).set(soulName, fullManifest));

// On get:
const currentCache = yield * Ref.get(cache);
const manifest = currentCache.get(soulName);
if (!manifest)
  return (
    yield *
    Effect.fail(
      new SoulLoadError({ message: `Soul "${soulName}" not loaded. Call loadSoul() first.` }),
    )
  );
return filterByLevel(manifest, level);
```

### 4.3 Level Filtering

Construct a new object explicitly per level (type-safe, no mutations):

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
    // avatar_path stays at all levels (it's a path reference, not content)
  };
}
```

### 4.4 Error Handling for New Methods

Public methods follow same pattern as current code but use `Effect.log*` instead of `console.*`:

```typescript
internalOperation.pipe(
  Effect.catchTags({
    SoulNotFoundError: (e) => Effect.fail(new SoulLoadError({...})),
    ManifestParseError: (e) => Effect.fail(new SoulLoadError({...})),
    FileSystemError: (e) => Effect.fail(new SoulLoadError({...})),
  }),
  Effect.catchAllCause((cause) => {
    yield* Effect.logError("Defect loading soul", Cause.pretty(cause));
    return Effect.fail(new SoulLoadError({ message: "Unexpected error", cause }));
  }),
)
```

### 4.5 `loadAllSouls` — Best-Effort Crawl

```typescript
const loadAllSouls = () => {
  return Effect.gen(function* () {
    const results: SoulManifest[] = [];
    const seen = new Set<string>();

    for (const base of SOUL_SEARCH_PATHS) {
      const resolvedBase = yield* expandHome(base);
      const baseExists = yield* fs.exists(resolvedBase);
      if (!baseExists) continue;

      const entries = yield* fs.readDirectory(resolvedBase);
      for (const entry of entries) {
        if (seen.has(entry)) continue;
        const soulJsonPath = `${resolvedBase}/${entry}/soul.json`;
        const hasSoul = yield* fs.exists(soulJsonPath);
        if (hasSoul) {
          seen.add(entry);
          const result = yield* loadSoul(entry).pipe(
            Effect.catchAll((e) => {
              yield * Effect.logDebug(`Failed to load soul "${entry}": ${e.message}`);
              return Effect.succeed(null as SoulManifest | null);
            }),
          );
          if (result) results.push(result);
        }
      }
    }

    if (results.length === 0) {
      return yield* Effect.fail(
        new SoulLoadError({ message: "No souls found in any search path." }),
      );
    }

    return results;
  });
};
```

### 4.6 `loadSoul` — Always From Disk

```typescript
const loadSoul = (soulName: string) => {
  return Effect.gen(function* () {
    // Always loads from disk (cache is for getSoul)
    const soulPath = yield* resolveSoulPath(soulName);
    const manifestPath = `${soulPath}/soul.json`;
    const raw = yield* readJsonFile<Record<string, unknown>>(fs, manifestPath);
    const manifest = parseManifest(raw);

    // Read all content files (level 3)
    const files = manifest.files;
    if (files.soul) manifest.soul_content = yield* readTextFile(fs, `${soulPath}/${files.soul}`);
    if (files.identity)
      manifest.identity_content = yield* readTextFile(fs, `${soulPath}/${files.identity}`);
    if (files.agents)
      manifest.agents_content = yield* readTextFile(fs, `${soulPath}/${files.agents}`);
    if (files.style) manifest.style_content = yield* readTextFile(fs, `${soulPath}/${files.style}`);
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
    if (files.avatar) {
      const avatarPath = `${soulPath}/${files.avatar}`;
      if (yield* fs.exists(avatarPath)) manifest.avatar_path = avatarPath;
    }

    yield* Ref.update(cache, (m) => new Map(m).set(soulName, manifest));
    return manifest;
  });
};
```

### 4.7 Private Helper Clarification

- **`parseManifest`** and **`expandHome`**: Already imported from soul-fs.ts. "Private" means they stay as closure-scoped references, not re-exported.
- **`resolveSoulPath`**: Already internal. Should remain.
- **`expandHomeDir`**: Thin wrapper `const expandHomeDir = expandHome` for naming consistency.

---

## 5. Likely Code Structure

```
loader.ts (~350 lines)
├── imports (unchanged)
├── SOUL_SEARCH_PATHS (unchanged)
├── EnumeratedSoul type (unchanged)
├── getErrorMessage, formatSoulOffers (unchanged)
├── SoulSpecLoader Effect.Service:
│   ├── fs = yield* FileSystem
│   ├── cache = yield* Ref.make<Map<string, SoulManifest>>(new Map())
│   │
│   ├── ── Private helpers ──
│   ├── expandHomeDir = expandHome
│   ├── resolveSoulPath (existing, updated)
│   ├── filterByLevel(manifest, level) → filtered manifest
│   ├── getSoulOffers (unchanged)
│   │
│   ├── ── NEW Public API ──
│   ├── loadSoul(soulName)           → disk → cache → return full
│   ├── loadAllSouls()               → crawl → loadSoul each → best-effort
│   ├── getSoul(soulName, level=2)   → cache → filterByLevel
│   ├── listSouls(level=1)           → cache dump → filterByLevel each
│   │
│   ├── ── Backward compat shims ──
│   ├── load(soulPath, level=2)      → loadSoul → filterByLevel → error remapping
│   ├── getAllSouls()                → getAllSoulsInternal + error remapping (scan disk)
│   ├── enumerateSouls()             → loadAllSouls → per-soul best-effort
│   └── findMatchingSouls(pattern)   → getAllSoulsInternal + regex + error remapping
│   │
│   └── return { getSoul, loadAllSouls, listSouls, loadSoul, load, getAllSouls, enumerateSouls, findMatchingSouls } as const;
```

---

## 6. Constraints and Non-Goals

### Hard Constraints

1. **Only `src/loader.ts` is edited** — no changes to consumers, types, errors, soul-fs.ts, or any other file
2. **`yield* SoulSpecLoader` injection pattern must still work** — consumers reference the class, not individual methods
3. **`SoulLoadError` contract must be preserved** — consumers handle via `catchTag("SoulLoadError")`
4. **Imports from soul-fs.ts stay the same** — `expandHome`, `parseManifest`, `readJsonFile`, `readTextFile`
5. **`SOUL_SEARCH_PATHS` constant stays** — unchanged
6. **TypeScript strict mode** — `tsc --noEmit --strict` must pass
7. **Effect v3 names** — use `catchAll`, `catchAllCause`, `catchAllDefect` (not v4 names)
8. **No `console.*` in new code** — use `Effect.log`, `Effect.logDebug`, `Effect.logError`

### Non-Goals

- ❌ Do NOT update consumer files (commands.ts, tools.ts, events.ts) — future task
- ❌ Do NOT change error types in errors.ts
- ❌ Do NOT change SoulManifest type in types.ts
- ❌ Do NOT add tests
- ❌ Do NOT restructure the `Effect.Service` pattern
- ❌ Do NOT migrate `console.*` in backward-compat shims — only new code uses `Effect.log`
- ❌ Do NOT add new dependencies
- ❌ Do NOT remove the old public API methods (backward compat)

---

## 7. Validation

### Primary

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # Zero errors
```

### Structural Checks

- [ ] `getSoul` is pure cache lookup (no `FileSystem` usage in its pipeline)
- [ ] `loadSoul` always reads from disk (no cache check at start)
- [ ] `loadAllSouls` is best-effort per soul — individual failures don't abort the crawl
- [ ] `listSouls` returns empty array when cache is empty (not an error)
- [ ] `getSoul` fails with `SoulLoadError` when soul not cached (not a crash)
- [ ] All new public methods produce `Effect<A, SoulLoadError, R>` error channel
- [ ] No `console.*` in new code — all replaced with `Effect.log*`
- [ ] Backward-compat `load` method still handles `SoulLoadError` remapping correctly
- [ ] Cache key is `soulName` (directory name), not full path
- [ ] Level filtering creates clones (doesn't mutate cached manifest)
- [ ] `expandHomeDir` is a thin wrapper, not a copy-paste of `expandHome`

### Manual Smoke Tests

1. `loadSoul("developer")` → Full manifest with all content
2. `getSoul("developer", 2)` → Manifest with soul_content + identity_content only
3. `getSoul("developer", 1)` → Metadata only
4. `getSoul("nonexistent")` → `SoulLoadError` ("not loaded. Call loadSoul() first")
5. `loadAllSouls()` → Array of full manifests for all discovered souls
6. `listSouls()` → Array of level-1 manifests for cached souls
7. `load("developer")` → Same as before (backward compat), returns level-2 manifest
8. `load("developer", 3)` → Returns level-3 manifest (different from current per-level cache behavior)
9. `enumerateSouls()` → Works same as before (backward compat)

---

## 8. Risks

| Risk                                      | Impact                                                                                  | Mitigation                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Cache semantics change breaks callers     | `load("dev", 1)` then `load("dev", 3)` — second call won't re-load from disk            | Design: `loadSoul` always reads from disk. Only `getSoul` is pure cache lookup.    |
| `enumerateSouls` backward compat          | Current loads each soul at level 1 only (fast). New shim loads all at level 3 (slower). | Acceptable — souls are small text files. Perf hit is negligible.                   |
| `getAllSouls()` returns cached-only names | Current `getAllSouls()` scans disk every time                                           | Mitigation: `getAllSouls()` shim scans disk via `getAllSoulsInternal()`, not cache |
| `Effect.log` requires Logger layer        | Logs silently dropped without proper logger setup                                       | Check if `logger.ts` provides a layer. `Effect.logDebug` works cross-platform.     |
| TypeScript readonly on filtering          | Spreading `{ ...manifest }` loses readonly constraints                                  | Use explicit construction per level (see §4.3) — no type assertions needed         |

---

## 9. Unresolved Questions & Decisions

### Q1: Should `getSoul` auto-load on cache miss, or fail?

**Decision:** Pure lookup (fail on miss). Easier to add auto-load later than to remove it.

### Q2: `getSoul` default level = 2, `listSouls` default = 1?

**Decision:** Yes — per task spec. Getting a specific soul implies more detail than listing all.

### Q3: `loadSoul` — always from disk or check cache first?

**Decision:** Always from disk. Cache is for `getSoul`. This makes `loadSoul` idempotent.

### Q4: `loadAllSouls` — fail on empty or return empty array?

**Decision:** Fail with `SoulLoadError` if zero souls found (consistent with current `getAllSouls` behavior).

### Q5: `expandHomeDir` — thin wrapper or move `expandHome` into loader?

**Decision:** Thin wrapper `const expandHomeDir = expandHome`. No code duplication.

### Q6: How to handle `SoulManifest` readonly when filtering?

**Decision:** Build filtered manifest explicitly per level (see §4.3). Mutations not needed.

---

## 10. Implementation-Ready Meta-Prompt

Edit **only** `src/loader.ts` to add 4 new public methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) and keep the 4 existing methods as backward-compatible thin wrappers. Change cache semantics from per-level (`"${path}:${level}"`) to per-soul (key = `soulName`), storing fully-loaded manifests and filtering on read. Replace `console.debug`/`console.error` with `Effect.logDebug`/`Effect.logError` in new code only.

### Evidence (source-backed)

- **Current cache:** `loader.ts:47` — `Ref.make<Map<string, SoulManifest>>(new Map())`, key at `loader.ts:141` — `"${soulPath}:${level}"`
- **Current load flow:** `loader.ts:138-211` — `loadInternal` resolves → parses → progressively reads → caches per level
- **Current error remapping:** `loader.ts:229-268` — `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` + `catchAllCause`
- **Existing `parseManifest`:** `soul-fs.ts:53-205` — camelCase→snake_case, defaults, sensors/actuators
- **Existing `expandHome`:** `soul-fs.ts:36-47` — tilde expansion via `Path.Path`
- **`SOUL_SEARCH_PATHS`:** `loader.ts:8-13` — 4 paths
- **`SoulManifest` type:** `types.ts:116-152` — all fields + optional content fields
- **Error types:** `errors.ts:1-40` — 4 internal + 1 public `SoulLoadError`
- **Consumers:** `commands.ts:4`, `tools.ts:5`, `events.ts:4` — all import `SoulSpecLoader`

### Success Criteria

1. `npx tsc --noEmit --strict` passes with zero errors
2. New API surface: `getSoul`, `loadAllSouls`, `listSouls`, `loadSoul` returned from service
3. Private closures: `expandHomeDir`, `resolveSoulPath`, `parseManifest` (as aliases/wrappers)
4. Old API still present: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`
5. Cache key uses soul name only (not path+level)
6. Cache stores fully-loaded manifests; `filterByLevel` applied on read
7. No `console.*` in new code (old shims may keep existing calls)
8. `getSoul` is pure cache lookup — no `FileSystem` usage
9. `loadSoul` always reads from disk

### Hard Constraints

1. **Only `src/loader.ts`** — no other file touched
2. **No new dependencies** — only existing `effect`, `@effect/platform`, `@effect/platform-node`
3. **Effect v3 names** — `catchAll`, not `catch`; `catchAllCause`, not `catchCause`
4. **`SoulLoadError` contract preserved** — all new public methods produce `Effect<A, SoulLoadError, R>`
5. **`erasableSyntaxOnly: true`** — no `enum`, no parameter properties
6. **`strict: true`** — no implicit `any`, no unchecked index access

### Suggested Implementation Steps

1. Add `filterByLevel` helper at the top of the service closure
2. Add `expandHomeDir` thin wrapper
3. Update cache init — `Ref.make<Map<string, SoulManifest>>(new Map())`, key semantics change
4. Add `loadSoul` — resolve path → parse → read all files → cache → return
5. Add `loadAllSouls` — crawl paths → loadSoul each (best-effort per soul)
6. Add `getSoul` — cache lookup → filterByLevel → fail if not cached
7. Add `listSouls` — cache dump → filterByLevel each
8. Rewrite backward compat shims for `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`
9. Update return statement — new methods first, then old ones

### Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # zero errors
```

### Stop / Escalation Rules

- **If `load` shim requires changes to consumer-facing error format** → STOP. `SoulLoadError` format preserved exactly.
- **If `loadAllSouls` crawl requires new imports** → STOP. All needed imports already in file.
- **If any consumer file needs changes for compilation** → STOP. Old API must compile unchanged.
- **If `Effect.log*` doesn't compile** → Check `effect` package import. Fall back to `console.*` with a TODO comment if needed.

### Output Expectation

A single edited file: `src/loader.ts` with:

- New methods at the top of the return block
- Old methods as backward-compat shims below
- Private helpers in the closure scope
- `filterByLevel` as a local function
- All existing exports (`SoulSpecLoader`, `EnumeratedSoul`) preserved
- TypeScript strict mode passing
