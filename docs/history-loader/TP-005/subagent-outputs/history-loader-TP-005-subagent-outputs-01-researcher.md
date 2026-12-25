# Research: ClawSouls Soul-Spec v0.5 & Effect-TS Public/Private API with Caching

## Summary

ClawSouls soul-spec v0.5 (2026-02-24) standardizes AI agent persona packages with a 3-level progressive disclosure model, embodied/robotics support, and structured metadata via `soul.json`. Effect-TS offers several caching strategies — `Ref<Map>` (simple), `Effect.Cache` (production-grade with TTL/capacity), and Layer memoization (compile-time singleton) — with `Effect.Service` providing the canonical encapsulation pattern for clean public/private API separation through internal-vs-returned method splitting and typed error remapping.

---

## Findings

### 1. Soul-Spec v0.5 Specification

The ClawSouls soul-spec v0.5 is the current standard for AI agent persona packages. A soul package is a directory containing `soul.json` (metadata manifest) and associated `.md` persona files (SOUL.md, IDENTITY.md, AGENTS.md, STYLE.md, HEARTBEAT.md, etc.).

**Key fields in soul.json (v0.5)**:

- `specVersion` — Must be `"0.5"` for embodied agents
- `files.soul` — Required: path to SOUL.md (core personality)
- `files.identity`, `files.agents`, `files.heartbeat`, `files.style`, `files.userTemplate`, `files.avatar` — Optional content file references
- `examples.good` / `examples.bad` — Calibration examples
- `disclosure.summary` — One-line persona hint for Level 1 quick-scan
- `compatibility.frameworks` — `"openclaw"`, `"clawdbot"`, `"zeroclaw"`, `"cursor"`, `"ros2"`, `"isaac"`, `"webots"`, `"gazebo"`
- `environment` — `"virtual"` (default), `"embodied"`, `"hybrid"`
- `interactionMode` — `"text"`, `"voice"`, `"multimodal"`, `"gesture"`
- `hardwareConstraints` — `hasDisplay`, `hasSpeaker`, `hasMicrophone`, `hasCamera`, `mobility`, `manipulator`
- `safety.physical` — `contactPolicy`, `emergencyProtocol`, `operatingZone`, `maxSpeed`
- `safety.laws` — Priority-ordered safety rules (Asimov-inspired)
- `sensors` / `actuators` — Structured hardware capability declarations
- `recommendedSkills` — Object array replacing legacy `skills` string array

