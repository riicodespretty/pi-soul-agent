Oracle challenge complete. Here's what I found and the questions I need you to clarify before implementation.

---

## Oracle Challenge Summary: TP-005 Handoff Plan

I challenged all 9 areas specified plus found 3 unaddressed issues. Written to `docs/TP-005/oracle-challenge.md`.

### Highest-Severity Issues

**1. `enumerateSouls` 9× I/O trap** (Medium severity) — The plan delegates `enumerateSouls` → `loadAllSouls` → `loadSoul` which always reads all content files (level 3). Current L1 loads only `soul.json`. This is a **1→9 file reads per soul** increase. The plan hand-waves "acceptable perf hit" with no data. For 50 souls: 50 I/O ops → 450.

**2. `loadSoul` always-disk on repeat calls** (Medium) — The backward-compat `load` shim delegates to `loadSoul` which re-reads everything from disk every time. Current code checks cache first (near-free on repeat). Every `/soul developer` command re-reads all 9 files. A shim that checks `getSoul` cache before falling back to `loadSoul` would fix this.

**3. Cache key collision** — Two souls with the same name in different search paths: first-found-wins silently. Already current behavior, but the plan inherits and doesn't document it.

### Lower Severity but Worth Flagging

- **`getSoul` fail-on-miss** creates a 2-step dance (`loadSoul` then `getSoul`). You explicitly said "only retrieve from soul cache map" so I respect that, but the UX cost is real.
- **`listSouls`/`getSoul` asymmetry** — `getSoul` fails on cache miss while `listSouls` returns `[]`. Undocumented why.
- **Concurrent fiber safety** — Two simultaneous `loadSoul("dev")` calls both do I/O, last-cache-update-wins. Harmless but unaddressed.
- **`Effect.log*` verification** ✅ Already wired — `LoggerLayer` is in the extension's layer stack. Requires `PI_EXTENSIONS_DEBUG=1` to see debug-level messages.

### Key Insight from Investigated Code

The `.pi/extensions/soul.ts.bak` (extension entry point) reveals the actual layer stack:

```typescript
const AppLayer = Layer.mergeAll(
  Layer.provideMerge(SoulSpecLoader.Default, NodeFileSystem.layer),
  Layer.provideMerge(ActiveSoulPersistence.Default, NodeFileSystem.layer),
  LoggerLayer, // ✅ Already wired!
);
```

So `Effect.log*`, `Effect.logDebug`, `Effect.logError` will work correctly when `PI_EXTENSIONS_DEBUG=1` is set.

---

### 5 Questions I Need Your Clarification On

1. **`loadSoul` I/O depth** — Should `loadSoul` accept an optional `level` parameter (default 3, but 1 for listing) so `enumerateSouls` doesn't 9× the I/O? The cache would store whatever was loaded; `getSoul` still filters on read as planned.

2. **`getSoul` 2-step dance** — You said "getSoul should only retrieve from soul cache map." Is that a hard requirement (fail on miss with "call loadSoul first"), or would you accept an optional auto-load-on-miss?

3. **Cache key name collision** — Two souls with same name in different search paths: first-found-wins silently. Pure documentation in a code comment, or should I add a warning log when shadowing is detected?

4. **Concurrent load dedup** — Two simultaneous `loadSoul("foo")` calls both hitting disk. Harmless for static files. Worth guarding against, or accept the race?

5. **Scale expectations** — What's the expected number of souls? If it's 5–10, the 9× I/O in enumerate is negligible. If 50+, worth mitigating.
