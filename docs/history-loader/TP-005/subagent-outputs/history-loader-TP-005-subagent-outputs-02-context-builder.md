# Local Codebase Analysis: loader.ts & Consuming Files

## 1. `src/loader.ts` — Structure Overview

**File:** `/Users/pc/Developer/projects/pi-soul-agent/src/loader.ts` (351 lines)

### Imports (lines 1–5)

```typescript
import { Cause, Effect, Ref } from "effect";
import { FileSystem } from "@effect/platform/FileSystem";
import type { SoulManifest } from "@/src/types";
import { NoSoulsFoundError, SoulNotFoundError, SoulLoadError } from "@/src/errors";
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

Four symbols imported from `soul-fs.ts`:

- **`expandHome`** — effectful path expansion (`~` → home dir), returns `Effect<string, never, Path.Path>`
- **`parseManifest`** — pure sync function, `(Record<string, unknown>) → SoulManifest`, handles camelCase→snake_case mapping
- **`readJsonFile`** — effectful JSON read+parse, `(fs, path) → Effect<T, FileSystemError | ManifestParseError>`
- **`readTextFile`** — effectful text file read, `(fs, path) → Effect<string, FileSystemError>`

### Constants

```typescript
const SOUL_SEARCH_PATHS = [
  "~/.pi/agent/souls",
  "~/.openclaw/souls/clawsouls",
  ".pi/souls",
  "./souls",
] as const;
```

### Exported Types

```typescript
export type EnumeratedSoul =
  | { readonly _tag: "loaded"; readonly name: string; readonly manifest: SoulManifest }
  | { readonly _tag: "skipped"; readonly name: string; readonly reason: string };
```

### Service Class: `SoulSpecLoader`

Defined as `Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", { effect: Effect.gen(...) })`.

**Internal methods** (throw/unwrap errors — caught by public wrappers):

| Method                               | Lines   | Purpose                                                                                         |
| ------------------------------------ | ------- | ----------------------------------------------------------------------------------------------- |
| `getSoulOffers(soulName)`            | 52–62   | Find partial matches + all souls for suggestions                                                |
| `resolveSoulPath(soulName)`          | 64–98   | Resolve name → absolute directory path (direct path, then search paths, then partial match)     |
| `getAllSoulsInternal()`              | 100–129 | Scan all search paths for directories containing `soul.json`                                    |
| `findMatchingSoulsInternal(pattern)` | 131–136 | Filter all souls by regex                                                                       |
| `loadInternal(soulPath, level)`      | 138–211 | Core loader: check cache → resolve path → read JSON → parse → read content files → update cache |

**Public API** (all errors caught and remapped to `SoulLoadError`):

