# Implementation Strategy: Port SoulSpec Pi Extension to Effect TS

> **Project:** pi-soul-agent
> **Goal:** Port 1128-line SoulSpec Pi extension (`src/.source/soul.ts`) from imperative TypeScript to Effect TS v3.21.2
> **Approach:** Two-task sequence (TP-001: scaffold strip + Effect setup, TP-002: full migration)

---

## 1. What the Feature/Change Should Do

The Pi Soul Agent extension provides SoulSpec persona management for the Pi coding agent. It:

- Discovers soul directories from 4 search paths (configurable, some with tilde expansion)
- Loads and parses `soul.json` manifest files with progressive disclosure (levels 1-3)
- Builds system prompts from manifest content
- Persists active soul state across sessions (`~/.pi/agent/.active-soul.json`)
- Registers 3 tools (`load_soul`, `list_souls`, `soul_info`), 2 commands (`/souls`, `/soul`), and 3 event handlers (`session_start`, `resources_discover`, `before_agent_start`)
- Handles partial matching with suggestions on not-found errors

**Target:** Rewrite using Effect TS idioms — Effect.Service for services, `@effect/platform` FileSystem for I/O, `Data.TaggedError` for errors, `Ref` for caching, `Option` for optional values, `ManagedRuntime` for bridging into Pi's imperative extension API.

---

## 2. What the External Reference Teaches

From the researcher artifact (analysis of Effect TS docs, Pi Extension API, existing Effect skills):

### 2.1 Effect TS Service Patterns

- **`Effect.Service<Name>()()`** — Preferred pattern for new services. Creates both a Tag and a `Default` layer. Use with `effect` property returning an `Effect.gen` block.
- **`Context.Tag<ServiceType>()()`** — Manual pattern only when `Effect.Service` is insufficient (rare).
- **`Ref.make()` / `Ref.get()` / `Ref.set()` / `Ref.update()`** — Replace `Map<K,V>` fields with `Ref<Map<K,V>>` for immutable-state caching.

### 2.2 @effect/platform FileSystem API

| Old (Node fs)                             | New (@effect/platform FileSystem)                                           |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| `fs.existsSync(path) → boolean`           | `yield* fs.exists(path) → boolean`                                          |
| `fs.readFileSync(path, "utf-8") → string` | `yield* fs.readFileString(path) → string`                                   |
| `fs.writeFileSync(path, data)`            | `yield* fs.writeFileString(path, data)`                                     |
| `fs.readdirSync(dir) → string[]`          | `yield* fs.readDirectory(dir) → Array<string>`                              |
| `fs.mkdirSync(dir, { recursive: true })`  | `yield* fs.makeDirectory(dir, { recursive: true })`                         |
| `fs.unlinkSync(path)`                     | `yield* fs.remove(path)`                                                    |
| `fs.statSync(path)`                       | `yield* fs.stat(path)` returns `File.Info` (check `.type === "File"`)       |
| `path.join(a, b)`                         | `` `${a}/${b}` `` (posix separators work cross-platform)                    |
| `os.homedir()`                            | `yield* Os.homedir()` from `@effect/platform/Os` or keep `process.env.HOME` |

### 2.3 ManagedRuntime Pattern for Pi Extensions

```typescript
import { Effect, ManagedRuntime, Layer } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
import { FileSystem } from "@effect/platform";

const AppLayer = Layer.mergeAll(
  SoulSpecLoader.Default,
  ActiveSoulPersistence.Default,
  NodeFileSystem.layer,
);
const runtime = ManagedRuntime.make(AppLayer);

// Inside tool execute handler:
async execute(toolCallId, params, signal, onUpdate, ctx) {
  const result = await runtime.runPromise(effect);
  return { content: [{ type: "text", text: result }] };
}
```

### 2.4 Logger Patterns

- `Effect.logDebug("msg")` — replacement for `console.debug` / `debugLog`
- `Logger.minimumLogLevel(LogLevel.Debug)` — gate debug output via layer
- `Logger.replace(Logger.defaultLogger, customLogger)` — custom formatting
- Gate via `PI_EXTENSIONS_DEBUG` env var at runtime

### 2.5 Data.TaggedError Error Hierarchy

