# Oracle Challenge: Phase 1 Research Findings for `src/loader.ts`

Date: 2026-05-16
Context: TP-010 commit de209a3f — cross-referencing Phase 1 research against actual source code

---

## Inherited Decisions (from Phase 1)

From the three research documents and the actual codebase, the inherited context is:

1. **DRY/optimization goal**: Remove or reduce redundancy in error-handling pipelines (`catchAll`, `catchAllDefect`, `SoulLoadError` constructors).
2. **Double-wrap "bug" identified**: Both `loadSoul` (line 252–258) and `loadAllSouls` (line 340–348) have a `catchAll` that re-wraps `SoulLoadError` — per the scout.
3. **`e.message` flagged as unsafe**: Line 306 uses `e.message` instead of `getErrorMessage(e)` — per the scout.
4. **`Data.TaggedError.fromCause()` is the preferred DRY helper**: From the external research.
5. **`handleDefect` factory recommended**: Extract the repeated `catchAllDefect` pattern.
6. **`instanceof SoulLoadError` passthrough recommended** (Option B in tradeoffs): Guard the `catchAll` to avoid double-wrapping.
7. **Platform errors (`BadArgument`, `SystemError`) catchable by tag**: From the external research.

---

## Conflicts: What the Research Got Wrong

### CONFLICT 1 (Critical): `catchTags` is NOT exhaustive — `PlatformError` leaks through

**The scout claims (02-scout-local.md):**

> "Since catchTags covers every error the body can produce, step 3 only ever receives SoulLoadError from step 2. The re-wrap is entirely redundant."

**The tradeoffs doc (03-researcher-tradeoffs.md) partially acknowledges this:**

> "catchAll (catches SoulLoadError + SystemError + BadArgument)"

**The reality** (traced against `src/loader.ts`):

`loadSoul`'s `catchTags` handles four project-internal error types:

- `SoulNotFoundError` ✓
- `NoSoulsFoundError` ✓
- `ManifestParseError` ✓
- `FileSystemError` ✓

**But the gen body also produces `PlatformError` (`BadArgument | SystemError`) from direct `fs.*` calls that are NOT wrapped through `readJsonFile`/`readTextFile`:**

| Call site                        | Location                        | Effect                            | Wrapped?       |
| -------------------------------- | ------------------------------- | --------------------------------- | -------------- |
| `fs.exists(expandedDirect)`      | resolveSoulPath (~line 88)      | `Effect<boolean, PlatformError>`  | ❌ Direct call |
| `fs.exists(directWithJson)`      | resolveSoulPath (~line 92)      | `Effect<boolean, PlatformError>`  | ❌ Direct call |
| `fs.exists(exactPath)` in loop   | resolveSoulPath (~line 97)      | `Effect<boolean, PlatformError>`  | ❌ Direct call |
| `fs.exists(resolvedBase)`        | getAllSoulsInternal (~line 119) | `Effect<boolean, PlatformError>`  | ❌ Direct call |
| `fs.readDirectory(resolvedBase)` | getAllSoulsInternal (~line 121) | `Effect<string[], PlatformError>` | ❌ Direct call |
| `fs.exists(soulJsonPath)`        | getAllSoulsInternal (~line 125) | `Effect<boolean, PlatformError>`  | ❌ Direct call |
| `fs.exists(avatarFullPath)`      | loadSoul gen body (~line 193)   | `Effect<boolean, PlatformError>`  | ❌ Direct call |

**In contrast**, `readJsonFile` and `readTextFile` DO wrap PlatformError into internal `FileSystemError` via `Effect.mapError`. So only the direct `fs.*` calls leak PlatformError.

**The scout's error type analysis is wrong.** After `catchTags`, the remaining error channel is NOT `never` — it is `BadArgument | SystemError | SoulLoadError`. The `catchAll` serves a **legitimate purpose** catching these platform error types.

**Impact on the "double-wrap bug" analysis:**

- ✅ The `SoulLoadError` from `catchTags` IS double-wrapped by `catchAll` (bug)
- ❌ But the `BadArgument | SystemError` from direct `fs.*` calls is NOT double-wrapped — it's correctly caught and wrapped for the first (and only) time by `catchAll`
- ❌ **Removing `catchAll` entirely would leak `PlatformError` to consumers** — breaking the invariant that `loadSoul` only produces `SoulLoadError`

