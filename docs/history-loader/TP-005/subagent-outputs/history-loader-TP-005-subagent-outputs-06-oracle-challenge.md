# Oracle Challenge: TP-005 Handoff Plan

## Adversarial Review Summary

I read the handoff plan, the current `src/loader.ts`, `src/errors.ts`, `src/logger.ts`, `src/services/soul-fs.ts`, the effect-ts skill references, and the extension entry point (`soul.ts.bak`). Below are the specific challenges and blind spots the plan misses.

---

## CHALLENGE 1: The `enumerateSouls` Performance Trap

**Plan claim (§4.1, §8):** `enumerateSouls` shim delegates to `loadAllSouls` → `loadSoul` which always loads at level 3. "Acceptable perf hit since souls are small text files."

**Reality check:** Current `enumerateSouls` loads each soul at **level 1 only** — a single `soul.json` read per soul. Under the new plan, `loadSoul` reads ALL content files:

| File type           | Current (L1) |     New (L3)      |
| ------------------- | :----------: | :---------------: |
| soul.json           |      ✅      |        ✅         |
| SOUL.md             |      ❌      |        ✅         |
| IDENTITY.md         |      ❌      |        ✅         |
| AGENTS.md           |      ❌      |        ✅         |
| STYLE.md            |      ❌      |        ✅         |
| HEARTBEAT.md        |      ❌      |        ✅         |
| userTemplate        |      ❌      |        ✅         |
| examples (good+bad) |      ❌      |        ✅         |
| **Total I/O ops**   |  **1 read**  | **up to 9 reads** |

For 10 souls: 10 I/O ops → 90 I/O ops. For 50 souls: 50 → 450. The plan hand-waves this as "acceptable" with no data. SOUL.md files can be 10-50KB each. This could be a 3-10x latency increase for the list command.

**Vulnerability:** If `enumerateSouls` gets slow, the `/souls` command and `list_souls` tool become sluggish. The user said "robustness is most important" — hidden latency is an anti-robustness.

**Suggestion:** `loadSoul` should accept an optional `level` parameter (default 3) that controls which files it reads. When called from `loadAllSouls`/`enumerateSouls`, it could use level 1 or a sensible default. The cache STORES whatever was loaded, and `getSoul` filters on read. This gives flexibility without the always-level-3 tax.

---

## CHALLENGE 2: Cache Key Ambiguity with Name Collisions

**Plan claim (§4.2):** Cache key = `soulName` (directory name). "A soul appears once regardless of which search path it's in."

**Reality:** The `SOUL_SEARCH_PATHS` array contains **4 paths**, and `getAllSoulsInternal` deduplicates by `seen.add(entry)` — **first path wins**. This is implicit, undocumented, and the new design inherits it without documenting it.

**Concrete scenario:**

```
~/.pi/agent/souls/my-soul/          # has soul.json → cached as "my-soul"
~/.openclaw/souls/clawsouls/my-soul/ # also has soul.json → silently ignored
```

If user runs `loadSoul("my-soul")`, it resolves to path A, caches as "my-soul". Path B is invisible forever. If they then add a second soul "my-soul" to `.pi/souls/` (later priority), it's already resolved to path A.

**Vulnerability:** Users who have both `.pi/souls/` (project-local) and `~/.pi/agent/souls/` (global) installed souls can experience unpredictable name shadowing. The plan doesn't document this or provide a way to load from a specific path.

**Fix:** Either:

1. Document this explicitly in code comments and the plan
2. OR include the resolved path prefix in the cache key (e.g., `"pi-agent/my-soul"` vs `"clawsouls/my-soul"`) — but this makes `getSoul("my-soul")` ambiguous
3. OR log a warning when name collision is detected

---

## CHALLENGE 3: `loadSoul` Always-From-Disk is Wasteful on Repeat Calls

**Plan claim (§4.6, §9 Q3):** "Always load from disk for `loadSoul`. Cache is for `getSoul`."

**Reality:** With backward-compat shims, the old `load` calls `loadSoul`. Every call to `load("developer", 2)` → `loadSoul("developer")` → re-reads everything from disk. The current `loadInternal` checks cache first — a repeat `load("developer", 2)` is nearly free. The new design makes every `load` (and thus every `/soul` command, every `load_soul` tool invocation) a full disk read.

**Consequence:** If a user runs `/soul developer` twice in a session, the second call re-reads all 9 files from disk. The plan says "cache is for `getSoul`" but the backward-compat shims don't use `getSoul`.

**Fix:** `loadSoul` should check cache first (skip disk if soul is already cached). If the caller wants a fresh read, they can... well, there's no `refreshSoul` method. Or `loadSoul` could have a `force: boolean` parameter. The current design is correct in principle (loading = I/O) but naive in practice (redundant I/O on repeat calls).

