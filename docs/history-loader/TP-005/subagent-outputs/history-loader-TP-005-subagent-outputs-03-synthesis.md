# TP-005: Final Handoff Plan — New API Surface on `src/loader.ts`

## 1. What the Change Should Do

**Goal:** Replace the existing 4-method public API (`load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`) on `SoulSpecLoader` with a cleaner 4-method API (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) that fixes two fundamental design problems:

| Problem                | Current behavior                                                                       | New behavior                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Cache granularity**  | Cache key = `"${soulPath}:${level}"` — same soul loaded at L1 and L3 = 2 cache entries | Cache key = soul name only, stores fully-loaded manifest (level 3). Level filtering applied on read   |
| **Loading vs reading** | `load()` does everything (path resolution + I/O + caching + level filtering)           | Split: `loadSoul` (I/O + cache), `getSoul` (cache read + filter), `loadAllSouls` (bulk crawl + cache) |

**New public API methods:**

| Method                      | Signature                                                   | What it does                                                                                                        |
| --------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `loadSoul(soulName)`        | `Effect<SoulManifest, SoulLoadError, FileSystem \| Path>`   | Resolves path, parses manifest, reads all content files (level 3), caches full manifest. Returns the full manifest. |
| `loadAllSouls()`            | `Effect<SoulManifest[], SoulLoadError, FileSystem \| Path>` | Crawls all `SOUL_SEARCH_PATHS`, calls `loadSoul` for each discovered soul. Returns array of manifests.              |
| `getSoul(soulName, level?)` | `Effect<SoulManifest, SoulLoadError, never>`                | Pure cache lookup. Returns level-filtered manifest. Default level = 2. Fails with `SoulLoadError` if not cached.    |
| `listSouls(level?)`         | `Effect<SoulManifest[], SoulLoadError, never>`              | Pure cache lookup. Returns level-filtered manifests for all cached souls. Default level = 1.                        |

**New private helpers:**

| Helper                      | Usage                                 | Notes                                                                                |
| --------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------ |
| `expandHomeDir(p)`          | Expand `~` to home dir                | Thin wrapper around `expandHome` from soul-fs.ts (already exists)                    |
| `resolveSoulPath(soulName)` | Resolve soul name → directory path    | Reuses existing logic — checks direct path, search paths, partial match              |
| `parseManifest(data)`       | Parse raw JSON → typed `SoulManifest` | Already exists as `parseManifest` in soul-fs.ts — should reference it, not duplicate |

**Level filtering semantics (for `getSoul` / `listSouls`):**

| Level | What's included                                                                           |
| ----- | ----------------------------------------------------------------------------------------- |
| 1     | Metadata only — base SoulManifest fields, **no** `soul_content`, `identity_content`, etc. |
| 2     | Level 1 + `soul_content` + `identity_content`                                             |
| 3     | Full manifest — all content fields                                                        |

---

## 2. What the External Reference Teaches

Two key external references inform this work:

### 2.1 SoulSpec v0.5 Progressive Disclosure (from spec-compliance document)

The spec defines exactly 3 levels. The current implementation's `loadInternal` is faithful to the spec. The new API preserves these semantics but applies them **on read** (filtering) rather than **on load** (loading only what's needed).

### 2.2 Effect-TS Pattern Reference (from external-reference.md)

| Pattern                                 | How it applies                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **`Effect.Service`**                    | Existing pattern — class extends `Effect.Service<...>()(...)`. Internal closure-scoped methods + returned `{ ... } as const`  |
| **`Data.TaggedError`**                  | 4 internal errors + 1 public `SoulLoadError` already defined. New methods should use same error remapping pattern             |
| **`Effect.catchTags`**                  | Current `load` uses `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` — new methods follow same pattern |
| **`Effect.catchAllCause`**              | Final safety net for defects/interruptions. Use `Cause.pretty` for logging                                                    |
| **`Effect.log` instead of `console.*`** | Replace `console.debug` / `console.error` with `Effect.logDebug` / `Effect.logError`                                          |
| **`Ref<Map>` caching**                  | Current pattern is correct for static file content. Just change key semantics                                                 |

### 2.3 Effect-TS Try-Catch Escape (from external-reference.md)

The existing consumers (commands.ts, tools.ts, events.ts) use `runtime.runPromise()` with try-catch. The new loader API doesn't change that boundary — it only changes what's _inside_ the Effect pipeline. The `SoulLoadError` contract consumers already handle via `catchTag("SoulLoadError", ...)` remains unchanged.

