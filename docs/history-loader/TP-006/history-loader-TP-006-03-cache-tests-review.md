Now I have all the evidence. Let me compile the full review.

---

## Review of Commit `0097cb1` — Cache Semantics, Edge Cases & Test Quality

### [CACHE] 1. Upgrade-only policy prevents same-level cache refresh

**File:** `src/loader.ts` (loadSoul, cache update)

```typescript
if (existing && existing.cachedLevel >= level) return m;
```

Guard uses `>=`, not `>`. This means calling `loadSoul("x", 3)` twice in a row at the same level never updates the cache after the first call. If files on disk change between the two calls, `loadSoul` returns fresh content but the cache entry stays stale. A subsequent `getSoul("x", 3)` silently returns the stale cached version.

The spec says "upgrade-only (never downgrade)". Using `>` instead of `>=` would prevent downgrades while still allowing same-level refreshes. This is a semantic mismatch between the stated "upgrade-only" policy and the actual blocking of same-level updates.

**Impact:** Medium. Stale cache data after disk update + same-level reload.

---

### [CACHE] 2. No defensive clone — consumer mutation leaks into cache

**File:** `src/loader.ts` (loadSoul)

```typescript
return new Map(m).set(cacheKey, { manifest, cachedLevel: level });
```

The `manifest` object stored in the cache entry is the exact same reference that `loadSoul` returns (and that `getSoul` subsequently returns from cache). TypeScript's `readonly` on `CacheEntry.manifest` is compile-time only. Any consumer that mutates the returned object directly corrupts the cache.

Additionally, `filterByLevel` at level ≥ 3 returns the original manifest reference unchanged (`if (level >= 3) return manifest;`), so `getSoul("x", 3)` also exposes the raw cached reference.

**Impact:** Low in practice (manifests are read-only data), but violates encapsulation principle.

---

### [CACHE] 3. Regex injection in partial-match fallback

**File:** `src/loader.ts` (resolveSoulPath)

```typescript
const pattern = new RegExp(soulName, "i");
const matches = allSouls.filter((s: string) => pattern.test(s));
```

`soulName` is **not escaped** for regex special characters:

- `new RegExp("(", "i")` throws `SyntaxError` synchronously → caught by `Effect.gen` as a Die defect → remapped to `SoulLoadError("Unexpected error")` — confusing, but doesn't crash.
- `new RegExp("dev.", "i")` matches `"developer"`, `"devil"`, `"devour"` etc. — `.` matches any character.
- `new RegExp("(developer)", "i")` creates a capture group — matches correctly but creates spurious groups.
- `new RegExp("^.+$", "i")` could match everything if a soul name happens to match.

**Impact:** Medium. User-supplied soul name with special regex chars can produce surprising partial-match behavior or confusing defects. Should use `soulName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')` to escape.

---

### [EDGE] 4. `resolveSoulPath` called twice on `getSoul` cache miss

**File:** `src/loader.ts` (getSoul)

On a full cache miss (no cached entry), `getSoul` calls `resolveSoulPath` once to normalize the cache key, then calls `loadSoul` which calls `resolveSoulPath` a second time. Both invocations do filesystem I/O (expandHome + fs.exists checks).

```typescript
// getSoul line 348
const res = yield* resolveSoulPath(soulName).pipe(...)
// ...
return yield* loadSoul(soulName, level).pipe(  // <-- calls resolveSoulPath again
    Effect.map((manifest) => filterByLevel(manifest, level)),
);
```

**Impact:** Low (performance). Redundant I/O on the miss path. Not a correctness issue but wastes one round of path resolution.

---

### [EDGE] 5. Fallback `cacheKey = soulName` — one-time cache miss

**File:** `src/loader.ts` (getSoul)

```typescript
const res =
  yield *
  resolveSoulPath(soulName).pipe(Effect.catchAll(() => Effect.succeed(null as string | null)));
const cacheKey = res ? pathSvc.basename(res) : soulName;
```

If `resolveSoulPath` fails but the subsequent `loadSoul` (which calls `resolveSoulPath` again) succeeds, the cache key used for lookup (`soulName`) differs from the key `loadSoul` stores the entry under (`path.basename(resolvedPath)`). This causes a one-time cache miss on the first call.

