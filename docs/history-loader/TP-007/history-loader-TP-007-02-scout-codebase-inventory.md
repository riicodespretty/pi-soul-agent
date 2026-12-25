# Code Context — catchAll(null) Anti-Pattern Scout

## 1. ALL `Effect.catchAll(() => Effect.succeed(null))` / `Effect.catchAll(() => Effect.succeed(...))` Uses

### `src/loader.ts` — 3 instances

| Line    | Pattern                                                                | Context                                                                                                                                               |
| ------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 282     | `Effect.catchAll(() => Effect.succeed(false))`                         | `fs.exists(soulJsonPath)` — per-soul skip in `loadAllSouls` loop. Not null, but same swallow pattern.                                                 |
| 286–290 | `Effect.catchAll((e) => { ...; return null as SoulManifest \| null })` | `loadSoul(entry, level)` per-soul failure — logs warning, returns `null` to skip that soul. **Not a null-succeed, but returns null from Effect.gen.** |
| 348     | `Effect.catchAll(() => Effect.succeed(null as string \| null))`        | `resolveSoulPath(soulName)` call in `getSoul` — swallows path resolution error, returns null to fall through to cache-key logic.                      |

### `src/persistence.ts` — 1 instance

| Line | Pattern                                                            | Context                                                                                                                                   |
| ---- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 76   | `Effect.catchAll(() => Effect.succeed(Option.none<ActiveSoul>()))` | `load()` — wraps entire `Effect.gen`, catches _any_ Failure+Dic+Interrupt to return `Option.none()`. Risks swallowing fiber cancellation. |

### `src/persistence.ts` — 2 non-null swallow patterns

| Line | Pattern                              | Context                                       |
| ---- | ------------------------------------ | --------------------------------------------- |
| 30   | `Effect.catchAll(() => Effect.void)` | `fs.makeDirectory` — mkdir failure not fatal. |
| 86   | `Effect.catchAll(() => Effect.void)` | `fs.remove` — removal failure not fatal.      |

### `src/commands.ts` — 2 `catchAll` (non-cause) instances

| Line    | Pattern                                                                  | Context                                                              |
| ------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| 101–104 | `Effect.catchAll((e) => { ...; return Effect.succeed([] as string[]) })` | `getArgumentCompletions` — log and return empty list.                |
| 166–169 | `Effect.catchAll((e) => { ...; return Effect.succeed([] as string[]) })` | `/soul` handler when no soul name given — log and return empty list. |

### `tests/services/loader.test.ts` — 8 instances (all `Effect.catchAll(() => Effect.succeed(null))`)

| Line | Test                               | Context                                                                        |
| ---- | ---------------------------------- | ------------------------------------------------------------------------------ |
| 15   | Test 1: getSoul auto-loads         | First `getSoul("bodhisattva-coder", 1)` — expect success, catchAll is fallback |
| 21   | Test 1: getSoul auto-loads         | Second `getSoul("bodhisattva-coder", 1)` — cache hit test                      |
| 37   | Test 2: loadSoul level 3           | First `loadSoul("bodhisattva-coder", 3)` — prime cache                         |
| 40   | Test 2: loadSoul level 1           | `loadSoul("bodhisattva-coder", 1)` — won't downgrade                           |
| 43   | Test 2: getSoul level 3            | `getSoul("bodhisattva-coder", 3)` — verify level-3 cached                      |
| 73   | Test 4: loadSoul at level 1        | `loadSoul("bodhisattva-coder", 1)` — metadata only                             |
| 155  | Test 8: getSoul via normalized key | `loadSoul("bodhisattva-coder", 1)` — prime cache                               |
| 158  | Test 8: getSoul via normalized key | `getSoul("bodhisattva-coder", 1)` — read from cache                            |

### `tests/services/loader.test.ts` — 1 non-null catchAll

| Line | Pattern                                                       | Context                                                      |
| ---- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| 90   | `Effect.catchAll(() => Effect.succeed([] as SoulManifest[]))` | Test 5: `loadAllSouls(1)` — returns empty array as fallback. |

---

## 2. Full Test Inventory: `tests/services/loader.test.ts`

**File:** `tests/services/loader.test.ts` (167 lines)
**Framework:** `@effect/vitest` (import: `describe, it, expect`)

