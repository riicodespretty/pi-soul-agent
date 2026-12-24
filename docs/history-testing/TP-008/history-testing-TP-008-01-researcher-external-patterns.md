# Research: Effect-TS Testing Isolation Patterns (External Evidence)

**Date:** 2026-05-15
**Context:** pi-soul-agent project testing isolation improvements — `SoulSpecLoader.Default` singleton cache, filesystem deps, and catchAll anti-patterns.
**Agent:** researcher (fbdc03ae)
**Run:** Parallel research → TP-008 test frailty audit

---

## 1. Layer.fresh — Per-Test Singleton Isolation

`Layer.fresh(layer)` creates a **non-shared copy** of a layer, breaking Effect's default memoization-by-reference-identity. Each call to `Layer.fresh` produces a fresh instance that will be constructed independently, even if the same base layer reference appears multiple times in the dependency graph. For per-test isolation, provide `Layer.fresh(MyService.Default)` inside each test's `.pipe(Effect.provide(...))`.

**Source:** `packages/effect/src/Layer.ts` at lines 12–13, JSDoc `@since 2.0.0`:

> "By default layers are shared, meaning that if the same layer is used twice the layer will only be allocated a single time."

**Source:** Effect Official Docs — Layer Memoization (`effect.website/docs/requirements-management/layer-memoization/`, exact code):

```typescript
// Without Layer.fresh: ALive is instantiated ONCE and shared
const runnable = Effect.provide(
  program,
  Layer.merge(Layer.provide(BLive, ALive), Layer.provide(CLive, ALive)),
);
// Output: timestamp=... level=INFO fiber=#2 message=initialized  (only once)

// With Layer.fresh: ALive is instantiated TWICE (each branch gets its own)
const runnable = Effect.provide(
  program,
  Layer.merge(Layer.provide(BLive, Layer.fresh(ALive)), Layer.provide(CLive, Layer.fresh(ALive))),
);
// Output:
// timestamp=... level=INFO fiber=#2 message=initialized
// timestamp=... level=INFO fiber=#3 message=initialized
```

**Source:** Effect Solutions — Services & Layers guide (`www.effect.solutions/services-and-layers`, exact code):

```typescript
// Per-test layering (preferred) — each test provides its own layer
it.effect("starts at zero", () =>
  Effect.gen(function* () {
    const counter = yield* Counter;
    expect(yield* counter.get()).toBe(0);
  }).pipe(Effect.provide(Counter.layer)),
);

it.effect("increments without leaking", () =>
  Effect.gen(function* () {
    const counter = yield* Counter;
    yield* counter.increment();
    expect(yield* counter.get()).toBe(1);
  }).pipe(Effect.provide(Counter.layer)),
);
```

The guide says: _"By default, provide a fresh layer inside each it.effect so state never leaks between tests. Use it.layer only when you need to share an expensive resource—like a database connection—across an entire suite. If you're not sure, skip it.layer."_

### For `SoulSpecLoader.Default` specifically

Since `SoulSpecLoader` uses `Effect.Service`, the pattern is:

```typescript
// Each test provides a fresh copy via Layer.fresh
it.effect("test isolation", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    // Use loader...
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(NodeFileSystem.layer),
  ),
);
```

### Confidence: HIGH

### Gap: `Layer.fresh` works on `Layer` references, but `Effect.Service` produces a `Layer`. Need to verify that `Layer.fresh(Service.Default)` works correctly when `Service.Default` has `dependencies: []` that reference external layers — the external layers are NOT fresh'd, only the Service itself.

---

## 2. TestFileSystem / Mock Filesystem

`@effect/platform` provides **`FileSystem.layerNoop`** — a test-only filesystem layer where all operations return failures by default, but can be partially overridden with mock implementations. Additionally, **`FileSystem.makeNoop`** creates a no-op `FileSystem` instance (not a `Layer`). For a full in-memory filesystem, the community package **`effect-memfs`** (`github.com/nounder/effect-memfs`) provides `MemoryFileSystem.layerWith({...})` that implements all operations including file watching via `memfs`.