**Example:** `getSoul("../foo/bar", 2)` — first `resolveSoulPath` fails → `cacheKey = "../foo/bar"`; `loadSoul`'s `resolveSoulPath` succeeds → stores under `"bar"`. First call misses cache, second call finds it.

**Impact:** Low. Only affects unconventional inputs; self-healing on subsequent calls.

---

### [CACHE] 6. `filterByLevel` level ≥ 3 returns original reference (no copy)

**File:** `src/loader.ts` (filterByLevel)

```typescript
export function filterByLevel(manifest: SoulManifest, level: number): SoulManifest {
  if (level >= 3) return manifest; // No shallow copy!
  // ... shallow copy for levels 1-2 ...
}
```

Levels 1 and 2 get a shallow copy (preventing direct mutation). Level 3 returns the cached manifest reference directly. This inconsistency means a consumer calling `getSoul("x", 3)` gets the exact cache reference, while `getSoul("x", 2)` gets a copy.

**Impact:** Low. Inconsistent but the level-3 consumer is expected to have the full read-only manifest.

---

### [TEST] 7. **BUG** — Test 4 never asserts (uses nonexistent `"meta-only"` soul)

**File:** `tests/services/loader.test.ts` (Test 4, line 66)

```typescript
const soul =
  yield * loader.loadSoul("meta-only", 1).pipe(Effect.catchAll(() => Effect.succeed(null)));
if (soul) {
  expect(soul.soul_content).toBeUndefined();
  expect(soul.identity_content).toBeUndefined();
}
```

`"meta-only"` does not exist on disk (only `bodhisattva-coder` exists in `~/.pi/agent/souls/`). `loadSoul` fails with `SoulLoadError`, `catchAll` returns `null`, the `if (soul)` guard prevents both assertions from ever running. **The test always passes regardless of whether `filterByLevel` works correctly.**

The same broken test exists in the plan document (section 10, Test 4) and in subagent outputs, confirming it was a planned test fixture that was never created.

**Impact:** Critical. Test provides zero coverage for the behavior it claims to test.

---

### [TEST] 8. Test 1 is nearly meaningless (no real soul, only proves no crash)

**File:** `tests/services/loader.test.ts` (Test 1, line 10)

```typescript
const soul =
  yield * loader.getSoul("test-soul", 1).pipe(Effect.catchAll(() => Effect.succeed(null)));
expect(soul === null || typeof soul === "object").toBe(true);
```

`"test-soul"` doesn't exist. The test only proves `getSoul` doesn't crash on a non-existent soul. It does not verify that auto-load actually works on a cache miss. To do that, it needs to call `getSoul` on a real existing soul and verify the returned data is correct.

**Impact:** Medium. False sense of security — "auto-load" test never triggers auto-load successfully.

---

### [TEST] 9. Multiple tests use silently-passing guards

**File:** `tests/services/loader.test.ts`

| Test              | Guard pattern            | Issue                                                                          |
| ----------------- | ------------------------ | ------------------------------------------------------------------------------ |
| Test 2 (line 30)  | `if (after)`             | If caching is broken and `getSoul` returns null, test passes without assertion |
| Test 4 (line 69)  | `if (soul)`              | **Always false** — test never asserts                                          |
| Test 5 (line 82)  | `if (result.length > 0)` | On empty result set, test passes without checking names                        |
| Test 8 (line 103) | `if (soul)`              | If round-trip fails, test passes silently                                      |

All of these use `Effect.catchAll(() => Effect.succeed(null))` on the loading call, converting failures to `null`, and then skip assertions with `if` guards. This pattern means any of these tests can silently pass even if the core feature is broken.

**Impact:** High. The test suite can report all 8 passing while critical functionality is broken.

---

### [TEST] 10. Test 8 doesn't test real cache-key normalization

**File:** `tests/services/loader.test.ts` (Test 8, line 95)

```typescript
yield * loader.loadSoul("bodhisattva-coder", 1);
const soul = yield * loader.getSoul("bodhisattva-coder", 1);
```

Uses **identical** strings for both `loadSoul` and `getSoul`. Tests round-trip with exact match, not normalization. To truly test normalization, it should use different inputs that resolve to the same canonical name — e.g., `loadSoul("bodhisattva-coder", 1)` then `getSoul("bodhisattva-coder", 1)` — wait, those ARE the same. A proper test would be: `getSoul("bodhisattva-coder", 1)` with a soul name that's a partial match or an absolute path and verify it finds the cached entry. But partial match via regex would only work if "bodhisattva-coder" can be matched by a shorter prefix. Since the soul name is fairly unique, this is hard to test without a test fixture.

