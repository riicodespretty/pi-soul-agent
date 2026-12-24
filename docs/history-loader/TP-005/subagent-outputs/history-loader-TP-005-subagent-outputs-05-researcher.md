# RESEARCHER FINDINGS: Effect-TS Patterns for loader.ts Refactoring

## 1. Effect.Service Pattern — Current vs Best Practice

**Current pattern** (loader.ts lines 44-351):

```typescript
export class SoulSpecLoader extends Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", {
  effect: Effect.gen(function* () {
    // deps
    // internal methods
    // public methods
    return { publicMethod1, publicMethod2 } as const;
  }),
}) {}
```

This is the canonical `Effect.Service` pattern from Effect v3.12+. Key characteristics:

- Auto-generates `SoulSpecLoader.Default` layer and `SoulSpecLoader` tag
- Default layer provides all dependencies (`FileSystem`, `Path`) transitively
- No `deps: [...]` specified — relies on manual provision via `Layer.provide`

**For the refactoring, keep this exact pattern.** No change needed to the service structure.

## 2. Ref<Map> Caching — Best Practices

**Current:**

```typescript
const cache = yield * Ref.make<Map<string, SoulManifest>>(new Map());
// Read: yield* Ref.get(cache)
// Write: yield* Ref.update(cache, (m) => new Map(m).set(key, value))
```

**Assessment:**

- `Ref` is an atomic reference for mutable state — correct choice for synchronous in-memory cache
- The `new Map(m).set(key, value)` pattern is correct for immutable update semantics
- `Ref` operations are synchronous (no Effect scheduling overhead)
- No concurrent access issues — Effect fibers are cooperative, and `Ref` provides atomic updates

**Stick with `Ref<Map<string, SoulManifest>>`.** `Effect.Cache` adds TTL/LRU complexity that's unnecessary for static soul files.

## 3. `catchTags` vs `catchTag` for Multiple Errors

**Current pattern** uses `Effect.catchTags({ ... })` (lines 229, 277) — the preferred way to handle multiple error types:

```typescript
Effect.catchTags({
  SoulNotFoundError: (e) => ...,
  ManifestParseError: (e) => ...,
  FileSystemError: (e) => ...,
})
```

`catchTags` is more concise than chaining `catchTag`. **Keep this pattern** for new methods.

**Critical constraint:** `catchTags` requires all error types to be from the same effect type union. If `loadSoul` produces `Effect<A, SoulNotFoundError | ManifestParseError | FileSystemError, R>`, then `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` covers all. A `catchAllCause` afterward catches defects.

## 4. Effect.log vs console.\* — Migration

**Available Effect logging functions (Effect v3):**

- `Effect.logDebug(message, ...args)` — debug level
- `Effect.logInfo(message, ...args)` — info level
- `Effect.logWarning(message, ...args)` — warning level
- `Effect.logError(message, ...args)` — error level
- `Effect.logFatal(message, ...args)` — fatal level
- `Effect.log(message, ...args)` — info level (convenience)

**These are Effect constructors** — they return `Effect<void>` that must be yielded or piped:

```typescript
yield* Effect.logDebug(`[loader] Soul not found`);
// or
Effect.logDebug(`[loader] Soul not found`).pipe(Effect.andThen(...))
```

**Migration mapping for loader.ts:**

| Current                                  | Migration                       | Notes                        |
| ---------------------------------------- | ------------------------------- | ---------------------------- |
| `console.debug(...)`                     | `yield* Effect.logDebug(...)`   | Expected/non-critical events |
| `console.error(...)` + `Cause.isDieType` | `yield* Effect.logError(...)`   | Defects are serious          |
| `console.debug(...)` in catchAllCause    | `yield* Effect.logWarning(...)` | Unexpected but not defects   |

**Logger required?** `Effect.log*` functions work without any `Logger` layer — they produce log output to the default console logger. No additional setup needed. The existing `src/logger.ts` is for custom formatting, not required.

## 5. `Effect.fn` Pattern — When to Use

`Effect.fn` provides automatic tracing and telemetry:

```typescript
const loadSoul = Effect.fn("loadSoul")(function* (soulName: string) {
  // ...
});
```

**For this refactoring, DO NOT USE `Effect.fn`.** The user specified "prefer `Effect.gen` for readability" and the existing codebase uses `Effect.gen` consistently. Adding `Effect.fn` to only the new methods would be inconsistent.

## 6. `Readonly` and Object Construction

**Problem:** Building a filtered manifest from a readonly `SoulManifest` without type assertions.

**Solution:** Spread + override pattern:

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
    // avatar_path always included (path reference, not content)
  };
}
```

This is type-safe because:

- `{ ...manifest }` preserves all readonly fields
- Overriding `soul_content` with `string | undefined` is valid since the original field is `string | undefined`
- No `delete` mutations needed
- No type assertions needed

## 7. Effect Error Channel Convention

**Pattern:** New public methods should use `Effect<Success, SoulLoadError, Requirements>`.

This means internal errors (`SoulNotFoundError`, `ManifestParseError`, `FileSystemError`) are caught and remapped to `SoulLoadError` at the public boundary. This is already the established convention in the codebase.

For **cache-only methods** (`getSoul`, `listSouls`):

- No `FileSystem` or `Path` requirements → `Effect<A, SoulLoadError, never>`
- Only error is `SoulLoadError` (soul not in cache)

For **I/O methods** (`loadSoul`, `loadAllSouls`):

- `Effect<A, SoulLoadError, FileSystem | Path>` — same as current `load`

## 8. Principle: Zero Silent Swallowing

The existing code already has one anti-pattern: `Effect.catchAllCause(() => Effect.succeed([] as string[]))` in `getSoulOffers` (line 54-55, 57-58) and `findMatchingSouls` (line 335-339). These silently convert ALL errors (including defects) into empty results.

**For new code, follow this rule:**

- Expected errors: `catchTag` / `catchTags` → remap to `SoulLoadError`
- Unexpected failures: `catchAllCause` → `logWarning` + remap to `SoulLoadError`
- Defects: `catchAllCause` → `logError` + remap to `SoulLoadError`
- **Never** use `catchAllCause(() => Effect.succeed(defaultValue))` — this swallows defects

## 9. Path Resolution — Effect Platform

The project uses `@effect/platform`'s `Path` service:

```typescript
import { Path } from "@effect/platform";
// Usage:
const path = yield * Path.Path;
const basename = path.basename(resolvedDir);
```

Available `Path` methods: `basename`, `dirname`, `join`, `resolve`, `normalize`, `relative`, etc.

For cache key derivation, `path.basename(resolvedDir)` gives the directory name from an absolute path.

## 10. Summary: Rules for the Implementation

| Rule                                              | Description                                         |
| ------------------------------------------------- | --------------------------------------------------- |
| Keep `Effect.Service` pattern                     | No structural change to the service class           |
| Use `Ref<Map<string, SoulManifest>>`              | Keep current caching approach, change key semantics |
| Use `Effect.catchTags({...})` for multiple errors | Follow existing pattern                             |
| Use `Effect.logDebug/Error/Warning`               | Replace `console.*` in new code                     |
| Use `Effect.gen` not `Effect.fn`                  | Match codebase convention                           |
| Build new objects for filtering                   | No mutations, no type assertions                    |
| `getSoul`/`listSouls` → `never` requirement       | Cache-only, no I/O                                  |
| `loadSoul`/`loadAllSouls` → `FileSystem \| Path`  | Same as current load                                |
| Never swallow defects                             | `catchAllCause` must log + re-fail                  |
| Use `Path.basename` for cache key derivation      | Normalizes different input paths to same cache key  |