**Source:** `@effect/platform` — FileSystem docs (`effect.website/docs/platform/file-system/#mocking-the-file-system`, exact code):

```typescript
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists("/some/path");
  console.log(exists);
  const content = yield* fs.readFileString("/some/path");
  console.log(content);
});

//      ┌─── Layer<FileSystem.FileSystem, never, never>
//      ▼
const customMock = FileSystem.layerNoop({
  readFileString: () => Effect.succeed("mocked content"),
  exists: (path) => Effect.succeed(path === "/some/path"),
});

Effect.runPromise(program.pipe(Effect.provide(customMock)));
// Output:
// true
// mocked content
```

**Source:** `@effect/platform` — FileSystem API docs (`effect-ts-effect-smol-1.mintlify.app/api/filesystem`, `makeNoop` section):

```typescript
import { Effect, FileSystem } from "effect";

const testFs = FileSystem.makeNoop({
  readFileString: (path) => {
    if (path === "test-config.json") {
      return Effect.succeed('{"test": true}');
    }
    return Effect.fail(
      PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method: "readFileString",
        description: "File not found",
        pathOrDescriptor: path,
      }),
    );
  },
  exists: (path) => Effect.succeed(path === "test-config.json"),
});
```

**Source:** `effect-memfs` (`github.com/nounder/effect-memfs` — community package):

```typescript
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { MemoryFileSystem } from "effect-memfs";

const MockedFiles = MemoryFileSystem.layerWith({
  "/index.html": `<h1>Welcome to my website</h1>`,
  "/home/.profile": `export PATH=$PATH:$HOME/bin`,
});

const App = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  console.log("Root directories", yield* fs.readDirectory("/"));
});

Effect.runPromise(App.pipe(Effect.provide(MockedFiles)));
```

Note: `effect-memfs` is not published to npm; it requires cloning from GitHub or copying the source.

**Source:** Effect 3.17 Release — **`Layer.mock`** (`effect.website/blog/releases/effect/317/`, added July 2025):

```typescript
import { Context, Effect, Layer } from "effect";

class MyService extends Context.Tag("MyService")<
  MyService,
  {
    one: Effect.Effect<number>;
    two(): Effect.Effect<number>;
  }
>() {}

// Mocking a service with a partial implementation
const MyServiceTest = Layer.mock(MyService, {
  two: () => Effect.succeed(2),
});
// 'one' throws UnimplementedError defect when called
```

