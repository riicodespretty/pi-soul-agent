# Oracle Challenge: TP-008 Test Frailty Audit

**Date:** 2026-05-15
**Reviewer:** Oracle subagent (d5578c1a)
**Scope:** Adversarial challenge of all TP-008 findings in 00-synthesis.md, 01-researcher-external-patterns.md, 02-scout-codebase-inventory.md, 03-researcher-tradeoffs.md
**Source cross-reference:** `src/errors.ts`, `src/loader.ts`, `src/services/soul-fs.ts`, `tests/services/*.test.ts`, `package.json`, `vite.config.ts`, `node_modules/`

---

## 1. Gaps — What the Research Missed

### Gap 1.1: `SoulManifest` type shape not verified against mock data

**Source:** `03-researcher-tradeoffs.md` lines 260-279 define `MOCK_SOUL_MANIFEST` with fields like `deprecated`, `environment`. But the actual `SoulManifest` type in `src/types.ts` may use different field names.

**Risk:** HIGH. If the mock manifest uses wrong field names, `parseManifest` in `soul-fs.ts:53-82` will silently produce incorrect manifests. Tests would pass but test the wrong thing.

### Gap 1.2: `resolveSoulPath` search path order — mock is too simplistic

**Source:** `03-researcher-tradeoffs.md` lines 118-132 mock uses `path.includes("bodhisattva-coder")`.

**Cross-reference:** `src/loader.ts:69-103` — `resolveSoulPath` tries:

1. Direct path existence
2. `{name}/soul.json` file check
3. Each of 4 `SOUL_SEARCH_PATHS`
4. Fuzzy regex match against `getAllSoulsInternal()`
5. Final `SoulNotFoundError`

The simplistic `includes` returns `true` for ANY path containing the substring. This ignores the search path iteration and fuzzy-matching logic entirely. Avatar file checks (line 243-248) also incorrectly match.

**Risk:** MEDIUM. Works for basic cases but may give false positives for edge cases.

### Gap 1.3: No exploration of `Layer.mock` + `_tag` workaround for SoulSpecLoader

**Source:** `01-researcher-external-patterns.md` section 2 discusses `Layer.mock` but notes Issue #5833 (`_tag` incompatibility with `Effect.Service`). No workaround is proposed.

**Risk:** MEDIUM. If `layerNoop` misses a FS method call (e.g., after a refactor), tests fail with opaque `FileSystemError` instead of clear `UnimplementedError`.

---

## 2. Contradictions — Cross-Document Conflicts

### Contradiction 2.1: New files count

**Source:**

- `00-synthesis.md` line 142: **2 new files** (`tests/vitest.setup.ts`, `tests/helpers.ts`)
- `03-researcher-tradeoffs.md` line 380: **2 new files** (`tests/helpers.ts`, potential `vitest.config.ts`)

**Analysis:** The synthesis says setup file, the tradeoffs say config file. These are DIFFERENT files.

**Resolution needed:** Decide: `vitest.config.ts` (config), `tests/vitest.setup.ts` (setup), or both? Also determine whether `vp test` picks up either.

### Contradiction 2.2: `it.layer` recommendation consistency

**Source:**

- `01-researcher-external-patterns.md` line 58: Recommends against `it.layer` for now
- `03-researcher-tradeoffs.md` line 64: Same recommendation

**Verdict:** ✅ Agreement — both recommend `Effect.provide` per test with `Layer.fresh`. No action needed.

---

## 3. Blind Spots — Implicit Assumptions

### Blind Spot 3.1: `Layer.fresh` + `Effect.Service` interaction is UNVERIFIED (CRITICAL)

**Source:** `01-researcher-external-patterns.md` lines 76-77 flag this as a gap: _"this should be verified with a small test."_

**Cross-reference:** `src/loader.ts:59-386` defines `SoulSpecLoader` as:

```
class SoulSpecLoader extends Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", {
  effect: Effect.gen(function* () {
    const cache = yield* Ref.make<Map<...>>(new Map());
    ...
  }),
}) {}
```

