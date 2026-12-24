# Final Handoff Plan: Escape from try-catch Hell using Effect TS

## 1. What the Refactoring Should Do

Eliminate all 15 `try-catch` blocks wrapping `runtime.runPromise(Effect.gen(...))` across `src/tools.ts`, `src/commands.ts`, and `src/events.ts` by moving error handling **inside** the Effect pipeline so `runPromise` never rejects. The current pattern catches Promise rejections, string-inspects error messages, and builds error responses / UI notifications — all of that should happen inside Effect using `Effect.catchTag`, `Effect.catchAll`, and `Effect.catchAllCause`. The "Did you mean?" suggestion UX must be preserved by lifting the `suggestSouls` async helper into Effect via `Effect.promise`.

## 2. What the External Reference Teaches

| Pattern                                     | How it applies                                                                                                        | Codebase example                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Move error handling inside Effect**       | Every `catch (error) { String(error).includes(...) }` becomes `Effect.catchTag("SoulNotFoundError", ...)`             | `tools.ts:75-121` → `catchTag("SoulNotFoundError", ...)` |
| **`Effect.catchAllCause`**                  | Catches both expected errors (`Fail<E>`) AND unexpected defects (`Die`) — guarantees no rejection                     | Final safety net in every handler                        |
| **`Effect.promise` for bridging async**     | `suggestSouls()` returns `Promise<...>`. Lift into Effect: `yield* Effect.promise(() => suggestSouls(runtime, name))` | tools.ts suggestion UX                                   |
| **Tagged errors replace string inspection** | `SoulNotFoundError` has `_tag = "SoulNotFoundError"` — use `catchTag` instead of `String(error).includes(...)`        | Already defined in types.ts                              |
| **`{ signal }` to `runPromise`**            | `runtime.runPromise(effect, { signal })` propagates cancellation to Effect fibers                                     | Only 1/3 tools do this currently                         |
| **`Effect.catchAllCause` catch-all**        | Outermost safety net catching everything (expected, defects, interrupts)                                              | Every handler's final `.pipe(...)` layer                 |

## 3. What the Local Codebase Implies

**Architecture constraints:**

- Pi API is Promise-based — `execute`, `handler`, `on` callbacks return `Promise`. Cannot change to Effect.
- Three distinct handler patterns, each with different error feedback:

| Category     | File          | Error response                               | Complexity                    |
| ------------ | ------------- | -------------------------------------------- | ----------------------------- |
| **Tools**    | `tools.ts`    | Return `{ isError: true, content, details }` | High — includes suggestion UX |
| **Commands** | `commands.ts` | `ctx.ui.notify(message, type)`               | Medium — imperative Pi API    |
| **Events**   | `events.ts`   | `console.debug()` (silent failure)           | Low — no user-facing errors   |

**Effect version:** v3.21.2 — use `catchAll`, `catchAllCause`, `catchAllDefect` (v3 names), NOT `catch`, `catchCause`, `catchDefect` (v4).

**Already correct (DO NOT CHANGE):** `loader.ts`, `persistence.ts`, `soul-fs.ts`, `logger.ts`, `system-prompt.ts`, `types.ts`.

**Already defined tagged errors ready for catchTag:**

- `SoulNotFoundError` (tag: `"SoulNotFoundError"`)
- `ManifestParseError` (tag: `"ManifestParseError"`)
- `FileSystemError` (tag: `"FileSystemError"`)

**Zero tests exist** — validation is `tsc --noEmit --strict` + manual smoke testing.

## 4. Recommended Approach

### Phase 0: No helper file needed

Inline the pattern consistently. A `runSafe` helper wrapping `runtime.runPromise` is too thin to justify a new file — the real work is inside the Effect pipeline.

### Phase 1: Tools (`src/tools.ts`)

**Pattern — return tool response from Effect pipeline:**

```
Effect.gen(function* () { /* business logic */ }).pipe(
  Effect.catchTag("SoulNotFoundError", (e) => { /* suggestion UX */ }),
  Effect.catchTag("ManifestParseError", (e) => Effect.succeed(errorResponse)),
  Effect.catchTag("FileSystemError", (e) => Effect.succeed(errorResponse)),
  Effect.catchAllCause((cause) => Effect.succeed(errorResponse)),
)
```

**Key decisions:**

- `suggestSouls` stays async (minimal change). Callers use `Effect.promise(() => suggestSouls(...))`.
- Bridge AbortSignal: change `_signal` → `signal` on `list_souls` and `soul_info`, pass `{ signal }` to all 3 tools.
- Per-soul loading failures in `list_souls`: use nested `Effect.catchAll` + `Effect.catchAllDefect` with logging.

### Phase 2: Commands (`src/commands.ts`)

**Pattern — result discriminator for imperative Pi API:**