**Alternative:** Delegate the backward-compat `load` to `getSoul` for cache-hit fast path, falling back to `loadSoul` on cache miss. This preserves the "loadSoul = I/O" semantics while keeping `load` fast on repeat calls.

---

## CHALLENGE 4: `getSoul` Fail-on-Miss API Design

**Plan claim (§9 Q1):** "Pure lookup (fail on miss). Easier to add auto-load later than to remove."

**Reality:** This creates a **two-step dance** for all consumers who want a single "give me soul X" operation:

```typescript
// Old API (one call):
const manifest = yield * loader.load("developer", 2);

// New API (two calls — must remember both):
yield * loader.loadSoul("developer");
const manifest = yield * loader.getSoul("developer", 2);
```

If a new consumer forgets step 1, they get `SoulLoadError` with `message: 'Soul "developer" not loaded. Call loadSoul() first.'` — an error that tells the user what to do but shouldn't exist in good API design.

**Counter-argument:** The plan says "it's easier to add auto-load later than to remove it." But auto-load on miss IS simpler for consumers. The only argument against it is "it makes `getSoul` not pure" — but `getSoul` in any real system must handle the case where the soul's file was deleted between `loadSoul` and `getSoul`, so it's never truly pure.

**Suggestion:** Make `getSoul` auto-load on cache miss by default. If a pure-lookup version is needed for some reason, call it `getCachedSoul` or `peekSoul`. The user explicitly said "getSoul should also only retrieve from soul cache map" — so auto-load goes against the explicit requirement. **Respect the user's explicit instruction**, but flag the UX implications.

---

## CHALLENGE 5: `listSouls` Empty Cache Return — Contradicts Error Architecture

**Plan claim (§4.2, §6.3):** "`listSouls` returns empty array when cache is empty (not an error)."

**Reality:** This is inconsistent with the plan's own error architecture. The plan says all public methods produce `Effect<A, SoulLoadError, R>`. If `listSouls` returns `[]` on empty cache, it's not producing an error — it's returning a valid value. But `getSoul` on cache miss DOES produce an error. So the two methods treat "cache miss" differently:

| Method           | Cache empty/miss | Error type      |
| ---------------- | ---------------- | --------------- |
| `getSoul("foo")` | `SoulLoadError`  | **Error**       |
| `listSouls()`    | `[]`             | **Empty array** |

This is asymmetric. Both are cache misses but handled differently. The plan doesn't explain why.

**Suggestion:** Either:

1. Both return empty/success on cache miss (consistent — `getSoul` returns `Option<SoulManifest>` or `null`)
2. OR both fail with `SoulLoadError` (consistent — `listSouls` fails with "No souls loaded. Call loadAllSouls() first.")
3. OR document the asymmetry: "getting a specific soul that isn't loaded is an error; listing all souls when none are loaded is not"

The current asymmetry is fine but needs explicit rationale in the plan.

---

## CHALLENGE 6: `Effect.log*` Verification — LoggerLayer IS Wired

**Plan claim (§8, §6.8):** "Check if `logger.ts` provides a layer. `Effect.logDebug` works cross-platform."

**Verdict:** ✅ **Already wired.** The `.pi/extensions/soul.ts.bak` (the extension entry point) shows:

```typescript
const AppLayer = Layer.mergeAll(
  Layer.provideMerge(SoulSpecLoader.Default, NodeFileSystem.layer),
  Layer.provideMerge(ActiveSoulPersistence.Default, NodeFileSystem.layer),
  LoggerLayer, // <-- already present!
);
```

The `LoggerLayer` is already in the layer stack. `Effect.logDebug`, `Effect.logInfo`, `Effect.logError` will work when the ManagedRuntime is used. However, logs only show at `LogLevel.Debug` when `PI_EXTENSIONS_DEBUG=1`. The plan should mention this env var dependency.

**Risk:** Low. `Effect.log*` functions degrade gracefully — they produce Effect values that are no-ops if no logger is configured.

---

## CHALLENGE 7: Missing — Concurrent Access (Fiber Safety)

**Not addressed in the plan:** What happens when two fibers call `loadSoul("developer")` simultaneously?

```typescript
// Fiber A:
yield * loadSoul("developer"); // starts I/O
// Fiber B (simultaneous):
yield * loadSoul("developer"); // also starts I/O (same files!)
```

With the current `Ref<Map>` cache:

- Both fibers do full I/O (wasted work)
- Last one to `Ref.update` wins (race on cache)
- No deduplication of in-flight loads

**Fix:** Use `Ref` with a loading state (`Map<string, Effect<SoulManifest, ...>>`) to deduplicate in-flight loads. Or accept the race — souls are static files, so the race is harmless. But the plan should mention this.

---

