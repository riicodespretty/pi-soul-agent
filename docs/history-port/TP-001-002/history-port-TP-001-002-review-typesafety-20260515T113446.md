# Type Safety & Effect TS Patterns Review

**Date:** 2026-05-15
**Project:** pi-soul-agent (SoulSpec Pi Extension)
**Scope:** Effect TS migration files (`src/`, `.pi/extensions/`)
**Tool:** `vp check --fix` (effect 3.21.2, TypeScript via oxc/tsc)

---

## Executive Summary

54 type errors + 38 warnings in 12 files. The majority stem from **one root cause**: the `FileSystem` import from `@effect/platform` resolves to a **namespace** (`export * as FileSystem`), not the Tag constant. All other errors cascade from this broken Effect.Service dependency resolution.

---

## 1. Root Cause: TS2488 — `yield* FileSystem` (Namespace Not Iterable)

### Files affected

| File                 | Line | Error                                                              |
| -------------------- | ---- | ------------------------------------------------------------------ |
| `src/loader.ts`      | 17   | `TS2488`: Type 'typeof FileSystem' must have `[Symbol.iterator]()` |
| `src/persistence.ts` | 14   | `TS2488`: Type 'typeof FileSystem' must have `[Symbol.iterator]()` |

### Diagnosis

`@effect/platform`'s `index.d.ts` does:

```typescript
export * as FileSystem from "./FileSystem.js";
```

This creates a **namespace** import. When the code does:

```typescript
import { FileSystem } from "@effect/platform";
const fs = yield * FileSystem;
```

`FileSystem` is the namespace object (module-level exports), not the `Tag<FileSystem, FileSystem>`. A namespace has no `[Symbol.iterator]`.

### Fix

Change **both** imports to the subpath import:

**`src/loader.ts:2`** and **`src/persistence.ts:2`**:

```typescript
// BEFORE
import { FileSystem } from "@effect/platform";

// AFTER
import { FileSystem } from "@effect/platform/FileSystem";
```

**`src/services/soul-fs.ts:1`** — same fix:

```typescript
import { FileSystem } from "@effect/platform/FileSystem";
```

The subpath `@effect/platform/FileSystem` directly exports `const FileSystem: Tag<FileSystem, FileSystem>` (line 346 of its `.d.ts`), which CAN be yielded via `yield*`.

### Verification

The actual Tag definition in `node_modules/@effect/platform/dist/dts/FileSystem.d.ts:346`:

```typescript
export declare const FileSystem: Tag<FileSystem, FileSystem>;
```

---

## 2. TS2322 — `R=unknown` vs `R=never` (Cascade from TS2488)

### Files affected

| File                     | Line | Error                                                                                                     |
| ------------------------ | ---- | --------------------------------------------------------------------------------------------------------- |
| `src/loader.ts`          | 25   | `Effect<string, unknown, unknown>` not assignable to `Effect<string, SoulNotFoundError, never>`           |
| `src/loader.ts`          | 60   | `Effect<SoulManifest, unknown, unknown>` not assignable to `Effect<SoulManifest, SoulLoadError, never>`   |
| `src/loader.ts`          | 176  | `Effect<string[], unknown, unknown>` not assignable to `Effect<string[], never, never>`                   |
| `src/persistence.ts`     | 21   | `Effect<void, FileSystemError, unknown>` not assignable to `Effect<void, FileSystemError, never>`         |
| `src/persistence.ts`     | 48   | `Effect<Option<ActiveSoul>, never, unknown>` not assignable to `Effect<Option<ActiveSoul>, never, never>` |
| `src/persistence.ts`     | 70   | `Effect<void, FileSystemError, unknown>` not assignable to `Effect<void, FileSystemError, never>`         |
| `.pi/extensions/soul.ts` | 29   | `Layer<..., unknown, unknown>` not assignable to `Layer<..., unknown, never>`                             |

### Diagnosis

When `yield* FileSystem` fails (TS2488), the Effect.Service's effect function body is typed incorrectly. The `R` type parameter (requirements) defaults to `unknown` instead of `never` because the Ts can't resolve the `FileSystem` Tag properly.

### Fix

**This resolves automatically** when the FileSystem import is fixed (Section 1). Once `FileSystem` is properly resolved, the service's `R` will be inferred as the concrete type, and `R` will correctly be `never` for methods that depend on it.

---

## 3. TS2314 — `ManagedRuntime<any>` Needs 2 Type Args

### Files affected

| File              | Line | Error                                                                      |
| ----------------- | ---- | -------------------------------------------------------------------------- |
| `src/commands.ts` | 8    | `TS2314`: Generic type 'ManagedRuntime<R, ER>' requires 2 type argument(s) |
| `src/events.ts`   | 8    | `TS2314`: Generic type 'ManagedRuntime<R, ER>' requires 2 type argument(s) |
| `src/tools.ts`    | 8    | `TS2314`: Generic type 'ManagedRuntime<R, ER>' requires 2 type argument(s) |

### Diagnosis

All three files define:

```typescript
type AppRuntime = ManagedRuntime.ManagedRuntime<any>;
```