### CONFLICT 2 (Medium): `e.message` on line 306 IS safe — the type context guarantees it

**The scout claims (finding 2a):**

> "Uses `e.message` directly. If `e` is not an `Error` instance (e.g., a string, plain object, or platform error), `e.message` evaluates to `undefined`."

**The reality:**

Line 306 is inside `loadAllSouls`'s per-soul `catchAll`:

```typescript
const result = yield* loadSoul(entry, level).pipe(
  Effect.catchAll((e) =>
    Effect.gen(function* () {
      yield* Effect.logWarning(`[loader] Failed to load soul "${entry}": ${e.message}`);
      return null as SoulManifest | null;
    }),
  ),
```

The return type of `loadSoul` is `Effect<SoulManifest, SoulLoadError>` (from its own `catchAll` + `catchAllDefect` pipe chain). Therefore `e` is inferred as `SoulLoadError`, which has `message: string` defined as a **required field** in `Data.TaggedError`.

`SoulLoadError.message` is always a `string` — never `null`, never `undefined`, never absent. **The scout's concern is a false positive.** The only place where `getErrorMessage(e.cause)` is needed is in catchTags handlers where `e.cause` is typed as `unknown` — which those handlers correctly use.

### CONFLICT 3 (Medium): `loadAllSouls` `catchAll` is also not purely redundant

**The scout claims (finding 1b):**

> "`loadAllSouls` catchAll catches `SoulLoadError` from zero-results check and wraps it in another `SoulLoadError`."

**The reality:**

`loadAllSouls`'s gen body produces:

- `PlatformError` from `fs.exists(resolvedBase)` (~line 296) — NOT wrapped via catchAll on line 301 (that catchAll is on `soulJsonPath.exists` only)
- `PlatformError` from `fs.readDirectory(resolvedBase)` (~line 299)
- `SoulLoadError` from the zero-results check (~lines 333–337)

The outer `catchAll` catches ALL three. The `PlatformError` wrapping is **legitimate and necessary**. The `SoulLoadError` double-wrap IS a bug — but it's only one of two error sources the catchAll handles.

(Note: `fs.exists(soulJsonPath)` on line 301 IS wrapped with `Effect.catchAll(() => Effect.succeed(false))` — so that particular call does not leak PlatformError.)

### CONFLICT 4 (Low-Medium): The "4 catchAllDefect duplicates" claim overcounts

**The scout claims 4 occurrences of the catchAllDefect pattern.**

| #   | Location              | Lines   | Context                               |
| --- | --------------------- | ------- | ------------------------------------- |
| 1   | loadSoul outer        | 259–269 | Fails with SoulLoadError              |
| 2   | loadAllSouls per-soul | 309–322 | Returns null — **different behavior** |
| 3   | loadAllSouls outer    | 349–359 | Fails with SoulLoadError              |
| 4   | getSoul               | 379–393 | Returns null — **different behavior** |

Of these, #1 and #3 are structurally identical (fail with SoulLoadError). #2 and #4 are structurally identical (return null). **There are 2 patterns, not 1.** A `handleDefect` factory would need to handle both behaviors, which the tradeoffs analysis partially acknowledges but doesn't fully explore.

---

## Assumption Changes: What Needs Revision

### Assumption 1: "catchAll only catches SoulLoadError from catchTags"

**Revised to:** `catchAll` catches `BadArgument | SystemError | SoulLoadError`. The `BadArgument | SystemError` portion is legitimate; only the `SoulLoadError` portion is double-wrapped.

### Assumption 2: "e.message on line 306 is unsafe"

**Revised to:** `e.message` is safe because the type context is `SoulLoadError` (required `message: string`). The `getErrorMessage` helper is only needed for `unknown`-typed causes.

### Assumption 3: "Removing catchAll is feasible"

**Revised to:** Removing `catchAll` requires FIRST ensuring PlatformError from all direct `fs.*` calls is handled. Options:

- (A) Add `catchTag("BadArgument", handler)` + `catchTag("SystemError", handler)` to `catchTags` — but `@effect/platform` Error.ts uses `"/effect/platform/Error/BadArgument"` as the schema identifier, and `"BadArgument"` as the `_tag`. Need to verify exact `_tag` value.
- (B) Wrap all `fs.*` calls in `resolveSoulPath` / `getAllSoulsInternal` to convert PlatformError to `FileSystemError` (like `readTextFile` does).
- (C) Keep `catchAll` with an `instanceof SoulLoadError` passthrough (Option B from tradeoffs).