This is documented behavior but has NEVER been tested in this codebase.

**Recommendation:** Add a Phase 0 verification test before migration:

```typescript
it.effect("Layer.fresh provides empty cache", () =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const list = yield* loader.listSouls(1);
    expect(list.length).toBe(0);
  }).pipe(
    Effect.provide(Layer.fresh(SoulSpecLoader.Default)),
    Effect.provide(NodeFileSystemLayer),
    Effect.provide(NodePathLayer),
  ),
);
```

### Blind Spot 3.2: Phase order — Isolation before Mock FS is risky (CRITICAL)

**Source:** `00-synthesis.md` lines 121-139 orders: Foundation → Isolation (Layer.fresh) → Mock FS.

**Analysis:** With `Layer.fresh` but real FS, test failures are ambiguous: "is Layer.fresh broken or does the machine lack souls?"

**Recommendation:** Swap Phase 2 and Phase 3. Mock FS first (eliminate FS dependency), THEN Layer.fresh (eliminate cache sharing). Revised: Foundation → Mock FS → Isolation → Error Coverage.

### Blind Spot 3.3: `vi.stubEnv` availability in Vite+ vitest fork untested

**Source:** `package.json` overrides `vitest` to `@voidzero-dev/vite-plus-test@latest`.

**Risk:** LOW — vitest API compatibility should be preserved. But untested.

---

## 4. Missed Edge Cases

### Edge Case 4.1: `NoSoulsFoundError` test would FAIL on public API

**Source:** `03-researcher-tradeoffs.md` lines 313, 324 list `NoSoulsFoundError` as testable.

**Cross-reference:** `src/loader.ts:309-312` — `NoSoulsFoundError` is caught internally and remapped to `SoulLoadError`. The external API surface never exposes `NoSoulsFoundError`.

**Recommendation:** Test `NoSoulsFoundError` via internal code paths, not through `loadAllSouls`.

### Edge Case 4.2: Avatar path mock incorrectly returns `true`

**Source:** `src/loader.ts:238-248` checks `fs.exists(avatarFullPath)`.

**Cross-reference:** With `path.includes("bodhisattva-coder")` mock, `fs.exists("bodhisattva-coder/avatar.png")` returns `true` even though no avatar exists in fixtures.

**Mitigation:** Explicit path matching with known file paths.

---

## 5. Scope Risks

### Risk 5.1: Vite+ `defineConfig` may NOT forward `test` property (CRITICAL)

**Source:** `vite.config.ts` uses `defineConfig` from `vite-plus`, which has Vite+-specific options (`staged`, `fmt`, `lint`). No `test` section exists.

**Cross-reference:** `package.json` overrides `vitest` to `@voidzero-dev/vite-plus-test@latest`.

**Untested:** Whether `test: {}` in `vite.config.ts` is respected by `vp test`, or whether a separate `vitest.config.ts` is picked up.

**Recommendation:** Phase 0 must test: add `test: { bail: 1 }` to `vite.config.ts` and verify it affects `vp test` behavior.

### Risk 5.2: TP-007 catchAll removal NOT yet applied (CRITICAL)

**Source:** `00-synthesis.md` line 5 says "Following TP-007 (which removed the catchAll anti-pattern)". But `tests/services/loader.test.ts` still contains all 9 catchAll instances.

**Verification:** Lines 15, 21, 37, 40, 43, 73, 155, 158 all still use `Effect.catchAll(() => Effect.succeed(null))`.

**Recommendation:** TP-007 MUST be completed before TP-008 Phase 1. Or absorb TP-007 scope into TP-008 as Phase 0.

### Risk 5.3: Mock FS may be too permissive — masks production bugs

**Source:** The `path.includes()` mock matches ANY path containing the substring.

**Mitigation:** Use exact path matching (e.g., `Set<string>`) instead of `includes`.

---

## 6. Source-Level Verification