| Method                       | Lines   | Purpose                                                                                                                                                                       |
| ---------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load(soulPath, level = 2)`  | 227–269 | Load soul manifest with progressive disclosure (level 1/2/3). Catches `SoulNotFoundError`, `ManifestParseError`, `FileSystemError`, and unexpected defects → `SoulLoadError`. |
| `getAllSouls()`              | 275–298 | List all soul directories. Catches `NoSoulsFoundError` → `SoulLoadError`.                                                                                                     |
| `enumerateSouls()`           | 305–327 | Load all souls at level 1, best-effort (failures become `"skipped"` entries, never fails).                                                                                    |
| `findMatchingSouls(pattern)` | 333–341 | Regex search, returns `[]` on error.                                                                                                                                          |

---

## 2. How Callers Consume `SoulSpecLoader`

### `src/commands.ts` (242 lines)

- **Import:** `import { SoulSpecLoader } from "@/src/loader";`
- **`registerSoulsCommand`** → calls `loader.enumerateSouls()` (for the `/souls` list command)
- **`registerSoulCommand`** → calls:
  - `loader.getAllSouls()` in the argument completion handler (for tab-completion)
  - `loader.getAllSouls()` in the main handler (when no name given, lists available souls)
  - `loader.load(soulName, level)` in the activation path
- **Consumption pattern:** `runtime.runPromise(Effect.gen(function* () { ... }))` everywhere.
- **Error handling:** Catches `"SoulLoadError"` via `Effect.catchTag`, plus an outer try/catch for non-Effect failures.

### `src/tools.ts` (216 lines)

- **Import:** `import { SoulSpecLoader } from "@/src/loader";`
- **`registerLoadSoulTool`** → calls `loader.load(soulName, level)` with `Effect.catchTag("SoulLoadError", ...)`
- **`registerListSoulsTool`** → calls `loader.enumerateSouls()`
- **`registerSoulInfoTool`** → calls `loader.load(soulName, 1)` (level 1 = metadata only)
- **Consumption pattern:** `runtime.runPromise(Effect.gen(...), { signal })` — same as commands but also passes abort signal.

### `src/events.ts` (142 lines)

- **Import:** `import { SoulSpecLoader } from "@/src/loader";` (line 4)
- **Also imports:** `import { expandHome } from "@/src/services/soul-fs";` (line 6) — direct usage separate from loader
- **`registerSessionStartHandler`** → calls:
  - `loader.load(soulName, level)` to preload persisted active soul
  - `loader.getAllSouls()` when no active soul, to notify about available souls
- **`registerBeforeAgentStartHandler`** → calls `loader.load(soulName, level)` for system prompt injection
- **`registerResourcesDiscoverHandler`** → uses `expandHome` directly (not through `SoulSpecLoader`) to resolve soul directories

### Pattern Summary

All three consumers use the same injection pattern:

```typescript
const loader = yield* SoulSpecLoader;
const result = yield* loader.load(...);
```

They all handle `"SoulLoadError"` via `Effect.catchTag`. The `SoulLoadError` is the **only** error type that escapes the public API — internal errors (`SoulNotFoundError`, `ManifestParseError`, `FileSystemError`, `NoSoulsFoundError`) are all caught and remapped inside `loader.ts`.

---

## 3. Caching Mechanism

```typescript
const cache = yield * Ref.make<Map<string, SoulManifest>>(new Map());
```

- **Key format:** `"${soulPath}:${level}"` (e.g., `"developer:2"`)
- **Values:** `SoulManifest` objects (with content fields populated based on level)
- **Check:** At the start of `loadInternal()` (lines 140–145)
- **Update:** After loading completes, via `Ref.update(cache, (m) => new Map(m).set(cachedKey, manifest))` (line 207)
- **Copy on write:** `new Map(m)` ensures immutable update (Ref semantics)
- **Limitations:**
  - No TTL / expiry
  - No LRU eviction
  - No manual invalidation method exposed
  - If level >= 2 is cached, calling load with level 1 returns the level-2+ cached entry (same cache key issue? No — keys are different: `"soulName:1"` vs `"soulName:2"`)
  - **Notable:** Loading at level 2 caches the entry with key `"soulName:2"`. A subsequent call at level 3 would NOT reuse the level-2 cache (different key), but also wouldn't return stale data since it fetches fresh.

---

## 4. `SoulManifest` Type (from `src/types.ts`)

```typescript
export interface SoulManifest {
  // From soul.json (camelCase JSON mapped to snake_case TS)
  readonly spec_version: string;
  readonly name: string;
  readonly display_name: string;
  readonly version: string;
  readonly description: string;
  readonly author: Author;
  readonly license: string;
  readonly tags: string[];
  readonly category: string;
  readonly compatibility: Compatibility;
  readonly allowed_tools: string[];
  readonly recommended_skills: RecommendedSkill[];
  readonly files: SoulFiles;
  readonly examples?: SoulExamples;
  readonly disclosure?: Disclosure;
  readonly deprecated: boolean;
  readonly superseded_by?: string;
  readonly repository?: string;
  readonly environment: Environment;
  readonly interaction_mode: InteractionMode;
  readonly hardware_constraints?: HardwareConstraints;
  readonly safety?: Safety;
  readonly sensors: Sensor[];
  readonly actuators: Actuator[];