---

## 3. What the Local Codebase Implies

### 3.1 Current Architecture (loader.ts)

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

### 3.2 Dependencies (imports)

**loader.ts currently imports:**

```
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

**The `parseManifest` from soul-fs.ts:**

- Already exported from `@/src/services/soul-fs`
- Takes `Record<string, unknown>` → returns `SoulManifest`
- Handles camelCase→snake_case mapping, keyed-object→array conversion, defaults
- Safe to import — no circular deps, events.ts already imports `expandHome` directly

**The `readJsonFile<T>` and `readTextFile` from soul-fs.ts:**

- Already used by current `loadInternal`
- `readJsonFile<T>` returns `Effect<T, FileSystemError | ManifestParseError>`
- `readTextFile` returns `Effect<string, FileSystemError>`

### 3.3 Consumer Inventory

| Consumer      | Methods used                            | How they use it                           | Error handling              |
| ------------- | --------------------------------------- | ----------------------------------------- | --------------------------- |
| `commands.ts` | `load`, `getAllSouls`, `enumerateSouls` | `yield* SoulSpecLoader` → `loader.load()` | `catchTag("SoulLoadError")` |
| `tools.ts`    | `load`, `enumerateSouls`                | `yield* SoulSpecLoader` → `loader.load()` | `catchTag("SoulLoadError")` |
| `events.ts`   | `load`, `getAllSouls`                   | `yield* SoulSpecLoader` → `loader.load()` | `catchTag("SoulLoadError")` |
| `events.ts`   | `expandHome` (soul-fs.ts direct)        | `runtime.runPromise(expandHome(...))`     | n/a                         |

### 3.4 Existing Cache Design

```
Ref<Map<string, SoulManifest>>  // current
Key: "${resolvedDir}:${level}"  // e.g. "/home/user/.pi/agent/souls/developer:2"
Value: SoulManifest             // partially populated based on level
```

**Problems to fix:**

1. Same soul loaded at L1 and L3 = two cache entries
2. Cache miss on every new level request even if soul is already cached at a higher level
3. Cache grows linearly with `souls * level` instead of `souls`

### 3.5 Type System Constraints

- `erasableSyntaxOnly: true` — no `enum` keyword
- `strict: true`, `noUnusedLocals`, `noUnusedParameters` — all must pass
- `SoulManifest` content fields are `optional` (`soul_content?: string`, etc.) — safe to omit at lower levels
- `SoulManifest` is `readonly` — need to clone before filtering

### 3.6 Error Architecture

```
Internal errors (used by internal methods):
  SoulNotFoundError   → soul path resolution failure
  NoSoulsFoundError   → no souls in any search path
  ManifestParseError  → JSON parse failure
  FileSystemError     → I/O failure

Public error (consumers handle this one):
  SoulLoadError       → re-mapped from all 4 above, carries .message, .soulName?, .offers?, .cause?
```

---

## 4. Recommended Approach

### 4.1 Backward Compatibility Decision

**RECOMMENDATION: Add new API + keep old API as thin wrappers (not breaking callers).**

Rationale:

- 3 consumers exist with known `yield* SoulSpecLoader` injection patterns
- Shims are ~2 lines each — negligible code cost
- Breaking calers now with "we'll fix them in future tasks" creates compilation noise that makes it harder to test the new API
- `src/loader.ts` is the only file being edited, so adding shims costs nothing extra

The old methods become:

```
load(soulPath, level)        → loadSoul(soulPath) → filterByLevel(manifest, level) → error remapping
getAllSouls()                → listSouls(1) → extract .name from each
enumerateSouls()             → loadAllSouls().pipe(catchAll, per-soul best-effort)
findMatchingSouls(pattern)   → listSouls(1) → filter by pattern → extract .name
```

### 4.2 Cache Design

**New cache key:** `soulName` (string — directory name, not full path)

**Cache storage:** Always store fully-loaded manifest (level 3). Level filtering happens on read.

**Why soulName and not full path:**

- Consumers always reference souls by name (not path)
- A soul appears once regardless of which search path it's in
- Simplifies cache lookup in `getSoul("developer")` vs `getSoul("/full/path/developer")`

**Implementation:**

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

```typescript
function filterByLevel(manifest: SoulManifest, level: number): SoulManifest {
  // Clone to avoid mutating cached version
  const filtered = { ...manifest };

  if (level < 3) {
    delete filtered.agents_content;
    delete filtered.style_content;
    delete filtered.heartbeat_content;
    delete filtered.user_template_content;
    delete filtered.examples_good_content;
    delete filtered.examples_bad_content;
  }

  if (level < 2) {
    delete filtered.soul_content;
    delete filtered.identity_content;
    // Keep avatar_path? Current implementation resolves it at level 2+. Keep for level 1.
  }

  return filtered;
}
```

Note: `avatar_path` is debatable. Current code resolves it outside the level check (always resolves). Recommend keeping it at all levels since it's a path, not content.

### 4.4 Error Handling for New Methods

**Public methods** follow the same pattern as current code:

```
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