| API                                               | Expected              | Verified          | Status |
| ------------------------------------------------- | --------------------- | ----------------- | ------ |
| `Layer.fresh` in effect 3.21.2                    | Effect.Layer          | Layer.ts:500      | ✅     |
| `FileSystem.layerNoop` in @effect/platform 0.96.1 | FileSystem.Layer      | FileSystem.ts:484 | ✅     |
| `FileSystem.makeNoop` in @effect/platform 0.96.1  | FileSystem.Instance   | FileSystem.ts:476 | ✅     |
| Error field name in `SoulLoadError`               | `message` (not `msg`) | errors.ts:36      | ✅     |
| Error field name in `SoulNotFoundError`           | `message`             | errors.ts:9       | ✅     |
| `_tag` for `SoulLoadError`                        | `"SoulLoadError"`     | errors.ts:35      | ✅     |
| `vi.stubEnv` in Vite+ vitest fork                 | TBD — untested        | —                 | ❓     |

---

## 7. Dependency Versions

| Package                 | package.json                              | Installed     |
| ----------------------- | ----------------------------------------- | ------------- |
| `effect`                | `^3.21.2`                                 | 3.21.2        |
| `@effect/platform`      | `^0.96.0`                                 | 0.96.1        |
| `@effect/platform-node` | `^0.96.0`                                 | (not checked) |
| `@effect/vitest`        | `^0.29.0`                                 | 0.29.0        |
| `vitest` (override)     | `npm:@voidzero-dev/vite-plus-test@latest` | Vite+ fork    |

All recommended APIs confirmed present in installed versions.

---

## 8. Ordering — Swap Phase 2 and Phase 3

**Current order:** Foundation → Isolation (Layer.fresh) → Mock FS → Error Coverage
**Problem:** Phase 2 introduces Layer.fresh while tests still depend on real FS. Two failure modes indistinguishable.
**Recommended:** Foundation → **Mock FS** → **Isolation (Layer.fresh)** → Error Coverage

---

## 9. Production Code Impact

**Verdict: No production code changes needed. ✅**

All recommendations are test-side layer composition changes. However, the mock FS's `includes` path matching could mask production bugs by being too permissive. Use explicit path matching.

---

## 10. Summary: Critical vs Informational

### Critical (must fix before execution)

| #   | Issue                                       | Recommendation                                   |
| --- | ------------------------------------------- | ------------------------------------------------ |
| C1  | TP-007 NOT applied yet                      | Apply TP-007 first or absorb into TP-008 Phase 0 |
| C2  | `Layer.fresh` + `Effect.Service` unverified | Add Phase 0 verification test                    |
| C3  | Mock manifest field names unverified        | Verify against actual `SoulManifest` type        |
| C4  | Phase order: swap Isolation and Mock FS     | Foundation → Mock FS → Isolation → Coverage      |
| C5  | Vite+ config compatibility untested         | Verify `vp test` picks up vitest config          |
| C6  | Mock uses `includes` not exact paths        | Use `Set<string>` or explicit path matching      |

### High Priority

| #   | Issue                                           | Recommendation                              |
| --- | ----------------------------------------------- | ------------------------------------------- |
| H1  | `NoSoulsFoundError` test would fail             | Test via internal code path, not public API |
| H2  | `resolveSoulPath` search paths not fully mocked | Cover all 4 search paths                    |
| H3  | Avatar path false positive                      | Explicit path exclusion                     |
| H4  | `vi.stubEnv` in Vite+ fork untested             | Quick verification test                     |

### Agreement (no action needed)

- ✅ `Layer.fresh` API exists (confirmed in source)
- ✅ `FileSystem.layerNoop` API exists (confirmed in source)
- ✅ All error types use `message` field (confirmed in errors.ts)
- ✅ `expandHome` env mutation fix is `vi.stubEnv` (correct approach)
- ✅ No production code changes needed (verified by scope analysis)

---

**Bottom line:** The TP-008 research is directionally correct. 6 critical pre-flight checks needed before execution, but no architecture changes required.