| #   | Test Name                                            | Lines   | Error-Handling Strategy                                                                                                                                                        |
| --- | ---------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `getSoul auto-loads when soul not in cache`          | 10–29   | `Effect.catchAll(() => Effect.succeed(null))` on both calls (lines 15, 21). If `getSoul` fails, test asserts `soul !== null` — so test fails on error via null check.          |
| 2   | `loadSoul does not downgrade cache level`            | 32–51   | `Effect.catchAll(() => Effect.succeed(null))` on all 3 calls (lines 37, 40, 43). Asserts `after !== null` and `after!.soul_content` is defined.                                |
| 3   | `listSouls returns [] on empty cache`                | 54–65   | **No error handling at all.** Calls `loader.listSouls(1)` directly — if it fails, Effect propagates to `it.effect` which will fail the test.                                   |
| 4   | `loadSoul at level 1 returns metadata-only manifest` | 68–82   | `Effect.catchAll(() => Effect.succeed(null))` on line 73. Asserts `soul !== null`, then checks `soul_content` / `identity_content` undefined.                                  |
| 5   | `loadAllSouls returns array of soul manifests`       | 85–100  | `Effect.catchAll(() => Effect.succeed([] as SoulManifest[]))` on line 90. Asserts `result.length > 0` — if empty, test fails.                                                  |
| 6   | `filterByLevel at level 1 removes content fields`    | 102–133 | **Pure sync test** (no `it.effect`). No error handling needed — tests a pure function.                                                                                         |
| 7   | `loadSoul produces SoulLoadError on missing soul`    | 136–147 | **Uses `Effect.flip`** (line 139) — the proper pattern. Flips `Effect<A, E>` to `Effect<E, A>`, then asserts `result._tag === "SoulLoadError"` and `result.message` is string. |
| 8   | `getSoul finds cached entry via normalized key`      | 150–166 | `Effect.catchAll(() => Effect.succeed(null))` on lines 155, 158. Asserts `soul !== null` and `soul!.name` defined.                                                             |

**Key observation:** Only Test 7 uses the correct error-first pattern (`Effect.flip`). Tests 1–5 and 8 all use the `catchAll(() => Effect.succeed(null))` swallow-then-null-check anti-pattern.

---

## 3. Full Test Inventory: `tests/services/soul-fs.test.ts`

**File:** `tests/services/soul-fs.test.ts` (97 lines)
**Framework:** `@effect/vitest` (import: `describe, it, expect, afterEach`)

### `resolveOsHomeDir` (pure function, no Effect) — 5 tests, no error handling needed

| #   | Test Name                                                             | Lines | Error Pattern         |
| --- | --------------------------------------------------------------------- | ----- | --------------------- |
| 1   | `returns HOME when set`                                               | 20–23 | None — pure assertion |
| 2   | `returns USERPROFILE when HOME is not set`                            | 25–28 | None                  |
| 3   | `prefers HOME over USERPROFILE when both are set`                     | 31–34 | None                  |
| 4   | `falls back to os.homedir() when neither HOME nor USERPROFILE is set` | 37–40 | None                  |
| 5   | `handles empty HOME gracefully`                                       | 43–46 | None                  |

### `expandHome` (Effect-based) — 5 tests, no error handling needed

| #   | Test Name                                                      | Lines | Error Pattern               |
| --- | -------------------------------------------------------------- | ----- | --------------------------- |
| 6   | `returns the path unchanged when it does not start with ~/`    | 61–66 | None — Effect used directly |
| 7   | `returns the path unchanged when it is exactly ~ (no slash)`   | 68–73 | None                        |
| 8   | `expands ~/ to the home directory joined with the suffix`      | 75–81 | None                        |
| 9   | `handles deep paths after ~/`                                  | 83–88 | None                        |
| 10  | `leaves paths that start with ~something (no slash) unchanged` | 91–96 | None                        |

**Note:** `expandHome` effects are all infallible in practice (they only fail if Path service is missing, which is provided via `Effect.provide(NodePathLayer)`). No `catchAll` used at all.

---

## 4. Error Types: `src/errors.ts`

**File:** `src/errors.ts` (40 lines)

| Class                | `_tag`                 | Data Fields                                                                                                | Role                                                                                                                                   |
| -------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `SoulNotFoundError`  | `"SoulNotFoundError"`  | `message: string`, `soulPath: string`                                                                      | Internal — used by `soul-fs.ts` and loader internals                                                                                   |
| `NoSoulsFoundError`  | `"NoSoulsFoundError"`  | _(none)_                                                                                                   | Internal — thrown when no manifests found                                                                                              |
| `ManifestParseError` | `"ManifestParseError"` | `message: string`, `path: string`, `cause: unknown`                                                        | Internal — JSON parse failure                                                                                                          |
| `FileSystemError`    | `"FileSystemError"`    | `message: string`, `path: string`, `cause: unknown`                                                        | Internal — filesystem ops                                                                                                              |
| `SoulLoadError`      | `"SoulLoadError"`      | `message: string`, `soulName?: string`, `offers?: { matches: string[]; all: string[] }`, `cause?: unknown` | **Consumer-facing** — the only error that escapes the public loader API. Consumers handle via `Effect.catchTag("SoulLoadError", ...)`. |

