# TP-005 Drift Audit

> Oracle audit across v1 → v2 → v3 handoff plans, verified against actual source code.
> Date: 2026-05-15

---

## Source Code Verification

### loader.ts — Verified Claims

| #   | Claim from plans                                                                          | Actual source                                                   | Verdict    |
| --- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------- |
| 1   | Cache key = `` `${soulPath}:${level}` ``                                                  | `loader.ts:141` — `const cachedKey = \`${soulPath}:${level}\`;` | ✅ CORRECT |
| 2   | Cache init = `Ref.make<Map<string, SoulManifest>>(new Map())`                             | `loader.ts:47` — confirmed                                      | ✅ CORRECT |
| 3   | Error remapping = `catchTags({ SoulNotFoundError, ManifestParseError, FileSystemError })` | `loader.ts:229-268` — pattern confirmed                         | ✅ CORRECT |
| 4   | 7 `console.debug/console.error` calls                                                     | Lines 232, 258, 260, 279, 289, 291, 336 — 7 calls               | ✅ CORRECT |
| 5   | resolveSoulPath does 3 steps: direct, search, partial match                               | `loader.ts:64-98` — confirmed                                   | ✅ CORRECT |
| 6   | getAllSoulsInternal uses `seen.has(entry)` dedup                                          | `loader.ts:115` — confirmed                                     | ✅ CORRECT |
| 7   | expandHome imported from soul-fs.ts                                                       | `loader.ts:5` — confirmed                                       | ✅ CORRECT |
| 8   | SOUL_SEARCH_PATHS has 4 entries                                                           | `loader.ts:8-13` — confirmed                                    | ✅ CORRECT |
| 9   | No test file for loader.ts                                                                | No loader test files found                                      | ✅ CORRECT |

### errors.ts — Verified Claims

| #   | Claim                                    | Actual source                                               | Verdict                |
| --- | ---------------------------------------- | ----------------------------------------------------------- | ---------------------- |
| 1   | SoulLoadError has field `message`        | **`readonly msg: string;`** — field is `msg`, NOT `message` | ❌ INCORRECT           |
| 2   | SoulLoadError has `soulName?` field      | `readonly soulName?: string;`                               | ✅ CORRECT             |
| 3   | SoulLoadError has `offers?` and `cause?` | `offers?: ...; cause?: unknown;`                            | ✅ CORRECT             |
| 4   | SoulNotFoundError field name             | `readonly msg: string;` — uses `msg`                        | ❌ PLANS USE `message` |
| 5   | ManifestParseError field name            | `readonly msg: string;` — uses `msg`                        | ❌ PLANS USE `message` |
| 6   | FileSystemError field name               | `readonly msg: string;` — uses `msg`                        | ❌ PLANS USE `message` |

### types.ts — Verified Claims

| # | Claim | Actual source | Verdict |
| --- | ------------------------------- | ---------------------------------------------------- | ------------------------------------------------- | ---------- |
| 1 | Content fields are `string      | undefined` | `types.ts:143-151` — `soul_content?: string;` etc | ✅ CORRECT |
| 2 | JSON fields are `readonly` | `types.ts:117-140` — ALL have `readonly` prefix | ✅ CORRECT |
| 3 | Content fields are NOT readonly | `types.ts:143-151` — no `readonly` on content fields | ✅ CORRECT |

### soul-fs.ts — Verified Claims

| #   | Claim                       | Actual source                                                         | Verdict    |
| --- | --------------------------- | --------------------------------------------------------------------- | ---------- |
| 1   | expandHome returns `Effect` | `soul-fs.ts:36-47` — returns `Effect.succeed(p)` or `Effect.gen(...)` | ✅ CORRECT |
| 2   | parseManifest is pure sync  | `soul-fs.ts:50-205` — no Effect return type                           | ✅ CORRECT |

---

## Hallucination Report

### CRITICAL: `message` vs `msg` — All Three Plans Are Wrong

**Every single `SoulLoadError` construction in ALL THREE plans uses `message:` as the field name.**

| Plan | Example                                           | Should be                           |
| ---- | ------------------------------------------------- | ----------------------------------- |
| v1   | `new SoulLoadError({ message: "..." })`           | `new SoulLoadError({ msg: "..." })` |
| v2   | `new SoulLoadError({ message, soulName: ... })`   | `{ msg: message, soulName: ... }`   |
| v3   | `new SoulLoadError({ message: "...", soulName })` | `{ msg: "...", soulName }`          |

This affects every error-remapping code block, cache-miss error messages, and validation checklists across all three plans. The same applies to `SoulNotFoundError`, `ManifestParseError`, and `FileSystemError` — ALL of them use `msg` not `message` in the actual source.

**Severity: HIGH** — Using `message` will cause runtime errors. The `Data.TaggedError` constructor expects the exact field name matching the type definition. `new SoulLoadError({ message: "x" })` creates an object where `e.msg` is `undefined` because `message` is not a known property of the type. `Data.TaggedError` extends `Error` which has its own `.message` property, but the plans construct with `message` as a _data field_, not `Error.message`.

---

## v1 Drift Analysis

| Issue                                      | Drift                                                                                        | Severity |
| ------------------------------------------ | -------------------------------------------------------------------------------------------- | -------- |
| **Backward-compat shims**                  | Keeps all 4 old methods as wrappers. User said "don't mind callers" — shims mask the old API | MEDIUM   |
| **"Do NOT add tests"** (line 371)          | User said "robustness is most important." Zero tests contradicts this.                       | HIGH     |
| **`message` instead of `msg`**             | All SoulLoadError examples use `message`. Actual error type uses `msg`.                      | HIGH     |
| **`console.*` migration only in new code** | Leaves 7 console calls untouched in old shims. Incomplete cleanup.                           | LOW      |
| **Cache key ambiguity**                    | "soul name only" without normalization. Partial matches create duplicate entries.            | MEDIUM   |

