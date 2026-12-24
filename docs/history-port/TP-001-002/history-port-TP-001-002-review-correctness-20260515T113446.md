# Correctness & Regressions Review

**Reviewer:** subagent (correctness review)
**Date:** 2026-05-15
**Scope:** SoulSpec Pi Extension — Effect TS migration
**Reference:** `src/.source/soul.ts` (read-only)
**Implementation:** `src/` (loader.ts, persistence.ts, tools.ts, commands.ts, events.ts, types.ts, system-prompt.ts, logger.ts, services/soul-fs.ts) + `.pi/extensions/soul.ts`

---

## Review Methodology

- Read every source file in full (`read` with explicit line limits)
- Read the reference `src/.source/soul.ts` in full
- Ran `vp check` (TypeScript compiler + linter) to surface type errors
- Compared each API contract (3 tools, 2 commands, 3 event handlers, persistence) against the reference line by line

---

## Global TypeScript Errors in New Implementation

These are **live type errors** (found by `tsc --noEmit`) in the new implementation files:

| File             | Line     | Error                                                                                                     | Impact                                                                     |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `loader.ts`      | 17       | `TS2488`: `FileSystem` must have `[Symbol.iterator]()`                                                    | `yield* fs` is invalid — must use tag pattern from new effect/platform API |
| `loader.ts`      | 25       | `TS2322`: `Effect<string, unknown, unknown>` not assignable to `Effect<string, SoulNotFoundError, never>` | Three-way generic mismatch: R3 (`unknown`) vs `never`                      |
| `loader.ts`      | 60       | `TS2322`: Effect generic mismatch                                                                         | Same pattern — `unknown` vs `never` in R3                                  |
| `loader.ts`      | 176      | `TS2322`: Effect generic mismatch                                                                         | Same pattern                                                               |
| `persistence.ts` | 14       | `TS2488`: `FileSystem` must have iterator                                                                 | Same `yield* fs` issue                                                     |
| `persistence.ts` | 21,48,70 | `TS2322`: Effect generic mismatch                                                                         | R3 `unknown` vs `never`                                                    |
| `events.ts`      | 2        | `TS2305`: `ResourcesDiscoverResult` not exported from `@earendil-works/pi-coding-agent`                   | Import fails                                                               |
| `events.ts`      | 25,82    | `TS2339`: `soul` / `level` not on `unknown`                                                               | Type loss from `runtime.runPromise()`                                      |
| `events.ts`      | 88       | `TS2339`: `buildSystemPrompt` not on `Promise<...>`                                                       | Dynamic import pattern is wrong — see Bug #6                               |
| `commands.ts`    | 8        | `TS2314`: `ManagedRuntime` needs 2 type args                                                              | `any` as single arg insufficient                                           |
| `events.ts`      | 8        | `TS2314`: `ManagedRuntime` needs 2 type args                                                              | Same                                                                       |
| `tools.ts`       | 8        | `TS2314`: `ManagedRuntime` needs 2 type args                                                              | Same                                                                       |
| `commands.ts`    | 99,100   | `TS7006`: implicit `any` on parameters                                                                    | Loss of type safety                                                        |

**Verdict:** 18+ type errors in the new implementation. The Effect `ManagedRuntime` and `FileSystem` APIs appear to have changed since the code was written, breaking the Effect-gen pattern throughout.

---

## Tool API Contract Verification

### 1. `load_soul` — `src/tools.ts:14-110`

**Params:** `{ soul_name: string, level?: number }` ✅
**Returns on success:** `{ content: [{ type: "text", text }], details: { soul, prompt, level } }` ✅
**Returns on not-found:** `{ isError: true, content: [{ text }] }` ✅

Diff from reference:

- Reference error returns omit `details: {}`. New code includes it. **Additive, not breaking.**
- New code drops the "`(showing first 5 of N)`" suffix when >5 partial matches found. **Minor regression** (`tools.ts:71` vs reference `soul.ts` line ~837).
- New code cannot resolve absolute/relative paths (only searches soul dirs). Reference checks the path directly first. **Behavioral regression** (`loader.ts:28-34` vs reference `findExactSoulPath`).
- Reference error-handles with `error.message.includes("Soul not found")`; new code checks `error.message.includes("SoulNotFoundError")`. This depends on how Effect's `SoulNotFoundError` serializes — if it uses the tagged error name `"SoulNotFoundError"` string, it works; if the error message says "Soul not found" (like the reference throws), it won't match. **Potential regression** if the tagged error produces a different message format.

