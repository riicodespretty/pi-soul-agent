# TP-005-v3: Final Validation Report

> Planner validates the v3 plan against all criteria, subagent findings, and internal consistency.

---

## 1. Internal Consistency

| Criterion                         | Verdict        | Notes                                                                                                |
| --------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| Method signatures match behavior? | ✅ PASS        | `loadSoul` = Effect with FS\|Path ✓, `listSouls` = never/never ✓, `getSoul` = FS\|Path (auto-load) ✓ |
| Error channels correct?           | ✅ PASS        | `listSouls` = never, rest = SoulLoadError ✓                                                          |
| Upgrade-only cache policy?        | ✅ PASS        | Code: `if (existing && existing.cachedLevel >= level) return m` — correct                            |
| getSoul auto-load flow?           | ⚠️ MINOR ISSUE | See Issue #1 below                                                                                   |

### Issue #1: Cache key normalization mismatch

**Problem:** `loadSoul` stores cache with key = `path.basename(resolvedDir)` (normalized), but `getSoul` does cache lookup with raw `soulName` parameter.

This creates an inconsistency:

- `loadSoul("developer")` → cache key = `"developer"`
- `loadSoul("dev")` (partial match) → `resolveSoulPath("dev")` resolves to `.../developer` → `path.basename(...)` = `"developer"` → cache key = `"developer"` ✓
- `getSoul("dev")` → cache lookup with `"dev"` → miss (key is `"developer"`) → auto-load via `loadSoul("dev")` → works but defeats caching intent
- `getSoul("dev")` again → cache lookup with `"dev"` → miss again → re-reads from disk

**Fix:** `getSoul` must normalize the lookup key the same way `loadSoul` does:

```typescript
// In getSoul, before cache lookup:
const soulPath =
  yield *
  resolveSoulPath(soulName).pipe(Effect.catchAll(() => Effect.succeed(null as string | null)));
const cacheKey = soulPath ? pathSvc.basename(soulPath) : soulName;
const entry = currentCache.get(cacheKey);
```

Alternatively, document that `getSoul` expects canonical names from `listSoulNames()` / `loadAllSouls()` and partial matching on auto-load fallback is best-effort. **Recommend the latter** — it keeps `getSoul` simple and encourages consumers to use canonical names.

### Issue #2: `getSoulOffers` ambiguity

**Problem:** Plan Section 5 (Code Structure) lists `getSoulOffers` as a private helper, but it's unused after `load()` is removed. The only consumer was the `SoulNotFoundError` handler in the old `load()` method.

**Fix:** Remove `getSoulOffers` from the code structure. Keep `formatSoulOffers` if desired (pure helper, zero cost) but note it's dead code.

---

## 2. User Goals Compliance

| Requirement                       | Status | Notes                                                               |
| --------------------------------- | ------ | ------------------------------------------------------------------- |
| Public: `getSoul`                 | ✅     | Default level 2, from cache (with auto-load on miss)                |
| Public: `loadAllSouls`            | ✅     | Default level 1, best-effort crawl                                  |
| Public: `listSouls`               | ✅     | Default level 1, from cache                                         |
| Public: `loadSoul`                | ✅     | Default level 3, always from disk                                   |
| Private: `parseManifest`          | ✅     | Imported from soul-fs.ts                                            |
| Private: `resolveSoulPath`        | ✅     | Internal helper, unchanged                                          |
| Private: `expandHomeDir`          | ✅     | Thin wrapper `const expandHomeDir = expandHome`                     |
| loadAllSouls crawl paths          | ✅     | SOUL_SEARCH_PATHS → resolveSoulPath → expandHomeDir → loadSoul each |
| loadSoul parseManifest → cache    | ✅     | Explicit code in plan Section 2                                     |
| listSouls from cache, level param | ✅     | Infallible, default 1, levels 1-3                                   |
| getSoul from cache, level param   | ✅     | Default 2, auto-loads on miss                                       |
| First-class error handling        | ✅     | catchTags + catchAllCause, no silent swallowing                     |
| Only `src/loader.ts`              | ✅     | All other files out of scope                                        |

---

## 3. Adversarial Test Coverage

### Existing tests (3 skeletons)

| #   | Test                             | Present? | Adequate?                       |
| --- | -------------------------------- | -------- | ------------------------------- |
| 1   | getSoul auto-loads on cache miss | ✅       | Yes — validates no 2-step dance |
| 2   | Cache never downgrades           | ✅       | Yes — upgrade-only policy       |
| 3   | listSouls returns [] on empty    | ✅       | Yes — infallibility test        |

### Missing tests (7 critical gaps)

| #   | Test                                             | Why needed                                   |
| --- | ------------------------------------------------ | -------------------------------------------- |
| 4   | `loadSoul("name", 1)` only reads soul.json       | Validates level-1 I/O profile (1 file vs 9)  |
| 5   | `loadSoul("name", 2)` reads soul + identity      | Validates level-2 boundary                   |
| 6   | `loadAllSouls()` with no souls on disk           | Tests `SoulLoadError` on empty               |
| 7   | `listSoulNames()` returns names from disk        | Tests lightweight scan                       |
| 8   | `getSoul("name", 3)` after `loadSoul("name", 1)` | Tests cachedLevel < requested → auto-upgrade |
| 9   | `filterByLevel`: level 1 = no content fields     | Tests filtering correctness                  |
| 10  | Concurrent `loadSoul("x")` × 2                   | Tests race safety (documented as accepted)   |

