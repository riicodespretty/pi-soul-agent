# Research: Effect-TS Design Patterns for Eliminating if/else Chains

## Summary

Effect-TS provides four orthogonal pattern families that replace imperative branching with structured, type-safe alternatives: tagged union pattern matching via `Match.valueTags`/`Match.exhaustive`, yieldable tagged errors that short-circuit in `Effect.gen` without try-catch, discriminated error handling via `catchTag`/`catchTags` that dispatches on error `_tag` fields, and mandatory dependency injection via `Effect.Service`/`Context.Tag` that eliminates "if (provider)" runtime checks by requiring dependencies at the type level. All four patterns shift branching from runtime imperative logic to compile-time-enforced structural dispatch.

---

## Findings

### 1. Tagged Unions + Match.valueTags/typeTags Eliminate if-else Chains on Discriminated Unions

**What it replaces:** `if (x._tag === "A") { ... } else if (x._tag === "B") { ... }` or `switch(x._tag) { case "A": ... }`.

**The Effect-TS pattern:** `Match.valueTags` and `Match.typeTags` provide direct tag-dispatch on discriminated unions, mapping each `_tag` variant to a handler function in a single expression. The match is exhaustive — TypeScript enforces at compile time that every branch is covered.

**Canonical source example** (from `~/.effect/packages/effect/dtslint/Match.tst.ts`):

```typescript
import { Match, pipe } from "effect";

type Value = { _tag: "A"; a: number } | { _tag: "B"; b: number };
declare const value: Value;

// Before: imperative if/else chain
function handleValue(value: Value): string | number {
  if (value._tag === "A") return value.a;
  else if (value._tag === "B") return "B"; // no exhaustiveness check!
  // What if a third variant is added? Runtime bug.
}

// After: Match.valueTags — structured, exhaustive, type-safe
const result = pipe(
  value,
  Match.valueTags({
    A: (A) => A.a,
    B: (B) => "B",
    // TypeScript error if C is added and not handled
  }),
);
```

**What makes it superior:**

- **Exhaustiveness checking:** `Match.exhaustive` / `Match.valueTags` produce a compile-time error when a new variant is added but not handled. Imperative if/else silently misses cases at runtime.
- **Narrowing is automatic:** Inside each handler, TypeScript already narrows to the specific variant type — no manual type guards needed.
- **Return type consistency:** `Match.withReturnType<T>()` enforces all branches return the same type.
- **Pattern composition:** `Match.whenOr`, `Match.whenAnd`, `Match.not` let you express complex conditions as composable combinators rather than nested conditionals.

**Source references:**