A simpler normalization test would use a full path: `loadSoul("bodhisattva-coder", 1)` then `getSoul("/home/user/.pi/agent/souls/bodhisattva-coder", 1)`.

**Impact:** Low. Test 8 checks round-trip cache exists, but doesn't exercise normalization.

---

### [TEST] 11. No level-2 or level-3 filter tests

**File:** `tests/services/loader.test.ts` (Test 6 only)

`filterByLevel` is only tested at level 1. Missing:

- Level 2: keeps `soul_content` + `identity_content`, strips everything above
- Level 3: returns manifest unchanged (and the return-original-ref behavior)
- Edge cases: empty optional fields, missing optional fields, null values

**Impact:** Low. Level-1 filter is tested well; higher levels are structurally similar but unverified.

---

### [TEST] 12. No error-contract tests for `ManifestParseError` or `FileSystemError` paths

**File:** `tests/services/loader.test.ts` (Test 7 only)

Test 7 verifies `_tag === "SoulLoadError"` and `typeof message === "string"` for a missing soul. Missing:

- Corrupted `soul.json` → `ManifestParseError` → `SoulLoadError` path
- Read error → `FileSystemError` → `SoulLoadError` path
- `loadAllSouls` with no souls → `SoulLoadError` path
- `getSoul` failure (auto-load path) → `SoulLoadError` path

**Impact:** Medium. Error remapping in `catchTags` is untested for 2 of 3 internal error types.

---

### [OK] Verified Correctly

| Check                                 | Finding                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Cache key normalization** (Test 8)  | Round-trip works for identical inputs. Partial-match normalization logic is structurally correct (`pathSvc.basename(resolvedPath)`). |
| **Upgrade-only guard direction**      | `>=` correctly prevents downgrades. Over-broad by blocking same-level refresh (See [CACHE] 1).                                       |
| **Tilde expansion**                   | All 4 paths in `SOUL_SEARCH_PATHS` plus direct-path inputs go through `expandHomeDir`. `expandHome` correctly handles `~/` prefix.   |
| **Concurrent `loadSoul("x", 3)` × 2** | `Ref.update` is atomic. Both do I/O, last cache write wins. Harmless.                                                                |
| **`getSoul` + `loadSoul` concurrent** | Upgrade-only policy prevents the concurrent `loadSoul("x", 1)` from downgrading a level-3 cache set by `getSoul`'s auto-load.        |
| **`listSouls` with mixed levels**     | Applies `filterByLevel` per entry. Consistent — a level-1 entry won't have content fields at level 2.                                |
| **Error field name**                  | All error classes in `errors.ts` use `message` (verified: `cat src/errors.ts`). Plan assertion is correct.                           |
| **No `console.*`**                    | All replaced with `Effect.log*` family. Verified in code.                                                                            |
| **No silent swallowing**              | All `catchAllCause` handlers log and re-fail. Verified.                                                                              |
| **`listSouls` infallible**            | `Effect<..., never, never>`. Returns `[]` on empty cache. Verified.                                                                  |
| **No dead code**                      | `loadInternal`, `getSoulOffers`, `formatSoulOffers`, `export type EnumeratedSoul` all removed. Verified.                             |

---

### Rating: **ISSUES**

**Reasons:**

1. **Test 4 is broken** — always passes vacuously due to nonexistent test fixture + `if (soul)` guard
2. **Regex injection risk** in `resolveSoulPath` — unescaped user input in `new RegExp(soulName, "i")`
3. **Upgrade guard `>=` prevents same-level cache refresh** — stale data after disk changes
4. **5 of 8 tests have silently-passing guards** — false confidence in test suite
5. **No defensive clone** — cache corruption possible via consumer mutation

**Fixes to prioritize:**

1. Create test fixture `"meta-only"` (or equivalent) and remove the `if (soul)` guard in Test 4
2. Escape regex special chars in `resolveSoulPath`: `soulName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`
3. Consider changing `>=` to `>` in the upgrade guard to allow same-level cache refresh