All use `Data.TaggedError` from the `effect` package.

---

## 5. Existing Use of `Effect.flip`, `Effect.result`, `Effect.either`, `Exit.match`, `Option` in Tests

| Pattern             | Found in Tests? | Details                                                                                            |
| ------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| **`Effect.flip`**   | ✅ Yes          | `loader.test.ts:139` — Test 7: `yield* Effect.flip(loader.loadSoul("definitely-not-exist-12345"))` |
| **`Effect.result`** | ❌ No           | Not used anywhere in tests or src                                                                  |
| **`Effect.either`** | ❌ No           | Not used anywhere in tests or src                                                                  |
| **`Exit.match`**    | ❌ No           | Only referenced in `docs/TP-004/parallel-handoff-plan/external-ref.md` (not in code)               |
| **`Option`**        | ❌ No           | Not used in test files. Used in `src/persistence.ts` for `ActiveSoul` lookups.                     |

---

## 6. Vitest Config & `@effect/vitest` Configuration

**There is no separate `vitest.config.ts`.** The project uses `vite-plus`, which wraps Vite and inherits configuration from `vite.config.ts`.

**File:** `vite.config.ts` (15 lines)

- Uses `defineConfig` from `vite-plus` (not vitest)
- No `test:` section
- Only: `resolve.alias` (`@` → root), `staged`, `fmt`, `lint`

**No test-specific configuration exists.**

**`@effect/vitest` configuration:** The two test files import directly from `@effect/vitest`:

```typescript
import { describe, it, expect } from "@effect/vitest";
```

There is no vitest setup file, no global test configuration, and no custom test matchers.

**Test runner script:** `"test": "node node_modules/vitest/vitest.mjs run"` (from `package.json`)

---

## 7. Package.json Dependencies

**Key versions from `package.json`:**

| Package                 | Version                                                       | Role                                     |
| ----------------------- | ------------------------------------------------------------- | ---------------------------------------- |
| `effect`                | `^3.21.2`                                                     | Core Effect-TS library                   |
| `@effect/platform`      | `^0.96.0`                                                     | Platform abstractions (FileSystem, Path) |
| `@effect/platform-node` | `^0.96.0`                                                     | Node.js platform layer                   |
| `@effect/vitest`        | `^0.29.0`                                                     | Vitest integration for Effect            |
| `vitest`                | `latest` (overridden → `@voidzero-dev/vite-plus-test@latest`) | Test runner                              |
| `vite-plus`             | `latest`                                                      | Build toolchain wrapper                  |

**Overrides:**

```json
{
  "vite": "npm:@voidzero-dev/vite-plus-core@latest",
  "vitest": "npm:@voidzero-dev/vite-plus-test@latest"
}
```

**No Bun-specific test config, no `@effect/vitest` extensions beyond imports.**

---

## 8. `it.effect` + `Effect.flip` Error-First Testing Pattern

There is exactly **one** use of `Effect.flip` in the codebase:

