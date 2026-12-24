# TP-007: Replace `catchAll(() => succeed(null))` Anti-Pattern in Tests

## Question

There should be a better way than swallowing errors in Effect-TS tests using:

```ts
.pipe(Effect.catchAll(() => Effect.succeed(null)));
// ... then expect(result).not.toBeNull()
```

## Research Method

Three parallel subagents:

1. **researcher** (32aca6d8) — Effect-TS source code patterns from `~/.effect/packages/effect/test/`
2. **scout** (5dfbf90c) — Local codebase inventory of all `catchAll(null)` usages, error types, test structure
3. **researcher** (1b914212) — Practical tradeoffs of alternative approaches (direct yield, Effect.exit, Effect.either, Effect.flip)

## Key Findings

**The fix is simpler than expected — just delete the `catchAll` wrappers.**

`it.effect` already has built-in error handling: it captures the `Exit` via `Effect.exit`, calls `Cause.prettyErrors()`, and throws the first error as a plain JS Error that Vitest formats with full stack traces and diff views. The `.pipe(Effect.provide(...))` chain does not intercept errors.

### The Effect team's own tests never use `catchAll(() => succeed(null))`

Instead they use (from `~/.effect/packages/effect/test/`):

- `Effect.flip` for error-path tests (`error-handling.test.ts:42-49`)
- `Effect.either` + `assertLeft` for dual-path tests (`error-handling.test.ts:52-57`)
- `Effect.exit` + `deepStrictEqual` for Cause introspection (`error-handling.test.ts:103-113`)
- Direct `yield*` for success-path tests (implicit everywhere)

### Local codebase scope

| Location                        | Lines                            | Count | Pattern                                     |
| ------------------------------- | -------------------------------- | ----- | ------------------------------------------- |
| `tests/services/loader.test.ts` | 15, 21, 37, 40, 43, 73, 155, 158 | 8     | `catchAll(() => succeed(null))`             |
| `tests/services/loader.test.ts` | 90                               | 1     | `catchAll(() => succeed([]))`               |
| `src/loader.ts`                 | 282, 286-290, 348                | 3     | Various swallow patterns                    |
| `src/persistence.ts`            | 30, 76, 86                       | 3     | `catchAll(() => Option.none())` and `.void` |

Only **Test 7** (`loader.test.ts:136-147`) uses the correct `Effect.flip` pattern.

## Outputs

| File                               | Source          | Description                                                                                   |
| ---------------------------------- | --------------- | --------------------------------------------------------------------------------------------- |
| `01-researcher-source-patterns.md` | Researcher      | Effect-TS official test patterns from source                                                  |
| `02-scout-codebase-inventory.md`   | Scout           | Full inventory of all catchAll(null) in the codebase                                          |
| `03-researcher-tradeoffs.md`       | Researcher      | Tradeoff analysis of alternative approaches                                                   |
| `04-oracle-challenge.md`           | Oracle          | Challenge analysis — identified shared singleton cache risk, production code scope boundaries |
| `05-context-builder.md`            | Context-builder | Full migration context with before/after, risks, validation steps                             |
| `06-handoff-plan.md`               | Final           | **The actionable handoff plan** — step-by-step migration with explicit scope                  |

## Recommended Next Move

For success-path tests in `loader.test.ts` (Tests 1, 2, 4, 8):

1. Remove `.pipe(Effect.catchAll(() => Effect.succeed(null)))` from all calls
2. Remove `expect(soul).not.toBeNull()` — type is no longer nullable
3. Keep `expect(soul.name).toBeDefined()` and other value assertions

For Test 5 (`loadAllSouls`):

1. Remove `.pipe(Effect.catchAll(() => Effect.succeed([])))`
2. Let error propagate naturally

Test 7 (`Effect.flip`) stays as-is — it's the correct pattern.
Test 3 (no catchAll) and Test 6 (pure sync) need no changes.
