# Runtime Safety & Robustness Review — SoulSpec Pi Extension (Effect TS)

**Generated:** 2026-05-15
**Scope:** `src/`, `.pi/extensions/soul.ts`, `docs/TP-003/`
**Compiler:** `tsc --noEmit` — **ZERO errors** ✅
**Tests:** None exist yet

---

## 1. Signal Bridging

### ❌ `_signal` NOT bridged to `runtime.runPromise({ signal })`

| File           | Line | Pattern                                                         |
| -------------- | ---- | --------------------------------------------------------------- |
| `src/tools.ts` | 31   | `async execute(_toolCallId, params, _signal, _onUpdate, _ctx)`  |
| `src/tools.ts` | 127  | `async execute(_toolCallId, _params, _signal, _onUpdate, _ctx)` |
| `src/tools.ts` | 199  | `async execute(_toolCallId, params, _signal, _onUpdate, _ctx)`  |

In all three tool handlers, the `_signal` parameter is underscore-prefixed (convention for unused). The `runtime.runPromise(effect)` calls at lines 33, 129, 201 pass **no options object**.

The Pi API provides `AbortSignal` for cancellation (user interrupt, timeout, session switch). `ManagedRuntime.runPromise` accepts `{ signal?: AbortSignal }`:

```typescript
// node_modules/effect/dist/dts/ManagedRuntime.d.ts:86
readonly runPromise: <A, E>(effect: Effect.Effect<A, E, R>, options?: {
    readonly signal?: AbortSignal | undefined;
}) => Promise<A>;
```

**Impact:** If Pi cancels a tool execution, the Effect computation continues running to completion in the background. The result is discarded, but:

- System resources are wasted on cancelled operations
- Latency-sensitive users see no cancellation benefit
- Long-running soul loads (level 3 with multiple file reads) cannot be interrupted

**Fix:** `runtime.runPromise(effect, { signal })` on each tool handler. Not a breaking change.

**Severity:** 🟡 Medium

---

## 2. Error Boundary Discipline

### ✅ No try-catch inside Effect.gen

All `try {` blocks (grep found 15 across `tools.ts`, `commands.ts`, `events.ts`) are at the **Pi bridge boundary** — inside the `async execute()` or `async handler()` functions, wrapping the `runtime.runPromise()` call. This is the correct pattern per the Pi API: throw/return errors from execute() to signal failure.

Every `Effect.gen(function* () { ... })` generator (28 instances across all source files) uses Effect operators for error handling:

- `Effect.try` for synchronous operations (e.g., `JSON.parse` at `persistence.ts:54-56`)
- `Effect.catchAll` for optional file reads (e.g., `loader.ts:104,113,123...`)
- `Effect.mapError` for error type conversion (e.g., `soul-fs.ts:36-42`)
- `Effect.fail` for domain errors (e.g., `loader.ts:55`: `SoulNotFoundError`)

The one pre-existing violation (`try { JSON.parse ... }` inside `Effect.gen` in `persistence.ts:54-62` from TP-001-002) has been correctly refactored to `Effect.try`.

**Severity:** ✅ Clean

---

## 3. Catch Specificity — catchAll vs catchTag

### ⚠️ All catch handlers use generic `catchAll`, never `catchTag`

