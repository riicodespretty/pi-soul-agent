# Code Quality & Maintainability Review

**Generated:** 2026-05-15
**Scope:** All 10 `src/` files + `.pi/extensions/soul.ts` + 3 TP-003 audit docs
**Build status:** `tsc --noEmit --strict` → 0 errors, 0 warnings

---

## 1. Dead Code

| Severity | File:Line             | Finding                                              | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | --------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🟢 Low   | `src/logger.ts:17-22` | **`logDebug` exported but never imported**           | Grep for `import.*logDebug` across `src/` and `.pi/extensions/` returns zero results. The extension entry point (soul.ts:36,52) uses `Effect.logDebug()` directly instead. The `logDebug` helper exists only in its own JSDoc example.                                                                                                                                                                                                                                                   |
| 🟢 Low   | `src/types.ts:178`    | **`SoulLoadError` type exported but never imported** | Grep for `import.*SoulLoadError` across all source files returns zero results (only found in an old TP-001-002 doc). This union type exists for callers but no caller uses it.                                                                                                                                                                                                                                                                                                           |
| 🟢 Low   | `src/loader.ts:87-95` | **9 lines of no-op initialization**                  | `manifest.soul_content = manifest.soul_content ?? undefined` etc. Since `readJsonFile<SoulManifest>` returns a parsed JSON object, all optional content fields are already `undefined` (or `null` from explicit JSON `null`). The `?? undefined` normalizes `null→undefined` but the subsequent level-based loading (lines 100-173) directly assigns these same fields. Lines 87-95 set values that are immediately overwritten or already correct. Dead code — can be removed entirely. |

---

## 2. Naming Consistency

**TS-internal consistency: ✅ All field names match between types.ts, loader.ts, system-prompt.ts, and persistence.ts.** No mismatches would cause `undefined` at the TypeScript level.

However, a critical runtime issue exists:

| Severity    | File:Line                                            | Finding                                          | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ---------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🔴 Critical | `src/loader.ts:84` → `src/services/soul-fs.ts:23-43` | **No camelCase→snake_case mapping on JSON read** | The SoulSpec v0.5 spec defines fields in camelCase (`specVersion`, `displayName`, `interactionMode`, `allowedTools`, `supersededBy`, `files.userTemplate`, `minTokenContext`). The `SoulManifest` interface uses snake_case (`spec_version`, `display_name`, etc.). `readJsonFile<SoulManifest>` does a direct `JSON.parse(content) as T` with no field mapping. **At runtime, a spec-compliant soul.json will silently produce `undefined` for all mapped fields.** 8 field names mismatch (see `docs/TP-003/spec-compliance.md:101-113` for full list). |

---

## 3. Type Import Hygiene (`verbatimModuleSyntax`)

**✅ No violations found across all 10 files.** Every type-only import uses `import type`:

| File                       | Type-only imports                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/loader.ts:3`          | `import type { SoulManifest } from "./types"`                                                  |
| `src/system-prompt.ts:1`   | `import type { SoulManifest } from "./types"`                                                  |
| `src/persistence.ts:3`     | `import type { ActiveSoul } from "./types"`                                                    |
| `src/tools.ts:3`           | `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"`                          |
| `src/commands.ts:2`        | `import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent"` |
| `src/events.ts:2`          | `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"`                          |
| `.pi/extensions/soul.ts:1` | `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"`                          |

All value imports (e.g., `import { Effect } from "effect"`, `import { SoulSpecLoader } from "./loader"`) are correctly used as values. No violations.

---

## 4. Code Duplication

| Severity | Pattern | Occurrences | Details |
| --------- | -------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 🟡 Medium | **"Did you mean?" suggestion logic** | ~2.5 copies | Same pattern appears in `tools.ts:60-105` (registerLoadSoulTool), `tools.ts:247-273` (registerSoulInfoTool, partial), and `commands.ts:214-245` (registerSoulCommand). Each wraps `runtime.runPromise(Effect.gen(...))` calling `findMatchingSouls` + `getAllSouls`, checks match count, formats up-to-5 suggestions, and returns error response. Could extract as: `async function suggestSouls(runtime, soulName): Promise<{ content, details, isError } | null>`. |
| 🟢 Low | **`runtime.runPromise(Effect.gen(function* () { … }))`** | ~18 times | This pattern is the necessary bridge between Pi's async API and Effect's runtime. Each Effect.gen body is unique, so complete extraction isn't possible without adding abstractions that obscure the flow. |
| 🟢 Low | **`readTextFile` + `Effect.catchAll`** | 8 times in `loader.ts:103-163` | Each file-load section follows: `if (files.X) { manifest.X_content = yield* readTextFile(...).pipe(Effect.catchAll(() => Effect.succeed(undefined))) }`. Could extract a helper like `loadOptionalContent<T>(path: string): Effect<T \| undefined>`, but 8 inline repetitions with slightly different field paths is acceptable for clarity. |