  // Runtime-loaded (not in manifest JSON — populated by loader.ts)
  soul_content?: string;
  identity_content?: string;
  agents_content?: string;
  style_content?: string;
  heartbeat_content?: string;
  user_template_content?: string;
  examples_good_content?: string;
  examples_bad_content?: string;
  avatar_path?: string;
}
```

Sub-types: `Author`, `RecommendedSkill`, `Compatibility`, `SoulFiles`, `SoulExamples`, `Disclosure`, `HardwareConstraints`, `Safety` (with `PhysicalSafety`), `Sensor`, `Actuator`.

---

## 5. `parseManifest` and `expandHome` — Import Compatibility Analysis

### `parseManifest` (soul-fs.ts, lines 53–205)

```typescript
export function parseManifest(data: Record<string, unknown>): SoulManifest {
```

**Pure sync function** — no Effect dependency, no side effects, no FileSystem dependency. It:

- Reads from the raw object with `as` casts
- Maps camelCase JSON fields → snake_case TS interface fields
- Returns a fully constructed `SoulManifest`

**Dependencies:** Only imports types from `@/src/types` (type-only at runtime) and enums (`ContactPolicy`, `Environment`, `InteractionMode`, `Mobility`) which are `as const` objects — tree-shakeable, no side effects.

**Verdict: ✓ Can be safely kept as an import.** Zero risk of breaking when editing `loader.ts` alone. No transitive Effect dependency.

### `expandHome` (soul-fs.ts, lines 36–47)

```typescript
export function expandHome(p: string) {
  if (!p.startsWith("~/")) {
    return Effect.succeed(p);
  }
  return Effect.gen(function* () {
    const path = yield* Path.Path;
    const homedir = resolveOsHomeDir(process.env);
    return path.join(homedir, p.slice(2));
  });
}
```

**Effect-returning function** that depends on:

- `Path.Path` — a standard `@effect/platform` service (always available in Effect context)
- `process.env` — Node global
- `resolveOsHomeDir` — a simple pure helper in the same file

**Dependencies:** None on other project modules that could be affected by editing `loader.ts`. The `Path.Path` service is universally available and orthogonal to `loader.ts`.

**Usage inside `loader.ts`:**

- `yield* expandHome(soulName)` — line 66 (direct path resolution)
- `yield* expandHome(base)` — lines 78, 106 (search path resolution)

**Also used by `events.ts` directly** — line 84–85:

```typescript
const [piSouls, clawSouls] = await Promise.all([
  runtime.runPromise(expandHome("~/.pi/agent/souls")),
  runtime.runPromise(expandHome("~/.openclaw/souls/clawsouls")),
]);
```

This means `expandHome` is a shared utility that `events.ts` already consumes directly. Any refactoring that moves/renames `expandHome` would also need to update `events.ts`.

**Verdict: ✓ Can be safely kept as an import.** No coupling to anything in `loader.ts`. Well-defined Effect-returning function with stable dependencies.

### The full import on line 5 of loader.ts:

```typescript
import { expandHome, parseManifest, readJsonFile, readTextFile } from "@/src/services/soul-fs";
```

All four symbols come from the same module. If the concern is "can we keep this import without breaking", the answer is **yes** for all four:

- `expandHome` and `parseManifest` are analyzed above
- `readJsonFile` and `readTextFile` are effectful helpers that take `fs: FileSystem` as parameter — no dependency on `loader.ts` internals

**No circular dependency risk** — `soul-fs.ts` imports from `@/src/types` and `@/src/errors`, but never from `@/src/loader`.

---

## 6. Key Observations

1. **`events.ts` already imports `expandHome` directly** (line 6) — so `expandHome` is already a shared utility, not loader-exclusive.

2. **`loader.ts` only re-exports `SoulSpecLoader`** and `EnumeratedSoul`. It does NOT re-export any `soul-fs.ts` utilities. Consumers who need `expandHome` directly must import it from `soul-fs.ts` (as `events.ts` already does).

3. **Progressive disclosure by level:**
   - Level 1: Only metadata from `soul.json`
   - Level 2 (default): + `files.soul` (SOUL.md) + `files.identity`
   - Level 3: + `files.agents`, `files.style`, `files.heartbeat`, `files.user_template`, `examples.good`, `examples.bad`
   - Avatar file is always resolved if `files.avatar` is set, independent of level

4. **Error architecture:** 4 internal error types (`SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`) + 1 public error type (`SoulLoadError`). All from `src/errors.ts`. The public API only ever throws `SoulLoadError`.

5. **No external dependencies that would constrain solo editing of `loader.ts`** — the import of `soul-fs.ts` symbols is safe and stable.