| File                 | Line(s)                         | Pattern                                                 | Assessment                                                         |
| -------------------- | ------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/loader.ts`      | 104,113,123,129,138,146,155,161 | `Effect.catchAll(() => Effect.succeed(undefined))`      | ✅ Correct — optional file reads should silently skip on any error |
| `src/loader.ts`      | 194,206                         | `Effect.catchAll(() => Effect.succeed(false))`          | ✅ Correct — `exists` check failure treated as "doesn't exist"     |
| `src/loader.ts`      | 199                             | `Effect.catchAll(() => Effect.succeed([] as string[]))` | ✅ Correct — unreadable directory treated as empty                 |
| `src/persistence.ts` | 26,76                           | `Effect.catchAll(() => Effect.void)`                    | ✅ Correct — non-fatal fs operations                               |
| `src/persistence.ts` | 37-40, 66, 79                   | `Effect.catchAll(... -> FileSystemError ...)`           | ⚠️ Could mask unexpected errors (see below)                        |

**Concern:** `persistence.ts:save()` at line 37 wraps **all** errors into `FileSystemError`. If a non-FS error occurred (e.g., a logic bug in the JSON serialization), it would be caught and wrapped as `FileSystemError`, making debugging harder. The same applies to `persistence.ts:load()` at line 66, which returns `Option.none()` on any error.

Similarly, optional file reads in `loader.ts` use `catchAll` rather than `catchTag("FileSystemError")`. If a non-FileSystem error occurred inside the read chain, it would be silently swallowed. In practice, the read chain (`fs.readFileString → mapError → catchAll`) can only produce `FileSystemError`, so this is a theoretical concern.

**Recommendation:** For `persistence.ts:save()`, consider using `catchTag("FileSystemError", ...) + orDie` to surface unexpected errors. Low priority.

**Severity:** 🟢 Low (theoretical)

---

## 4. Ref Immutability

### ✅ Cache updates create new Map (immutable pattern)

`src/loader.ts:176`:

```typescript
yield * Ref.update(cache, (m) => new Map(m).set(cachedKey, manifest));
```

This creates a new `Map` from the old one and sets the new entry — it does NOT mutate the existing Map in-place. This is correct and avoids leaking mutable state outside the `Ref` boundary.

**Severity:** ✅ Correct

---

## 5. Cache Eviction

### ⚠️ No eviction strategy — unbounded growth

`src/loader.ts:18`:

```typescript
const cache = yield * Ref.make<Map<string, SoulManifest>>(new Map());
```

Cache is only written to (`new Map(m).set(...)` at line 176), never pruned. The cache key is `${soulPath}:${level}`, so each unique soul+level combination adds an entry. No LRU, no TTL, no max size.

**Risk assessment:** Souls directories typically contain < 100 entries. Even at level 1/2/3, that's at most ~300 cache entries, each holding a `SoulManifest` object (~2-5 KB). Total memory impact is < 1.5 MB. Risk is **very low** for expected usage.

**Notable:** The cache check at `loader.ts:72-77` reads the Ref, then `loader.ts:176` writes. There is a TOCTOU race: two concurrent `load()` calls for the same soul could both miss the cache and compute the manifest in parallel. The result is idempotent (same input → same manifest) so this is **harmless**.

**Severity:** 🟢 Low

---

## 6. Empty Directory Handling

### ✅ getAllSouls returns [] gracefully

`src/loader.ts:185-216`:

- Line 192-195: `fs.exists(resolvedBase)` with catchAll → `false` → `continue` (skip non-existent/forbidden dirs) ✅
- Line 197-199: `fs.readDirectory(resolvedBase)` with catchAll → `[]` on failure ✅
- If directories are empty or don't exist: `seen` set stays empty, `souls` array stays `[]` ✅

**Edge case — non-directory entries:** Line 201-206 iterates `readDirectory` results, checking `${resolvedBase}/${entry}/soul.json`. If `entry` is a file, `fs.exists(file/soul.json)` returns `false` and it's skipped. ✅

**Severity:** ✅ Correct

---

## 7. Permission Errors

### ✅ Graceful handling at all levels

| Layer              | Location                | Behavior                                                             |
| ------------------ | ----------------------- | -------------------------------------------------------------------- |
| Directory read     | `loader.ts:197-199`     | `Effect.catchAll(() => Effect.succeed([]))` — bad dir = empty        |
| Directory exists   | `loader.ts:192-195`     | `Effect.catchAll(() => Effect.succeed(false))` — treat as missing    |
| File exists        | `loader.ts:204-206`     | `Effect.catchAll(() => Effect.succeed(false))` — treat as missing    |
| soul.json read     | `soul-fs.ts:35-42`      | `Effect.mapError` → `FileSystemError`                                |
| Text file read     | `soul-fs.ts:52-54`      | `Effect.mapError` → `FileSystemError`                                |
| Optional file read | `loader.ts:104,113,...` | `Effect.catchAll(() => Effect.succeed(undefined))` — skip gracefully |

**Note:** Permission errors on optional file reads are silently swallowed (same as "file doesn't exist"). This is the desired behavior — optional files are, by definition, optional. The user doesn't need to see EACCES for an AGENTS.md they don't need.

**Severity:** ✅ Correct

---

## 8. Thread Safety — Concurrent cache access

### ✅ Ref is atomic; TOCTOU race is harmless

`Ref` in Effect TS provides atomic read-modify-write. However, the `load()` method at `loader.ts:69-179` uses a **read-then-write** pattern:

```typescript
// Line 72-76: READ
const currentCache = yield * Ref.get(cache);
const cached = currentCache.get(cachedKey);
if (cached) return cached;