**Recommendation:** Expand to at least 8 tests covering: level filtering (2), empty-state crawl (1), disk scan (1), cache upgrade (1), round-trip load→get with canonical name (1), concurrent (1).

---

## 4. Breaking Change Completeness

| Item                            | Status       | Notes                                           |
| ------------------------------- | ------------ | ----------------------------------------------- |
| `SoulSpecLoader` → `SoulLoader` | ✅           | Class name, Effect.Service tag, and export      |
| `load()` removed                | ✅           | No backward-compat shim                         |
| `getAllSouls()` removed         | ✅           | Replaced by `listSoulNames()`                   |
| `enumerateSouls()` removed      | ✅           | Replaced by `loadAllSouls()`                    |
| `findMatchingSouls()` removed   | ✅           | Not replaced — consumer filters listSoulNames() |
| `EnumeratedSoul` export removed | ✅           | No method returns it                            |
| `loadInternal()` removed        | ✅           | Replaced by `loadSoul()`                        |
| `getSoulOffers()`               | ⚠️ AMBIGUOUS | In structure but unused. Remove it.             |
| Consumer files break            | ✅           | Intentional — 3 files, ~10 call sites           |

---

## 5. Subagent Findings Cross-Check

| Subagent                          | Finding reflected in v3?       | Anything missed?                                                             |
| --------------------------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| Scout 08: v2→v3 diff table        | ✅ Fully reflected             | Nothing extra found                                                          |
| Researcher 09: error field naming | ✅ Uses `message` consistently | Just a confirmation line                                                     |
| Oracle 10: synthesis summary      | ✅ Fully reflected             | Cache key normalization bug **not called out** (found by this planner audit) |

**Key insight:** The cache key normalization mismatch (Issue #1) was found by this planner's consistency audit. The oracle and both prior rounds focused on v2→v3 deltas and didn't independently trace the code flow through `loadSoul` → cache → `getSoul`.

---

## 6. Refinements Needed

### Must-fix before implementation

1. **`getSoul` cache key normalization** — Add normalization step in `getSoul` before cache lookup, OR document that `getSoul` expects canonical names (recommend latter).

2. **Remove `getSoulOffers` from structure** — Dead code after `load()` removal.

3. **Expand adversarial tests** — Add at least 5 more tests from the missing list (minimum 8 total covering: level filtering, empty crawl, disk scan, cache upgrade, concurrent loads).

### Nice-to-have fixes

4. Add `catchTags` explicitly in `getSoul` and `loadSoul` code snippets in the v3 plan's Section 2.

5. Note that `listSoulNames()` duplicates crawl logic from `loadAllSouls()` — consider sharing a private `getAllSoulsDirs()` internal helper.

---

## 7. Final Confirmation

The v3 plan is **sound and implementation-ready** with the 3 must-fix refinements above.

**Overall verdict:** ✅ APPROVED with 3 must-fix items and 2 nice-to-haves.

---

## 8. Revised Meta-Prompt (incorporating fixes)

Refactor `src/loader.ts` as a breaking change:

- Rename `SoulSpecLoader` → `SoulLoader` (class name, Effect.Service tag, export)
- Remove all 4 old public methods: `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`
- Remove `export type EnumeratedSoul`
- Remove `loadInternal` and `getSoulOffers` (both dead after cleanup)
- Keep `formatSoulOffers` if desired (pure, zero cost — dead code, can remove)
- Add `import { Path } from "@effect/platform"`
- Add `CacheEntry` interface and `filterByLevel` pure function
- Add 5 new methods:
  - `loadSoul(soulName, level=3)` — always from disk, upgrade-only cache. Cache key = `path.basename(resolvedPath)`. Never downgrades cache level.
  - `loadAllSouls(level=1)` — best-effort crawl. Per-soul failures → `Effect.logWarning` + skip. Zero souls → `SoulLoadError`.
  - `getSoul(soulName, level=2)` — cache-first, auto-loads on miss. **Cache key normalization:** through `resolveSoulPath` + `basename`, or documented that `getSoul` expects canonical names from `listSoulNames()`/`loadAllSouls()`.
  - `listSouls(level=1)` — infallible cache dump. `Effect<Manifest[], never, never>`. Empty cache = `[]`.
  - `listSoulNames()` — lightweight disk scan. Returns soul directory names. Replaces `getAllSouls()`.
- All `console.*` → `Effect.log*` (entire file, all 7 calls)
- No `catchAllCause(() => Effect.succeed(default))` — all catchAllCause must log + re-fail
- Return `{ getSoul, loadAllSouls, listSouls, loadSoul, listSoulNames } as const`

**Adversarial tests must cover at minimum:**

1. getSoul auto-loads on cache miss (no 2-step dance)
2. Cache never downgrades (loadSoul L1 after L3 keeps L3)
3. listSouls returns [] on empty cache (infallible)
4. loadSoul("name", 1) only reads soul.json
5. loadSoul("name", 2) reads soul + identity
6. loadAllSouls with no souls → SoulLoadError
7. listSoulNames returns canonical names from disk
8. filterByLevel: L1 = no content, L2 = soul+identity, L3 = all content