```
const result = await runtime.runPromise(
  Effect.gen(function* () { /* ... */ }).pipe(
    Effect.catchTag("SoulNotFoundError", ...),
    Effect.catchAll((e) => Effect.succeed({ _tag: "error", message: String(e) })),
  ),
)
switch (result._tag) {
  case "success":   ctx.ui.notify(result.message, "info");  break
  case "suggest":   ctx.ui.notify(result.message, "warning"); break
  case "error":     ctx.ui.notify(result.message, "error");  break
}
```

**Key decisions:**

- Activation handler (`/soul <name>`): most complex — `catchTag("SoulNotFoundError")` + suggestion lookup + `catchAllCause` fallback for `ctx.ui.notify` and `pi.sendMessage`.
- `getArgumentCompletions`: `Effect.catchAll` + `Effect.catchAllDefect` with logging, returns `null`.

### Phase 3: Events (`src/events.ts`)

**Pattern — catchAllCause with sync logging:**

```
Effect.gen(function* () { /* ... */ }).pipe(
  Effect.catchAllCause((cause) =>
    Effect.sync(() => console.debug(`[events] Error: ${Cause.pretty(cause)}`))
  ),
)
```

**Key decisions:**

- `resources_discover`: **Remove try-catch entirely** — pure synchronous code, no throw paths.
- `session_start` and `before_agent_start`: wrap in `catchAllCause` with `console.debug`.
- Add `import { Cause } from "effect"` to `src/events.ts` for `Cause.pretty`.

## 5. Likely Files to Change

| File              | Lines   | Changes                                                               |
| ----------------- | ------- | --------------------------------------------------------------------- |
| `src/tools.ts`    | 11-27   | Optional: simplify `suggestSouls` try-catch to `catchAllCause`        |
| `src/tools.ts`    | 50-121  | Replace `load_soul` outer try-catch with `catchTag` + `catchAllCause` |
| `src/tools.ts`    | 136-190 | Replace `list_souls` outer+inner try-catch; bridge `_signal`→`signal` |
| `src/tools.ts`    | 209-281 | Replace `soul_info` try-catch; bridge `_signal`→`signal`              |
| `src/commands.ts` | 16-54   | Replace `/souls` outer+inner try-catch; result discriminator          |
| `src/commands.ts` | 105-124 | Replace `getArgumentCompletions` try-catch with `catchAllCause`       |
| `src/commands.ts` | 146-156 | Replace deactivation try-catch; result discriminator                  |
| `src/commands.ts` | 177-235 | Replace activation complex try-catch; `catchTag` + `catchAllCause`    |
| `src/events.ts`   | 18-65   | Replace `session_start` try-catch with `catchAllCause`                |
| `src/events.ts`   | 72-89   | **Remove** `resources_discover` try-catch entirely                    |
| `src/events.ts`   | 96-134  | Replace `before_agent_start` try-catch with `catchAllCause`           |

## 6. Constraints

1. Pi API contract is fixed — `execute` returns `Promise<{ content, details, isError? }>`, `handler` returns `Promise<void>`.
2. Suggestion UX ("Did you mean...?") must be preserved exactly.
3. No new dependencies — only existing `effect`, `@effect/platform`, `@effect/platform-node`, `typebox`.
4. Use Effect v3 combinator names (`catchAll`, `catchAllCause`, `catchAllDefect`).
5. No changes to `loader.ts`, `persistence.ts`, `soul-fs.ts`, `system-prompt.ts`.
6. Match existing code style (no semicolons, `erasableSyntaxOnly`).
7. No `as` type assertions inside Effect code (per critical-rules.md).

## 7. Non-Goals

- ❌ Do NOT add tests (zero tests exist; out of scope)
- ❌ Do NOT refactor Effect services (loader, persistence, soul-fs)
- ❌ Do NOT change the `ManagedRuntime` creation in `.pi/extensions/soul.ts`
- ❌ Do NOT add `Effect.fn` pattern (would be a larger refactoring)
- ❌ Do NOT add `Effect.retry` / `Effect.repeat` patterns
- ❌ Do NOT consolidate `Effect.catchAll` into a single pattern across files

## 8. Validation