```typescript
// tests/services/loader.test.ts, lines 136-147
it.effect("loadSoul produces SoulLoadError on missing soul", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const result = yield* Effect.flip(loader.loadSoul("definitely-not-exist-12345"));
    expect(result._tag).toBe("SoulLoadError");
    expect(typeof result.message).toBe("string");
  }).pipe(
    Effect.provide(SoulSpecLoader.Default),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

This is **the only test** that directly tests the error contract. All other tests avoid error testing by swallowing errors with `catchAll`.

There are no other uses of `it.effect` with `Effect.flip` anywhere in the codebase (only in docs/ plans that were never implemented).

---

## 9. Testing Setup — Shared Layers, Test Fixtures, Utilities

**There are none.** The test setup is minimal:

- **No shared test layers** — each test in `loader.test.ts` repeats the same 3 `.provide()` calls inline:
  ```
  Effect.provide(SoulSpecLoader.Default),
  Effect.provide(NodeFileSystemLayer),
  Effect.provide(NodePathLayer),
  ```
- **No test fixtures directory** — tests rely on real filesystem paths (souls at `~/.pi/agent/souls/`, `~/.openclaw/souls/clawsouls/`, `./souls/`). The test uses `"bodhisattva-coder"` which must exist on disk.
- **No test utilities, helpers, or setup files** — only the 2 test files in `tests/services/`.
- **No `vitest.setup.ts` or similar** — no global setup/teardown.
- **No mock layers** — tests use real `NodeFileSystemLayer` and `NodePathLayer`, meaning they are integration tests against the real filesystem.
- **`soul-fs.test.ts`** does use `process.env.HOME` manipulation via `afterEach` to restore env vars, but has no shared utility for this.

---

## 10. Does Test 7's `Effect.flip` Approach Work Reliably? Is It a Better Model?

### Yes, `Effect.flip` works reliably and is the superior pattern.

**Evidence:**

1. **It compiles and passes** — the project has `tsc --noEmit --strict` with zero errors (per prior refactoring memory cards).
2. **It tests the error contract directly** — asserts `result._tag === "SoulLoadError"` and `typeof result.message === "string"`, which validates that:
   - The loader's error channel produces the correct error type
   - The error carries the expected data shape
   - No runtime exceptions are bubbling improperly
3. **`Effect.flip` semantics for testing:**
   - Flipped: `Effect<E, A>` — if the underlying effect fails, `yield*` gives you the error (what you want to test)
   - If the underlying effect **succeeds**, `yield*` in the flipped context will actually **fail** the effect test — meaning the test will fail if the operation unexpectedly succeeds
   - This is the correct behavior for testing error paths

### Comparison with `catchAll(null)` anti-pattern

**Problems with current `catchAll(() => Effect.succeed(null))` approach:**

1. **Catches interruptions** — `Effect.catchAll` catches `Fail`, `Die`, and **`Interrupt`** (fiber cancellation). This means a test cancellation signal would be silently swallowed and the test would appear to fail via a null pointer exception instead of a clean timeout.
2. **Loses error information** — the actual error type and message are discarded; the test can only check `soul !== null` for a proxy of success.
3. **Cannot test error paths** — the `catchAll` approach is only used in success-path tests. There is dead code for error testing: line 90 `catchAll(() => Effect.succeed([]))` in Test 5 would silently swallow an error and produce an empty array, which might pass the `result.length > 0` assertion anyway (A!).
4. **Null-is-not-a-test-signal** — `expect(soul).not.toBeNull()` is ambiguous: did the Effect succeed or was the error swallowed? The two are indistinguishable.
5. **`catchAll` also catches `Die`** — unlike `catchAllCause` which can discriminate, `catchAll` treats fiber defects the same as expected errors.
6. **Test fragility** — if the underlying effect's contract changes (e.g., `getSoul` starts failing instead of succeeding), the test silently null-checks rather than failing with a clear error.

### Recommendation

**Migrate all `catchAll(() => Effect.succeed(null))` tests to `Effect.flip` + `Effect.result` patterns:**

- **Success-path tests** (Tests 1–5, 8): Use `Effect.result` to get `Exit<A, E>`, then `Exit.match` to assert success and expected values. Or simply call the Effect directly without catchAll — if it fails, `it.effect` will report the failure cleanly. The only reason to catch in a success test is if the Effect _can_ legitimately fail without being a bug (e.g., a "no souls exist" test), which isn't the case here.
- **Error-path tests** (only Test 7 currently): The `Effect.flip` pattern is correct and should be extended to cover all error paths.

---

## Files Likely Needing Changes

| File                            | Lines                                | Issue                                                                                        |
| ------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `tests/services/loader.test.ts` | 15, 21, 37, 40, 43, 73, 90, 155, 158 | 8 `catchAll(() => Effect.succeed(null))` + 1 `catchAll(() => Effect.succeed([]))` to migrate |
| `src/loader.ts`                 | 282, 286-290, 348                    | `catchAll` swallow patterns — could be tightened                                             |
| `src/persistence.ts`            | 76                                   | `catchAll(() => Effect.succeed(Option.none()))` — wraps entire load, catches interrupts      |

## Entry Point for a Planner

Start with **`tests/services/loader.test.ts`** — it contains all 8 `catchAll(null)` test instances and the single correct `Effect.flip` example (Test 7). The migration strategy is straightforward: remove `catchAll` wrappers from success-path tests (let errors propagate to `it.effect`) and use `Effect.flip` for new error-path tests.
