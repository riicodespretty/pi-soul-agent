# Scout Findings: `src/loader.ts` — Redundancy & DRY Violations

## 1. Double-wrap (redundant `catchAll` after `catchTags`)

### Site 2 — `loadSoul` catchAll re-wraps SoulLoadError (lines 252–258)

**Call chain:**

1. `Effect.gen` body (lines 188–205) — errors: `SoulNotFoundError | NoSoulsFoundError | ManifestParseError | FileSystemError`
2. `Effect.catchTags` (lines 206–251) — **ALL** four error types are caught and mapped to `SoulLoadError`
3. `Effect.catchAll` (lines 252–258) — catches the `SoulLoadError` from step 2 and wraps it in **another** `SoulLoadError`
4. `Effect.catchAllDefect` (lines 259–269)

Since `catchTags` covers every error the body can produce, step 3 only ever receives `SoulLoadError` from step 2. The re-wrap is entirely redundant.

**Wrapper levels from source to consumer:**

| Original error       | Step 1                          | Step 2 (catchTags)                | Step 3 (catchAll)                 | Consumer sees                         |
| -------------------- | ------------------------------- | --------------------------------- | --------------------------------- | ------------------------------------- |
| `SoulNotFoundError`  | line 98-101                     | → `SoulLoadError` (lines 222–226) | → `SoulLoadError` (lines 255–257) | 3 levels, **2 `SoulLoadError` wraps** |
| `NoSoulsFoundError`  | line 133                        | → `SoulLoadError` (lines 229–231) | → `SoulLoadError` (lines 255–257) | 3 levels, **2 `SoulLoadError` wraps** |
| `ManifestParseError` | via `readJsonFile`              | → `SoulLoadError` (lines 235–238) | → `SoulLoadError` (lines 255–257) | 4 levels, **2 `SoulLoadError` wraps** |
| `FileSystemError`    | via `readJsonFile/readTextFile` | → `SoulLoadError` (lines 242–245) | → `SoulLoadError` (lines 255–257) | 4 levels, **2 `SoulLoadError` wraps** |

### Site 4 — `loadAllSouls` outer catchAll re-wraps SoulLoadError (lines 340–348)

**Call chain:**

1. `Effect.gen` body (lines 289–339) — zero-results check produces `new SoulLoadError({message: "No souls found in any search path."})` at lines 333–337
2. `Effect.catchAll` (lines 340–348) — catches the `SoulLoadError` from step 1 and wraps in **another** `SoulLoadError` (lines 343–346)
3. `Effect.catchAllDefect` (lines 349–359)

**Wrapper levels:**

| Trigger    | Step 1                            | Step 2 (catchAll)                 | Consumer sees               |
| ---------- | --------------------------------- | --------------------------------- | --------------------------- |
| Zero souls | → `SoulLoadError` (lines 333–337) | → `SoulLoadError` (lines 343–346) | **2 `SoulLoadError` wraps** |

### Summary — double-wrap impact

- loadSoul: consumer unwraps 2 `SoulLoadError` layers before reaching meaningful info.
- loadAllSouls: consumer unwraps 2 `SoulLoadError` layers for zero-results.
- **Fix**: Remove the outer `catchAll` blocks (lines 252–258 and 340–348) — or, if they serve as a safety net, rewrite `catchTags` in loadSoul to be exhaustive and drop `catchAll`.

---

## 2. Inconsistent error message formatting

### 2a. `e.message` used directly instead of `getErrorMessage(e)` (line 306)

**Location:** Site 3 — per-soul `catchAll` in `loadAllSouls`, lines 304–308:

```typescript
Effect.catchAll((e) =>
  Effect.gen(function* () {
    yield* Effect.logWarning(`[loader] Failed to load soul "${entry}": ${e.message}`);
    return null as SoulManifest | null;
  }),
),
```

Uses `e.message` directly. If `e` is not an `Error` instance (e.g., a string, plain object, or platform error), `e.message` evaluates to `undefined`, producing a log like `"[loader] Failed to load soul "foo": undefined"`.

**Every other site** uses `getErrorMessage(error)` which safely handles non-Error values (lines 237, 244, 256, 345, 382).

### 2b. Inconsistent error-arg positioning in log calls

Three distinct patterns exist:

| Pattern                                                                               | Sites               | Lines                              | Form                                                              |
| ------------------------------------------------------------------------------------- | ------------------- | ---------------------------------- | ----------------------------------------------------------------- |
| Error as **2nd positional arg** to `Effect.logWarning`                                | 2A, 4A              | 253–254, 341–342                   | `Effect.logWarning("msg", String(error))`                         |
| Error **inlined** in message string                                                   | 3A                  | 306                                | ``Effect.logWarning(`msg: ${e.message}`)``                        |
| Error value via `getErrorMessage()` in constructed message, log with formatted defect | 2B, 3B, 4B, getSoul | 261–267, 314–318, 352–356, 387–391 | `Cause.pretty(Cause.die(defect))` as 2nd arg to `Effect.logError` |

