# SCOUT FINDINGS: loader.ts Refactoring

## 1. Current Cache Design — Exact Analysis

**Cache init:** line 47 — `const cache = yield* Ref.make<Map<string, SoulManifest>>(new Map());`

**Cache key:** line 141 — `const cachedKey = \`${soulPath}:${level}\`;`

Where `soulPath` is the **user-provided argument** to `load(soulPath, level)`, NOT the resolved directory. This is important:

- `load("developer", 2)` → cache key `"developer:2"`
- `load("/home/user/dev-project/souls/developer", 2)` → cache key `"/home/user/dev-project/souls/developer:2"`
- `load("dev", 3)` → cache key `"dev:3"` (and resolveSoulPath internally resolves "dev" → "developer" via partial matching)

**Cache size problem:**

- N souls × 3 levels = 3N possible cache entries
- But actually worse: because `soulPath` is user-provided, calling `load("developer", 2)` and `load("dev", 2)` create TWO separate cache entries even though they resolve to the same soul
- Callers in commands.ts/tools.ts use the same name consistently, so this partial-match duplication is unlikely in practice — but it's a correctness bug
- **Key insight:** The cache key uses the UNRESOLVED input, not the resolved directory. Two calls with different names for the same soul = two cache entries

**Cache update:** line 207 — new Map copy (immutable update)

**Cache check:** happens at line 140-145, before any I/O. Returns early if found.

## 2. Consumer Usage Patterns — Exact Mapping

### commands.ts (4 calls)

| Line | Method             | Args                              | What they do with result                                           | Error handling                                                                          |
| ---- | ------------------ | --------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| 21   | `enumerateSouls()` | none                              | Iterate `entries`, build UI notification string                    | No error handling on this call (unwraps via try/catch on line 18)                       |
| 100  | `getAllSouls()`    | none                              | Filter by prefix, map to completion objects                        | `catchAll` → logs + returns `[]`                                                        |
| 165  | `getAllSouls()`    | none                              | Filter by prefix, build "Available souls" msg                      | `catchAll` → logs + returns `[]`                                                        |
| 187  | `load()`           | `parsed.soulName`, `parsed.level` | Activate soul: get manifest, build system prompt, save persistence | `catchTag("SoulLoadError")` → returns `{_tag:"error"}`; `catchAllCause` → returns error |

**Same method called twice?** No — each method called once per handler invocation. Different handlers may fire independently.

### tools.ts (3 calls)

