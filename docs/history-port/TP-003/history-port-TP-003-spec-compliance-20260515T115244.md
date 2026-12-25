# TP-003: SoulSpec v0.5 Compliance & Gap Audit — Context Handoff

## Goal

Validate the Effect TS SoulSpec Pi extension implementation against the **SoulSpec v0.5 spec** (source: https://github.com/clawsouls/soulspec/blob/main/soul-spec-v0.5.md). Produce a comprehensive gap audit and a fixed/corrected implementation across types, loader, system-prompt, persistence, and the extension wiring layer.

---

## Files Under Audit

| File                      | Lines | Purpose                                                                               |
| ------------------------- | ----- | ------------------------------------------------------------------------------------- |
| `src/types.ts`            | 1-178 | SoulManifest, sub-interfaces, error types, enum constructs                            |
| `src/loader.ts`           | 1-236 | SoulSpecLoader Effect service (load, getAllSouls, findMatchingSouls, resolveSoulPath) |
| `src/system-prompt.ts`    | 1-98  | Pure function `buildSystemPrompt(manifest, level, includeIdentity)`                   |
| `src/persistence.ts`      | 1-89  | ActiveSoulPersistence Effect service (save, load, clear)                              |
| `src/tools.ts`            | 1-283 | Tool registration: load_soul, list_souls, soul_info                                   |
| `src/commands.ts`         | 1-251 | Command registration: /souls, /soul                                                   |
| `src/events.ts`           | 1-136 | Event handlers: session_start, resources_discover, before_agent_start                 |
| `src/logger.ts`           | 1-22  | LoggerLayer + logDebug helper                                                         |
| `src/services/soul-fs.ts` | 1-55  | Shared FS utilities: expandHome, readJsonFile, readTextFile                           |
| `.pi/extensions/soul.ts`  | 1-53  | Extension wiring, layer composition, ManagedRuntime setup                             |

---

## SoulSpec v0.5 — Official Field Inventory

Source: raw content retrieved from `https://raw.githubusercontent.com/clawsouls/soulspec/main/soul-spec-v0.5.md`

### Required Fields (10 total)

| #   | JSON Field    | TS Type           | Map in types.ts  | Map in reference parseManifest                    |
| --- | ------------- | ----------------- | ---------------- | ------------------------------------------------- |
| 1   | `specVersion` | string            | `spec_version`   | `data.specVersion \|\| "0.5"`                     |
| 2   | `name`        | string            | `name`           | `data.name \|\| "unknown"`                        |
| 3   | `displayName` | string            | `display_name`   | `data.displayName \|\| "Unknown"`                 |
| 4   | `version`     | semver            | `version`        | `data.version \|\| "1.0.0"`                       |
| 5   | `description` | string (max 160)  | `description`    | `data.description \|\| ""`                        |
| 6   | `author`      | object            | `author: Author` | `{ name: data.author?.name \|\| "Unknown", ... }` |
| 7   | `license`     | string (SPDX)     | `license`        | `data.license \|\| "MIT"`                         |
| 8   | `tags`        | string[] (max 10) | `tags`           | `data.tags \|\| []`                               |
| 9   | `category`    | string            | `category`       | `data.category \|\| "general"`                    |
| 10  | `files.soul`  | string            | `files.soul`     | `data.files?.soul \|\| "SOUL.md"`                 |

### Optional Fields (15+)

| #   | JSON Field                      | TS Type               | types.ts field                    | Notes                                         |
| --- | ------------------------------- | --------------------- | --------------------------------- | --------------------------------------------- |
| 11  | `compatibility.openclaw`        | string (semver range) | `compatibility.openclaw`          | ✓                                             |
| 12  | `compatibility.models`          | string[] (glob)       | `compatibility.models`            | ✓                                             |
| 13  | `compatibility.frameworks`      | string[]              | `compatibility.frameworks`        | ✓                                             |
| 14  | `compatibility.minTokenContext` | number                | `compatibility.min_token_context` | Name collision: spec uses `minTokenContext`   |
| 15  | `allowedTools`                  | string[]              | `allowed_tools`                   | Name collision: spec uses `allowedTools`      |
| 16  | `recommendedSkills`             | object[]              | `recommended_skills`              | Name collision + spec accepts legacy `skills` |
| 17  | `files.identity`                | string                | `files.identity`                  | ✓                                             |
| 18  | `files.agents`                  | string                | `files.agents`                    | ✓                                             |
| 19  | `files.heartbeat`               | string                | `files.heartbeat`                 | ✓                                             |
| 20  | `files.style`                   | string                | `files.style`                     | ✓                                             |
| 21  | `files.userTemplate`            | string                | `files.user_template`             | **MISMATCH** - spec camelCase → TS snake_case |
| 22  | `files.avatar`                  | string                | `files.avatar`                    | ✓                                             |
| 23  | `examples.good`                 | string                | `examples.good`                   | ✓                                             |
| 24  | `examples.bad`                  | string                | `examples.bad`                    | ✓                                             |
| 25  | `disclosure.summary`            | string (max 200)      | `disclosure.summary`              | ✓                                             |
| 26  | `deprecated`                    | boolean               | `deprecated`                      | ✓                                             |
| 27  | `supersededBy`                  | string (`owner/name`) | `superseded_by`                   | **MISMATCH**                                  |
| 28  | `repository`                    | string (URL)          | `repository`                      | ✓                                             |

### Embodied Agent Fields (v0.5 new — 8+ sub-fields)

| #   | JSON Field                          | TS Type                                    | types.ts field          | Notes                        |
| --- | ----------------------------------- | ------------------------------------------ | ----------------------- | ---------------------------- |
| 29  | `environment`                       | `"virtual"\|"embodied"\|"hybrid"`          | `environment`           | ✓                            |
| 30  | `interactionMode`                   | `"text"\|"voice"\|"multimodal"\|"gesture"` | `interaction_mode`      | **MISMATCH**                 |
| 31  | `hardwareConstraints`               | object                                     | `hardware_constraints`  | **MISMATCH**                 |
| 32  | `hardwareConstraints.hasDisplay`    | boolean                                    | `has_display`           | ✓                            |
| 33  | `hardwareConstraints.hasSpeaker`    | boolean                                    | `has_speaker`           | ✓                            |
| 34  | `hardwareConstraints.hasMicrophone` | boolean                                    | `has_microphone`        | ✓                            |
| 35  | `hardwareConstraints.hasCamera`     | boolean                                    | `has_camera`            | ✓                            |
| 36  | `hardwareConstraints.mobility`      | `"stationary"\|"mobile"\|"limited"`        | `mobility`              | ✓                            |
| 37  | `hardwareConstraints.manipulator`   | boolean                                    | `manipulator`           | ✓                            |
| 38  | `safety.physical`                   | object                                     | `safety.physical`       | ✓                            |
| 39  | `safety.physical.contactPolicy`     | string (enum)                              | `contact_policy`        | **MISMATCH**                 |
| 40  | `safety.physical.emergencyProtocol` | string                                     | `emergency_protocol`    | **MISMATCH**                 |
| 41  | `safety.physical.operatingZone`     | string                                     | `operating_zone`        | **MISMATCH**                 |
| 42  | `safety.physical.maxSpeed`          | string                                     | `max_speed`             | **MISMATCH**                 |
| 43  | `sensors`                           | object (keyed map)                         | `sensors: Sensor[]`     | **FORMAT CONVERSION** needed |
| 44  | `actuators`                         | object (keyed map)                         | `actuators: Actuator[]` | **FORMAT CONVERSION** needed |

### Total: 44 fields/sub-fields enumerated vs implementations.

---

## Gap Analysis: 5 Validation Areas

### Gap 1: SoulManifest Field Mapping (types.ts vs spec)

**Status: PARTIAL COMPLIANCE — 8 field name mismatches, 1 missing default handling**

All 44 spec fields have corresponding TS fields. However:

**MISMATCHED NAMES** (spec camelCase → TS snake_case):

| Spec field           | TS field              | Impact                                     |
| -------------------- | --------------------- | ------------------------------------------ |
| `specVersion`        | `spec_version`        | soul.json uses camelCase → loader must map |
| `displayName`        | `display_name`        | soul.json uses camelCase → loader must map |
| `interactionMode`    | `interaction_mode`    | soul.json uses camelCase → loader must map |
| `allowedTools`       | `allowed_tools`       | soul.json uses camelCase → loader must map |
| `recommendedSkills`  | `recommended_skills`  | soul.json uses camelCase → loader must map |
| `files.userTemplate` | `files.user_template` | soul.json uses camelCase → loader must map |
| `supersededBy`       | `superseded_by`       | soul.json uses camelCase → loader must map |
| `minTokenContext`    | `min_token_context`   | soul.json uses camelCase → loader must map |

**DEFAULTS NOT HANDLED** (reference parseManifest provides defaults, new loader does not):

| Field          | Reference default | Current behavior              |
| -------------- | ----------------- | ----------------------------- |
| `spec_version` | `"0.5"`           | `undefined` if missing        |
| `name`         | `"unknown"`       | `undefined` if missing        |
| `display_name` | `"Unknown"`       | `undefined` if missing        |
| `version`      | `"1.0.0"`         | `undefined` if missing        |
| `description`  | `""`              | `undefined` if missing        |
| `author.name`  | `"Unknown"`       | `undefined` if author missing |
| `license`      | `"MIT"`           | `undefined` if missing        |
| `category`     | `"general"`       | `undefined` if missing        |
| `files.soul`   | `"SOUL.md"`       | `undefined` if missing        |
| `deprecated`   | `false`           | `undefined` if missing        |

**MAX LENGTH NOT ENFORCED:**

- `description` max 160 chars (spec v0.5) — **not validated** anywhere
- `tags` max 10 — **not validated** anywhere
- `disclosure.summary` max 200 chars (spec v0.5) — **not validated** anywhere

---

### Gap 2: Progressive Disclosure Levels (loader.ts:69-179, system-prompt.ts:15-98)

**Status: CORRECT — Implementation matches spec exactly**

The spec defines 3-level progressive disclosure:

| Level          | Spec                                         | loader.ts                                                                            | system-prompt.ts                                                                   |
| -------------- | -------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| 1 — Quick Scan | soul.json + `disclosure.summary`             | Manifest parsed (level 1: no file loads)                                             | `display_name`, `description`, `disclosure.summary` (lines 23-28)                  |
| 2 — Full Read  | SOUL.md + IDENTITY.md                        | `level >= 2` loads `files.soul` and `files.identity` (lines 100-115)                 | `soul_content` + `identity_content` via "## Persona" + "## Identity" (lines 31-39) |
| 3 — Deep Dive  | AGENTS.md, STYLE.md, HEARTBEAT.md, examples/ | `level >= 3` loads agents, style, heartbeat, user_template, examples (lines 117-164) | Full sections for style, agents, heartbeat, user_template, examples (lines 42-68)  |

**No issues found.** The 3-level mapping is faithful to spec. The `avatar_path` is resolved at level 2 (not strictly per spec but reasonable). Note: loader level 2 also resolves avatar (line 167-173), which is technically a level-3+ concern per spec but harmless.

---

### Gap 3: Embodied Agent Fields in System Prompt

**Status: CORRECT — references match**

`sytem-prompt.ts:70-95`:

- Line 71: Checks `manifest.environment !== Environment.VIRTUAL`
- Line 75: Checks `manifest.interaction_mode !== InteractionMode.TEXT`
- Lines 79-89: Renders `hardware_constraints` capabilities
- Lines 91-94: Renders `safety.physical.contact_policy`

All embodied fields from the spec are consumed. The rendering matches the reference `soul.ts` `buildSystemPrompt` method exactly.

**Note:** `sensors` and `actuators` arrays are defined in types but **never rendered** in the system prompt. The reference also does not render them (they're informational). This matches spec semantics which describes both as "informational" — so this is correct.

---

### Gap 4: Error Types Sufficiency

**Status: ADEQUATE — 3 error types cover the domain**

| Error class          | File:Line        | Used for                        | SoulSpec domain coverage                |
| -------------------- | ---------------- | ------------------------------- | --------------------------------------- |
| `SoulNotFoundError`  | types.ts:163-165 | Soul name resolution failure    | ✓ Soul not found / no match             |
| `ManifestParseError` | types.ts:167-170 | JSON parse failure in soul.json | ✓ Corrupt manifest, invalid JSON        |
| `FileSystemError`    | types.ts:172-175 | I/O errors reading files        | ✓ Permission, missing dir, read failure |
| `SoulLoadError`      | types.ts:178     | Union type of all 3             | ✓ Catch-all for loader operations       |

**Potential gaps:**

- No `SpecVersionError` for incompatible spec_version validation
- No `LicenseValidationError` for blocked SPDX identifiers (spec allows only `Apache-2.0`, `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `CC-BY-4.0`, `CC0-1.0`, `ISC`, `Unlicense`)
- No `TagCountError` for >10 tags
- No `DescriptionLengthError` for >160 char descriptions
- No `SoulScanValidationError` for embodied souls without safety declarations

**Recommendation:** Add `SpecVersionError` at minimum, since spec v0.5 describes `specVersion` validation. Others can be added incrementally.

---

### Gap 5: camelCase→snake_case JSON Mapping (CRITICAL)

**Status: MISSING — This is the #1 compliance gap**

The reference `src/.source/soul.ts` has a `parseManifest(data, soulDir)` method (lines ~510-650) that maps every camelCase JSON field from `soul.json` to snake_case TS fields:

**Reference `parseManifest` mappings (excerpt):**

```
data.specVersion            → spec_version
data.displayName            → display_name
data.author?.name           → author.name
data.author?.github         → author.github
data.compatibility?.openclaw → compatibility.openclaw
data.compatibility?.minTokenContext → compatibility.min_token_context
data.allowedTools           → allowed_tools
data.recommendedSkills / data.skills → recommended_skills
data.files?.userTemplate    → files.user_template
data.files?.avatar          → files.avatar
data.deprecated             → deprecated
data.supersededBy           → superseded_by
data.repository             → repository
data.environment            → environment
data.interactionMode        → interaction_mode
data.hardwareConstraints    → hardware_constraints
data.safety?.physical?.contactPolicy → safety.physical.contact_policy
data.safety?.physical?.emergencyProtocol → safety.physical.emergency_protocol
data.safety?.physical?.operatingZone → safety.physical.operating_zone
data.safety?.physical?.maxSpeed → safety.physical.max_speed
data.sensors (keyed map)   → sensors[] (array with `name` field)
data.actuators (keyed map) → actuators[] (array with `name` field)
```

**Current new loader.ts behavior:**

`loader.ts:84`:

```ts
const manifest = yield * readJsonFile<SoulManifest>(fs, manifestPath);
```

`readJsonFile<T>` (soul-fs.ts:23-43):

```ts
return fs.readFileString(soulPath).pipe(
  Effect.flatMap((content: string) =>
    Effect.try({
      try: () => JSON.parse(content) as T, // <-- DIRECT CAST, NO FIELD MAPPING
      catch: (cause) => new ManifestParseError({ path: soulPath, cause }),
    }),
  ),
);
```

**This means:** If `soul.json` uses camelCase (as the spec does), all fields are loaded as-is. Since `SoulManifest` expects snake_case, the manifest will have:

- `spec_version` = `undefined` (spec has `specVersion`)
- `display_name` = `undefined` (spec has `displayName`)
- `files.user_template` = `undefined` (spec has `files.userTemplate`)
- etc.

**Additionally missing from the reference `parseManifest`:**

1. Legacy `skills` → `recommendedSkills` backward compatibility (`data.recommendedSkills || data.skills || []`)
2. Sensor keyed-object to array conversion (`Object.entries(data.sensors || {})` → `[{ name, type, ... }]`)
3. Actuator keyed-object to array conversion (same pattern)
4. String skill entries → object format (`typeof skill === "string"` → `{ name: skill, required: false }`)
5. Enum string mapping (`Mobility[data.hardwareConstraints.mobility] || Mobility.STATIONARY`)

**CRITICAL FINDING:** Without `parseManifest`, the implementation cannot read any real `soul.json` file written to spec. Every field using camelCase will silently be `undefined`. This affects at minimum: `spec_version`, `display_name`, `allowed_tools`, `recommended_skills`, `files.user_template`, `superseded_by`, `interaction_mode`, `min_token_context`, `hardware_constraints`, `safety.physical.contact_policy`, `safety.physical.emergency_protocol`, `safety.physical.operating_zone`, `safety.physical.max_speed`, `sensors`, `actuators`.

---

## Review Outcome Summary: Pre-existing Fixes Applied

The correctness review (`docs/TP-001-002/review-correctness-20260515T113446.md`) found 17 regressions. Based on reading the current files:

**Already fixed (verified):**

| #   | Issue                                       | File                | Current state               |
| --- | ------------------------------------------- | ------------------- | --------------------------- |
| 1   | `before_agent_start` replaces system prompt | events.ts:124-126   | ✅ Appends with `\n\n---\n` |
| 2   | `/souls` uses `console.log()`               | commands.ts:51      | ✅ Uses `ctx.ui.notify()`   |
| 3   | `/soul` uses `console.log()`                | commands.ts:190-193 | ✅ Uses `ctx.ui.notify()`   |
| 4   | `/soul` missing error suggestions           | commands.ts:214-245 | ✅ Has suggestions          |
| 5   | `session_start` uses `console.debug()`      | events.ts:47        | ✅ Uses `ctx.ui.notify()`   |
| 6   | Dynamic import of `buildSystemPrompt`       | events.ts:6         | ✅ Static import            |
| 7   | `resources_discover` prompt paths order     | events.ts:79-84     | ✅ Project-local first      |
| 8   | `soul_info` returns string-only details     | tools.ts:242        | ✅ Returns full manifest    |
| 9   | `resolveSoulPath` no direct path support    | loader.ts:27-37     | ✅ Checks direct paths      |
| 10  | `--level=N` unsupported                     | commands.ts:83      | ✅ Supports it              |
| 11  | No level clamping                           | commands.ts:86      | ✅ Clamps 1-3               |
| 12  | Missing "(showing first 5 of N)" suffix     | tools.ts:74         | ✅ Present                  |

**Still unresolved:**

| #   | Issue                                               | File:Line                                   | Notes                                                         |
| --- | --------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------- |
| A   | **No camelCase→snake_case parseManifest**           | loader.ts:84                                | ❌ CRITICAL — entire soul.json reading fails                  |
| B   | `FileSystem` import from wrong path                 | loader.ts:2, persistence.ts:2, soul-fs.ts:1 | Must use `@effect/platform/FileSystem` not `@effect/platform` |
| C   | `ManagedRuntime<any>` needs 2 type args             | tools.ts:8, commands.ts:8, events.ts:9      | Add `any` second param                                        |
| D   | `try-catch` inside `Effect.gen` (forbidden pattern) | persistence.ts:54-62                        | Refactor to `Effect.try`                                      |
| E   | `restrict-template-expressions` (14+ occ)           | tools.ts, commands.ts, events.ts            | Wrap error with `String()`                                    |
| F   | `as` type casts                                     | Multiple                                    | Use `Effect.try`/`satisfies`                                  |
| G   | Implicit `any` params                               | commands.ts:99-100                          | Add type annotations                                          |
| H   | `findDirectories` dead code                         | soul-fs.ts:21-48                            | Exported but unused                                           |
| I   | Sensors not usable as spec keyed-object             | types.ts:94-102, loader.ts:84               | No keyed→array conversion                                     |
| J   | Actuators not usable as spec keyed-object           | types.ts:104-113, loader.ts:84              | No keyed→array conversion                                     |
| K   | Legacy `skills` format not accepted                 | types.ts:42-46, loader.ts:84                | Spec says tools MUST accept legacy                            |
| L   | No `spec_version` validation                        | loader.ts, types.ts                         | Spec requires valid: "0.3","0.4","0.5"                        |
| M   | No license SPDX validation                          | types.ts, loader.ts                         | Spec lists allowed licenses                                   |
| N   | No description/tags/disclosure length validation    | types.ts                                    | Spec defines max lengths                                      |

---

## PI Extension API Constraints

From `@earendil-works/pi-coding-agent/docs/extensions.md`:

### Extension Entry Point (extensions.md:155-176)

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function (pi: ExtensionAPI) {
  pi.registerTool({ name, label, description, parameters, async execute(...) });
  pi.registerCommand("name", { description, handler: async (args, ctx) => {} });
  pi.on("event_name", async (event, ctx) => { ... });
}
```

### Tool Registration (extensions.md:77-90)

```ts
pi.registerTool({
  name: "...",
  label: "...",
  description: "...",
  parameters: Type.Object({ ... }),
  async execute(toolCallId, params, signal, onUpdate, ctx) {
    return { content: [{ type: "text", text }], details: {} };
  },
});
```

### Event: `resources_discover` (extensions.md:339-354)

```ts
pi.on("resources_discover", async (event, _ctx) => {
  return { skillPaths: [], promptPaths: [], themePaths: [] };
});
```

### Event: `session_start` (extensions.md:360-369)

```ts
pi.on("session_start", async (event, ctx) => {
  // event.reason - "startup" | "reload" | "new" | "resume" | "fork"
});
```

### Event: `before_agent_start` (extensions.md:466-497)

```ts
pi.on("before_agent_start", async (event, ctx) => {
  // event.prompt, event.systemPrompt, event.images
  // event.systemPromptOptions - structured system prompt data
  return {
    message?: { customType, content, display, details },
    systemPrompt?: string,  // CHAINED: receives event.systemPrompt from prev handler
  };
});
```

### Extension wiring pattern (.pi/extensions/soul.ts:15-53)

```ts
const AppLayer = Layer.mergeAll(
  Layer.provideMerge(SoulSpecLoader.Default, NodeFileSystem.layer),
  Layer.provideMerge(ActiveSoulPersistence.Default, NodeFileSystem.layer),
  LoggerLayer,
);
const runtime = ManagedRuntime.make(AppLayer);
export default function (pi: ExtensionAPI) {
  registerLoadSoulTool(pi, runtime);
  registerListSoulsTool(pi, runtime);
  registerSoulInfoTool(pi, runtime);
  registerSoulsCommand(pi, runtime);
  registerSoulCommand(pi, runtime);
  registerSessionStartHandler(pi, runtime);
  registerResourcesDiscoverHandler(pi, runtime);
  registerBeforeAgentStartHandler(pi, runtime);
}
```

---

## Effect TS Constraints & Patterns

### Critical Rules (from `.agents/skills/effect-ts/references/critical-rules.md`)

1. **No `try-catch` in `Effect.gen`** — Use `Effect.try`, `Effect.catchAll`, `Effect.catchTag`, or `Effect.result`
2. **No `as` type assertions** — Use proper generics; assertions only for poorly-typed external libs with documented reason
3. **Use `ret yield*`** when yielding errors/interrupts for clarity
4. **`Option<T>` internally, `T | null` at boundaries**

### Services Pattern (from `services-layers.md`)

```ts
// Effect.Service with auto-generated Tag
class MyService extends Effect.Service<MyService>()("app/MyService", {
  effect: Effect.gen(function* () {
    const fs = yield* FileSystem; // Requires FileSystem Tag
    return { method1, method2 } as const;
  }),
  dependencies: [],
}) {}

// Layer composition
const layer = Layer.provideMerge(MyService.Default, NodeFileSystem.layer);
const runtime = ManagedRuntime.make(layer);
```

### FileSystem import — critical fix needed

```ts
// WRONG (namespace, not iterable):
import { FileSystem } from "@effect/platform";

// RIGHT (Tag, yield* works):
import { FileSystem } from "@effect/platform/FileSystem";
```

### ManagedRuntime

```ts
// WRONG (needs 2 type params):
type AppRuntime = ManagedRuntime.ManagedRuntime<any>;

// RIGHT:
type AppRuntime = ManagedRuntime.ManagedRuntime<any, any>;
```

---

## Key Source Files: Line Reference

### types.ts

| Lines   | Content                                                                            |
| ------- | ---------------------------------------------------------------------------------- |
| 1-32    | Enum const objects: Environment, InteractionMode, ContactPolicy, Mobility          |
| 36-40   | Author interface                                                                   |
| 42-46   | RecommendedSkill interface                                                         |
| 48-53   | Compatibility interface                                                            |
| 55-63   | SoulFiles interface                                                                |
| 65-68   | SoulExamples interface                                                             |
| 70-72   | Disclosure interface                                                               |
| 74-81   | HardwareConstraints interface                                                      |
| 83-92   | PhysicalSafety + Safety interfaces                                                 |
| 94-102  | Sensor interface                                                                   |
| 104-113 | Actuator interface                                                                 |
| 116-152 | SoulManifest interface — THE MAIN TYPE                                             |
| 154-159 | ActiveSoul persistence type                                                        |
| 163-178 | Error types: SoulNotFoundError, ManifestParseError, FileSystemError, SoulLoadError |

### loader.ts

| Lines   | Content                                                       |
| ------- | ------------------------------------------------------------- |
| 8-13    | SOUL_SEARCH_PATHS                                             |
| 15-235  | SoulSpecLoader Effect.Service                                 |
| 24-61   | resolveSoulPath — direct path, search paths, partial matching |
| 69-180  | load method — progressive disclosure levels 1-3               |
| 185-216 | getAllSouls — deduplicated soul discovery                     |
| 221-226 | findMatchingSouls — regex filtering                           |

### system-prompt.ts

| Lines | Content                                                    |
| ----- | ---------------------------------------------------------- |
| 15-98 | buildSystemPrompt function                                 |
| 23-28 | Level 1: display_name, description, disclosure.summary     |
| 31-39 | Level 2: soul_content, identity_content                    |
| 42-68 | Level 3: style, agents, heartbeat, user_template, examples |
| 70-95 | Embodied agent constraints (environment, hardware, safety) |

### persistence.ts

| Lines | Content                              |
| ----- | ------------------------------------ |
| 8     | ACTIVE_SOUL_PATH                     |
| 10-88 | ActiveSoulPersistence Effect.Service |
| 20-41 | save method                          |
| 47-67 | load method                          |
| 72-83 | clear method                         |

### events.ts

| Lines  | Content                                                          |
| ------ | ---------------------------------------------------------------- |
| 20-68  | session_start handler — preloads active soul, notifies user      |
| 74-92  | resources_discover handler — promptPaths (project-local first)   |
| 98-136 | before_agent_start handler — appends soul prompt via `\n\n---\n` |

### .pi/extensions/soul.ts

| Lines | Content                                                   |
| ----- | --------------------------------------------------------- |
| 19-23 | AppLayer composition (Layer.mergeAll with provideMerge)   |
| 28    | ManagedRuntime.make(AppLayer)                             |
| 35-52 | Extension entry: register 3 tools, 2 commands, 3 handlers |

---

## Dependencies

| Package                         | Version | Purpose                              |
| ------------------------------- | ------- | ------------------------------------ |
| effect                          | ^3.21.2 | Effect TS effect system              |
| @effect/platform                | ^0.84.0 | FileSystem, Path, Stream             |
| @effect/platform-node           | ^0.0.57 | NodeFileSystem.layer                 |
| @earendil-works/pi-coding-agent | latest  | ExtensionAPI, ExtensionContext types |
| typebox                         | latest  | Tool parameter schemas               |

---

## Risks for TP-003

1. **#1 CRITICAL:** Soul.json reading silently fails for spec-compliant files (no camelCase→snake_case mapping). Fix requires adding a `parseManifest`-equivalent function, either in loader.ts or soul-fs.ts.

2. **Type errors block compilation:** The FileSystem import path issue (TS2488) causes 50+ cascade errors. Fix is 3 import changes but must be verified with `vp check`/`tsc --noEmit`.

3. **Sensor/Actuator format mismatch:** Spec uses keyed objects (`"lidar": { "type": "2D" }`), types use array of objects with `name` field. Need conversion layer.

4. **Spec version not validated:** `spec_version` must be one of `"0.3"`, `"0.4"`, `"0.5"`. No validation exists.

5. **License not validated against allowlist.** Spec defines specific allowed SPDX identifiers.

6. **Description/tag/disclosure length limits not enforced** (160/10/200).