---

## v2 Drift Analysis

| Issue                                   | Drift                                                                                   | Severity       |
| --------------------------------------- | --------------------------------------------------------------------------------------- | -------------- |
| **Backward-compat shims still present** | Same as v1 — shims violate iterative cleanup mandate                                    | MEDIUM         |
| **"Do NOT add tests"** (line 441)       | Still absent. Contradicts robustness requirement.                                       | HIGH           |
| **`message` instead of `msg`**          | Same hallucination as v1                                                                | HIGH           |
| **Cache key normalization**             | v2 adds `path.basename(resolvedDir)` — fixes v1's cache key bug                         | ✅ IMPROVEMENT |
| **`loadSoul` level parameter**          | Added (default 3). Enables lightweight enumeration. User didn't specify but reasonable. | ✅ IMPROVEMENT |

---

## v3 Drift Analysis

| Issue                                            | Drift                                                                                                                                          | Severity                                |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **`getSoul` auto-loads on miss**                 | **VIOLATES CORE GOAL.** User explicitly said "getSoul should also only retrieve from soul cache map." v3 adds auto-load with I/O requirements. | **HIGH** — direct requirement violation |
| **Class rename `SoulSpecLoader` → `SoulLoader`** | User didn't ask for rename. Zero behavioral benefit. Adds churn to every consumer migration.                                                   | MEDIUM                                  |
| **`listSoulNames()` added**                      | User specified exactly 4 public APIs. v3 adds a 5th. Necessary for discoverability but drift from spec.                                        | MEDIUM                                  |
| **`message` instead of `msg`**                   | Same hallucination as v1/v2                                                                                                                    | HIGH                                    |
| **Adversarial tests added**                      | User later asked for "adversarial tests."                                                                                                      | ✅ IMPROVEMENT                          |
| **No backward-compat shims**                     | User explicitly approved this.                                                                                                                 | ✅ CORRECT                              |
| **Upgrade-only cache policy**                    | Safety improvement — prevents cache downgrade bug                                                                                              | ✅ IMPROVEMENT                          |
| **`listSouls` infallible**                       | `Effect<..., never, never>` — empty cache is not an error                                                                                      | ✅ IMPROVEMENT                          |

---

## Core Goal Compliance (v3)

| Requirement                                 | Status          | Notes                                           |
| ------------------------------------------- | --------------- | ----------------------------------------------- |
| 4 public APIs                               | ❌ DRIFT        | Added 5th (`listSoulNames()`)                   |
| 3 private APIs                              | ✅              | expandHomeDir, resolveSoulPath, parseManifest   |
| loadAllSouls → crawl SOUL_SEARCH_PATHS      | ✅              | Follows specified flow                          |
| loadSoul → parseManifest → cache            | ✅              | Follows spec                                    |
| listSouls from cache, levels 1-3, default 1 | ✅              | Infallible, default 1                           |
| **getSoul from cache only, default 2**      | **❌ VIOLATED** | Changed to auto-load with I/O                   |
| Only src/loader.ts                          | ✅              | All other files untouched                       |
| Effect-TS heavily                           | ✅              | Effect.Service, catchTags, Ref, Effect.log\*    |
| First-class error handling                  | ❌ CRITICAL     | All error constructions use `message` not `msg` |
| No silent swallowing                        | ⚠️ PARTIAL      | New code OK, needs verification                 |

---

## Final Verdict

### ⚠️ CONDITIONALLY REJECTED — 5 corrections required before implementation

**v3 is architecturally the strongest plan** (no shims, tests, upgrade-only cache, infallible listSouls) but has critical issues that must be fixed:

### Required Fixes

| #   | Required Fix                                                                                                                                               | Severity | Where in v3                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------- |
| 1   | **Revert `getSoul` to pure cache lookup** — `Effect<SM, SLE, never>`, fail on miss with clear error. Auto-load is a violation of the explicit requirement. | **HIGH** | §2 getSoul spec, §4 error handling    |
| 2   | **Fix `message` → `msg`** — ALL error constructions. `SoulLoadError({ msg: ..., soulName: ... })` not `{ message: ... }`. Same for other error types.      | **HIGH** | Every code example in all 13 sections |
| 3   | **Revert class name to `SoulSpecLoader`** — The rename provides zero value. Undo it.                                                                       | MEDIUM   | §1, §5, §6, §11, §13                  |
| 4   | **Remove `listSoulNames()` or mark as transitional** — 5th method is scope creep. Fold into `loadAllSouls(0)` or document its temporary status.            | LOW      | §2 public API table                   |
| 5   | **Remove `formatSoulOffers` dead code** — No longer called after old methods removed                                                                       | LOW      | §5 code structure                     |

### Recommendation After Fixes

Once these 5 corrections are applied, v3 becomes:

✅ **Exactly 4 public APIs** (getSoul, loadAllSouls, listSouls, loadSoul)
✅ **getSoul as pure cache lookup** (no I/O, faithful to requirement)
✅ **No backward-compat shims** (breaking refactor, user-approved)
✅ **Adversarial tests** (8 tests for robustness)
✅ **Upgrade-only cache policy** (safety)
✅ **`msg` not `message`** (matches actual error types)
✅ **No class rename** (preserves `SoulSpecLoader`)
✅ **Effect-TS patterns** (Service, catchTags, Ref, Effect.log\*)