### Primary

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # must pass with zero errors
npm run build                # must succeed
```

### Manual smoke tests

1. `load_soul` with valid name → success content
2. `load_soul` with non-existent name → "Did you mean?" suggestions
3. `list_souls` → list of available souls
4. `soul_info` with valid name → detailed info
5. `/souls` → UI notification listing souls
6. `/soul <name>` → activates soul, shows notification
7. `/soul nonexistent` → suggestion notification
8. `/soul off` → deactivates, shows notification

### Review checklist

- [ ] Zero `try-catch` wrapping `runtime.runPromise` in `src/tools.ts`, `src/commands.ts`, `src/events.ts`
- [ ] All error discrimination uses `Effect.catchTag` — no `String(error).includes(...)`
- [ ] Every `runPromise` call guarantees no rejection via `catchAllCause` or equivalent
- [ ] `{ signal }` passed to all three tools
- [ ] `resources_discover` has no try-catch
- [ ] No changes to `loader.ts`, `persistence.ts`, `soul-fs.ts`, `system-prompt.ts`

## 9. Risks

| Risk                                                    | Impact                       | Mitigation                                           |
| ------------------------------------------------------- | ---------------------------- | ---------------------------------------------------- |
| `Effect.promise` in `catchTag` blocks Effect fiber      | Sequential suggestion lookup | Acceptable — fast local FS reads                     |
| Wrong `catchTag` usage                                  | Type error                   | Caught by `tsc --noEmit`                             |
| `catchAllCause` catches Interrupt                       | Error instead of propagation | Deliberate — Pi doesn't support Effect interruptions |
| Missing `Cause.pretty` import                           | Compilation error            | Add `import { Cause } from "effect"` to events.ts    |
| Nested Effect.gen loses `R` type                        | Type error                   | Propagates through Effect.gen; caught by tsc         |
| `suggestSouls` refactored but callers still use `await` | Type error                   | Keep suggestSouls async; lift via Effect.promise     |

## 10. Unresolved Questions

1. **Should `suggestSouls` be refactored to Effect or kept as async?** → **Recommend: keep async.** Used in two tool catch handlers and one command handler. `Effect.promise` is the cleanest bridge.

2. **`resources_discover` try-catch removal safety** → Safe to remove. `expandHome` doesn't throw. Pure string operations.

3. **Commands: result discriminator vs Effect.sync?** → **Recommend: result discriminator.** Cleaner separation of concerns. `_tag` pattern already familiar from `Data.TaggedError`.

## 11. Implementation-Ready Meta-Prompt

### Goal

Eliminate all 15 `try-catch` blocks wrapping `runtime.runPromise()` across `src/tools.ts`, `src/commands.ts`, `src/events.ts` by moving error handling inside the Effect pipeline. Use `Effect.catchTag("SoulNotFoundError", ...)`, `Effect.catchTag("ManifestParseError", ...)`, `Effect.catchTag("FileSystemError", ...)` and `Effect.catchAllCause(...)` to guarantee `runPromise` never rejects. Preserve the "Did you mean?" suggestion UX by lifting `suggestSouls()` async calls into Effect via `Effect.promise(() => suggestSouls(runtime, name))`.

### Pattern to Apply

**Tools** — Return tool response `{ content, details, isError? }` from Effect pipeline:

```
Effect.gen(function* () { /* business logic */ }).pipe(
  Effect.catchTag("SoulNotFoundError", (e) => { /* Effect.promise for suggestions */ }),
  Effect.catchTag("ManifestParseError", (e) => Effect.succeed(errorResponse)),
  Effect.catchTag("FileSystemError", (e) => Effect.succeed(errorResponse)),
  Effect.catchAllCause((cause) => Effect.succeed(errorResponse)),
)
```

**Commands** — Return `{ _tag, ... }` discriminator, switch in handler:

```
const result = await runtime.runPromise(Effect.gen(...).pipe(catchTag*, catchAll*))
switch (result._tag) { case "success": … case "error": ctx.ui.notify(result.message, "error") }
```

**Events** — `catchAllCause` with `Effect.sync(() => console.debug(...))`, return `undefined` on error.

**Signal bridging** — In `tools.ts`, change `_signal` parameter to `signal` on `list_souls` (line 136) and `soul_info` (line 209), pass `{ signal }` to `runPromise`.

### Files to Change

1. `src/tools.ts:50-121` — `load_soul` execute handler
2. `src/tools.ts:136-190` — `list_souls` execute handler
3. `src/tools.ts:209-281` — `soul_info` execute handler
4. `src/tools.ts:11-27` — `suggestSouls` (optional simplification)
5. `src/commands.ts:16-54` — `/souls` handler
6. `src/commands.ts:105-124` — `getArgumentCompletions`
7. `src/commands.ts:146-156` — deactivation handler
8. `src/commands.ts:177-235` — activation handler
9. `src/events.ts:18-65` — `session_start` handler
10. `src/events.ts:72-89` — `resources_discover` handler (remove try-catch entirely)
11. `src/events.ts:96-134` — `before_agent_start` handler

### DO NOT Change

`src/loader.ts`, `src/persistence.ts`, `src/services/soul-fs.ts`, `src/system-prompt.ts`, `.pi/extensions/soul.ts`

### Validate

```bash
cd /Users/pc/Developer/projects/pi-soul-agent
npx tsc --noEmit --strict   # must pass with zero errors
npm run build                # must succeed
```

Then manually smoke-test all tools (load_soul, list_souls, soul_info), commands (/soul, /souls), and event handlers.

### Stop Conditions

- If `tsc --noEmit` fails → STOP and fix before continuing
- If the refactoring makes code MORE complex than current try-catch → STOP, document why
- If any change to `persistence.ts`, `loader.ts`, `soul-fs.ts`, `system-prompt.ts` is needed → STOP, those files are out of scope