[Source](https://github.com/clawsouls/soulspec/blob/main/soul-spec-v0.5.md) · [Source](https://clawsouls.ai/en/spec)

---

### 2. Progressive Disclosure: Spec Levels vs. SoulClaw Tiers

Two related but distinct progressive disclosure patterns exist:

**ClawSouls Spec v0.4/v0.5 — 3-Level Progressive Disclosure** (for `soul.json` consumption):

| Level                    | Purpose                                    | What to Load                                 |
| ------------------------ | ------------------------------------------ | -------------------------------------------- |
| **Level 1 — Quick Scan** | Discovery, filtering, marketplace browsing | `soul.json` only + `disclosure.summary`      |
| **Level 2 — Full Read**  | Agent loads persona for active use         | SOUL.md + IDENTITY.md                        |
| **Level 3 — Deep Dive**  | Extended behavior, calibration, style      | AGENTS.md, STYLE.md, HEARTBEAT.md, examples/ |

**SoulClaw Runtime — 3-Tier Bootstrap Loading** (for session-level prompt injection):

| Tier       | Files                           | When Loaded                                         |
| ---------- | ------------------------------- | --------------------------------------------------- |
| **Tier 1** | SOUL.md, IDENTITY.md, AGENTS.md | Every turn (core identity)                          |
| **Tier 2** | TOOLS.md, USER.md, BOOTSTRAP.md | First turn only (session context)                   |
| **Tier 3** | MEMORY.md, memory/\*.md         | Never injected (available via `memory_search` tool) |

The SoulClaw approach achieved 52-62% token savings on continuations and up to 90% on heartbeat runs. [Source](https://blog.clawsouls.ai/en/posts/soulclaw-tiered-bootstrap/)

**Key insight**: The SoulSpecLoader in `loader.ts` uses a `level` parameter (1-3) that maps to the **ClawSouls spec levels**, not the SoulClaw runtime tiers. Level 1 = soul.json only, Level 2 = +soul+identity content, Level 3 = +agents+style+heartbeat+user_template+examples. This is the correct mapping for persona loading.

---

### 3. Effect-TS Service Pattern for Clean Public/Private API

The `SoulSpecLoader` in `loader.ts` demonstrates the canonical Effect-TS pattern for encapsulating a service with public/private API separation:

```typescript
export class SoulSpecLoader extends Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", {
  effect: Effect.gen(function* () {
    // Dependencies
    const fs = yield* FileSystem;

    // ── Private (closure-scoped) methods ──
    const internalMethod = () => {
      /* ... */
    };

    // ── Public API ──
    const publicMethod = () => {
      return internalMethod().pipe(
        Effect.catchTags({/* remap internal errors */}),
        Effect.catchAllCause(/* catch defects */),
      );
    };

    return { publicMethod } as const;
  }),
}) {}
```

**Best practices observed and validated**:

- **Inner vs. outer split**: Private methods (`loadInternal`, `getAllSoulsInternal`, etc.) are closure-scoped and use internal error types. Public methods wrap them with error remapping to a single consumer-facing error type (`SoulLoadError`).
- **`return { ... } as const`**: Prevents widening of method types.
- **`Effect.catchTags`**: Handles known error tags specifically before `catchAllCause` catches defects.
- **`Cause.isDieType` check**: Distinguishes defects from expected failures for appropriate logging.

[Source](https://effect.website/docs/requirements-management/services/) · [Source](https://mintlify.com/Effect-TS/effect/guides/best-practices/project-structure)

---

### 4. Caching Strategies in Effect-TS

Three primary caching approaches, in order of sophistication:

| Approach                            | When to Use                                | Benefits                                    | Trade-offs                                                 |
| ----------------------------------- | ------------------------------------------ | ------------------------------------------- | ---------------------------------------------------------- |
| **`Ref<Map<K, V>>`** (current impl) | Simple, in-memory, no TTL needed           | Zero dependencies, synchronous lookup       | Manual invalidation, no TTL, not concurrent-safe for dedup |
| **`Effect.Cache`**                  | Production caching with TTL/capacity       | Concurrent-safe, TTL, LRU eviction, metrics | Requires Effect runtime, slightly more complex setup       |
| **Layer memoization**               | Singleton service instances (compile-time) | Built-in sharing, zero-effort singleton     | Cannot selectively invalidate; layer lifecycle tied to app |

**The current implementation** (`Ref.make<Map<string, SoulManifest>>`) is appropriate for the soul loader's use case:

- Simple string-keyed cache (key = `"${soulPath}:${level}"`)
- No TTL needed (souls are static files)
- Low concurrency contention

**If upgrading to `Effect.Cache`**:

```typescript
import { Cache, Duration, Effect } from "effect";

const cache =
  yield *
  Cache.make({
    capacity: 100,
    timeToLive: Duration.minutes(30),
    lookup: (key: string) => loadManifestFromDisk(key),
  });
// cache.get(key) — concurrent-safe, deduplicates in-flight lookups
```

[Source](https://effect.website/docs/caching/cache/) · [Source](https://effect.website/docs/state-management/ref/) · [Source](https://effect.website/docs/requirements-management/layer-memoization/)

---

### 5. Error Handling Architecture (Tagged Errors Pattern)

The codebase uses `Data.TaggedError` which is the canonical Effect-TS pattern for typed errors:

```typescript
export class SoulLoadError extends Data.TaggedError("SoulLoadError")<{
  readonly message: string;
  readonly soulName?: string;
  readonly offers?: { matches: string[]; all: string[] };
  readonly cause?: unknown;
}> {}
```

**Pattern**: Internal errors (`SoulNotFoundError`, `ManifestParseError`, `FileSystemError`, `NoSoulsFoundError`) are caught in the public API layer and remapped to a single consumer-facing `SoulLoadError`. This means consumers only need one `Effect.catchTag("SoulLoadError", ...)` to handle all loading scenarios.

The error remapping in `loader.ts` follows the "error boundary" pattern — the public `load()` method uses:

1. `Effect.catchTags` — Map known internal errors to `SoulLoadError` with enriched messages
2. `Effect.catchAllCause` — Catch defects/unexpected errors as a last resort

[Source](https://effect.website/docs/error-management/expected-errors/) · [Source](https://mintlify.com/Effect-TS/effect/guides/best-practices/error-handling)

---

### 6. Progressive Disclosure Level Mapping in loader.ts

The `level` parameter in `load()` maps directly to ClawSouls spec levels:

```typescript
// Level 1: soul.json metadata only
// Level 2: + soul_content + identity_content
// Level 3: + agents_content + style_content + heartbeat_content
//            + user_template_content + examples_good/bad_content
// Always: avatar_path (if exists, regardless of level)
```

This matches the spec: Level 2 loads the core identity files (SOUL.md, IDENTITY.md) and Level 3 loads extended behavior files. The avatar is loaded independently since it's a static asset reference, not persona content.

---

### 7. SoulManifest Type vs. soul.json Field Mapping

The `parseManifest` function in `soul-fs.ts` handles the camelCase-to-snake_case conversion between the JSON spec format and the TypeScript type. Key mappings:

| soul.json field       | SoulManifest property  | Notes                                |
| --------------------- | ---------------------- | ------------------------------------ |
| `specVersion`         | `spec_version`         |                                      |
| `displayName`         | `display_name`         |                                      |
| `allowedTools`        | `allowed_tools`        |                                      |
| `recommendedSkills`   | `recommended_skills`   | Also handles legacy `skills`         |
| `hardwareConstraints` | `hardware_constraints` |                                      |
| `interactionMode`     | `interaction_mode`     |                                      |
| `supersededBy`        | `superseded_by`        |                                      |
| `minTokenContext`     | `min_token_context`    | Inside compatibility                 |
| `userTemplate`        | `user_template`        | Inside files                         |
| `contactPolicy`       | `contact_policy`       | Inside safety.physical               |
| `emergencyProtocol`   | `emergency_protocol`   | Inside safety.physical               |
| `operatingZone`       | `operating_zone`       | Inside safety.physical               |
| `maxSpeed`            | `max_speed`            | Inside safety.physical and actuators |

The `sensors` and `actuators` in soul.json are keyed objects (maps), but the TypeScript type stores them as arrays with the `name` field from the key — correct handling for iteration.

[Source](https://github.com/clawsouls/soulspec/blob/main/soul-spec-v0.5.md) · [Source](https://clawsouls.ai/en/spec)

---

## Sources

### Kept

- **Soul Spec v0.5 (GitHub)** — Primary spec document: all fields, progressive disclosure, embodied agents, safety laws. Direct source of truth. [Source](https://github.com/clawsouls/soulspec/blob/main/soul-spec-v0.5.md)
- **ClawSouls Spec Page** — Rendered spec with interactive examples. [Source](https://clawsouls.ai/en/spec)
- **SoulClaw Tiered Bootstrap Blog** — Real-world progressive disclosure implementation with token savings data. [Source](https://blog.clawsouls.ai/en/posts/soulclaw-tiered-bootstrap/)
- **Effect Cache Documentation** — Official Effect-TS Cache module reference. [Source](https://effect.website/docs/caching/cache/)
- **Effect Services Documentation** — Official Effect-TS service and Context.Tag pattern reference. [Source](https://effect.website/docs/requirements-management/services/)
- **Effect Ref Documentation** — Official Effect-TS mutable state reference. [Source](https://effect.website/docs/state-management/ref/)
- **Effect Layer Memoization** — Layer sharing/singleton behavior documentation. [Source](https://effect.website/docs/requirements-management/layer-memoization/)
- **Effect Project Structure Guide** — Best practices for organizing Effect codebases. [Source](https://mintlify.com/Effect-TS/effect/guides/best-practices/project-structure)

### Dropped

- **Soul-spec-v0.4.md** — Superseded by v0.5; all relevant fields are covered by the v0.5 spec which includes v0.4 additions.
- **docs/intro.md** — Introductory material only; no spec details beyond what's in the main spec.
- **docs/getting-started/quick-start.md** — Installation/usage guide, not spec reference.
- **docs/api/cli.md** — CLI tool reference, not relevant to spec structure or Effect-TS patterns.
- **docs/platform/publishing.md** — Publishing workflow, not relevant to spec structure or progressive disclosure API design.

---

## Gaps

1. **SoulClaw runtime tier implementation details** — The SoulClaw blog describes the tiered bootstrap concept at a high level but doesn't provide the actual source code (implemented in TypeScript). The specific `SOULCLAW_TIERED_BOOTSTRAP` env var and tier classification logic are mentioned but not shown in full.
2. **Effect.Cache real-world adoption** — The Cache module documentation covers API but doesn't benchmark against `Ref<Map>` for filesystem caching workloads. The current `Ref<Map>` approach may be optimal for this use case, but no benchmark data was found to confirm.
3. **Spec v0.5 `sensors`/`actuators` map-to-array convention** — The spec shows sensors/actuators as keyed objects, but the TypeScript types convert them to arrays. No formal guidance on whether runtime parsers should prefer one format or the other.

### Suggested Next Steps

- Review ClawSouls soulclaw GitHub source (TypeScript) for the actual tiered-bootstrap implementation to validate tier assignment logic against `loader.ts`.
- Benchmark `Effect.Cache` vs `Ref<Map>` for the soul loading workload if profiling shows cache contention.
- Cross-reference soul.json samples from the ClawSouls registry for edge cases in `sensors`/`actuators` field parsing.
