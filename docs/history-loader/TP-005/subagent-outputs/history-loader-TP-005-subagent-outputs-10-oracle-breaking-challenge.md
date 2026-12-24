Here's the complete synthesis of Round 3.

---

## TP-005 v3: Breaking Refactor — Synthesis

The v2 plan was built around backward-compat shims. With the "no shims" mandate, the v3 plan transforms substantially.

### What Changed from v2 → v3

| Decision               | v2                         | v3                         | Why                               |
| ---------------------- | -------------------------- | -------------------------- | --------------------------------- |
| **Shims**              | 4 backward-compat wrappers | **Removed entirely**       | Breaking refactor mandate         |
| **Class name**         | `SoulSpecLoader`           | **`SoulLoader`**           | Breaking change = rename is free  |
| **`getSoul` behavior** | Pure cache, fail on miss   | **Auto-loads on miss**     | Eliminates 2-step dance           |
| **`listSouls` error**  | `SoulLoadError` channel    | **`never` (infallible)**   | Phantom error = anti-pattern      |
| **Cache policy**       | Always overwrite           | **Upgrade only**           | Prevents silent cache downgrade   |
| **Per-soul failures**  | `logDebug` (invisible)     | **`logWarning` (visible)** | Debug flag shouldn't be required  |
| **New method**         | —                          | **`listSoulNames()`**      | Lightweight disk scan replacement |
| **`EnumeratedSoul`**   | Exported                   | **Removed**                | No method returns it              |

### Final API Surface (v3)

| Method                    | Signature                                         | Notes                                |
| ------------------------- | ------------------------------------------------- | ------------------------------------ |
| `loadSoul(name, level=3)` | `Effect<SoulManifest, SoulLoadError, FS\|Path>`   | Always from disk, upgrade-only cache |
| `loadAllSouls(level=1)`   | `Effect<SoulManifest[], SoulLoadError, FS\|Path>` | Best-effort crawl                    |
| `getSoul(name, level=2)`  | `Effect<SoulManifest, SoulLoadError, FS\|Path>`   | Cache-first, auto-loads on miss      |
| `listSouls(level=1)`      | `Effect<SoulManifest[], never, never>`            | Infallible cache dump                |
| `listSoulNames()`         | `Effect<string[], SoulLoadError, FS\|Path>`       | Lightweight disk scan                |

**Removed:** `load`, `getAllSouls`, `enumerateSouls`, `findMatchingSouls`, `EnumeratedSoul`

### Adversarial Tests (documented in plan)

Three critical tests that protect against the most likely regressions:

1. **getSoul auto-loads on cache miss** — no 2-step dance required
2. **Cache never downgrades** — `loadSoul("dev",1)` after `loadSoul("dev",3)` doesn't break `getSoul("dev",3)`
3. **listSouls is infallible** — never needs `catchTag("SoulLoadError")`

### File Inventory

```
docs/TP-005/
├── TP-005-handoff-plan.md       ← v1 (backward-compat shims)
├── TP-005-v2-handoff-plan.md    ← v2 (shims + oracle fixes)
├── TP-005-v3-handoff-plan.md    ← v3 ✦ LATEST ✦ (breaking, no shims)
├── oracle-challenge.md
└── subagent-outputs/            ← 10 reports across 3 rounds
```

The v3 plan at **`docs/TP-005/TP-005-v3-handoff-plan.md`** is the implementation-ready document. Consumer migration reference is at the bottom.