**Key difference from current:** Use `Effect.logDebug` / `Effect.logError` instead of `console.debug` / `console.error`. This requires adding a `Logger` dependency or using `Effect.log` (available from `effect` package without extra deps).

### 4.5 `loadAllSouls` Implementation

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

**Best-effort per-soul:** Like current `enumerateSouls`, individual failures are logged but don't fail the whole operation.

### 4.6 `loadSoul` Implementation

```typescript
const loadSoul = (soulName: string) => {
  return Effect.gen(function* () {
    // Check cache first?
    // DESIGN CHOICE: loadSoul always loads from disk (overwrites cache)
    // Use getSoul for cached reads

    const soulPath = yield* resolveSoulPath(soulName);
    const manifestPath = `${soulPath}/soul.json`;
    const raw = yield* readJsonFile<Record<string, unknown>>(fs, manifestPath);
    const manifest = parseManifest(raw);

    // Read all content files (level 3)
    const files = manifest.files;

    if (files.soul) {
      manifest.soul_content = yield* readTextFile(fs, `${soulPath}/${files.soul}`);
    }
    if (files.identity) {
      manifest.identity_content = yield* readTextFile(fs, `${soulPath}/${files.identity}`);
    }
    if (files.agents) {
      manifest.agents_content = yield* readTextFile(fs, `${soulPath}/${files.agents}`);
    }
    if (files.style) {
      manifest.style_content = yield* readTextFile(fs, `${soulPath}/${files.style}`);
    }
    if (files.heartbeat) {
      manifest.heartbeat_content = yield* readTextFile(fs, `${soulPath}/${files.heartbeat}`);
    }
    if (files.user_template) {
      manifest.user_template_content = yield* readTextFile(
        fs,
        `${soulPath}/${files.user_template}`,
      );
    }
    if (manifest.examples?.good) {
      manifest.examples_good_content = yield* readTextFile(
        fs,
        `${soulPath}/${manifest.examples.good}`,
      );
    }
    if (manifest.examples?.bad) {
      manifest.examples_bad_content = yield* readTextFile(
        fs,
        `${soulPath}/${manifest.examples.bad}`,
      );
    }
    if (files.avatar) {
      const avatarPath = `${soulPath}/${files.avatar}`;
      const exists = yield* fs.exists(avatarPath);
      if (exists) manifest.avatar_path = avatarPath;
    }

    // Cache the full manifest
    yield* Ref.update(cache, (m) => new Map(m).set(soulName, manifest));

    return manifest;
  });
};
```

