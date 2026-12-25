# Code Context: Adversarial Pattern Analysis — loader.ts & loader.test.ts

## Files Retrieved

1. **`src/loader.ts`** (full, 278 lines) — SoulSpecLoader service: 4 public methods + `filterByLevel` + `resolveSoulPath`
2. **`tests/services/loader.test.ts`** (full, 273 lines) — 12 tests covering loadSoul/getSoul/loadAllSouls/filterByLevel
3. **`tests/helpers.ts`** (full, 82 lines) — `createMockFsLayer()` factory + mock fixture data
4. **`src/services/soul-fs.ts`** (full, 242 lines) — `expandHome`, `parseManifest`, `readJsonFile`, `readTextFile`
5. **`src/errors.ts`** (full, 29 lines) — Error classes: SoulNotFoundError, NoSoulsFoundError, ManifestParseError, FileSystemError, SoulLoadError
6. **`src/types.ts`** (full, 155 lines) — SoulManifest interface + enums as const objects

---

## Key Code: Conditional Branch Inventory

### src/loader.ts — ALL Conditionals

| #   | Function          | Line | Expression                                                            | Type       | Classification                                                         |
| --- | ----------------- | ---- | --------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------- |
| 1   | `filterByLevel`   | 43   | `if (level < 3)` delete agents/style/heartbeat/user_template/examples | `if`       | **necessary-imperative** (pure function, no Effect context)            |
| 2   | `filterByLevel`   | 52   | `if (level < 2)` delete soul_content/identity_content                 | `if`       | **necessary-imperative**                                               |
| 3   | `resolveSoulPath` | 77   | `if (exists)` return path (else continue searching)                   | `if`       | **necessary-imperative** (early return from IO result)                 |
| 4   | `loadSoul`        | 106  | `if (entry)` cache hit → return filtered                              | `if`       | **necessary-imperative** (cache guard)                                 |
| 5   | `loadSoul`        | 113  | `if (!exists)` → fail SoulNotFoundError                               | `if`       | **necessary-imperative** (IO existence check)                          |
| 6   | `loadSoul`        | 127  | `if (level >= 2)` gate content reads                                  | `if`       | **necessary-imperative** (level-based feature gate)                    |
| 7   | `loadSoul`        | 128  | `if (files.soul)` read optional file                                  | `if`       | **could-be-effect-conditional** (Option.fromNullable + Effect.flatMap) |
| 8   | `loadSoul`        | 131  | `if (files.identity)` read optional file                              | `if`       | **could-be-effect-conditional**                                        |
| 9   | `loadSoul`        | 136  | `if (level >= 3)` gate content reads                                  | `if`       | **necessary-imperative**                                               |
| 10  | `loadSoul`        | 137  | `if (files.agents)` read optional file                                | `if`       | **could-be-effect-conditional**                                        |
| 11  | `loadSoul`        | 140  | `if (files.style)` read optional file                                 | `if`       | **could-be-effect-conditional**                                        |
| 12  | `loadSoul`        | 143  | `if (files.heartbeat)` read optional file                             | `if`       | **could-be-effect-conditional**                                        |
| 13  | `loadSoul`        | 146  | `if (files.user_template)` read optional file                         | `if`       | **could-be-effect-conditional**                                        |
| 14  | `loadSoul`        | 152  | `if (manifest.examples)` check examples exist                         | `if`       | **could-be-effect-conditional** (flattens nested pyramid)              |
| 15  | `loadSoul`        | 153  | `if (manifest.examples.good)` read optional                           | `if`       | **could-be-effect-conditional**                                        |
| 16  | `loadSoul`        | 159  | `if (manifest.examples.bad)` read optional                            | `if`       | **could-be-effect-conditional**                                        |
| 17  | `loadSoul`        | 168  | `if (files.avatar)` check avatar field                                | `if`       | **could-be-effect-conditional**                                        |
| 18  | `loadSoul`        | 171  | `if (avatarExists)` read avatar path                                  | `if`       | **could-be-effect-conditional**                                        |
| 19  | `loadSoul`        | 179  | `if (existing && existing.cachedLevel > level)` upgrade-only cache    | `if`       | **necessary-imperative** (Map mutation guard)                          |
| 20  | `loadSoul`        | 184  | `.pipe(Effect.catchAll(...))` remap to SoulLoadError                  | `catchAll` | **necessary-imperative** (error boundary)                              |
| 21  | `loadAllSouls`    | 202  | `if (seen.has(soulName)) continue` dedup scan                         | `if`       | **necessary-imperative** (loop control)                                |
| 22  | `loadAllSouls`    | 207  | `if (!exists) continue` skip missing                                  | `if`       | **necessary-imperative** (loop control)                                |
| 23  | `loadAllSouls`    | 210  | `if (result) results.push()` result filter                            | `if`       | **DEAD CODE** — loadSoul never returns null/undefined                  |
| 24  | `loadAllSouls`    | 214  | `if (results.length === 0)` → fail NoSoulsFoundError                  | `if`       | **necessary-imperative**                                               |
| 25  | `loadAllSouls`    | 219  | `.pipe(Effect.catchAll(...))` remap to SoulLoadError                  | `catchAll` | **necessary-imperative**                                               |
| 26  | `getSoul`         | 233  | `if (entry)` cache hit check                                          | `if`       | **necessary-imperative**                                               |
| 27  | `getSoul`         | 234  | `if (entry.cachedLevel >= level)` level sufficiency                   | `if`       | **necessary-imperative**                                               |
| 28  | `listSouls`       | 263  | `if ((yield\* currentCache).values.length === 0)` cache empty         | `if`       | **BUGGY** (see below)                                                  |