---

## 5. Comments & Self-Documenting Code

| Severity | File:Line                       | Finding                                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🟢 Low   | `src/services/soul-fs.ts:17-22` | **Broken JSDoc — two overlapping comment blocks** | Line 17 opens `/**` but never closes with `*/` (line 19 is empty). Line 20 opens a second `/**` which is consumed as text inside the first comment block. The `*/` at line 22 closes the first block. The net effect: `readJsonFile` (line 23) has **no effective JSDoc** — IDEs won't show documentation for it. The text "Read and parse a JSON file, returning the typed result." is orphaned inside the first comment. |

**Otherwise good JSDoc coverage:**

- All 3 tool registration functions in `tools.ts` — ✅
- Both command functions + parser in `commands.ts` — ✅
- All 3 event handlers in `events.ts` — ✅
- All 3 persistence methods in `persistence.ts` — ✅
- `buildSystemPrompt` with `@param` and `@returns` in `system-prompt.ts:10-13` — ✅
- `expandHome` with important sync-boundary note in `soul-fs.ts:6-9` — ✅
- Error types in `types.ts` — ✅
- `logDebug` with usage example in `logger.ts:14-16` — ✅

No misleading or stale comments found.

---

## 6. File Granularity

**✅ Appropriate split.** 10 files + 1 extension file:

| File                      | Lines | Role                          | Assessment                                                        |
| ------------------------- | ----- | ----------------------------- | ----------------------------------------------------------------- |
| `src/types.ts`            | 178   | All types, errors, enums      | Clean, self-contained                                             |
| `src/loader.ts`           | 236   | SoulSpecLoader service        | Appropriate                                                       |
| `src/system-prompt.ts`    | 98    | Pure prompt builder           | Ideal separation from IO                                          |
| `src/persistence.ts`      | 89    | ActiveSoulPersistence service | Appropriate                                                       |
| `src/tools.ts`            | 283   | 3 tool registrations          | Largest, but 3 related exports                                    |
| `src/commands.ts`         | 251   | 2 command registrations       | Could split parseSoulCommandArgs into own file, but not necessary |
| `src/events.ts`           | 136   | 3 event handlers              | Appropriate                                                       |
| `src/logger.ts`           | 22    | Logger layer + helper         | Fine as is                                                        |
| `src/services/soul-fs.ts` | 55    | FS utilities                  | Appropriate                                                       |
| `.pi/extensions/soul.ts`  | 53    | Wiring / entry point          | Correct                                                           |

No files should be merged or split.

---

## 7. `import "./system-prompt"` Pattern

**✅ Already fixed.** The TP-001-002 audit flagged `events.ts` using a dynamic import `Effect.sync(() => import("./system-prompt"))` which would have returned a Promise object, not the function. The current `events.ts:6` uses a correct static import:

```ts
import { buildSystemPrompt } from "./system-prompt";
```

This matches `tools.ts:5` and `commands.ts:5`. All three files use the same static import pattern. Consistent.

---

## 8. `AppRuntime` Type — Duplication & Precision

| Severity | File:Line           | Finding                                                     |
| -------- | ------------------- | ----------------------------------------------------------- |
| 🟢 Low   | `src/tools.ts:8`    | `type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>` |
| 🟢 Low   | `src/commands.ts:8` | `type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>` |
| 🟢 Low   | `src/events.ts:9`   | `type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>` |

**Three copies of the same type alias, all using imprecise `any, any`.** The actual type of `runtime` in `.pi/extensions/soul.ts:28` (`ManagedRuntime.make(AppLayer)`) is more specific and could be inferred with `typeof runtime`. However, sharing the type from soul.ts is impractical because it would create a circular dependency (soul.ts imports from tools/commands/events; tools/commands/events importing from soul.ts would form a cycle).