The catchTags handlers (Site 1, lines 234–245) use `getErrorMessage(e.cause)` to construct SoulLoadError messages but don't log at all — the error is just remapped.

**Inconsistency:** Site 3A inlines `e.message`, while Sites 2A/4A pass `String(error)` as a second argument. The Effect logger may format these differently (second arg becomes structured field vs string interpolation).

### 2c. "Unexpected" labels for routine errors (lines 253, 341)

**Site 2A catchAll, line 253:**

```
`[loader] Unexpected error loading soul "${soulName}"`
```

**Site 4A catchAll, line 341:**

```
"[loader] Unexpected error loading all souls"
```

Both label the error as "Unexpected". However:

- Site 2A's error is `SoulLoadError` produced by `catchTags`, which only fires for **expected, handled** error types: `SoulNotFoundError`, `NoSoulsFoundError`, `ManifestParseError`, `FileSystemError`. None of these are unexpected.
- Site 4A's primary trigger is the zero-results `SoulLoadError` (lines 333–337), which is a normal, designed return path.

"Unexpected" should be reserved for truly unforeseen errors, not routine business-logic conditions.

---

## 3. Repeated patterns

### 3a. catchAllDefect blocks — duplication analysis (Sites 2B & 4B)

**Site 2B** — `loadSoul` catchAllDefect (lines 259–269):

```typescript
        Effect.catchAllDefect((defect) =>
          Effect.gen(function* () {
            yield* Effect.logError(
              `[loader] Defect loading soul "${soulName}"`,
              Cause.pretty(Cause.die(defect)),
            );
            return yield* Effect.fail(
              new SoulLoadError({
                message: `Defect loading soul "${soulName}"`,
                cause: defect,
              }),
            );
          }),
        ),
```

**Site 4B** — `loadAllSouls` outer catchAllDefect (lines 349–359):

```typescript
        Effect.catchAllDefect((defect) =>
          Effect.gen(function* () {
            yield* Effect.logError(
              "[loader] Defect loading all souls",
              Cause.pretty(Cause.die(defect)),
            );
            return yield* Effect.fail(
              new SoulLoadError({
                message: "Defect loading all souls",
                cause: defect,
              }),
            );
          }),
        ),
```

**Identical lines:** 11 out of 13 structural lines. Lines 1–3, 6–13 are byte-for-byte identical. Only 2 lines differ (the message strings at lines 263/353 and 265/355 for the two blocks; in 2B they use template literals with interpolation, in 4B they use plain strings without).

**The catchAllDefect pattern exists 4 times total in the file:**

| Location                        | Lines   | Returns                                        |
| ------------------------------- | ------- | ---------------------------------------------- |
| loadSoul (Site 2B)              | 259–269 | `yield* Effect.fail(new SoulLoadError({...}))` |
| loadAllSouls per-soul (Site 3B) | 309–322 | `null`                                         |
| loadAllSouls outer (Site 4B)    | 349–359 | `yield* Effect.fail(new SoulLoadError({...}))` |
| getSoul                         | 379–393 | `null`                                         |

All 4 follow the exact same template:

1. `Effect.catchAllDefect((defect) =>`
2. `Effect.gen(function* () {`
3. `yield* Effect.logError("[loader] <context>", Cause.pretty(Cause.die(defect)));`
4. `return <null | yield* Effect.fail(new SoulLoadError({...}))>`

**This is a candidate for a shared helper** like `logDefect(message: string, defect: unknown)` and/or `defectToSoulLoadError(message: string, defect: unknown)`.

### 3b. SoulLoadError constructor patterns — uniqueness count

**9 total constructor calls across the file:**

