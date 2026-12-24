Both files are written and verified. Here's a summary of what was delivered:

---

## Deliverable Summary

### File 1: `06-context-builder.md` (307 lines)

**Ground-truth analysis** cross-referencing all 5 Phase 1 documents against the actual source code.

**Key corrections to Phase 1:**

1. **Double-wrap bug is real but partial** — the oracle correctly identified that `catchAll` catches BOTH `SoulLoadError` (from catchTags) **AND** `PlatformError` (from 7 direct `fs.*` calls). Removing `catchAll` would leak errors. Fixed via `instanceof SoulLoadError` passthrough.
2. **`e.message` on line 310 is SAFE** — `SoulLoadError.message` is a required `string` field. The scout's crash-risk claim is a false positive.
3. **`fromCause` NOT available** in Effect v3.21.2 — the researcher's preferred DRY helper doesn't exist. Custom `soulLoadError()` helper recommended instead.
4. **2 catchAllDefect patterns, not 1** — fail-with-error (2 sites) vs return-null (2 sites) need different factory overloads.

**Includes:** Full error-type enumeration, PlatformError leak map (7 sites with exact lines), dependency context, pattern preservation guide, and correction table.

### File 2: `07-handoff-plan.md` (494 lines)

**Complete implementation-ready handoff** for the Phase 3 worker.

**6 steps** with exact before/after code, line numbers, risk levels, and validation:

1. `instanceof SoulLoadError` passthrough in `loadSoul` catchAll (P0)
2. Same in `loadAllSouls` catchAll (P0)
3. `soulLoadError()` helper + 6 call site replacements (P2)
4. `handleDefect()` factory with overloads + 4 block replacements (P1)
5. Relabel "Unexpected" → "Error" (P3)
6. Remove `expandHomeDir` alias (P4)

**Net line change:** ~−9 lines.

**Includes:** Prerequisites checklist, risk matrix (5 entries), stop/escalation rules (5 conditions), unresolved questions (4), and a complete **meta-prompt** block ready to paste as worker instructions.