```typescript
export class SoulNotFoundError extends Data.TaggedError("SoulNotFoundError")<{
  readonly soulPath: string;
}> {}
export class ManifestParseError extends Data.TaggedError("ManifestParseError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}
export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}
export type SoulLoadError = SoulNotFoundError | ManifestParseError | FileSystemError;
```

### 2.6 Critical Constraints (non-negotiable)

1. **No try-catch in Effect.gen** — Use `Effect.catchAll` / `Effect.catchTag` / `Effect.result`
2. **No type assertions** (`as never`, `as any`, `as unknown`)
3. **Use `return yield* Effect.fail(...)`** — explicit termination in Effect.gen
4. **Use `yield*` inside Effect.gen** — never `yield` alone
5. **Option<T> internally, T|null at boundaries** (JSON serialization boundary)

---

## 3. What the Local Codebase Implies

### 3.1 Current State

- **Vite+ scaffold:** `src/main.ts`, `src/counter.ts`, `src/style.css`, `src/assets/` — all unused scaffolding
- **No `.pi/` directory** — must be created
- **No Effect dependencies** — need `bun add effect @effect/platform @effect/platform-node`
- **tsconfig.json** enforces `erasableSyntaxOnly`, `verbatimModuleSyntax`, `noUnusedLocals`, `noUnusedParameters`
- **Package manager:** `bun@1.3.14` — must use `bun add` not `npm install`
- **Build command:** `tsc && vp build` — must pass type checking
- **Reference impl:** `src/.source/soul.ts` — untracked, read-only, never edit

### 3.2 Extension API Types (from @earendil-works/pi-coding-agent v0.74.0)

- `ExtensionAPI` — `registerTool`, `registerCommand`, `on(event, handler)`, `sendMessage`
- `ToolDefinition<TParams, TDetails, TState>` — `execute()` returns `Promise<AgentToolResult>`
- `ExtensionHandler<E, R>` — `(event, ctx) => Promise<R | void> | R | void`
- `ExtensionCommandContext` extends `ExtensionContext` — adds `waitForIdle()`, `newSession()`, etc.
- `ResourcesDiscoverResult` — shape: `{ skillPaths?: string[]; promptPaths?: string[]; themePaths?: string[] }`
- `BeforeAgentStartEventResult` — shape: `{ systemPrompt?: string; message?: Pick<CustomMessage, ...> }`

### 3.3 Tool Execute Bridge Pattern

The critical architectural insight: **Pi tool `execute()` and command `handler()` are imperative async functions.** Effects must be bridged via `runtime.runPromise(effect)`. This means:

```typescript
// Inside .pi/extensions/soul.ts:
const runtime = ManagedRuntime.make(AppLayer);

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "load_soul",
    // ...
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const effect = loadSoul(params.soul_name, params.level ?? 2);
      try {
        return await runtime.runPromise(effect);
      } catch (err) {
        return { content: [{ type: "text", text: String(err) }], isError: true };
      }
    },
  });
}
```

The `runtime.runPromise` will throw on `Effect.fail` — the outer try-catch in the imperative handler is the correct place to convert `Effect.fail` → `isError: true` result.

### 3.4 Event Contract Preservation Requirements

| Event                | Must return                               | Current behavior                                     |
| -------------------- | ----------------------------------------- | ---------------------------------------------------- |
| `session_start`      | `void`                                    | Check persisted active soul, preload, notify user    |
| `resources_discover` | `{ skillPaths, promptPaths, themePaths }` | Return soul directories as promptPaths               |
| `before_agent_start` | `{ systemPrompt }` or `void`              | Inject active soul prompt keyed on `autoAppliedSoul` |

### 3.5 Active Soul Persistence Contract

- File: `~/.pi/agent/.active-soul.json`
- Shape: `{ soul: string; level: number; updatedAt: number }`
- Must handle: missing file (return `Option.none()`), corrupt JSON (return `Option.none()`)
- Used in `session_start` to preload and in `before_agent_start` to inject prompt

### 3.6 Enums → Const Objects (erasableSyntaxOnly)