### Assumption 4: "Double-wrap is the only/critical bug"

**Revised to:** The double-wrap is real but only affects the SoulLoadError path (from catchTags). The PlatformError path is single-wrapped and correct. The fix should not eliminate the catchAll's PlatformError coverage.

### Assumption 5: "4 identical catchAllDefect blocks"

**Revised to:** 2 patterns with 2 sites each (fail-with-error vs return-null). The factory abstraction needs to parameterize the return behavior.

---

## Blocking Questions (Must Be Decided Before Worker Proceeds)

### Q1: Which fix strategy for the catchAll double-wrap?

Three viable strategies for `loadSoul`:

| Strategy                                                                                            | Risk   | Effort    | Notes                                                                                                                                   |
| --------------------------------------------------------------------------------------------------- | ------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **1A: `instanceof SoulLoadError` passthrough** (tradeoffs Option B)                                 | Low    | ~3 lines  | Preserves PlatformError catch; most conservative fix                                                                                    |
| **1B: Wrap direct `fs.*` calls → add `BadArgument` + `SystemError` to catchTags → remove catchAll** | Medium | ~15 lines | More thorough; adds platform-type dependency; if a new platform error type emerges, no safety net                                       |
| **1C: Wrap direct `fs.*` calls → remove catchAll**                                                  | Medium | ~15 lines | Better if `readTextFile`/`readJsonFile`-style wrappers exist for all fs ops; the catchAll served as the implicit exhaustiveness handler |