| Line | Method             | Args                                  | What they do                                 | Error handling                                                               |
| ---- | ------------------ | ------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------- |
| 33   | `load()`           | `params.soul_name`, `params.level??2` | Build system prompt, return success response | `catchTag("SoulLoadError")` → error response; `catchAllCause` → fatal error  |
| 91   | `enumerateSouls()` | none                                  | Build formatted list of souls                | None on this call (errors propagate to handler's implicit promise rejection) |
| 149  | `load()`           | `params.soul_name`, `1`               | Build detailed soul info text                | `catchTag("SoulLoadError")` → error response; `catchAllCause` → fatal error  |

### events.ts (3 calls)

| Line | Method          | Args                | What they do                              | Error handling                                            |
| ---- | --------------- | ------------------- | ----------------------------------------- | --------------------------------------------------------- |
| 35   | `load()`        | `soulName`, `level` | Preload active soul, notify UI            | `catchTag("SoulLoadError")` → `return null` (silent skip) |
| 48   | `getAllSouls()` | none                | Check if souls exist, notify count        | `catchTag("SoulLoadError")` → `return []` (silent skip)   |
| 111  | `load()`        | `soulName`, `level` | Load manifest for system prompt injection | `catchTag("SoulLoadError")` → `return null` (silent skip) |

**All consumers reference `SoulSpecLoader` by class and call `yield* SoulSpecLoader`.** They all handle `"SoulLoadError"` via `catchTag`.

## 3. Readonly Constraint Analysis

`SoulManifest` in types.ts:

- JSON fields: **ALL `readonly`** (e.g., `readonly spec_version`, `readonly name`, etc.)
- Runtime content fields: **NOT `readonly`** — `soul_content?: string`, `identity_content?: string`, etc.

This means:

- A `filterByLevel` function must construct a NEW object, not mutate the cached one
- Since JSON fields are readonly, we can spread with `{ ...manifest, soul_content: level >= 2 ? manifest.soul_content : undefined }`
- This is type-safe and doesn't require assertions
- The non-readonly content fields can be set to `undefined` for lower levels

**Type signature for filtered result:** `SoulManifest` with certain fields set to `undefined`. Since all content fields are already `string | undefined`, setting them to `undefined` at lower levels is valid. No need for a separate partial type.

## 4. Test Existence

**NO tests exist for loader.ts or SoulSpecLoader.**

There is exactly one test file in the project: `tests/services/soul-fs.test.ts` which tests `resolveOsHomeDir` and `expandHome` from `soul-fs.ts`. No references to `SoulSpecLoader` or any loader method.

## 5. Path Resolution Edge Cases

`resolveSoulPath` does three things in order:

1. **Direct path check** (line 66-74): Checks if `soulName` is an existing path or has `soul.json` beside it
2. **Search path check** (line 77-83): Checks `SOUL_SEARCH_PATHS/{soulName}/soul.json`
3. **Partial regex match** (line 86-96): Lists all souls, filters by `/soulName/i`, returns first match

**The problem for cache-by-name design:**

If user calls `load("/custom/path/to/my-soul", 2)`:

- `resolveSoulPath` will check if `/custom/path/to/my-soul` exists → YES (step 1 matches)
- Returns `/custom/path/to/my-soul`
- New cache key would be based on soul _name_ — but what is the "name"? The directory basename `my-soul`? Or the full path?

**Three scenarios:**

| Scenario                                              | `resolveSoulPath` result      | Cache key candidate | Issue                                                                                                            |
| ----------------------------------------------------- | ----------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `load("developer")` — search path match               | `~/.pi/agent/souls/developer` | `"developer"`       | Clean — name = directory name                                                                                    |
| `load("/custom/path/dev")` — direct path match        | `/custom/path/dev`            | `"dev"`             | Name = basename, but conflicts if `dev` also exists in search paths? Unlikely.                                   |
| `load("dev")` — partial match resolves to "developer" | `~/.pi/agent/souls/developer` | `"developer"`       | This is fine — the partial match returns the resolved name _as a path_, but the cache key should be the basename |

**Mitigation:** The new `loadSoul` should derive the cache name from the resolved directory's basename:

```typescript
const soulName = path.basename(resolvedDir); // always use the directory name as cache key
```

But wait — `loader.ts` doesn't import `path`. It relies on `expandHome` and `Path.Path` from `@effect/platform`. We could use:

```typescript
const pathService = yield * Path.Path;
const name = pathService.basename(resolvedDir);
```

**ALTERNATIVELY:** Since `resolveSoulPath` is called internally and consumers provide a `soulName` that matches the directory name in 99% of cases (they get names from `getAllSouls()` which returns directory names), using the consumer-provided name is safe for the common path. For edge cases like custom paths, the basename approach is more robust.

**Existing behavior nuance:** The current `load("dev")` → partial match to "developer" creates cache key `"dev:2"`, not `"developer:2"`. So calling `load("developer", 2)` after `load("dev", 2)` creates a separate cache entry. Both calls still work correctly because `resolveSoulPath` independently resolves each time. The new cache-by-name design would normalize this: both calls produce cache key `"developer"`, and the second call would return the cached entry from the first.

## 6. console.debug/console.error Calls in loader.ts

| Line | Call            | Context                                                                   |
| ---- | --------------- | ------------------------------------------------------------------------- |
| 232  | `console.debug` | `load()`: SoulNotFoundError handler — "Soul not found"                    |
| 258  | `console.error` | `load()`: catchAllCause die-type — "Defect loading soul"                  |
| 261  | `console.debug` | `load()`: catchAllCause non-die — "Unexpected error loading soul"         |
| 279  | `console.debug` | `getAllSouls()`: NoSoulsFoundError — "No souls found"                     |
| 289  | `console.error` | `getAllSouls()`: catchAllCause die-type — "Defect listing souls"          |
| 291  | `console.debug` | `getAllSouls()`: catchAllCause non-die — "Unexpected error listing souls" |
| 336  | `console.debug` | `findMatchingSouls()`: catchAllCause — "Error searching souls"            |

**Migration plan:**

- `console.error` in die-type branches → `Effect.logError`
- `console.debug` in expected-error branches → `Effect.logDebug`
- `console.debug` in catchAllCause non-die branches → `Effect.logWarning` (these are unexpected but not defects)

Notably, `enumerateSouls()` has no console calls — it delegates to `load()` and `getAllSouls()` for those.

## 7. Backward Compat `load()` Shim — Exact Code

```typescript
/**
 * Load a soul manifest with progressive disclosure.
 * Backward-compat: delegates to loadSoul + filterByLevel.
 *
 * @deprecated Use loadSoul() + getSoul() instead.
 */
const load = (soulPath: string, level: number = 2) => {
  return loadSoul(soulPath).pipe(
    Effect.map((manifest) => filterByLevel(manifest, level)),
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

**Behavior change analysis:**

- `loadSoul` calls `resolveSoulPath` internally, same as old `loadInternal` — so partial matching works identically
- `loadSoul` now loads ALL files (level 3) instead of level-specific files — slightly more I/O, but cached afterward
- `filterByLevel` on the full manifest produces the same result as old level-specific loading
- **Key change:** Old `load("developer", 1)` loaded only soul.json (fast). New shim `load("developer", 1)` loads all files then filters. Perf hit is negligible for small text files.
- **Cache semantics change:** Old code cached per-level, so `load("developer", 3)` after `load("developer", 1)` would re-fetch. New shim's `loadSoul` always reads from disk, overwriting cache. So `load("developer", 1)` then `load("developer", 3)` = two disk reads but one cache entry (level 3 stored, both filter on read).

## 8. Clarification Questions for User

1. **Cache key for custom paths:** If someone calls `loadSoul("/home/user/custom-souls/my-soul")`, what should the cache key be? The directory basename `"my-soul"` or the full path? Using basename could conflict with search-path souls. Using full path would never conflict but consumers would need to remember the path. Recommend using resolved directory basename (matched by `path.basename` via `Path.Path`), with a note that collisions are handled by first-found-wins in `loadAllSouls`.

2. **`listSouls` return type:** Should `listSouls` return `SoulManifest[]` (filtered) or `EnumeratedSoul[]` (discriminated union with skipped entries)? The new API is cache-only, so no I/O failures — all entries are valid. But if a soul was loaded partially (some content files missing), should it appear or not? Recommend `SoulManifest[]` — simple, all entries are valid.

3. **`loadSoul` default level:** The existing `load` defaults to level 2. `loadSoul` loads everything (level 3 always). Should there be a `loadSoul(name, level?)` that loads only up to a certain level (lazy progressive load) to minimize I/O? Or is always-load-level-3 acceptable? Text files are small, so always-load is simpler.

4. **`enumerateSouls` shim behavior change:** Current `enumerateSouls` loads each soul at level 1 (fast, minimal I/O). The new shim would call `loadAllSouls()` which calls `loadSoul` for each — loading at level 3. This means `/souls` command (which calls `enumerateSouls`) would now load all content files for ALL souls on every invocation. This is a significant behavior change for directory scanning. Should `enumerateSouls` keep its own lightweight implementation (scan + level-1-only load) rather than delegating to the new heavy `loadAllSouls`?