### 2. `list_souls` — `src/tools.ts:116-177`

**Params:** `{}` ✅
**Returns:** Rich text "Available souls:\n\n- **name** (desc)\n" ✅
**Error case:** `{ isError: true }` ✅

**No regressions found.** Output format matches reference exactly.

### 3. `soul_info` — `src/tools.ts:183-277`

**Params:** `{ soul_name: string }` ✅
**Returns:** Formatted metadata ✅

**Regression:** New code returns `details: { soul: soul.name }` (string only) while reference returns `details: { soul }` (full SoulManifest object) at reference line ~828. Tool consumers accessing `details.soul` as an object (e.g., `details.soul.display_name`) will break. **Significant regression** (`tools.ts:237`).

---

## Command API Contract Verification

### `/souls` — `src/commands.ts:14-40`

**Reference:** Uses `ctx.ui.notify(message, "info")` to display results (reference line ~991).
**New code:** Uses `console.log(...)`. **Confirmed regression** — `console.log` writes to server stdout, not the Pi chat UI. User sees nothing. (`commands.ts:27-34`).

### `/soul` — `src/commands.ts:46-187`

**Parsing regressions:**

| Feature                          | Reference                                     | New code                                                                   | Impact                                  |
| -------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------- |
| `--level=N`                      | Supported via `match(/--level\s*=\s*(\d+)/i)` | Not supported — only `--level N`                                           | **Minor regression** (`commands.ts:64`) |
| Level clamping (1-3)             | `Math.max(1, Math.min(3, level))`             | None — `--level 10` passes through                                         | **Minor regression** (`commands.ts:69`) |
| `--level N` with soul name after | Flexible — strips `--level` from anywhere     | Requires soul name BEFORE `--level` via anchor `^(.+?)\s+--level\s+(\d+)$` | **Minor regression**                    |

**Output regressions:**