Note: `loadSoul` always re-reads from disk (doesn't check cache). This is intentional — cache lookup is `getSoul`'s job. If we wanted `loadSoul` to be a no-op when already cached, add a cache check at the top.

### 4.7 Private Helper Clarification

The task requests `parseManifest`, `resolveSoulPath`, `expandHomeDir` as private APIs. However:

- **`parseManifest`** and **`expandHome`**: Already exist in `soul-fs.ts` and are imported. The "private" designation means they should be internal closure-scoped methods on the service, not re-exported. This is already the case (they're imported but not part of the returned object).

- **`resolveSoulPath`**: Already exists as an internal method. Should remain internal.

- **`expandHomeDir`**: Should be a thin wrapper around the imported `expandHome` for naming consistency (the task wants `expandHomeDir` vs the import's `expandHome`):
  ```typescript
  const expandHomeDir = (p: string) => expandHome(p);
  ```

These "private APIs" are not exported — they exist as internal closure variables, same as current `getSoulOffers`, `resolveSoulPath`, etc.

---

## 5. Likely Code Structure

```
loader.ts (~320 lines)
├── imports (same as current + imports from effect)
├── SOUL_SEARCH_PATHS (unchanged)
├── EnumeratedSoul type (unchanged — still needed for backward compat)
├── getErrorMessage, formatSoulOffers helpers (unchanged)
├── SoulSpecLoader Effect.Service:
│   ├── fs = yield* FileSystem
│   ├── cache = yield* Ref.make<Map<string, SoulManifest>>(new Map())
│   │
│   ├── ── Private helpers ──
│   ├── expandHomeDir = thin wrapper around expandHome
│   ├── resolveSoulPath (updated: uses soulName, returns directory path)
│   ├── getSoulOffers (unchanged)
│   ├── filterByLevel(manifest, level) → filtered manifest
│   │
│   ├── ── NEW Public API ──
│   ├── loadSoul(soulName)           → path → parse → read all → cache → return full
│   ├── loadAllSouls()               → crawl all paths → loadSoul each → best-effort
│   ├── getSoul(soulName, level=2)   → cache lookup → filterByLevel
│   ├── listSouls(level=1)           → cache dump → filterByLevel each
│   │
│   ├── ── Backward compat shims ──
│   ├── load(soulPath, level=2)      → loadSoul → filterByLevel → error remapping
│   ├── getAllSouls()                → listSouls(1) → .map(m => m.name)
│   ├── enumerateSouls()             → loadAllSouls → per-soul best-effort wrapping
│   └── findMatchingSouls(pattern)   → listSouls(1) → filter → .map(m => m.name)
│   │
│   └── return { getSoul, loadAllSouls, listSouls, loadSoul, load, getAllSouls, enumerateSouls, findMatchingSouls } as const;
```

---

## 6. Constraints and Non-Goals

### Hard Constraints (invariants)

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
- ❌ Do NOT restructure the `Effect.Service` pattern (keep `effect: Effect.gen(function* () { ... })`)
- ❌ Do NOT migrate `console.*` in backward-compat shims to `Effect.log` if it would break existing behavior — only new code uses `Effect.log`
- ❌ Do NOT add new dependencies
- ❌ Do NOT remove the old public API methods (backward compat)

---

## 7. Validation

### Primary validation (must pass before considering done):

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # Zero errors
```

### Structural checks (code review):

- [ ] `getSoul` is pure cache lookup (no I/O) — verify by checking `FileSystem` is never used in its effect pipeline
- [ ] `loadSoul` always loads from disk (no cache check at start)
- [ ] `loadAllSouls` is best-effort per soul — individual failures don't abort the crawl
- [ ] `listSouls` returns empty array when cache is empty (not an error)
- [ ] `getSoul` fails with `SoulLoadError` when soul not cached (not a crash)
- [ ] All new public methods produce `Effect<A, SoulLoadError, R>` error channel
- [ ] No `console.*` in new code — all replaced with `Effect.log*`
- [ ] Backward-compat `load` method still handles `SoulLoadError` remapping correctly
- [ ] Cache key is `soulName` (directory name), not full path
- [ ] Level filtering creates clones (doesn't mutate cached manifest)
- [ ] `expandHomeDir` is a thin wrapper, not a copy-paste of `expandHome`

### Manual smoke tests:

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

| Risk                                                      | Impact                                                                                                                                | Mitigation                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cache semantics change breaks callers**                 | `load("dev", 1)` then `load("dev", 3)` — second call won't re-load from disk if using `load→loadSoul→filterByLevel`                   | Design: `loadSoul` always reads from disk. Only `getSoul` is pure cache lookup. `load` delegates to `loadSoul` then filters.                       |
| **`enumerateSouls` backward compat**                      | Current `enumerateSouls` loads each soul at level 1 only (fast). If it delegates to `loadAllSouls`, it loads all at level 3 (slower). | Mitigation: `enumerateSouls` shim calls `loadSoul` which loads level 3 (slower but correct). Acceptable perf hit since souls are small text files. |
| **`getAllSouls()` returns cached-only names vs scanning** | Current `getAllSouls()` scans disk every time. If shim delegates to `listSouls()`, it returns only cached souls.                      | Mitigation: Make `getAllSouls()` shim scan disk (not cache). Use `getAllSoulsInternal()` unchanged.                                                |
| **`Effect.log` requires Logger layer**                    | If `Effect.log` logs are silently dropped without a proper logger setup, debugging becomes harder.                                    | Check if current project has a Logger layer. The `logger.ts` file exists. `Effect.logDebug` will work but may need a `LoggerLayer` to see output.  |
| **`filterByLevel` mutates manifest**                      | If we spread and delete instead of deep clone, nested objects (author, compatibility, etc.) are still shared references.              | Acceptable — content fields are top-level optional strings. Delete operations only affect top-level keys. No nested content fields exist.          |
| **TypeScript readonly constraint**                        | `SoulManifest` has `readonly` on all fields. Spreading `{ ...manifest }` loses readonly if we modify.                                 | Use `{ ...manifest, soul_content: undefined }` or a proper filter function that constructs a new object. `delete` on spread loses readonly safety. |

---

## 9. Unresolved Questions

### Q1: Should `getSoul` auto-load on cache miss, or fail?

**Context:** The task says "retrieve from soul cache map" and "retrieve from soul cache map, with disclosure param". This suggests pure lookup. But UX-wise, it's friendlier to auto-load.

**Recommendation:** Start with pure lookup (fail on miss). It's easier to add auto-load later than to remove it.

### Q2: What is `getSoul`'s default level?

**Context:** Task says "default 2". But `listSouls` default is 1. Is this intentional?

**Recommendation:** Keep `getSoul` default 2 as specified (reasonable — getting a specific soul implies you want more detail than listing all). Keep `listSouls` default 1 (listing many souls should be lightweight).

### Q3: `loadSoul` — always from disk or check cache first?

**Context:** Current `load` caches per-level, and a repeated L2 call hits cache. With the new design, `loadSoul` loads everything (level 3). If called twice, should the second call hit cache or re-read?

**Recommendation:** Always load from disk for `loadSoul` (cache is for `getSoul`). This makes `loadSoul` idempotent for fresh reads. If consumers want cached-only access, they use `getSoul`.

### Q4: `loadAllSouls` — fail on empty or return empty array?

**Context:** Current `getAllSouls` fails with `NoSoulsFoundError` when no souls exist. But new `loadAllSouls` is best-effort per-soul.

**Recommendation:** Fail with `SoulLoadError` if zero souls found (consistent with current behavior that consumers already handle). Return array of successfully loaded manifests otherwise.

### Q5: `expandHomeDir` vs existing `expandHome`?

**Context:** The task requests `expandHomeDir` as a private API. But `expandHome` is already imported from soul-fs.ts.

**Recommendation:** Create a thin alias `const expandHomeDir = expandHome`. This satisfies the naming request without duplicating code.

### Q6: How to handle `SoulManifest` readonly when filtering?

**Context:** `SoulManifest` uses `readonly` on all fields. `{ ...manifest }` creates a mutable copy, deleting mutable keys requires type assertion.

**Recommendation:** Build the filtered manifest explicitly at each level:

```typescript
function filterByLevel(manifest: SoulManifest, level: number): SoulManifest {
  const base: SoulManifest = {
    ...manifest,
    soul_content: level >= 2 ? manifest.soul_content : undefined,
    identity_content: level >= 2 ? manifest.identity_content : undefined,
    agents_content: level >= 3 ? manifest.agents_content : undefined,
    style_content: level >= 3 ? manifest.style_content : undefined,
    heartbeat_content: level >= 3 ? manifest.heartbeat_content : undefined,
    user_template_content: level >= 3 ? manifest.user_template_content : undefined,
    examples_good_content: level >= 3 ? manifest.examples_good_content : undefined,
    examples_bad_content: level >= 3 ? manifest.examples_bad_content : undefined,
    // avatar_path stays at all levels (it's a path, not content)
  };
  return base;
}
```

This is type-safe and doesn't require mutations or type assertions.

---

## 10. Implementation-Ready Meta-Prompt

### Goal

Edit **only** `src/loader.ts` to add 4 new public methods (`getSoul`, `loadAllSouls`, `listSouls`, `loadSoul`) and keep the 4 existing methods as backward-compatible thin wrappers. Change cache semantics from per-level (`"${path}:${level}"`) to per-soul (key = `soulName`), storing fully-loaded manifests and filtering on read. Replace `console.debug`/`console.error` with `Effect.logDebug`/`Effect.logError` in new code only.

### Evidence (source-backed)

- **Current cache**: `loader.ts:47` — `Ref.make<Map<string, SoulManifest>>(new Map())`, key `loader.ts:141` — `"${soulPath}:${level}"`
- **Current load flow**: `loader.ts:138-211` — `loadInternal` resolves → parses → progressively reads → caches per level
- **Current error remapping**: `loader.ts:229-268` — `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` + `catchAllCause`
- **Existing parseManifest**: `soul-fs.ts:53-205` — handles camelCase→snake_case, defaults, sensors/actuators conversion
- **Existing expandHome**: `soul-fs.ts:36-47` — tilde expansion via `Path.Path`
- **SOUL_SEARCH_PATHS**: `loader.ts:8-13` — 4 paths: `~/.pi/agent/souls`, `~/.openclaw/souls/clawsouls`, `.pi/souls`, `./souls`
- **SoulManifest type**: `types.ts:116-152` — all fields + optional content fields
- **Error types**: `errors.ts:1-40` — 4 internal + 1 public `SoulLoadError`
- **Consumers**: `commands.ts:4` imports `SoulSpecLoader`, uses `load`, `getAllSouls`, `enumerateSouls`; `tools.ts:5` uses `load`, `enumerateSouls`; `events.ts:4` uses `load`, `getAllSouls`

### Success Criteria

1. `npx tsc --noEmit --strict` passes with zero errors
2. New API surface present: `getSoul`, `loadAllSouls`, `listSouls`, `loadSoul` returned from the service
3. Private closures present: `expandHomeDir`, `resolveSoulPath`, `parseManifest` (as aliases or wrappers)
4. Old API still present: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls` (as backward-compat shims)
5. Cache key uses soul name only (not path+level)
6. Cache stores fully-loaded manifests; `filterByLevel` applied on read
7. No `console.*` in new code (old shims may keep existing `console.*` calls)
8. `getSoul` is pure cache lookup — no `FileSystem` usage in its pipeline
9. `loadSoul` always reads from disk (loads all content at level 3)

### Hard Constraints

1. **Only `src/loader.ts`** — no other file touched
2. **No new dependencies** — only existing `effect`, `@effect/platform`, `@effect/platform-node`
3. **Effect v3 names** — `catchAll`, not `catch`; `catchAllCause`, not `catchCause`
4. **`SoulLoadError` contract preserved** — all new public methods produce `Effect<A, SoulLoadError, R>`
5. **`EsRoleSyntaxOnly: true`** — no `enum`, no parameter properties
6. **`strict: true`** — no implicit `any`, no unchecked index access

### Suggested Approach

1. **Add `filterByLevel`** helper at the top of the service closure
2. **Add `expandHomeDir`** thin wrapper
3. **Update cache init** — same `Ref.make<Map<string, SoulManifest>>(new Map())`, key semantics change
4. **Add `loadSoul`** — resolve path → parse → read all files → cache → return
5. **Add `loadAllSouls`** — crawl paths → loadSoul each (best-effort per soul)
6. **Add `getSoul`** — cache lookup → filterByLevel → fail if not cached
7. **Add `listSouls`** — cache dump → filterByLevel each
8. **Rewrite backward compat** — `load` → `loadSoul` + `filterByLevel` + error remapping (keep existing error handling pattern); `getAllSouls` → scan disk (not cache),; `enumerateSouls` → `loadAllSouls` + best-effort; `findMatchingSouls` → `getAllSouls` + regex filter
9. **Update return** — add new methods before old ones

### Validation

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # zero errors
```

### Stop / Escalation Rules

- **If `load` shim requires changes to consumer-facing error format** → STOP. `SoulLoadError` format must be preserved exactly
- **If `loadAllSouls` crawl requires new imports** → STOP. All needed imports are already in the file
- **If any consumer file needs changes for compilation** → STOP. Old API must compile unchanged
- **If cache key design creates ambiguous lookups** → STOP. Soul name deduplication is critical (first-found wins, consistent with current behavior)
- **If `Effect.log*` doesn't compile** → Check that `effect` package is imported and Logger layer exists. If not, fall back to `console.*` with a TODO comment

### Output Expectation

A single edited file: `src/loader.ts` with:

- New methods at the top of the return block
- Old methods as backward-compat shims below
- Private helpers in the closure scope
- `filterByLevel` as a local function
- All existing exports (`SoulSpecLoader`, `EnumeratedSoul`) preserved
- TypeScript strict mode passing
