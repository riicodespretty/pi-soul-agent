The handoff plan has been written to `docs/TP-008/04-handoff-plan.md`.

Here's what happened:

**Chain executed:** Oracle Challenge → Context-Builder → Handoff Plan

**Oracle findings incorporated (verified against actual source):**

| Oracle Finding                         | Verdict                                                              | Action in Plan                 |
| -------------------------------------- | -------------------------------------------------------------------- | ------------------------------ |
| TP-007 NOT applied                     | ❌ **Incorrect** — actually IS applied (no catchAll wrappers remain) | Noted, no action               |
| `Layer.fresh` unverified               | ✅ Valid                                                             | Phase 0.3 verification test    |
| Phase order wrong                      | ✅ Valid                                                             | Swapped: Mock FS → Isolation   |
| `path.includes` too permissive         | ✅ Valid                                                             | Set-based exact path matching  |
| `NoSoulsFoundError` via public API     | ✅ Valid                                                             | Test via SoulLoadError message |
| Error field names (`message` vs `msg`) | ✅ Confirmed `message`                                               | Already correct in mock data   |
| Vite+ config compatibility             | ✅ Valid                                                             | Phase 0.1 verification step    |

**Handoff plan structure (4 phases):**

- **Phase 0:** Pre-flight verification (`Layer.fresh`, `FileSystem.layerNoop`, Vite+ config)
- **Phase 1:** Foundation — vitest config + `tests/helpers.ts` + `vi.stubEnv` conversion
- **Phase 2:** Mock FS — replace `NodeFileSystemLayer` with `createMockFsLayer()` across all 7 tests
- **Phase 3:** Isolation — `Layer.fresh` (already applied alongside mock FS in Phase 2)
- **Phase 4:** Error coverage — 4 new tests (ManifestParseError, NoSoulsFoundError, FileSystemError, filterByLevel level 2)

**Zero production code changes.** All test files.