`ManagedRuntime<R, ER>` (effect 3.21.2) has **two** required type parameters.

### Fix

```typescript
// BEFORE
type AppRuntime = ManagedRuntime.ManagedRuntime<any>;

// AFTER
type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>;
```

**Better fix** — infer from the runtime in `.pi/extensions/soul.ts`:

```typescript
// In .pi/extensions/soul.ts — let it be inferred
const runtime = ManagedRuntime.make(AppLayer);
type AppRuntime = typeof runtime;
```

---

## 4. TS2305 — `ResourcesDiscoverResult` Not Exported

### File: `src/events.ts:2`

### Diagnosis

```typescript
import type { ExtensionAPI, ResourcesDiscoverResult } from "@earendil-works/pi-coding-agent";
```

`ResourcesDiscoverResult` IS defined in `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts:376` and IS re-exported from `./core/extensions/index.d.ts`, but it is **NOT** re-exported from the package's main `dist/index.d.ts`. Checked: `grep "ResourcesDiscoverResult" dist/index.d.ts` returns zero matches.

### Fix

**Option A** — Define inline at `src/events.ts`:

```typescript
// Replace the import
// BEFORE:
import type { ExtensionAPI, ResourcesDiscoverResult } from "@earendil-works/pi-coding-agent";
// AFTER:
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Add local type:
interface ResourcesDiscoverResult {
  promptPaths: string[];
}
```

**Option B** — Use subpath import (if package allows):

```typescript
import type { ResourcesDiscoverResult } from "@earendil-works/pi-coding-agent/dist/core/extensions/types.js";
```

(Brittle — depends on internal path structure.)

### Also fix `as` cast in same file

**`src/events.ts:61`** — replaces `as ResourcesDiscoverResult` cast:

```typescript
// BEFORE
return { promptPaths: [] } as ResourcesDiscoverResult;
// AFTER
return { promptPaths: [] } satisfies ResourcesDiscoverResult;
```

---

## 5. TS2339 — `activeSoul.value.soul` on `unknown`

### File: `src/events.ts:25,82`

### Diagnosis

```typescript
// Line 24-25
if (Option.isSome(activeSoul)) {
  const { soul: soulName, level } = activeSoul.value;  // TS2339
```

After `Option.isSome()`, `activeSoul` should narrow to `Option.Some<ActiveSoul>`, making `.value` typed as `ActiveSoul`. However, because the entire Effect chain has broken types (cascade from TS2488), `runtime.runPromise` returns `Promise<unknown>` instead of `Promise<Option<ActiveSoul>>`.

### Fix

**Resolves automatically** when the FileSystem import is fixed (Section 1), because the persistence service's type will properly resolve.