- Match.ts source: `~/.effect/packages/effect/src/Match.ts` lines 1-65 (module doc: "replacing verbose if/else or switch statements with a structured and expressive API")
- Official docs: [Pattern Matching](https://effect.website/docs/code-style/pattern-matching/)
- Dtslint tests: [Match.tst.ts](https://github.com/Effect-TS/effect/blob/82996bce/packages/effect/dtslint/Match.tst.ts)

**Confidence: High** — directly stated in the module's own documentation and proven by type-level enforcement.

---

### 2. Data.TaggedError + catchTag/catchTags Replaces try-catch-else with Tag-Dispatch

**What it replaces:** `try { ... } catch (e) { if (e instanceof HttpError) { ... } else if (e instanceof ValidationError) { ... } else { throw e } }`.

**The Effect-TS pattern:** Define errors as `Data.TaggedError("Tag")<{ ... }>` class, which automatically adds a `_tag` discrimination field. Use `Effect.catchTag("Tag", handler)` or `Effect.catchTags({ Tag1: h1, Tag2: h2 })` to handle errors by their tag — the type system narrows automatically.

**Canonical source example** (from [Expected Errors docs](https://effect.website/docs/guides/error-management/expected-errors)):

```typescript
import { Effect, Random, Data } from "effect";

// Define tagged errors — each has a unique _tag field
class HttpError extends Data.TaggedError("HttpError")<{}> {}
class ValidationError extends Data.TaggedError("ValidationError")<{}> {}

// The error channel tracks the union: HttpError | ValidationError
const program = Effect.gen(function* () {
  const n = yield* Random.next;
  if (n < 0.5) return yield* Effect.fail(new HttpError());
  if (n < 0.8) return yield* Effect.fail(new ValidationError());
  return "some result";
});

// Before: imperative try-catch with instanceof checks
// After: tag-dispatch, no conditionals
const recovered = program.pipe(
  Effect.catchTags({
    HttpError: (_) => Effect.succeed("Recovered from HTTP error"),
    ValidationError: (_) => Effect.succeed("Recovered from validation error"),
  }),
);
// Result type: Effect<string, never, never> — errors are fully handled
```

**What makes it superior:**

- **No instanceof checks:** Dispatch is by the `_tag` string field, which is always present and type-safe.
- **Automatic error type narrowing:** After `catchTag("HttpError", handler)`, TypeScript removes `HttpError` from the error channel — the remaining effect reflects exactly what errors are left unhandled.
- **Type-level tracking:** The Effect's error channel (`Effect<A, E, R>`) tracks the exact union of possible errors. If you forget to handle one, TypeScript flags it.
- **Short-circuit semantics:** `Effect.gen` short-circuits on the first error — no need for explicit `if (error) return` checks between sequential operations.

**Source references:**

- `Data.TaggedError` source: `~/.effect/packages/effect/src/Data.ts` lines 488-503
- Official docs: [Expected Errors](https://effect.website/docs/guides/error-management/expected-errors/), [Yieldable Errors](https://effect.website/docs/error-management/yieldable-errors/)
- Source: `~/.effect/packages/effect/src/internal/data.ts`

**Confidence: High** — widely documented in official guides, heavily used throughout the Effect codebase itself.

---

### 3. Effect.gen + yield\* with Yieldable Errors Replaces try-catch-else-finally Chains

**What it replaces:** Nested `try { step1(); step2(); } catch(e) { ... } finally { cleanup() }` chains.

**The Effect-TS pattern:** Within `Effect.gen(function* () { ... })`, each `yield*` of an effect unwraps the success value or short-circuits on failure. `Data.TaggedError` and `Data.Error` are "yieldable" — they can be yielded directly via `return yield* new MyError({...})` without wrapping in `Effect.fail(...)`.

**Canonical source example** (from [Yieldable Errors docs](https://effect.website/docs/error-management/yieldable-errors/)):

```typescript
import { Effect, Data } from "effect";

class FooError extends Data.TaggedError("Foo")<{ message: string }> {}
class BarError extends Data.TaggedError("Bar")<{ randomNumber: number }> {}

const program = Effect.gen(function* () {
  const n = yield* Random.next;

  // Before: if (condition) throw new FooError()
  // After: return yield* the error — no try-catch needed
  return n > 0.5
    ? "yay!"
    : n < 0.2
      ? yield* new FooError({ message: "Oh no!" })
      : yield* new BarError({ randomNumber: n });
}).pipe(
  Effect.catchTags({
    Foo: (error) => Effect.succeed(`Foo error: ${error.message}`),
    Bar: (error) => Effect.succeed(`Bar error: ${error.randomNumber}`),
  }),
);
```

**What makes it superior:**

- **No try-catch nesting:** Each `yield*` either produces a value or short-circuits — the rest of the generator body is never executed on failure, exactly like `try` but without nesting.
- **Generator syntax reads synchronously:** `Effect.gen` with `yield*` reads like sequential imperative code but composes effectfully, including error propagation.
- **Cleanup via Scope:** `Effect.acquireRelease` / `Effect.Scope` replace `finally` blocks with composable resource management.
- **`return yield*` for errors:** Yieldable errors (`Data.TaggedError`, `Data.Error`) can be yielded directly without `Effect.fail()`, reducing boilerplate.

**Source references:**

- Official docs: [Yieldable Errors](https://effect.website/docs/error-management/yieldable-errors/), [Using Generators](https://effect.website/docs/getting-started/using-generators/)
- `Effect.gen` source: `~/.effect/packages/effect/src/Effect.ts` (see `fn` and gen-related exports)
- PR #3690: [Effect.Service + yield\* pattern](https://github.com/Effect-TS/effect/pull/3690)

**Confidence: High** — official docs demonstrate this as the canonical error handling pattern.

---

### 4. Effect.Service / Context.Tag + Layers Eliminate "if (provider)" Optional-Dependency Branching

**What it replaces:** `if (config) { useConfig(config) } else { useDefaults() }` branching, manual dependency passing through constructor chains, runtime checks for service availability.

**The Effect-TS pattern:** Dependencies are declared as required at the type level — `Effect<A, E, R>` where `R` is the union of required service tags. If a service isn't provided, TypeScript refuses to compile. Services are composed via `Layer`, which manages the full dependency graph at construction time.

**Canonical source example** (from [Managing Services docs](https://effect.website/docs/requirements-management/services/) and `Effect.Service` source at [PR #3690](https://github.com/Effect-TS/effect/pull/3690)):

```typescript
import { Effect, Context, Layer } from "effect";

// Step 1: Define service tag — just the interface, no implementation
class Random extends Context.Tag("MyRandomService")<
  Random,
  { readonly next: Effect.Effect<number> }
>() {}

// Step 2: Use it — the type system tracks the requirement
const program = Effect.gen(function* () {
  const random = yield* Random; // type: Effect<number, never, Random>
  const randomNumber = yield* random.next;
  console.log(`random number: ${randomNumber}`);
});
// program type: Effect<void, never, Random>

// Step 3: Provide the service — compile error without it
const runnable = Effect.provideService(program, Random, {
  next: Effect.sync(() => Math.random()),
});
// runnable type: Effect<void, never, never> — requirements satisfied

// Step 4: With Effect.Service (shorthand for tag + layer):
class Logger extends Effect.Service<Logger>()("Logger", {
  effect: Effect.gen(function* () {
    const { prefix } = yield* Prefix; // Logger depends on Prefix
    return {
      info: (msg: string) => Effect.logInfo(`${prefix}: ${msg}`),
    };
  }),
  dependencies: [Prefix.Default],
}) {}
// Logger.Default: Layer<Logger, never, never>
// Logger.DefaultWithoutDependencies: Layer<Logger, never, Prefix>
```

**What makes it superior:**

- **Compile-time enforcement:** Missing dependencies cause type errors — no runtime crashes from unprovided services.
- **No "if (provider)" branching:** Services are either provided (required) or optional via `Effect.serviceOption` — the decision is explicit at the type level, not hidden in imperative checks.
- **Layer composition manages graph complexity:** `Layer.merge` combines layers, `Layer.provide` composes them. The resulting `Layer<Out, never, never>` is fully resolved — all dependencies are satisfied at construction time, not checked at each use site.
- **Testability:** `Effect.provideService` allows injecting test doubles without changing implementation code. `DefaultWithoutDependencies` layers enable testing with partial mocks.
- **No global singletons:** Each `Effect.provide` call creates a scoped service context; layers are memoized by default but can be `Layer.fresh()` for per-test isolation.

**Source references:**

- Official docs: [Managing Services](https://effect.website/docs/requirements-management/services/), [Managing Layers](https://effect.website/docs/guides/context-management/layers/)
- `Effect.Service` implementation: [PR #3690](https://github.com/Effect-TS/effect/pull/3690)
- Layer.ts source: `~/.effect/packages/effect/src/Layer.ts`
- Context.ts source: `~/.effect/packages/effect/src/Context.ts`

**Confidence: High** — official documentation and source code both demonstrate this as the primary dependency management pattern.

---

### Summary Table: Pattern Comparisons

| Pattern                                     | Replaces                          | Key Advantage                                             | Type Safety                                     |
| ------------------------------------------- | --------------------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| `Match.valueTags` / `Match.typeTags`        | `if (x._tag)` / `switch`          | Exhaustiveness checking at compile time                   | Compile error on unhandled variants             |
| `Data.TaggedError` + `catchTag`/`catchTags` | `try { } catch { if instanceof }` | Error channel narrowing, no runtime type checks           | Error union shrinks after each handler          |
| `Effect.gen` + `yield*` + Yieldable Errors  | `try { } catch { } finally { }`   | Short-circuit without nesting, `return yield*` for errors | All errors tracked in type signature            |
| `Effect.Service` / `Context.Tag` + `Layer`  | `if (provider) { }` / manual DI   | Compile-time dependency enforcement                       | `Effect<A, E, R>` — missing `R` = compile error |

---

## Sources

### Kept

- **Match.ts source** (`~/.effect/packages/effect/src/Match.ts`) — Primary source for the pattern matching implementation; module doc explicitly states it replaces if/else and switch with structured API.
- **Data.ts source** (`~/.effect/packages/effect/src/Data.ts`) — Canonical implementation of `Data.tagged`, `Data.TaggedError`, `Data.taggedEnum`, `Data.taggedEnum.$match` — all tagged union constructors.
- **Match.tst.ts dtslint** ([Effect-TS/effect](https://github.com/Effect-TS/effect/blob/82996bce/packages/effect/dtslint/Match.tst.ts)) — Type-level test cases proving `valueTags`, `typeTags`, `discriminators`, `tags` all enforce exhaustiveness at compile time.
- **Official Pattern Matching docs** ([effect.website](https://effect.website/docs/code-style/pattern-matching/)) — Official guidance on when to use `Match` vs imperative conditionals.
- **Expected Errors docs** ([effect.website](https://effect.website/docs/guides/error-management/expected-errors/)) — Comprehensive guide to `Data.TaggedError`, `catchTag`, `catchTags` with full examples.
- **Yieldable Errors docs** ([effect.website](https://effect.website/docs/error-management/yieldable-errors/)) — Documents the `return yield*` pattern for yielding errors without `Effect.fail()`.
- **Managing Services docs** ([effect.website](https://effect.website/docs/requirements-management/services/)) — Shows how `Context.Tag` creates compile-time dependency requirements.
- **Managing Layers docs** ([effect.website](https://effect.website/docs/guides/context-management/layers/)) — Layer composition patterns that eliminate runtime dependency branching.
- **PR #3690** ([Effect-TS/effect](https://github.com/Effect-TS/effect/pull/3690)) — Original `Effect.Service` proposal with code examples of service definition, dependencies, and automatic layer generation.

### Dropped

- `@effect/match` npm package page — Redundant with the official docs and source.
- Fred Collman's course on `Data.TaggedError` — Tutorial content, not primary source.
- Community blog posts — Not authoritative; official docs and source code used instead.

---

## Gaps

1. **Effect.Service vs Effect.Tag naming:** The API was renamed from `Effect.Service` to `Effect.Tag` in v3.x line. The research covers `Effect.Service` as it appears in the current stable release. The v4 migration (to `ServiceMap.Service`) is not yet released, so v4 patterns are not included.
2. **Match module performance:** No benchmarks comparing `Match.valueTags` (hash-dispatch) vs imperative `if/else` (branch prediction) were found. The type-safety advantages are clear; performance tradeoffs are undocumented.
3. **`discriminators` vs `valueTags` overlap:** Both `Match.discriminators("_tag")({...})` and `Match.valueTags({...})` handle tagged union dispatch but have subtle API differences. The `valueTags` path is newer and preferred; why both exist is not documented.

### Suggested Next Steps

- Profile `Match.valueTags` vs raw `if/else` in hot paths if performance is a concern.
- For library authors: review whether `Context.Tag` (without default layer) is preferred over `Effect.Service` (with required default) — official docs note this distinction but provide no hard rule.
- If migrating to Effect v4, revisit these patterns under `ServiceMap.Service`.

---

## Supervisor coordination

No coordination needed. Research completed with primary sources (Effect source code, official docs, and PRs). All findings have high confidence.