// ... computation ...

// Line 176: WRITE
yield * Ref.update(cache, (m) => new Map(m).set(cachedKey, manifest));
```

Two concurrent fibers could both read the cache, both find a miss, and both compute the same soul. This is **idempotent** (same input → same `SoulManifest`), so no correctness issue. The only cost is duplicated computation (2 file reads for the same soul).

For a more robust pattern, one could use `Ref.modify` to atomically check-and-compute:

```typescript
yield *
  Ref.modify(cache, (m) => {
    const existing = m.get(key);
    if (existing) return [existing, m];
    // ... but Effect.compute can't run inside Ref.modify's sync function
  });
```

Since Effect's `Ref.modify` takes a sync function, this doesn't compose nicely with async effectful computation. The current pattern is the practical approach.

**Severity:** 🟢 Low (harmless)

---

## 9. Cross-Platform Paths — expandHome

### ⚠️ Uses `process.env.HOME` instead of `os.homedir()`

`src/services/soul-fs.ts:10-15`:

```typescript
export function expandHome(p: string): string {
  const home = process.env.HOME || process.env.USERPROFILE || "/home/user";
  if (p === "~") return home;
  if (p.startsWith("~/")) return `${home}/${p.slice(2)}`;
  return p;
}
```

Issues:

1. **Windows `~\` paths not handled** — `p.startsWith("~\\")` is not checked. On Windows, `~\.pi\agent\souls` would not be expanded.
2. **`os.homedir()` is more robust** — The Node.js `os.homedir()` function handles cross-platform differences (Windows uses `USERPROFILE`, Unix uses `HOME`). Current code falls back to `USERPROFILE` but prefers `HOME`, which is correct for Unix but may behave unexpectedly on Windows if both are set differently.
3. **Hardcoded fallback** — `/home/user` is Unix-specific. On Windows, this would be wrong.

**Mitigation:** The project's `package.json` uses `@effect/platform-node` which implies a Node.js target. The extension runs in a Node.js environment (Pi agent is Node-based). Cross-platform Windows support is likely out of scope, but the pattern should be corrected for robustness.

**Severity:** 🟢 Low

---

## 10. Event Handler Return Types

### ✅ `session_start` — returns `void` (correct)

`src/events.ts:20-67`: No return statement. The async function resolves to `void`. ✅ Matches Pi API expectations.

### ⚠️ `resources_discover` — return type incomplete

`src/events.ts:74-92`: The local `ResourcesDiscoverResult` type (defined at `events.ts:12-14`) only declares `promptPaths`:

```typescript
interface ResourcesDiscoverResult {
  promptPaths?: string[];
}
```

The Pi API docs (`extensions.md:339-354`) show the expected return shape as:

```typescript
return { skillPaths: [], promptPaths: [], themePaths: [] };
```

The function returns `{ promptPaths: [...] }` without `skillPaths` and `themePaths`. Functionally this is fine (Pi runner uses optional chaining), but the type is not fully accurate.

**Impact:** None functionally. But if a future Pi API version requires these fields, it would break silently.

**Severity:** 🟢 Low

### ✅ `before_agent_start` — correct

`src/events.ts:98-136`: Returns `{ systemPrompt: string }` on success, `undefined` on no-op. ✅ The prompt is appended (not replaced) via `\n\n---\n` separator. This matches the Pi API contract.

**Severity:** ✅ Correct

---

## 11. Memory Leaks

### ✅ No subscription/resource leak patterns

- No `setInterval`, `setTimeout`, WebSocket connections, or open file handles.
- No `Effect.acquireUseRelease` or `Effect.Scoped` patterns — all FileSystem calls are stateless reads/writes.
- No event emitter subscriptions outside the Pi extension lifecycle (`pi.on()` handlers are managed by Pi infrastructure).

### ⚠️ No runtime disposal on extension reload

`src/.pi/extensions/soul.ts:28`:

```typescript
const runtime = ManagedRuntime.make(AppLayer);
```

The `ManagedRuntime` is created at module scope (singleton). If the Pi agent reloads the extension (hot reload, config change), the old runtime is abandoned without disposal. Effect's `ManagedRuntime` in v3 does not have an explicit `dispose()` method — it relies on the Effect scope system for cleanup. Since there are no scoped resources, this is functionally a no-op, but the allocation pattern doesn't clean up.

**Impact:** Negligible for the current implementation (no scoped resources). Worth noting if future versions use connections or file watchers.

**Severity:** 🟢 Low (informational)

---

## 12. Additional Findings

### 📋 Duplicated JSDoc block in soul-fs.ts

`src/services/soul-fs.ts:17-22`:

```
/**
 * Read and parse a JSON file, returning the typed result.

/**
 * Read and parse a JSON file, returning the typed result.
 */