**Known limitation** (Issue #5833, Nov 2025, labeled "working as intended"): `Layer.mock` requires ALL non-Effect properties to be provided — you can't pass a partial if the service interface has plain functions or non-Effect properties. This affects `Effect.Service` because of the auto-generated `_tag` field and `Context.Tag` services with non-Effect methods like `@effect/platform/Path`.

### Recommended pattern for SoulSpecLoader

Use `Layer.mock` for a partial `SoulSpecLoader` that returns fixture data without filesystem I/O:

```typescript
import { Layer } from "effect";
import { SoulSpecLoader } from "../src/SoulSpecLoader.js";

const SoulSpecLoaderTest = Layer.mock(SoulSpecLoader, {
  loadSoul: (soul: string) => Effect.succeed({ name: soul, level: 2 }),
  getSoul: (name: string) => Effect.succeed({ name, level: 2 }),
  enumerateSouls: () => Effect.succeed(["bodhisattva-coder"]),
});
```

Alternatively, use `Layer.fresh(SoulSpecLoader.Default)` + `FileSystem.layerNoop` for testing the real loader with a mock FS.

### Confidence: HIGH

### Gap: `effect-memfs` is community-maintained and not on npm. `FileSystem.layerNoop` was present in `@effect/platform` at least since v3.x but the exact version is unconfirmed. `Layer.mock` is available in Effect 3.17+ (July 2025). `Effect.Service` + `Layer.mock` has the `_tag` partial issue (Issue #5833, working as intended).

---

## 3. Effect's Own Test Suite — FileSystem Testing Patterns

The Effect team does **not** use a mock filesystem in their own tests. Instead, they use **`makeTempDirectoryScoped`** to create real temporary directories, write fixture files with `writeFileString`, and clean up via `Scope`. Tests use `it.scoped` for automatic scope-based cleanup and `NodeFileSystem.layer` for the real FS.

**Source:** `packages/platform-node-shared/test/FileSystem.test.ts` (at commit 82996bce):

```typescript
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as Fs from "@effect/platform/FileSystem";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

// Pattern: real FS, temp dirs, scoped cleanup
rootFile = `${dir}/root.txt`;
yield * fs.writeFile(rootFile, "root file");

const subFile = `${subdir}/sub.txt`;
yield * fs.writeFile(subFile, "sub file");
```

**For testing code that depends on filesystem with known fixtures**, the recommended pattern from Effect's codebase is:

```typescript
it.scoped("test with temp files", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "test-" });
    yield* fs.writeFileString(
      `${dir}/soul.json`,
      JSON.stringify({
        name: "bodhisattva-coder",
        level: 2,
      }),
    );
    // Test code that reads from dir
    const content = yield* fs.readFileString(`${dir}/soul.json`);
    expect(JSON.parse(content).name).toBe("bodhisattva-coder");
  }),
);
```

### Confidence: HIGH

### Gap: The Effect team primarily tests platform-specific code against the real FS. For application-level code (like `SoulSpecLoader`), the `FileSystem.layerNoop` or `Layer.mock` patterns are more appropriate.

---

## 4. Effect.option vs catchAll(() => succeed(null))

`Effect.option` wraps an effect's **failure** into `Option.none` while **preserving defect (Die) and interruption propagation**. `Effect.catchAll(() => Effect.succeed(null))` catches **all three**: `Fail`, `Die`, and `Interrupt`. `Effect.option` is a partial improvement over `catchAll(null)` — it at least lets defects crash properly — but both lose error information. For tests, prefer `Effect.either` (infallible, preserves error value) or `Effect.flip` (for direct error assertions).

**Source:** Effect Official Docs — Expected Errors (`effect.website/docs/guides/error-management/expected-errors`):

```typescript
const maybe1 = Effect.option(Effect.succeed(1));
// Exit.Success(Option.Some(1))

const maybe2 = Effect.option(Effect.fail("Uh oh!"));
// Exit.Success(Option.None)  ← failure mapped to None

const maybe3 = Effect.option(Effect.die("Boom!"));
// Exit.Failure(Cause.Die)  ← defect PROPAGATES, not caught
```

Key distinction from `catchAll`:

```typescript
// catchAll catches EVERYTHING — Fail, Die, AND Interrupt
Effect.fail("error").pipe(Effect.catchAll(() => Effect.succeed(null)));

// Effect.option only catches Fail — Die/Interrupt propagate
Effect.option(Effect.fail("error"));
```

**Source:** `@effect/vitest` README — testing patterns:

```typescript
// Recommended: Effect.either (infallible, preserves error)
it.effect("test failure path", () =>
  Effect.gen(function* () {
    const result = yield* Effect.either(divide(4, 0));
    expect(result).toStrictEqual(Either.left("Cannot divide by zero"));
  }),
);

// Recommended: Effect.exit (full Cause inspection)
it.effect("test failure as Exit", () =>
  Effect.gen(function* () {
    const result = yield* Effect.exit(divide(4, 0));
    expect(result).toStrictEqual(Exit.fail("Cannot divide by zero"));
  }),
);
```

**Source:** `packages/vitest/src/internal/internal.ts` — `it.effect` runtime (lines ~40-60):

```typescript
const runPromise =
  (ctx?: Vitest.TestContext) =>
  <E, A>(effect: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const exitFiber = yield* Effect.fork(Effect.exit(effect));
      // ...
      const exit = yield* Fiber.join(exitFiber);
      if (Exit.isSuccess(exit)) {
        return () => exit.value;
      } else {
        const errors = Cause.prettyErrors(exit.cause);
        for (let i = 1; i < errors.length; i++) {
          yield* Effect.logError(errors[i]);
        }
        return () => {
          throw errors[0];
        };
      }
    });
```

This confirms `it.effect` already converts Effect failures into test failures. **No `catchAll` wrapper is needed for tests — you're actively hiding errors that `it.effect` would otherwise surface beautifully.**

### Confidence: HIGH (definitive — from official docs and source)

### Gap: None — this is well-documented. The migration path is clear.

---

## 5. TestContext / TestClock — @effect/vitest Isolation Guarantees

`it.effect` automatically provides a **`TestContext` layer** composed of `TestClock`, `TestAnnotations`, `TestSized`, `TestConfig`, and `TestLive`. This is a **per-test** layer — each `it.effect` call gets a fresh context, meaning `TestClock` starts at 0, annotations are empty, etc. However, **application layers provided via `.pipe(Effect.provide(myLayer))` are NOT automatically refreshed** — isolation depends on providing fresh layers per test. `it.layer()` creates a **suite-scoped** layer (shared across tests in the describe block).

**Source:** `packages/vitest/src/internal/internal.ts`:

```typescript
// TestEnv is composed ONCE but provided per-test
const TestEnv = TestEnvironment.TestContext.pipe(
  Layer.provide(Logger.remove(Logger.defaultLogger)),
);
```

**Source:** `packages/effect/src/TestContext.ts`:

```typescript
export const TestContext: Layer.Layer<TestServices.TestServices> = layer.provideMerge(
  live,
  LiveContext,
);

// live composes:
export const live = pipe(
  TestServices.annotationsLayer(),
  layer.merge(TestServices.liveLayer()),
  layer.merge(TestServices.sizedLayer(100)),
  layer.merge(
    pipe(
      TestClock.defaultTestClock,
      layer.provideMerge(layer.merge(TestServices.liveLayer(), TestServices.annotationsLayer())),
    ),
  ),
  layer.merge(
    TestServices.testConfigLayer({ repeats: 100, retries: 100, samples: 200, shrinks: 1000 }),
  ),
);
```

**Key insight:** `TestContext` is a `Layer` that creates fresh `Ref`s for annotations, clock time, etc. each time it's constructed. Each `it.effect` call effectively gets fresh test services because `Effect.provide` creates a new memo map per call.

### What isolation does `it.effect` guarantee?

| Isolation aspect           | Guaranteed? | Mechanism                                                   |
| -------------------------- | ----------- | ----------------------------------------------------------- |
| `TestClock` starts at 0    | ✅ Yes      | Fresh per test via `TestContext` layer                      |
| Test annotations isolated  | ✅ Yes      | Fresh `TestAnnotationMap` Ref per context                   |
| Logger suppressed          | ✅ Yes      | `Logger.remove(Logger.defaultLogger)`                       |
| Custom app layers          | ❌ No       | You must provide fresh layers per test or use `Layer.fresh` |
| `SoulSpecLoader` singleton | ❌ No       | Not provided by `TestContext` — you must manage this        |

### Confidence: HIGH

---

## 6. Vitest Isolation Primitives and Effect Singleton Interaction

Vitest provides process/module-level isolation via `--isolate` (default: true), `pool` (forks/threads), `fileParallelism`, and `singleFork`. These isolate at the **module/process level**, NOT at the Effect layer level. Effect's singleton services (via `Layer` memoization, `Effect.Service`, `globalValue`) can still share state across tests within the same process/worker regardless of vitest's isolation settings. To isolate Effect services, you must use `Layer.fresh` or provide per-test layers.

**Source:** Vitest Config — `isolate` (`vitest.dev/config/isolate`):

> - Type: `boolean`
> - Default: `true`
> - CLI: `--no-isolate`, `--isolate=false`
>   Run tests in an isolated environment. This option has no effect on `vmThreads` and `vmForks` pools.

**Source:** Vitest Config — `pool` (`vitest.dev/config/pool.html`):

> - Type: `'threads' | 'forks' | 'vmThreads' | 'vmForks'`
> - Default: `'forks'`

### How this affects Effect singletons

Effect's singleton mechanism (`Layer` memoization, `globalValue`, `Effect.Service`) operates **within a single JavaScript runtime** (process). When vitest uses forks pool:

- Each fork is a separate Node.js process → Effect singletons are **isolated per fork**
- Within a single fork, all tests **share** Effect singletons by default

| Vitest setting            | Process/worker         | Effect singleton isolation           |
| ------------------------- | ---------------------- | ------------------------------------ |
| `--isolate` (default)     | Per-file reinit        | Module state refreshed per file      |
| `pool: 'forks'` (default) | Per-file or per-worker | Singletons reset per fork            |
| `pool: 'threads'`         | Worker threads         | Singletons reset per thread          |
| `singleFork: true`        | Single process         | **No isolation** — singletons shared |
| `fileParallelism: true`   | Multiple concurrent    | Concurrent access to singletons      |
| `--no-isolate`            | No environment refresh | **No isolation** — singletons shared |

**Critical for pi-soul-agent:** With `SoulSpecLoader.Default` as an `Effect.Service` singleton containing a `Ref<Map>`, running tests in the same fork means the `Ref<Map>` is **shared across tests** — data from test 1 persists to test 2. This is the root cause of test fragility.

### Fix strategies (in priority order)

1. **Per-test `Layer.fresh`** (recommended, works regardless of vitest pool)
2. **`--pool=forks --fileParallelism=false`** (isolates files but not tests within a file)
3. **`poolOptions.forks.singleFork`** (worst — all tests share one process)

### Confidence: HIGH

---

## 7. Recent Effect-TS Blog Posts / Docs / Changelogs (2025-2026)

Several official resources now cover testing patterns:

1. **Effect 3.17 (July 2025):** `Layer.mock` backported from `effect-smol` for partial service mocking.
2. **Effect Solutions — Services & Layers (2025):** Comprehensive guide with `it.layer`, per-test layering, `Layer.mock`.
3. **`@effect/vitest` README:** Full documentation of `it.effect`, `it.live`, `it.scoped`, `it.flakyTest`, TestClock.
4. **Effect Testing Strategies (mintlify, 2025-2026):** Dedicated guide covering TestClock, `Effect.either`, `Effect.exit`, service testing.
5. **PR #4254 (Jan 2025):** Ensured `it.layer` merges with `TestEnv` (TestClock available in layered tests).
6. **PR #5151 (July 2025):** Backport of `Layer.mock` from `effect-smol` into main Effect.

**Source:** Effect 3.17 Release Blog Post (`effect.website/blog/releases/effect/317/`):

> `Layer.mock` creates a mock layer for testing purposes. You can provide a partial implementation of the service, and any methods not provided will throw an `UnimplementedError` defect when called.

**Source:** Testing Strategies Guide (mintlify, `mintlify.com/Effect-TS/effect/guides/best-practices/testing-strategies`):

> - "Use `it.effect` for testing Effect programs."
> - "Never use `Effect.runSync` or `Effect.runPromise` inside tests."
> - "Control time in tests for scheduling and timeouts."
> - "Creating Test Layers" — shows mock implementations with `Layer.sync`

**Source:** PR #4254 (`github.com/Effect-TS/effect/pull/4254`, Jan 2025):

> "ensure vitest .layer api uses TestServices for provided layer"
> State: merged by @tim-smart

**Source:** PR #5151 (`github.com/Effect-TS/effect/pull/5151`, July 2025):

> "feat: backport Layer.mock from effect-smol"
> By @FedericoBiccheddu

---

## Summary: Recommendations for pi-soul-agent

| Issue                                                        | Solution                                                                                               | Priority            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------- |
| `SoulSpecLoader.Default` singleton cache shared across tests | `Layer.fresh(SoulSpecLoader.Default)` per test                                                         | **P0 — root cause** |
| Hardcoded file paths to real souls                           | `FileSystem.layerNoop` with `exists`/`readFileString` overrides, or `effect-memfs`                     | **P0**              |
| `Effect.catchAll(() => Effect.succeed(null))` anti-pattern   | Replace with `Effect.either`, `Effect.flip`, or remove entirely (let `it.effect` surface errors)       | **P0 — TP-007**     |
| No test fixtures                                             | `it.layer()` with `Layer.fresh(Loader.Default)` + `FileSystem.layerNoop` providing fixture files       | **P1**              |
| No vitest setup                                              | Add `@effect/vitest`, use `it.effect` exclusively (no manual `.pipe(Effect.runPromise)`)               | **P1**              |
| `Effect.option` as alternative                               | Prefer over `catchAll(null)` but better to use `Effect.either`/`Effect.flip` when error details matter | **P2**              |

### Gaps

1. **`Layer.fresh` + `Effect.Service` specific example:** No source was found that explicitly demonstrates `Layer.fresh(Service.Default)` where `Service.Default` is an `Effect.Service` with `dependencies: []`. The assumption is it works identically to `Layer.fresh` on any `Layer`, but this should be verified with a small test.

2. **`effect-memfs` maturity:** Community package, not on npm, requires manual install. Not tested against latest Effect versions. `FileSystem.layerNoop` is the safer choice.

3. **TestContext freshness proof:** While the source code strongly implies each `it.effect` gets fresh `TestServices` (via `Effect.provide` creating a new memo map per call), there's no explicit test in Effect's suite that verifies `Ref` isolation across `it.effect` calls. A small verification test would be prudent.

4. **Effect 3.19+ `Effect.Service` + `Layer.mock` compatibility:** Issue #5833 (Nov 2025) documents `Layer.mock` incompatibility with `Effect.Service` due to `_tag` requirement. This is labeled "working as intended" but would affect trying to `Layer.mock(SoulSpecLoader, ...)` — you'd need to include `_tag: "SoulSpecLoader"`.

### Sources Cited

- **Layer Memoization — Effect Docs** (`effect.website/docs/requirements-management/layer-memoization/`)
- **Services & Layers — Effect Solutions** (`www.effect.solutions/services-and-layers`)
- **`@effect/vitest` README** (`github.com/Effect-TS/effect/blob/main/packages/vitest/README.md`)
- **vitest internal.ts** (`packages/vitest/src/internal/internal.ts` at 82996bce)
- **TestContext.ts** (`packages/effect/src/TestContext.ts`)
- **FileSystem — Effect Docs** (`effect.website/docs/platform/file-system/#mocking-the-file-system`)
- **FileSystem API — mintlify** (`effect-ts-effect-smol-1.mintlify.app/api/filesystem`)
- **Effect 3.17 Release** (`effect.website/blog/releases/effect/317/`)
- **PR #4254** (`github.com/Effect-TS/effect/pull/4254`)
- **PR #5151** (`github.com/Effect-TS/effect/pull/5151`)
- **Layer.mock Issue #5833** (`github.com/Effect-TS/effect/issues/5833`)
- **effect-memfs** (`github.com/nounder/effect-memfs`)
- **Expected Errors — Effect Docs** (`effect.website/docs/guides/error-management/expected-errors`)
- **Testing Strategies — mintlify** (`mintlify.com/Effect-TS/effect/guides/best-practices/testing-strategies`)
- **Vitest Config — isolate/pool** (`vitest.dev/config/isolate`, `vitest.dev/config/pool.html`)
