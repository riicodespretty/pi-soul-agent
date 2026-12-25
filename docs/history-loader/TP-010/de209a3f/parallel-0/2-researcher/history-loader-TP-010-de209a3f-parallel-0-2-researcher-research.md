Research complete. Here's a summary of what was delivered:

## Deliverables

### `docs/TP-010/de209a3f/03-researcher-tradeoffs.md` — Full Tradeoff Analysis

Four redundancy patterns analyzed with 3 options each, evaluated across correctness risk, readability, lines saved, and future maintenance cost.

### Critical Finding: Latent Double-Wrap Bug in `loadSoul`

The most important discovery — `loadSoul`'s error pipeline has a **double-wrap bug**:

```
Inner Error → catchTags (maps to SoulLoadError)
            → catchAll (catches SoulLoadError from catchTags, wraps AGAIN)
```

Every known error passes through `catchTags` (producing `SoulLoadError`), then immediately through `catchAll` (producing _another_ `SoulLoadError` with the first as `.cause`). The outer message becomes `"Error loading soul: Soul ... not found"` instead of the cleaner `"Soul ... not found"`.

### Priority Recommendations

| #      | Fix                                                              | Risk | Verdict                           |
| ------ | ---------------------------------------------------------------- | ---- | --------------------------------- |
| **P0** | #1B — `instanceof SoulLoadError` passthrough guard in `catchAll` | Low  | Directly fixes double-wrap        |
| **P1** | #3B — Extract `handleDefect` factory                             | Low  | Saves ~12 lines, 5 sites→1        |
| **P2** | #4A — Extract `soulLoadError` helper                             | Low  | Saves ~7 lines of boilerplate     |
| **P3** | #2B+C — Standardize log helpers                                  | Low  | Best for structured observability |

### Memory Card Saved

`loader-catchtags-catchall-double-wrap-bug` — the double-wrap finding persisted for future sessions.
