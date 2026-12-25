## Task Complete

**Deliverable:** `docs/TP-009/fc7c5879/02-scout-local.md` written with full analysis.

### Summary of Findings

**5 error-handling sites** identified in `src/loader.ts`:

| Site                                    | Lines   | Pattern                                  | Verdict                                    |
| --------------------------------------- | ------- | ---------------------------------------- | ------------------------------------------ |
| 1. `getSoul` catchAll                   | 347–349 | `catchAll(() => succeed(null))`          | **Violates** — swallows Interrupt+Die      |
| 2. `loadSoul` catchAllCause             | 237–254 | Cause discrimination, no interrupt check | **Violates** — masks cancellation          |
| 3. `loadAllSouls` per-soul double-catch | 285–301 | `catchAll` + `catchAllCause`             | **Violates** — should use `catchAllDefect` |
| 4. `loadAllSouls` outer catchAllCause   | 317–334 | Cause discrimination, no interrupt check | **Violates** — masks cancellation          |
| 5. `fs.exists` catchAll                 | 280–282 | `catchAll(() => succeed(false))`         | **Justified** — per project convention     |

**Consistent issue:** All sites silently convert fiber interruption into `null` or `SoulLoadError` instead of propagating the interrupt signal.

**Test error contracts** (4 error-path tests) all correctly use `Effect.flip` + `_tag` assertion, but none verify interrupt propagation — a **coverage gap**.

**Highest-value fix target:** Site 3 — replace `catchAllCause` with `catchAllDefect` per the replacement patterns card.