```typescript
// FORBIDDEN:
export enum Environment { VIRTUAL = "virtual", ... }

// REQUIRED:
export const Environment = {
  VIRTUAL: "virtual",
  EMBODIED: "embodied",
  HYBRID: "hybrid",
} as const;
export type Environment = (typeof Environment)[keyof typeof Environment];
```

---

## 4. Recommended Approach with File Change Details

### 4.1 Task TP-001: Strip Scaffolding and Add Effect TS

**Step 1: Delete scaffolding files**

- `src/main.ts` — Vite entry point (delete)
- `src/counter.ts` — Vite demo component (delete)
- `src/style.css` — 292 lines Vite styling (delete)
- `src/assets/hero.png` — image (delete)
- `src/assets/vite.svg` — image (delete)
- `src/assets/typescript.svg` — image (delete)
- `src/shared/debug.ts` — replaced by Effect Logger (delete; also delete `src/shared/` if now empty)

**Step 2: Strip `index.html`**

- Remove `<div id="app">` and `<script type="module" src="/src/main.ts">`
- Keep minimal HTML5 shell with `<title>pi-soul-agent</title>`
- Keep `<meta charset="UTF-8" />` and `<meta name="viewport" />`

**Step 3: Update `AGENTS.md`**

- Replace Vite+ boilerplate with description of Pi Soul Agent extension + Effect TS stack
- Keep the Vite+ review checklist section (it's still relevant for the build toolchain)

**Step 4: Install Effect dependencies**

```bash
bun add effect@^3.21.2 @effect/platform@^0.96.0 @effect/platform-node@^0.96.0
```

**Step 5: Create `src/logger.ts`**

- Effect Logger service with `PI_EXTENSIONS_DEBUG` gating
- Export a layer that sets minimum log level based on env var
- Use `Logger.minimumLogLevel(LogLevel.Debug)` when `PI_EXTENSIONS_DEBUG === "1"`
- Use `Effect.logDebug` throughout new code

**Step 6: Create `src/services/soul-fs.ts`**

- Reusable FileSystem wrappers for SoulSpec operations
- `expandHome(path: string): string` — tilde expansion (can stay sync, uses `process.env.HOME`)
- `findDirectories(fs, basePath: string): Effect<Array<string>, PlatformError>` — find subdirectories containing `soul.json`
- `readJsonFile<T>(fs, path: string): Effect<T, ManifestParseError | FileSystemError>` — read and parse JSON
- `readTextFile(fs, path: string): Effect<string, FileSystemError>` — read text file with effect
- Avoid `path.join` — use string interpolation with `/`
- Import `import type { FileSystem } from "@effect/platform"` — use `verbatimModuleSyntax: true` requires `type` keyword for type-only imports

**Step 7: Create `.pi/extensions/soul.ts` stub**

- Minimal entry point with `ManagedRuntime` wrapping `LoggerLayer` + `NodeFileSystem.layer`
- No tools/commands/events yet — just structure and ping tool
- Import `import { ManagedRuntime, Layer } from "effect"`
- Import `import { NodeFileSystem } from "@effect/platform-node"`
- Export default function taking `(pi: ExtensionAPI)`
- Register a single `ping` tool to verify the runtime works

### 4.2 Task TP-002: Full Migration

**Step 8: Create `src/types.ts`**

- `Environment`, `InteractionMode`, `ContactPolicy`, `Mobility` — as `const` objects with `type` aliases
- `Author`, `RecommendedSkill`, `Compatibility`, `SoulFiles`, `SoulExamples`, `Disclosure`, `HardwareConstraints`, `PhysicalSafety`, `Safety`, `Sensor`, `Actuator` — interfaces
- `SoulManifest` — main aggregate interface (30+ fields)
- Error classes: `SoulNotFoundError`, `ManifestParseError`, `FileSystemError`, `SoulLoadError` type union
- Active soul types: `ActiveSoul { soul: string; level: number; updatedAt: number }`

**Step 9: Create `src/loader.ts`**

- `SoulSpecLoader` as `Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", { effect: ... })`
- Dependencies: `FileSystem`, `Ref<Map<string, SoulManifest>>` for cache
- Methods: `load(soulPath, level)`, `getAll()`, `findMatching(pattern)`, `parseManifest(data, path)` (pure sync)
- The `parseManifest` method is pure — no Effect needed, called inside Effect.gen
- Soul search paths: `~/.pi/agent/souls`, `~/.openclaw/souls/clawsouls`, `.pi/souls`, `./souls`
- Progressive disclosure: load file references for level 2+, skip optional files

**Step 10: Create `src/system-prompt.ts`**

- Pure function `buildSystemPrompt(manifest: SoulManifest, level: number, includeIdentity?: boolean): string`
- No Effect needed — pure string concatenation
- Ported from lines 559-641 of reference impl

**Step 11: Create `src/persistence.ts`**

- `ActiveSoulPersistence` as `Effect.Service<ActiveSoulPersistence>()("app/ActiveSoulPersistence", { effect: ... })`
- Dependencies: `FileSystem`
- Methods: `save(soulName, level)`, `load()` → `Option<ActiveSoul>`, `clear()`
- File path: tilde-expanded `~/.pi/agent/.active-soul.json`
- Errors: non-existent file → `Option.none()`, parse error → `Option.none()`, other → `Effect.fail(new FileSystemError(...))`
- `mkdir -p` for the directory on save

**Step 12: Create `src/tools.ts`**

- Three pure functions returning `ToolDefinition`:
  - `makeLoadSoulTool(runtime)` — registers as `load_soul`
  - `makeListSoulsTool(runtime)` — registers as `list_souls`
  - `makeSoulInfoTool(runtime)` — registers as `soul_info`
- Each takes `ManagedRuntime<AppLayers>` and returns an object for `pi.registerTool()`
- Execute handlers bridge to Effect via `runtime.runPromise(effect)`
- Wrap `runtime.runPromise` in outer try-catch for Effect.fail → `isError: true` conversion

**Step 13: Create `src/commands.ts`**

- Two functions returning `RegisteredCommand` objects:
  - `makeSoulsCommand(runtime)` — `/souls` list command
  - `makeSoulCommand(runtime)` — `/soul` activate/use command
- `/soul` parsing: `--level N`, `--help`, `off|clear|none|default`, soul name
- `/soul` uses `pi.sendMessage` imperatively (outside Effect) for system message injection

**Step 14: Create `src/events.ts`**

- Three functions returning event handler configs:
  - `makeSessionStartHandler(runtime)` — `on("session_start", ...)`
  - `makeResourcesDiscoverHandler(runtime)` — `on("resources_discover", ...)`
  - `makeBeforeAgentStartHandler(runtime)` — `on("before_agent_start", ...)`
- Each bridges imperative handlers to Effect via `runtime.runPromise`

**Step 15: Wire everything in `.pi/extensions/soul.ts`**

- Apply `LoggerLayer` and `NodeFileSystem.layer` to `ManagedRuntime`
- Import and call tool/command/event factory functions
- Register all with `pi.registerTool()`, `pi.registerCommand()`, `pi.on()`
- Initialize soul loader singleton via Effect (module-level state)
- Remove the ping tool stub

---

## 5. Constraints and Non-Goals

### Hard Constraints

1. **No edits to `src/.source/soul.ts`** — read-only reference, never modify
2. **No `enum` keyword** — `erasableSyntaxOnly` forbids it, use `const` objects
3. **No `try-catch` in Effect.gen** — use `Effect.catchAll` / `Effect.catchTag`
4. **No type assertions** — `as never`, `as any`, `as unknown` are forbidden
5. **All type-only imports must use `import type`** — `verbatimModuleSyntax` requires it
6. **External API contracts must be identical** — tool names, param schemas, return shapes, event handler return shapes, persistence file shape
7. **`bun add` not `npm install`** — specified package manager
8. **`type: "module"`** — all imports are ESM

### Non-Goals

- Adding new features beyond the current reference impl scope
- Refactoring existing parts of the codebase outside the migration
- Adding tests (future task, out of scope for this migration)
- Changing Pi Extension API contracts
- Adding new error handling beyond what the reference impl provides
- Performance optimization beyond the Effect TS idioms

---

## 6. Validation Commands

### Per-Step Validation

**TP-001 Step 1-3 (strip scaffold):**

```bash
ls src/    # Should show only .source/, shared/ (if not empty), services/, logger.ts
```

**TP-001 Step 4 (install Effect):**

```bash
ls node_modules/effect/package.json     # Must exist
ls node_modules/@effect/platform/package.json
ls node_modules/@effect/platform-node/package.json
```

**TP-001 Step 5-7 (create files):**

```bash
vp check    # Must pass with zero errors
```

**TP-002 Full migration:**

```bash
vp check    # Must pass — Oxlint + TypeScript type checking
vp test     # Must pass (no tests yet, but must not error)
```

### Final Validation

```bash
vp check --fix          # Full lint + type check + auto-fix
vp run build            # tsc && vp build must succeed
```

### Manual Runtime Validation

```bash
# Check that the extension loads without errors (requires Pi agent)
bun node -e "
  import('./.pi/extensions/soul.ts').then(m => {
    const mock = { registerTool: () => {}, registerCommand: () => {}, on: () => {}, sendMessage: () => {} };
    m.default(mock);
    console.log('Extension loaded OK');
  });
"
```

---

## 7. Risks and Unresolved Questions

### Identified Risks

| Risk                                                                                                                                                                   | Likelihood | Impact | Mitigation                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **`Effect.Service` generic method signatures** — methods like `load(path: string, level?: number): Effect<SoulManifest, SoulLoadError>` may have typing issues         | Medium     | High   | Have fallback to `Context.Tag` pattern if `Effect.Service` has issues with generic return types                                |
| **`Os.homedir()` availability** — `@effect/platform/Os` may not export `homedir()`                                                                                     | Medium     | Low    | Fallback to `process.env.HOME` or `os.homedir()` from Node.js (acceptable boundary exception)                                  |
| **Signal bridging** — Pi tool `execute()` receives `AbortSignal`, Effect runtime needs `Effect.withAbortSignal` or a `{ signal }` option in `runPromise`               | Medium     | Medium | Skip signal bridging for v1; add as follow-up. The reference impl doesn't use `signal` either.                                 |
| **`pi.sendMessage` inside Effect context** — `/soul` calls `pi.sendMessage` which is imperative                                                                        | High       | Medium | Wrap via `Effect.sync(() => { pi.sendMessage(...); return; })` for simple calls, or pass `pi` reference to imperative handlers |
| **`verbatimModuleSyntax` with Effect imports** — Must use `import type { FileSystem }` from `"@effect/platform"` but some imports are runtime (e.g., `NodeFileSystem`) | Low        | Medium | Rule: `import type` for interfaces/types only; runtime values (layers, classes) use regular `import`                           |
| **Tilde expansion in @effect/platform** — `FileSystem` methods work with relative paths; tilde expansion must happen before passing paths                              | Low        | Medium | Keep `expandHome` as sync function using `process.env.HOME` at the boundary before calling FileSystem methods                  |
| **Effect 3.21.2 API compatibility** — Some APIs may differ from what the reference docs show                                                                           | Medium     | Medium | Verify on first `vp check`; consult docs at `node_modules/effect/dist/docs` if needed                                          |

### Unresolved Questions (Document for Worker)

1. **Path for `ManagedRuntime` import** — verify `import { ManagedRuntime } from "effect"` works in 3.21.2 (may need `from "effect/ManagedRuntime"`)
2. **`NodeRuntime.runMain` vs `ManagedRuntime`** — confirm `ManagedRuntime` is the correct pattern for Pi extensions
3. **`import { NodeFileSystem } from "@effect/platform-node"`** — verify exact export path in v0.96.x
4. **`import { FileSystem } from "@effect/platform"`** — verify `FileSystem` is a `Context.Tag` type, not a class
5. **`Effect.Service` with dependencies pattern** — verify the exact syntax for specifying `dependencies` array in `Effect.Service` options

### Boundary Exceptions

The following boundary crossings are **acceptable**:

- `expandHome()` using `process.env.HOME` — tilde expansion is a node:os concern
- Outer `try-catch` around `runtime.runPromise()` in imperative handlers — this is the correct boundary between Effect and imperative code
- Using `Path` from `@effect/platform` for path operations is preferred, but `String` interpolation (`` `${a}/${b}` ``) is acceptable
