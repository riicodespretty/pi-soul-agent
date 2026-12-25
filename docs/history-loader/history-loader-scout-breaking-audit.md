V3 plan is written at **`docs/TP-005/TP-005-v3-handoff-plan.md`**.

The key differences from v2:

| Aspect                       | v2 (backward compat)                | v3 (breaking)                     |
| ---------------------------- | ----------------------------------- | --------------------------------- |
| **Shims**                    | 4 backward-compat shims (~80 lines) | Zero shims                        |
| **`EnumeratedSoul` export**  | Kept                                | Removed                           |
| **Error `.offers` field**    | Kept on `SoulLoadError`             | Removed (no consumer accesses it) |
| **`getSoulOffers` internal** | Kept                                | Removed (unused)                  |
| **Consumer changes**         | None needed                         | ~10 call sites across 3 files     |
| **Tests**                    | "Do NOT add"                        | Adversarial tests required        |
| **`console.*` migration**    | Only new code                       | Entire file migrated              |
| **File size**                | ~370 lines                          | ~280 lines                        |

The v3 file contains:

- Full API surface with exact Effect signatures
- Cache design with `cachedLevel` metadata and `Path.basename` key derivation
- Error handling flow: internal errors → `catchTags` → `SoulLoadError`
- Zero-silent-swallowing enforcement (all anti-patterns from old code removed)
- **Adversarial test suite** with 8 test cases covering: round-trip load/get, cache miss, level filtering, concurrent loads, error contract
- **Exact migration diffs** for all 3 consumer files (commands.ts: 4 changes, tools.ts: 3 changes, events.ts: 2 changes)
- `tsc --noEmit --strict` + `vitest run` as validation