**Totals:** 28 conditionals (26 if, 2 catchAll). 0 switch, 0 ternary, 0 Match.use, 0 Option/Either.

### Effect-Level Conditional Constructs: ZERO in loader.ts

- ❌ No `Match.tag` / `Match.when` / `Match.value` — Match module unused in loader
- ❌ No `Option` used in loader.ts (soul-fs.ts uses `Option` for `resolveOsHomeDir` but loader doesn't)
- ❌ No `Either` used in loader
- ❌ No `Effect.if` used
- ✅ 2 `Effect.catchAll` used (lines 184, 219) — proper error boundaries
- ✅ 1 `Effect.catchAllDefect` used (line 272) — service-level defect safety net
- ❌ No `catchTag` used in loader (errors are caught by catchAll, which catches ALL error types at once)

### Bug Found: `listSouls` cache-empty check

```typescript
// line 262-264
const currentCache = Ref.get(cache);
if ((yield* currentCache).values.length === 0) {
```

`Map.prototype.values()` returns a `MapIterator`, not an array. `MapIterator.length` is always `undefined`, so `undefined === 0` is **always false**. Result: `loadAllSouls()` is **never called** from `listSouls()`. The method always returns `Array.from(...)` which on an empty cache produces `[]` — so tests pass by coincidence, but the auto-load behavior is completely broken.

### Dead Code Found: `loadAllSouls` result filter

```typescript
// line 210
const result = yield * loadSoul(soulName, soulPath, level);
if (result) results.push(); // result is always SoulManifest, never null/undefined
```

If `loadSoul` succeeds, `result` is always `SoulManifest` (truthy). If it fails, the Effect.gen halts before reaching this line. The `if (result)` check is dead code.

---

## Architecture: How the Pieces Connect

```
tests/helpers.ts
  └─ createMockFsLayer()           → FileSystem.layerNoop({ exists, readFileString, readDirectory })
                                       Based on hardcoded MOCK_PATHS Set + MOCK_DIRS Record
                                       Supports manifestOverride + extraPaths, NOT method overrides

tests/services/loader.test.ts
  ├─ Tests 1-8 (happy path):       → createMockFsLayer()  (standard mock)
  ├─ Test 9 (corrupt JSON):        → FileSystem.layerNoop({ ... inline if/else ... })
  ├─ Test 10 (empty dir):          → FileSystem.layerNoop({ ... unconditional ... })
  └─ Test 11 (permission denied):   → FileSystem.layerNoop({ ... unconditional ... })

src/services/soul-fs.ts
  ├─ expandHome()                  → uses Option.fromNullable for env lookup + imperative if for ~ check
  ├─ parseManifest()               → imperative if/for loops, type casts
  ├─ readJsonFile()                → Effect.try + Effect.mapError with instanceof check
  └─ readTextFile()                → Effect.mapError wrapper

src/loader.ts
  ├─ filterByLevel()               → 2 imperative ifs, pure function
  ├─ resolveSoulPath()             → imperative loop + if (exists) + Effect.fail fallthrough
  ├─ loadSoul()                    → 16 conditionals, the most branching
  ├─ loadAllSouls()                → 4 conditionals + dead code
  ├─ getSoul()                     → 2 conditionals
  └─ listSouls()                   → 1 conditional (buggy)

src/errors.ts
  └─ SoulLoadError (public)        ← All internal errors remapped here
     SoulNotFoundError              Internal, caught → SoulLoadError
     NoSoulsFoundError              Internal, caught → SoulLoadError
     ManifestParseError             Internal, caught → SoulLoadError
     FileSystemError                Internal, caught → SoulLoadError
```

---

## The Adversarial Test Pattern

The "adversarial pattern" refers to **per-test inline mock construction with embedded conditional logic**, creating a test suite where:

1. **8 of 12 tests** repeat the same 3-line `Effect.provide()` chain verbatim (lines 25-26, 40-41, 55-56, 69-70, 84-85, 112-113, 127-128, 141-142):

   ```typescript
   Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
   Effect.provide(createMockFsLayer()),
   Effect.provide(NodePathLayer),
   ```

2. **Test 9** (lines 143-176) creates a full `FileSystem.layerNoop()` with an inline `if (path.endsWith("corrupt-soul/soul.json"))` conditional inside the mock's `readFileString` — the only explicit if/else in the test file. This is the "adversarial" branching: a mock method that conditionally returns success vs failure based on the path.

3. **Tests 9-11** (lines 143-231) each hand-roll a complete `FileSystem.layerNoop()` with path-specific `exists` logic (`return Effect.succeed(path === "/Users/test/.pi/agent/souls/<specific-soul>/soul.json" || ...)`) instead of composing over `createMockFsLayer()`. This creates **3 different mock implementations** for 3 error scenarios, each duplicating the path-matching conditional pattern.

4. **The root cause** is that `createMockFsLayer()` (in `tests/helpers.ts`) only supports `manifestOverride` and `extraPaths` — it does NOT accept partial method overrides for `exists`, `readFileString`, or `readDirectory`. There's no `MockFsBuilder` pattern or layer composition utility.

### If/else in tests file (loader.test.ts)

| Test    | Line(s)                                                      | Pattern                                                                   | Why it exists                           |
| ------- | ------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------- |
| All 1-8 | 25-26, 40-41, 55-56, 69-70, 84-85, 112-113, 127-128, 141-142 | 3× `Effect.provide()` boilerplate                                         | No shared test setup utility            |
| Test 9  | 159-160                                                      | `if (path.endsWith("corrupt-soul/soul.json"))` in mock                    | Inline conditional for error simulation |
| Test 9  | 152-155                                                      | `path === "..." \|\| path === "..."` in `exists`                          | Path-matching conditional               |
| Test 10 | 194                                                          | `path === "/Users/test/.pi/agent/souls"` in `exists`                      | Path-matching conditional               |
| Test 11 | 212-215                                                      | `path === "...unreadable-soul/soul.json" \|\| path === "..."` in `exists` | Path-matching conditional               |

---

## Recommended Next Steps

### For loader.ts — Refactoring targets

**HIGH VALUE (could-be-effect-conditional with clear benefit):**

1. **`loadSoul` lines 128-175 (the nested if pyramid)** — Replace optional file reads with `Option.fromNullable` + `Effect.flatMap` chain to flatten the nested pyramid. This is the most impactful refactor because it replaces 11+ deeply-nested conditionals with composable pipeline.

2. **`listSouls` line 263** — Fix the `.values.length` → `.size` bug (critical: auto-load is completely broken).

3. **`loadAllSouls` line 210** — Remove dead `if (result)` check.

**LOW VALUE (keep as is):** `filterByLevel` — pure function with simple numeric comparisons. Match module would add ceremony for zero benefit.

### For loader.test.ts — Refactoring targets

1. **Create a shared test setup** — Extract the 3× `Effect.provide()` chain into a shared function (e.g., `withTestLoader`).

2. **Extend `createMockFsLayer()`** to accept partial method overrides (`overrides?: { exists?, readFileString?, readDirectory? }`) so error-path tests compose over the base mock instead of rebuilding from scratch.

3. **Remove the `if (result)` dead code variant** in the test that corresponds to the production dead code.

### Effect-TS Pattern Migration Potential

In `loadSoul`, the optional file reading pattern:

```typescript
if (files.soul) {
  manifest.soul_content = yield * readTextFile(fs, `${soulPath}/${files.soul}`);
}
```

Could become:

```typescript
const readOptional = (field: string | undefined, filename: string | undefined) =>
  Option.fromNullable(filename).pipe(
    Option.map((f) => readTextFile(fs, `${soulPath}/${f}`)),
    Option.getOrElse(() => Effect.succeed(undefined)),
  );
```

But this trades imperative simplicity for abstraction overhead. The imperative pattern is readable and straightforward — the bigger wins are in fixing the `listSouls` bug and consolidating test mock construction.

---

## Confidence Level & Gaps

**Confidence: HIGH** for all conditionals catalogued in loader.ts and loader.test.ts.

**Gaps:**

1. The `soul-fs.ts` `parseManifest` function (153 lines, 5 if/for conditionals) was not exhaustively catalogued — it's a data transformation function where Effect-TS patterns don't apply (pure function, no effects).
2. The `commands.ts` code that consumes SoulSpecLoader was not analyzed — could contain additional conditional patterns that interact with the loader API.
3. No runtime analysis was performed — the `listSouls` bug was found by static analysis only.