```

Double `/**` block with empty content in between. This is a formatting artifact — the middle `/**` on line 20 is likely a stale opening that was never closed, and it's being merged with the real block. TypeScript ignores it, but automated doc generators (TSDoc, TypeDoc) may produce unexpected output.

**Severity:** 🟢 Trivial (cosmetic)

### 📋 No tests exist

No `*.test.ts` or `*.spec.ts` files found in the project. All the validation strategy in `docs/TP-003/validation-strategy.md` is purely documentary. This means:

- `buildSystemPrompt` (pure function, no deps) is untested
- `expandHome` edge cases (`~`, `~\`, empty string) are untested
- Error types (`SoulNotFoundError`, `ManifestParseError`, `FileSystemError`) are untested
- `SoulSpecLoader` and `ActiveSoulPersistence` Effect services are untested
- Level clamping at CLI boundary is untested

**Severity:** 🟡 Medium (missing test coverage for a production extension)

### 📋 `rethrowIfNot` pattern missing for catchAll blocks

All `catchAll` handlers unconditionally catch everything. None use the pattern:

```typescript
Effect.catchAll((e) => Effect.succeed(undefined)).pipe(Effect.catchAllDefect((d) => Effect.die(d)));
```

This is acceptable for the use cases here (optional file reads, best-effort FS operations), but unexpected defects (bugs in the Effect runtime) would be silently swallowed.

**Severity:** 🟢 Low (theoretical)

---

## Summary

| #   | Issue                                                               | File:Line                 | Severity   | Status |
| --- | ------------------------------------------------------------------- | ------------------------- | ---------- | ------ |
| 1   | `_signal` not bridged — cancellation gap                            | `tools.ts:31,127,199`     | 🟡 Medium  | Open   |
| 2   | No tests                                                            | Project-wide              | 🟡 Medium  | Open   |
| 3   | `catchAll` in persistence could mask unexpected errors              | `persistence.ts:37,66,79` | 🟢 Low     | Open   |
| 4   | No cache eviction — unbounded (low risk)                            | `loader.ts:18,176`        | 🟢 Low     | Open   |
| 5   | `expandHome` uses `process.env.HOME` not `os.homedir()`; no `~\`    | `soul-fs.ts:10-15`        | 🟢 Low     | Open   |
| 6   | `resources_discover` return type missing `skillPaths`, `themePaths` | `events.ts:12-14`         | 🟢 Low     | Open   |
| 7   | No runtime disposal on extension reload                             | `soul.ts:28`              | 🟢 Low     | Open   |
| 8   | Duplicated JSDoc comment block                                      | `soul-fs.ts:17-22`        | 🟢 Trivial | Open   |
| 9   | Error boundary discipline — clean                                   | All `Effect.gen`          | ✅ Clean   | —      |
| 10  | Ref immutability — correct                                          | `loader.ts:176`           | ✅ Clean   | —      |
| 11  | Empty directory handling — correct                                  | `loader.ts:185-216`       | ✅ Clean   | —      |
| 12  | Permission error handling — correct                                 | Various                   | ✅ Clean   | —      |
| 13  | Thread safety via Ref — atomic, TOCTOU harmless                     | `loader.ts:72-77,176`     | ✅ Clean   | —      |
| 14  | Event handler return types — mostly correct                         | `events.ts`               | ✅ Clean   | —      |
| 15  | Memory leaks — no leaking patterns                                  | Project-wide              | ✅ Clean   | —      |
| 16  | Compilation — zero errors                                           | `tsc --noEmit`            | ✅ Clean   | —      |