**Recommendation (low priority):** Define the shared type in a neutral location, e.g., export from `types.ts`:

```ts
// types.ts
import type { ManagedRuntime } from "effect";
export type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>;
```

Then import `type { AppRuntime } from "./types"` in all three files. This removes duplication without creating cycles.

---

## 9. Dependency Direction

**✅ Clean linear graph, no cycles:**

```
types.ts  (no project deps)
  ↓
services/soul-fs.ts → types.ts
  ↓
loader.ts → types.ts, soul-fs.ts
persistence.ts → types.ts, soul-fs.ts
system-prompt.ts → types.ts
  ↓
tools.ts → loader.ts, system-prompt.ts
commands.ts → loader.ts, persistence.ts, system-prompt.ts
events.ts → loader.ts, persistence.ts, soul-fs.ts, system-prompt.ts
  ↓
(.pi/extensions/)soul.ts → logger, loader, persistence, tools, commands, events
```

- No file imports from a file that imports back.
- `system-prompt.ts` depends only on `types.ts` — zero IO, pure function.
- `services/soul-fs.ts` depends only on `types.ts` — lowest utility layer.
- All dependencies point in one direction: types → utilities → services → registrations → wiring.

---

## 10. Testability

**✅ Good testability for all components.** No tests exist yet (0 `.test.ts` or `.spec.ts` files found), but the architecture supports testing well:

| Component                                    | Test strategy                                                                                                          | Dependencies         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `buildSystemPrompt` (system-prompt.ts)       | Pure function, trivial unit test with a `SoulManifest` fixture. No IO, no Effect. Zero setup.                          | None                 |
| `expandHome` (soul-fs.ts:10-15)              | Pure function, trivial string transformation tests.                                                                    | `process.env` (sync) |
| `readJsonFile` / `readTextFile` (soul-fs.ts) | Unit test with mock `FileSystem` via `FileSystem.makeNoop`                                                             | `FileSystem`         |
| `SoulSpecLoader` (loader.ts)                 | Provide mock `FileSystem` via Effect layer: `Layer.provide(SoulSpecLoader.Default, Layer.succeed(FileSystem, mockFs))` | `FileSystem`         |
| `ActiveSoulPersistence` (persistence.ts)     | Same mock FileSystem pattern. Test save/load/clear roundtrip.                                                          | `FileSystem`         |
| Error types (types.ts:163-178)               | Verify `_tag` values via `Data.TaggedError` introspection                                                              | None                 |

**Mock pattern** (documented in `validation-strategy.md:§4`):

```ts
import { FileSystem } from "@effect/platform/FileSystem";
const testFs = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(true),
  readFileString: (path) => { ... },
  readDirectory: (path) => Effect.succeed(["test-soul"]),
  writeFileString: () => Effect.void,
  makeDirectory: () => Effect.void,
  remove: () => Effect.void,
});
```

**Gap:** No integration test pattern for the `AppLayer` composition itself (soul.ts:19-23). This requires loading the actual Effect runtime, which is better suited to an e2e test.

---

## Summary

| Category    | Severity                                            | Count                                                                                                                                |
| ----------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 🔴 Critical | Runtime field mapping gap (camelCase→snake_case)    | 1                                                                                                                                    |
| 🟡 Medium   | Duplicated suggestion logic                         | 1                                                                                                                                    |
| 🟢 Low      | Dead code (`logDebug`, `SoulLoadError`, no-op init) | 3                                                                                                                                    |
| 🟢 Low      | Broken JSDoc (soul-fs.ts)                           | 1                                                                                                                                    |
| 🟢 Low      | AppRuntime type duplicated 3× with imprecise type   | 1                                                                                                                                    |
| ✅ Clean    | No issues                                           | Type import hygiene, naming consistency, file granularity, sys-prompt import, dependency direction, testability, `tsc --strict` pass |

**No blockers for continued development.** The critical runtime mapping gap is a spec-compliance issue already documented in `docs/TP-003/spec-compliance.md` — it won't cause TypeScript errors but will silently produce `undefined` fields when reading spec-compliant `soul.json` files that use camelCase.