**Decision needed:** Which strategy? (Recommendation: 1A — lowest risk, direct fix, doesn't change architecture.)

### Q2: Should `loadAllSouls` preserve the "fail on zero results" behavior?

The zero-results check at lines 333–337 fails with `SoulLoadError`, which then gets caught by the outer `catchAll` and double-wrapped. Options:

- **Keep as fail:** Then fix the double-wrap (passthrough guard or restructure the zero-results path to be post-catchAll).
- **Change to return `[]`:** Eliminates the issue entirely — zero results becomes a non-error. This would be a breaking change for consumers that currently `catchTag("SoulLoadError", ...)` to handle empty results.

**Decision needed:** Keep fail-on-zero or change to return-empty?

### Q3: Is the `"@effect/platform/Error/BadArgument"` vs `"BadArgument"` `_tag` convention?

From `@effect/platform` Error.ts:

```typescript
class BadArgument extends Schema.TaggedError<BadArgument>("@effect/platform/Error/BadArgument")("BadArgument", {...})
```

The first argument (`"@effect/platform/Error/BadArgument"`) is the schema identifier (used for `Schema.TaggedError`'s internal identification). The second argument (`"BadArgument"`) is the `_tag` value used for `catchTag` dispatch.

**This needs verification** — is the `_tag` `"BadArgument"` or `"@effect/platform/Error/BadArgument"`? The `TypeIdError` helper at line 52 of Error.ts shows:

```typescript
class Base extends Data.Error<{}> {
  readonly _tag = tag;
}
```

Where `tag` is the second parameter. So `BadArgument._tag = "BadArgument"` and `SystemError._tag = "SystemError"`. **This needs runtime verification before writing `catchTag("BadArgument", ...)`.**

### Q4: Should the worker scope include wrapping `fs.*` calls in `resolveSoulPath` / `getAllSoulsInternal`?

If Strategy 1B or 1C is chosen, all `fs.*` calls that can produce `PlatformError` need to be wrapped. This affects:

- `resolveSoulPath`: 3× `fs.exists` calls
- `getAllSoulsInternal`: 2× `fs.exists` + 1× `fs.readDirectory`
- `loadSoul` body: 1× `fs.exists` (avatar check)

Wrapping these would make them consistent with `readTextFile` and `readJsonFile`, which already convert PlatformError → FileSystemError. But this changes the error semantics of `resolveSoulPath` (currently it propagates PlatformError to callers).

**Decision needed:** Include fs-call wrapping in the worker scope?

---

## Additional Issues the Research Missed

### Missed 1: `loadAllSouls` per-soul `catchAll` swallows ALL SoulLoadError, not just "no souls"

The per-soul handler at line 304–308 catches ALL `SoulLoadError` from `loadSoul` and silently returns null. This means:

- "Soul not found" errors → silently skipped (probably intended)
- "File system error" → silently skipped (probably intended)
- Manifest parse errors → silently skipped (probably intended)
- But also: defects that were already caught by `loadSoul`'s `catchAllDefect` → also silently skipped (fine — those are already SoulLoadError at that point)

This is fine for the "best-effort" loading semantics but means individual soul failures are only logged, never surfaced. This may be intentional but the research didn't evaluate whether some failures should be fatal.

### Missed 2: The `catchAllDefect` in `getSoul` at lines 379–393 uses a different pattern

`getSoul`'s `catchAllDefect` returns `null` instead of failing with `SoulLoadError`. This is because `getSoul` is a cache-first accessor that falls back to `loadSoul`. If the fallback path has a defect, it returns null (cache miss behavior). This is a **correct design choice** but differs from `loadSoul`/`loadAllSouls` outer handlers which fail.

The research's "4 duplicates" claim misses this semantic distinction.

### Missed 3: `NoSoulsFoundError` vs the zero-results `SoulLoadError` — duplicated messages

- Line 230: catchTags handler for `NoSoulsFoundError` → `"No souls found in any search path."`
- Line 334: `loadAllSouls` zero-results → `"No souls found in any search path."`

These are the same message, one in `loadSoul` and one in `loadAllSouls`. If a consumer gets the first message (via `loadSoul`), or the second message via `loadAllSouls`, the messages are identical but from different code paths. The scout noted this as a duplicate message but didn't flag the conceptual duplication: `NoSoulsFoundError` is supposed to represent this case in the internal error model, but `loadSoul` maps it to `SoulLoadError` via catchTags, while `loadAllSouls` creates a new `SoulLoadError` directly.

### Missed 4: The `loadSoul` catchAll "Unexpected" label is partially wrong but partially right

The scout finding 2c: The "Unexpected" label on the catchAll (lines 253, 341) misleadingly labels routine errors as unexpected.

**Reality check with the actual error types:**

- When `catchAll` catches `SoulLoadError` (from catchTags): the label "Unexpected" IS misleading — this is a known, handled error type
- When `catchAll` catches `BadArgument` or `SystemError`: the label "Unexpected" is **reasonable** — these are OS-level or argument errors that shouldn't happen at runtime

Since the catchAll handles BOTH sources, the "Unexpected" label is accurate for some errors and misleading for others. A passthrough guard (Option B) would fix this by logging "Unexpected" only for non-SoulLoadError types.

---

## Summary: What Changes for the Worker

| Research Claim                                 | Verdict                                                    | Impact on Worker                                                           |
| ---------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| Double-wrap is purely redundant                | ❌ Partially wrong — PlatformError needs catchAll          | Worker must NOT remove catchAll entirely; must keep PlatformError coverage |
| `e.message` unsafe on line 306                 | ❌ False positive — SoulLoadError.message is always string | Drop this finding; not actionable                                          |
| 4 identical catchAllDefect blocks              | ⚠️ 2 patterns, not 1                                       | Factory must handle both fail and return-null behaviors                    |
| `remove catchAll` is feasible                  | ❌ Not without wrapping fs.\* calls first                  | Worker must handle PlatformError before removing catchAll                  |
| Add `BadArgument` + `SystemError` to catchTags | ⚠️ Technically correct but brittle                         | Creates coupling to platform error enumeration                             |

### Recommended Worker Strategy

1. **P0 — Fix double-wrap**: Add `instanceof SoulLoadError` passthrough guard in `loadSoul` and `loadAllSouls` `catchAll` handlers (Option B from tradeoffs). This is the lowest-risk fix.
2. **P1 — Extract helpers**: `handleDefect` factory (parameterized by return behavior), `soulLoadError` constructor helper.
3. **P2 — Standardize logging**: Extract log helpers, standardize on structured error passing.
4. **P3 — Optional wrapping**: Consider wrapping remaining `fs.*` calls in `resolveSoulPath` to convert `PlatformError` to `FileSystemError` for consistency with `readTextFile`/`readJsonFile`.
5. **Do NOT remove `catchAll`** without first addressing PlatformError leaks.
6. **Do NOT flag `e.message` on line 306** — it's type-safe.