- **UI notification:** Reference uses `ctx.ui.notify()` for all feedback (success, error, help). New code uses `console.log()` / `console.error()`. **Confirmed regression** (`commands.ts:138,163,183`).
- **Error with suggestions:** Reference provides "Did you mean..." suggestions when soul not found in the command handler (reference lines ~1070-1121). New code's `/soul` command has **NO error suggestion handling** — just `console.error("Error activating soul: ${error}")`. **Major regression** (`commands.ts:182-184`).
- **`pi.sendMessage` options:** New code adds `triggerTurn: false` (reference doesn't). Not a regression, just a guard.

---

## Event Handler Contract Verification

### `session_start` — `src/events.ts:14-41`

| Aspect                        | Reference                                         | New code                                               | Verdict                                                            |
| ----------------------------- | ------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| When triggered                | Only on `"startup"` or `"new"` reason             | Every `session_start`                                  | **Behavioral change** — may preload on reconnects                  |
| Soul preloading               | Yes, via `loadActiveSoul()` + `soulLoader.load()` | Yes, via persistence + loader                          | ✅ Functional parity                                               |
| UI notification               | `ctx.ui.notify(🪷 Soul auto-loaded: ...)`         | `console.debug("[events] Preloaded active soul: ...")` | **Regression** — user doesn't see notification (`events.ts:35`)    |
| Fallback: souls available msg | Notifies when no active but souls exist           | Silent                                                 | **Regression** (`events.ts` vs reference `soul.ts` lines ~933-945) |

### `resources_discover` — `src/events.ts:47-64`

**Prompt paths order** — **Confirmed regression:**

| Order | Reference                     | New code                                 |
| ----- | ----------------------------- | ---------------------------------------- |
| 1st   | `.pi/souls`                   | `~/.pi/agent/souls` (expanded)           |
| 2nd   | `./souls`                     | `~/.openclaw/souls/clawsouls` (expanded) |
| 3rd   | `~/.pi/agent/souls`           | `.pi/souls`                              |
| 4th   | `~/.openclaw/souls/clawsouls` | `./souls`                                |

The reference prioritizes project-local paths (`.pi/souls`, `./souls`) over global paths. The new code reverses this priority. If prompt discovery uses order for deduplication/matching, this changes behavior. (`events.ts:51-56` vs reference `soul.ts` line ~940).

Also, the new code expands tilde in prompt paths, while the reference keeps them unexpanded. The `ResourcesDiscoverResult` type's `promptPaths` semantics determine whether expanded paths are correct — but this deviates from the reference.

### `before_agent_start` — `src/events.ts:70-102`

**CRITICAL REGRESSION:** System prompt replacement vs. appending.

Reference (`soul.ts` lines ~943-951):

```typescript
const enhancedPrompt = event.systemPrompt + "\n\n---\n" + autoAppliedSoul.prompt;
return { systemPrompt: enhancedPrompt };
```

New code (`events.ts:94-96`):

```typescript
return {
  systemPrompt: result.systemPrompt, // Soul prompt ONLY — base system prompt is LOST
};
```

The reference **preserves** the base system prompt (`event.systemPrompt`) and appends the soul prompt as a suffix. The new code **replaces** the system prompt entirely with only the soul prompt. This means the agent loses all base system instructions (role, capabilities, safety constraints, etc.). **This is the most critical bug in the migration.** (`events.ts:94-95`).

Additionally:

- The new code loads from persistence each time instead of using a cached variable (`autoAppliedSoul`). More robust but different pattern.
- The dynamic import `Effect.sync(() => import("./system-prompt"))` in events.ts:88 is **wrong** — it wraps the Promise constructor but doesn't await it, so `buildSystemPrompt` is accessed on the Promise object, not the resolved module. This is a **runtime bug** (and TS2339 at compile time).

---

## Persistence Verification — `src/persistence.ts`

| Property                              | Reference                                   | New code                                               | Verdict                         |
| ------------------------------------- | ------------------------------------------- | ------------------------------------------------------ | ------------------------------- |
| File path                             | `~/pi/agent/.active-soul.json`              | `~/.pi/agent/.active-soul.json`                        | ✅ Same                         |
| `save()` creates parent dir           | Yes (`fs.mkdirSync(dir, {recursive:true})`) | Yes (`fs.makeDirectory(dir, {recursive:true})`)        | ✅ Correct                      |
| `load()` returns null/none on missing | Returns `null`                              | Returns `Option.none()`                                | ✅ Equivalent                   |
| `load()` returns null/none on corrupt | `try/catch` returns `null`                  | `try/catch` returns `Option.none()` + validation check | ✅ **Better** (validates types) |
| `clear()` silent on missing           | Checks `existsSync` before `unlinkSync`     | `fs.remove` with `catchAll`                            | ✅ Correct                      |
| Data shape written                    | `{ soul, level, updatedAt }`                | `{ soul, level, updatedAt }`                           | ✅ Same                         |

**No regressions found in persistence.** The new code is actually more robust with stricter validation on load.

---

## Search Paths Verification — `src/loader.ts`

**Soul search paths** (`loader.ts:8-13`):

```
~/.pi/agent/souls
~/.openclaw/souls/clawsouls
.pi/souls
./souls
```

Reference paths (`soul.ts` constructor):

```
~/.pi/agent/souls
~/.openclaw/souls/clawsouls
.pi/souls
./souls
```

**✅ Order and contents match exactly.**

**Deduplication:** Both use a `Set` to track seen names. ✅
**Missing dir handling:** Both skip missing dirs gracefully. ✅ (`loader.ts:182-185`)
**Directory read errors:** Both catch and continue. ✅ (`loader.ts:187-189`)

---

## Edge Cases Verification

### 1. Soul dir doesn't exist → return empty list

**Reference:** `getAllSouls()` catches errors reading directories, iterates 0 times → returns `[]`.
**New code:** `loader.ts:175-206` — skips non-existent dirs, catches read errors. ✅ Correct.

### 2. Duplicate soul names across dirs → deduplicate

Both use a `Set<string>()` across all directories, skipping seen entries. ✅ Correct.

### 3. Corrupt active-soul.json → return none, don't crash

**Reference:** `try/catch` around `JSON.parse` returns `null`.
**New code:** `persistence.ts:54-62` — `try { JSON.parse } catch { return Option.none() }` + `Effect.catchAll` wraps entire block. ✅ Correct, with added validation that `parsed.soul` is string and `parsed.level` is number.

### 4. All 4 same search paths in same order with tilde expansion

✅ Verified above — paths match, tilde expansion happens per-access.

---

## Dead Code / Unused Exports

**`src/services/soul-fs.ts:21-48`** — `findDirectories()` is exported but never imported anywhere in the codebase (confirmed via `grep`). The loader uses its own `getAllSouls()` method instead. This is dead code that adds maintenance surface.

---

## Summary of Regressions (by severity)

### 🚫 CRITICAL

| #   | File:Line         | Issue                                                                                                                                                    |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `events.ts:94-95` | **`before_agent_start` replaces system prompt entirely** instead of appending soul prompt to `event.systemPrompt`. Agent loses base system instructions. |

### 🔴 SIGNIFICANT

| #   | File:Line                     | Issue                                                                                                                                 |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 2   | `commands.ts:27-34`           | `/souls` command uses `console.log()` instead of `ctx.ui.notify()` — user sees no output                                              |
| 3   | `commands.ts:138,163,183-184` | `/soul` command uses `console.log()`/`console.error()` instead of `ctx.ui.notify()` — no UI feedback                                  |
| 4   | `commands.ts:182-184`         | `/soul` command has **zero error suggestion handling** — no "Did you mean?" on mistyped soul names                                    |
| 5   | `events.ts:35`                | `session_start` uses `console.debug()` instead of `ctx.ui.notify()` — no user-visible soul auto-load notification                     |
| 6   | `events.ts:88`                | Dynamic import `Effect.sync(() => import("./system-prompt"))` is broken — accesses `buildSystemPrompt` on a `Promise`, not the module |
| 7   | `events.ts:51-56`             | `resources_discover` `promptPaths` order reversed vs reference (global-first vs project-local-first)                                  |
| 8   | `tools.ts:237`                | `soul_info` returns `details: { soul: soul.name }` (string) while reference returns full manifest object                              |
| 9   | `loader.ts:28-34`             | `resolveSoulPath` doesn't support absolute/relative paths — tool description says "directory name **or path**"                        |

### 🟡 MODERATE

| #   | File:Line        | Issue                                                                                             |
| --- | ---------------- | ------------------------------------------------------------------------------------------------- |
| 10  | `loader.ts:74`   | No camelCase→snake_case JSON field mapping (reference's `parseManifest` handles both conventions) |
| 11  | `events.ts`      | `session_start` not filtered to `"startup"`/`"new"` reasons — preloads on every event             |
| 12  | `events.ts`      | `session_start` doesn't notify when no active soul but souls available                            |
| 13  | `commands.ts:64` | `--level=N` syntax not supported in `/soul` command                                               |
| 14  | `commands.ts:69` | No level clamping (1-3) in `/soul` command — `--level 10` accepted silently                       |

### ⚪ MINOR

| #   | File:Line                   | Issue                                                                                                |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| 15  | `tools.ts:71`               | Missing "`(showing first 5 of N)`" suffix on partial match suggestions                               |
| 16  | `services/soul-fs.ts:21-48` | `findDirectories()` exported but unused dead code                                                    |
| 17  | All files                   | 18+ TypeScript type errors (TS2322, TS2488, TS2314, TS2339, TS2305) — code has compile-time failures |

---

## Verdict

The migration captures most of the SoulSpec API surface but contains **1 critical system-prompt regression**, **8 significant regressions** (UI feedback, error handling, type correctness), and **5 moderate regressions** (feature parity gaps). The Effect type-system integration has pervasive type errors suggesting the effect-ts API version used at migration time differs from the installed package version.

**Do not promote to production** until the critical `before_agent_start` regression is fixed and the significant UI notification regressions are addressed.