**Immediate workaround** (if cascade isn't fixed yet):

```typescript
if (Option.isSome(activeSoul)) {
  const active = activeSoul as Option.Some<ActiveSoul>;
  const { soul: soulName, level } = active.value;
}
```

---

## 6. `restrict-template-expressions` — `error` is `unknown` in Catch

### Files affected (14 occurrences in migration files)

| File              | Lines         |
| ----------------- | ------------- |
| `src/commands.ts` | 36, 140, 183  |
| `src/events.ts`   | 38, 60, 98    |
| `src/tools.ts`    | 103, 170, 270 |

And additional in `src/.source/soul.ts` (legacy): lines 194, 207, 219, 668, 766, 768, 806, 891, 893, 922, 990, 1120, 1121.

### Diagnosis

```typescript
catch (error) {
  console.error(`Error listing souls: ${error}`);  // 'error' is unknown
}
```

Template literals with `${error}` require `error` to be stringifiable. In TypeScript's `strict` mode with `useUnknownInCatchVariables`, `catch` variables are `unknown`.

### Fix

Wrap with `String()`:

```typescript
catch (error) {
  console.error(`Error listing souls: ${String(error)}`);
}
```

**Fix all 14 occurrences** in migration files (`src/commands.ts`, `src/events.ts`, `src/tools.ts`).

---

## 7. Forbidden Patterns Check

### 7a. `try-catch` inside `Effect.gen`

| File                 | Line  | Code                                            |
| -------------------- | ----- | ----------------------------------------------- |
| `src/persistence.ts` | 54–62 | `try { ... } catch { ... }` inside `Effect.gen` |

```typescript
// persistence.ts lines 47-63 (inside Effect.gen)
return Effect.gen(function* () {
  const content = yield* fs.readFileString(filePath);
  try {
    // ← FORBIDDEN inside Effect.gen
    const parsed = JSON.parse(content) as ActiveSoul;
    if (typeof parsed.soul === "string" && typeof parsed.level === "number") {
      return Option.some(parsed);
    }
    return Option.none();
  } catch {
    return Option.none();
  }
});
```

**Fix** — Use `Effect.try` with `Effect.match`:

```typescript
return Effect.gen(function* () {
  const content = yield* fs.readFileString(filePath);
  const result = yield* Effect.try({
    try: () => JSON.parse(content) as ActiveSoul,
    catch: () => undefined as ActiveSoul | undefined,
  });
  if (result && typeof result.soul === "string" && typeof result.level === "number") {
    return Option.some(result);
  }
  return Option.none();
});
```

### 7b. `as` Type Casts (explicit type assertions)

| File                      | Line | Code                                | Fix                                                     |
| ------------------------- | ---- | ----------------------------------- | ------------------------------------------------------- |
| `src/events.ts`           | 61   | `as ResourcesDiscoverResult`        | Use `satisfies` or remove                               |
| `src/persistence.ts`      | 55   | `JSON.parse(content) as ActiveSoul` | Use `Effect.try` with type param                        |
| `src/loader.ts`           | 189  | `[] as string[]`                    | Prefer typed annotation: `Effect.succeed<string[]>([])` |
| `src/services/soul-fs.ts` | 29   | `[] as string[]`                    | Same as above                                           |
| `src/services/soul-fs.ts` | 60   | `JSON.parse(content) as T`          | Use `Effect.try` with generic                           |
| `src/services/soul-fs.ts` | 68   | `cause as ManifestParseError`       | Use `Effect.catchTag` or `Effect.match`                 |

### 7c. `enum` keyword

Found in **legacy file only** (`src/.source/soul.ts` lines 10, 16, 23, 29). The migration targets (`src/types.ts`) already use `as const` objects. **No action needed** on migration files.

### 7d. Missing `import type` for type-only imports

**None found.** All migration files correctly use `import type`:

- `src/commands.ts:2` ✓
- `src/loader.ts:3` ✓
- `src/events.ts:2` ✓
- `src/tools.ts:3` ✓
- `src/persistence.ts:3` ✓
- `.pi/extensions/soul.ts:1` ✓

### 7e. `node:fs`, `node:path`, `node:os` imports

Found in **legacy file only** (`src/.source/soul.ts` lines 5-7: `import * as path from "path"`, `import * as fs from "fs"`, `import * as os from "os"`). The migration files use `@effect/platform` `FileSystem` instead. **No action needed** on migration files.

### 7f. `yield` (without `*`) inside `Effect.gen`

**None found.** All generator yields use `yield*` correctly.

---

## 8. Other Notable Issues

### 8a. `no-unused-vars` in `.source/soul.ts` (legacy)

Multiple unused params in `.source/soul.ts`. These should have `_` prefix:

- Line 342: `soulDir` unused
- Lines 709, 781, 828: `signal`, `onUpdate`, `ctx`, `toolCallId`, `params` unused
- Line 946: `event` unused

### 8b. `no-unused-vars`: `StringEnum` import

**`src/.source/soul.ts:3`** — `StringEnum` imported but never used. Remove the import.

### 8c. `TS7006`: Parameter implicitly `any`

**`src/commands.ts:99-100`** — `.filter((s) => ...)` and `.map((s) => ...)` need explicit type:

```typescript
.filter((s: string) => s.startsWith(prefix))
.map((s: string) => ({ ... }))
```

### 8d. `TS18046`: `error` is `unknown` in `.source/soul.ts`

Lines 731, 872, 1096: `error.message` access without type guard. Fix with `instanceof Error` check:

```typescript
if (error instanceof Error && error.message.includes("Soul not found")) {
```

### 8e. `TS2345`: `"success"` not assignable

**`src/.source/soul.ts:1092`** — `"success"` is not a valid severity level. Likely should be `"info"`.

### 8f. Type import from wrong package location

**`src/.source/soul.ts:4`** — `import { debugLog } from "../shared/debug"` — module not found (`TS2307`).

---

## Summary: Impact & Priority

| Priority       | Issue                                      | Files                                                    | Fix Effort                   |
| -------------- | ------------------------------------------ | -------------------------------------------------------- | ---------------------------- |
| 🔴 **BLOCKER** | FileSystem import from wrong path (TS2488) | `loader.ts`, `persistence.ts`, `soul-fs.ts`              | 3 import changes             |
| 🔴 **BLOCKER** | ManagedRuntime needs 2 type args (TS2314)  | `commands.ts`, `events.ts`, `tools.ts`                   | Add `any` type arg           |
| 🟡 HIGH        | `try-catch` inside `Effect.gen`            | `persistence.ts`                                         | Refactor to `Effect.try`     |
| 🟡 HIGH        | `restrict-template-expressions` (14x)      | `commands.ts`, `events.ts`, `tools.ts`                   | Wrap with `String()`         |
| 🟡 HIGH        | `ResourcesDiscoverResult` not exported     | `events.ts`                                              | Define inline                |
| 🟢 MEDIUM      | `as` type casts (6x)                       | `persistence.ts`, `loader.ts`, `soul-fs.ts`, `events.ts` | Use `Effect.try`/`satisfies` |
| 🟢 MEDIUM      | Implicit `any` params                      | `commands.ts`                                            | Add type annotations         |

**Estimated cascade resolution:** Fixing the FileSystem import (Section 1) unblocks ~70% of the type errors in migration files (all TS2322 + TS2339 cascade away).