## CHALLENGE 8: Missing — `load` Shim `soulPath` vs `soulName` Inconsistency

The old `load(soulPath, level)` takes a `soulPath` — which the user could pass as a directory path like `/absolute/path/to/soul` or `./relative/soul` or even `/absolute/path/to/soul/soul.json`. The current `loadInternal` handles this via `resolveSoulPath` which checks if the path itself exists (direct path resolution first).

The new `loadSoul(soulName)` takes a `soulName` — just the name (e.g., "developer"). The backward compat `load` shim delegates to `loadSoul`. But what if someone called `load("/home/user/custom-souls/my-thing", 2)` — a path, not a name? The old `load` resolved it. The new `loadSoul` calls `resolveSoulPath("/home/user/custom-souls/my-thing")` which will check if `/home/user/custom-souls/my-thing` exists as a directory (direct resolution), then check search paths. So it MAY work, but the cache key becomes... what? The directory name "my-thing"? Or the full path?

**Risk:** Low — likely works, but the plan's assumption that "consumers always pass soul names" is not guaranteed.

---

## CHALLENGE 9: The `filterByLevel` Implementation Needs More Scrutiny

**Plan claim (§4.3):** Constructs a new SoulManifest with content fields conditionally set.

```typescript
function filterByLevel(manifest: SoulManifest, level: number): SoulManifest {
  return {
    ...manifest,
    soul_content: level >= 2 ? manifest.soul_content : undefined,
    identity_content: level >= 2 ? manifest.identity_content : undefined,
    // ...
  };
}
```

**Issue:** `SoulManifest` has `readonly` on all its base fields. The spread `{ ...manifest }` loses the readonly modifiers. The returned object IS compatible with `SoulManifest` structurally, but TypeScript sees it as a fresh object without the readonly warranties.

**Check:** Does `tsc --noEmit --strict` actually accept this? The plan says the fields are `readonly`, but spread deduces mutable types. If `SoulManifest` is used as a return type in the `Effect` signature, TypeScript must check structural compatibility. This might work because TypeScript's structural typing doesn't enforce readonly for assignment compatibility in most cases.

**Also:** The `sensors` and `actuators` arrays are `readonly Sensor[]` — spread creates mutable arrays. If consumers store these and mutate them, it breaks the cache contract. In practice, consumers don't mutate, so this is theoretical. But the plan should mention it.

---

## Summary: What's Missing from the Plan

| #   | Issue                                         | Severity   | Recommendation                               |
| --- | --------------------------------------------- | ---------- | -------------------------------------------- |
| 1   | `enumerateSouls` 9x I/O increase              | **Medium** | Add optional `level` to `loadSoul`           |
| 2   | Cache key collisions undocumented             | **Low**    | Document "first path wins"                   |
| 3   | `loadSoul` always-disk is wasteful on repeats | **Medium** | Cache-aware shim or optional `force` param   |
| 4   | `getSoul` fail-on-miss two-step dance         | **Low**    | Flag UX, respect user's explicit instruction |
| 5   | `listSouls`/`getSoul` asymmetry undocumented  | **Low**    | Add rationale doc comment                    |
| 6   | Effect.log\* — already wired ✅               | **None**   | Mention `PI_EXTENSIONS_DEBUG=1`              |
| 7   | Concurrent fiber safety not addressed         | **Low**    | Document race is harmless                    |
| 8   | `load` shim path vs name ambiguity            | **Low**    | Edge case, likely works                      |
| 9   | Readonly spread constraints                   | **Low**    | Check compiles, add TODO if not              |

---

## Clarification Questions for the User

1. **Performance vs correctness trade-off:** `loadSoul` currently has no `level` parameter — always reads all files (level 3). This means `enumerateSouls` does ~9 file reads per soul instead of 1. Would you like `loadSoul` to accept an optional `level` parameter to control I/O depth, or is always-level-3 acceptable given souls are small files?

2. **`getSoul` fail-on-miss:** You explicitly said `getSoul` should "only retrieve from soul cache map." This means consumers MUST call `loadSoul` first. Would you like a helper that combines both steps (e.g., `ensureSoul(name) → load if not cached, then return`), or is the explicit two-step pattern what you want?

3. **Cache key collision handling:** Two souls with the same name in different search paths — the first one found wins silently. This is already the current behavior. Would you like the new design to document this (code comment), warn (log when shadowing detected), or address it differently?

4. **Concurrent load safety:** Two simultaneous `loadSoul("developer")` calls both do I/O. Should the implementation guard against this (e.g., use a loading state map to deduplicate in-flight requests), or accept the harmless race?

5. **What's the expected number of souls?** If the codebase may have 50+ souls, the 9x I/O increase in `enumerateSouls` becomes a real concern. What's the expected scale for this project?
