# Local Context: pi-soul-agent Boundary Analysis

## Project Overview

`pi-soul-agent` is a Pi extension that loads SoulSpec personas. Built with Effect 3.21.2, `@effect/platform`, `@effect/platform-node`, and TypeScript 6.0 with `erasableSyntaxOnly: true`.

**Key structural facts:**

- No semicolons anywhere (project style convention)
- `erasableSyntaxOnly: true` → no `enum` keyword (uses const objects with typeof)
- TypeScript `strict: true`, `noUnusedLocals`, `noUnusedParameters` enabled

## Architecture

```
Pi Extension API (Promise-based callbacks)
  ├── registerTool("load_soul")      → src/tools.ts
  ├── registerTool("list_souls")     → src/tools.ts
  ├── registerTool("soul_info")      → src/tools.ts
  ├── registerCommand("souls")       → src/commands.ts
  ├── registerCommand("soul")        → src/commands.ts
  ├── pi.on("session_start")         → src/events.ts
  ├── pi.on("resources_discover")    → src/events.ts
  └── pi.on("before_agent_start")    → src/events.ts
```

Each of these has the same pattern: Effect code inside `runtime.runPromise(Effect.gen(...))`, wrapped in `try-catch`.

## All try-catch Boundaries (15 total)

### `src/tools.ts` — 10 try-catch blocks

| Lines   | Handler                     | Purpose                                           | Error handling                                           |
| ------- | --------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| 11-27   | `suggestSouls`              | Helper that wraps its own runPromise in try-catch | Returns `null` on catch                                  |
| 50-75   | `load_soul` execute         | Outer try-catch around main Effect                | String inspection: `String(error).includes("not found")` |
| 75-121  | `load_soul` catch block     | Suggestion UX                                     | Calls `suggestSouls()`, builds "Did you mean?" responses |
| 136-137 | `list_souls` execute        | Outer try-catch                                   | `String(error)` for error text                           |
| 161-174 | `list_souls` inner per-soul | try-catch on individual soul loading              | Empty catch → adds "(Error loading info)"                |
| 183-190 | `list_souls` inner catch    | Error response                                    | `String(error)`                                          |
| 209-210 | `soul_info` execute         | Outer try-catch                                   | String inspection for suggestions                        |
| 255-281 | `soul_info` catch block     | Suggestion UX                                     | Calls `suggestSouls()`                                   |

### `src/commands.ts` — 6 try-catch blocks

| Lines   | Handler                   | Purpose                            |
| ------- | ------------------------- | ---------------------------------- |
| 17-51   | `/souls` handler          | Outer + inner (per-soul) try-catch |
| 106-121 | `getArgumentCompletions`  | Async suggestion fetching          |
| 146-154 | `/soul off` deactivation  | try-catch around runPromise        |
| 177-210 | `/soul <name>` activation | Outer try-catch + suggestion logic |

### `src/events.ts` — 4 try-catch blocks

| Lines  | Handler              | Purpose                                      |
| ------ | -------------------- | -------------------------------------------- |
| 23-62  | `session_start`      | try-catch, console.debug on error            |
| 74-85  | `resources_discover` | **Pure sync code, try-catch is unnecessary** |
| 98-129 | `before_agent_start` | try-catch, console.debug on error            |

## Effect Pattern Inventory

### Already Correct

- ✅ `src/loader.ts` — Pure Effect service, no try-catch
- ✅ `src/persistence.ts` — Pure Effect service, no try-catch
- ✅ `src/services/soul-fs.ts` — Pure Effect helpers, no try-catch
- ✅ `src/logger.ts` — No try-catch
- ✅ `src/system-prompt.ts` — Pure function, no try-catch
- ✅ `src/types.ts` — Type definitions only, no try-catch

### Already correct Effect patterns

- ✅ `Effect.Service` with `Effect.gen(function* () { ... })` — in loader, persistence
- ✅ `ret yield* Effect.fail()` — in loader (line 55)
- ✅ `Data.TaggedError` — 3 error types already defined in types.ts
- ✅ `Option` usage — in persistence.ts for optional loading

### Patterns to change

- ❌ String inspection: `String(error).includes("not found")` — should use `Effect.catchTag("SoulNotFoundError", ...)`
- ❌ try-catch wrapping `runtime.runPromise()` — 15 instances
- ❌ `_signal` unused on `list_souls` and `soul_info` tools — should bridge signal
- ❌ Inner try-catch in `list_souls` per-soul loading — should use `Effect.catchAllCause` per soul

## Already Defined Tagged Errors (ready for catchTag)

```typescript
class SoulNotFoundError extends Data.TaggedError("SoulNotFoundError")<{ soulPath: string }> {}
class ManifestParseError extends Data.TaggedError("ManifestParseError")<{
  path: string;
  cause: unknown;
}> {}
class FileSystemError extends Data.TaggedError("FileSystemError")<{
  path: string;
  cause: unknown;
}> {}
type SoulLoadError = SoulNotFoundError | ManifestParseError | FileSystemError;
```

## Command Handler Architecture

Commands use `ctx.ui.notify()` for feedback — imperative Pi API that cannot be called inside Effect. Two approaches:

1. **Result discriminator**: Effect returns `{ _tag, ... }`, handler switches on `_tag` → calls `ctx.ui.notify()`
2. **Effect.sync**: Wrap `ctx.ui.notify()` in `Effect.sync()` inside catch handlers

## Testing Situation

**Zero tests exist** in the project. Validation relies on:

- `tsc --noEmit --strict`
- Manual smoke testing of all tools, commands, and event handlers

## Risks

1. **`Effect.promise` in `catchTag` blocks Effect fiber** — suggestion lookup becomes sequential. Acceptable (fast local FS reads).
2. **Wrong `catchTag` usage inside Effect.gen** — caught by `tsc --noEmit`. Safe.
3. **`catchAllCause` catches Interrupt** — deliberate. Pi API doesn't propagate Effect interruptions.
4. **Nested `Effect.gen` inside `catchTag` loses `R` type** — should propagate through Effect.gen. Verify with compilation.
5. **Commands calling `ctx.ui.notify` inside `Effect.sync`** — ctx is stable within a single handler invocation.