| #   | Lines   | Shape                   | Message pattern                                                  |
| --- | ------- | ----------------------- | ---------------------------------------------------------------- |
| 1   | 222–226 | `{ message, soulName }` | `` `Soul "${soulName}" not found.` ``                            |
| 2   | 229–231 | `{ message }`           | `"No souls found in any search path."`                           |
| 3   | 235–238 | `{ message, cause }`    | `` `Error parsing soul manifest: ${getErrorMessage(e.cause)}` `` |
| 4   | 242–245 | `{ message, cause }`    | `` `File system error: ${getErrorMessage(e.cause)}` ``           |
| 5   | 255–257 | `{ message, cause }`    | `` `Error loading soul: ${getErrorMessage(error)}` ``            |
| 6   | 263–267 | `{ message, cause }`    | `` `Defect loading soul "${soulName}"` ``                        |
| 7   | 333–336 | `{ message }`           | `"No souls found in any search path."` **(duplicate of #2)**     |
| 8   | 344–346 | `{ message, cause }`    | `` `Error loading souls: ${getErrorMessage(error)}` ``           |
| 9   | 354–358 | `{ message, cause }`    | `"Defect loading all souls"`                                     |

**3 unique structural patterns:**

- Pattern A: `{ message, soulName }` — 1 occurrence (line 222–226)
- Pattern B: `{ message }` — 2 occurrences (lines 229–231, 333–336), **duplicate message text**
- Pattern C: `{ message, cause }` — 6 occurrences (lines 235–238, 241–245, 255–257, 263–267, 344–346, 354–358)

Pattern C dominates at 6/9. Patterns #7 is a verbatim duplicate of pattern #2 (same message: `"No souls found in any search path."`), differing only by trailing period.

### 3c. `Cause.pretty(Cause.die(defect))` repetition

**4 occurrences** in the file:

- Line 267 — `loadSoul` catchAllDefect
- Line 318 — `loadAllSouls` per-soul catchAllDefect
- Line 356 — `loadAllSouls` outer catchAllDefect
- Line 391 — `getSoul` catchAllDefect

Each is preceded by `yield* Effect.logError(` on the previous line and followed by `);` on the next line, making for 3 repeated lines in each location. Extractable to a helper: `logDefect(context: string, defect: unknown): Effect<void>`.

---

## 4. Redundant code outside error handling

### 4a. `loadAllSouls` duplicates `getAllSoulsInternal`'s directory scanning

**`getAllSoulsInternal`** (lines 114–135) and **`loadAllSouls` body** (lines 289–339) both:

1. Iterate `SOUL_SEARCH_PATHS`
2. Call `expandHomeDir(base)` (via `yield*`)
3. Call `fs.exists(resolvedBase)` with early-continue on missing
4. Call `fs.readDirectory(resolvedBase)` for entries
5. Maintain their own `seen` Set to deduplicate
6. Check each entry for a `soul.json` file

The only notable difference: `loadAllSouls` wraps `fs.exists(soulJsonPath)` in `Effect.catchAll(() => Effect.succeed(false))` (line 301–302) for robustness, while `getAllSoulsInternal` does not.

**Duplication estimate:** ~15 lines of near-identical logic. `loadAllSouls` could call `getAllSoulsInternal()` to obtain the soul list, then iterate and load. This would also fix the `catchAll` robustness gap in `getAllSoulsInternal` in one place rather than two.

### 4b. Unnecessary `expandHomeDir` alias (line 66)

```typescript
const expandHomeDir = expandHome;
```

This creates an alias for the imported `expandHome` function (from `soul-fs.ts`, line 36). The identifier `expandHomeDir` adds no value over `expandHome` and creates cognitive overhead (reader wonders if there's a difference). Remove the alias and use `expandHome` directly.

### 4c. `getSoul` error-handling structure mirrors `loadAllSouls` per-soul pattern

`getSoul`'s handling of `resolveSoulPath` (lines 369–393) uses the same `catchAll` → `catchAllDefect` → `return null` pattern as `loadAllSouls`' per-soul handling (lines 303–322). While not a direct duplicate (different context and log messages), the structural repetition across 3 sites (`getSoul`, `loadAllSouls` per-soul, plus the non-recover `loadSoul`/`loadAllSouls` catchAll/catchAllDefect) suggests a missing abstraction.

---

## Summary of findings

| #   | Issue                                                          | Severity            | Lines affected                     |
| --- | -------------------------------------------------------------- | ------------------- | ---------------------------------- |
| 1a  | Double-wrap: `loadSoul` catchAll re-wraps SoulLoadError        | High (logic bug)    | 252–258 over 206–251               |
| 1b  | Double-wrap: `loadAllSouls` catchAll re-wraps SoulLoadError    | High (logic bug)    | 340–348 over 333–337               |
| 2a  | `e.message` instead of `getErrorMessage(e)`                    | Medium (crash risk) | 306                                |
| 2b  | Inconsistent error-arg positioning in logs                     | Low (cosmetic)      | 253–254, 306, 341–342              |
| 2c  | "Unexpected" label for routine errors                          | Low (misleading)    | 253, 341                           |
| 3a  | catchAllDefect blocks duplicated 4× with ~85% identical code   | Medium (DRY)        | 259-269, 309-322, 349-359, 379-393 |
| 3b  | 9 `new SoulLoadError()` calls, 3 patterns, 1 duplicate message | Low (DRY)           | multiple                           |
| 3c  | `Cause.pretty(Cause.die(defect))` repeated 4×                  | Low (DRY)           | 267, 318, 356, 391                 |
| 4a  | `loadAllSouls` duplicates `getAllSoulsInternal` dir scanning   | Medium (DRY)        | 289–339 vs 114–135                 |
| 4b  | Unnecessary `expandHomeDir = expandHome` alias                 | Low (clarity)       | 66                                 |
