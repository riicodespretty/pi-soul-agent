# SoulSpec v0.5 Compliance & Data Correctness Review

**Generated:** 2026-05-15
**Reviewer:** Bodhisattva Coder (review subagent)
**Scope:** SoulSpec Pi Extension Effect TS implementation
**Compilation:** `tsc --noEmit --strict` passes (exit 0)

---

## OVERVIEW

| Severity        | Count          |
| --------------- | -------------- |
| 🚫 BLOCKER      | 3              |
| 🔴 MUST FIX     | 3              |
| 🟡 SHOULD FIX   | 2              |
| 🟢 NICE TO HAVE | 3              |
| ✅ CORRECT      | Multiple areas |

---

## 🚫 BLOCKER #1: Missing `parseManifest` — no camelCase→snake_case mapping

**Root cause of 3 BLOCKER and 1 MUST FIX.** The new `loader.ts` reads `soul.json` via a direct JSON cast instead of a field-mapping `parseManifest` as the reference does.

### Evidence

**`loader.ts:84`** — no parseManifest call:

```ts
const manifest = yield * readJsonFile<SoulManifest>(fs, manifestPath);
```

**`soul-fs.ts:27-33`** — `readJsonFile` does a raw `JSON.parse` + cast:

```ts
return fs.readFileString(soulPath).pipe(
  Effect.flatMap((content: string) =>
    Effect.try({
      try: () => JSON.parse(content) as T, // <-- DIRECT CAST
      catch: (cause) => new ManifestParseError({ path: soulPath, cause }),
    }),
  ),
);
```

### Reference vs current

The reference `src/.source/soul.ts:342-483` (`parseManifest`) maps every camelCase JSON field to its snake_case TS counterpart. **These 15+ mappings are entirely missing from the new loader:**

| camelCase JSON field (spec)                 | snake_case TS field                  | Reference map (line)      |
| ------------------------------------------- | ------------------------------------ | ------------------------- |
| `specVersion`                               | `spec_version`                       | `.source/soul.ts:458`     |
| `displayName`                               | `display_name`                       | `.source/soul.ts:460`     |
| `allowedTools`                              | `allowed_tools`                      | `.source/soul.ts:468`     |
| `recommendedSkills` / `skills` (legacy)     | `recommended_skills`                 | `.source/soul.ts:361-373` |
| `files.userTemplate`                        | `files.user_template`                | `.source/soul.ts:383`     |
| `supersededBy`                              | `superseded_by`                      | `.source/soul.ts:474`     |
| `interactionMode`                           | `interaction_mode`                   | `.source/soul.ts:477`     |
| `compatibility.minTokenContext`             | `compatibility.min_token_context`    | `.source/soul.ts:357`     |
| `hardwareConstraints.*`                     | `hardware_constraints.*`             | `.source/soul.ts:402-411` |
| `safety.physical.contactPolicy`             | `safety.physical.contact_policy`     | `.source/soul.ts:419`     |
| `safety.physical.emergencyProtocol`         | `safety.physical.emergency_protocol` | `.source/soul.ts:420`     |
| `safety.physical.operatingZone`             | `safety.physical.operating_zone`     | `.source/soul.ts:421`     |
| `safety.physical.maxSpeed`                  | `safety.physical.max_speed`          | `.source/soul.ts:422`     |
| `sensors` (keyed object `{"lidar": {...}}`) | `Sensor[]` (array with `name`)       | `.source/soul.ts:429-440` |
| `actuators` (keyed object)                  | `Actuator[]` (array with `name`)     | `.source/soul.ts:443-455` |
| `hardwareConstraints.mobility` (string)     | `mobility: Mobility` (enum)          | `.source/soul.ts:408`     |
| `environment` (string)                      | `environment: Environment` (enum)    | `.source/soul.ts:476`     |

### Impact

Any spec-compliant `soul.json` using camelCase field names will have **all of the above fields silently set to `undefined`**. The manifest will appear to load without error but will be unusable — names, descriptions, display names, licenses, versions, and all embodied agent fields will be missing.

### Fix required

Add a `parseManifest` equivalent — either as a separate function in `loader.ts` or as a new exported function in `soul-fs.ts`. It must:

1. Map every camelCase JSON field to its snake_case TS counterpart
2. Apply defaults for optional fields (see BLOCKER #2)
3. Handle legacy `skills: string[]` format (see BLOCKER #3)
4. Convert keyed sensor/actuator objects to arrays (see MUST FIX #4)
5. Map string enum values to TS enum members
6. Return `SoulManifest`-typed result

---

## 🚫 BLOCKER #2: Missing default values for all optional fields

**Same root cause** as BLOCKER #1 — without `parseManifest`, **no defaults are applied**.

### Reference defaults (`.source/soul.ts:457-473`)

| TS field       | Reference default | Current if missing | Impact                                                  |
| -------------- | ----------------- | ------------------ | ------------------------------------------------------- |
| `spec_version` | `"0.5"`           | `undefined`        | Version check fails                                     |
| `name`         | `"unknown"`       | `undefined`        | Soul name missing                                       |
| `display_name` | `"Unknown"`       | `undefined`        | Empty header in output                                  |
| `version`      | `"1.0.0"`         | `undefined`        | Version display broken                                  |
| `description`  | `""`              | `undefined`        | Renders "undefined" in prompt                           |
| `author.name`  | `"Unknown"`       | `undefined`        | Author display broken                                   |
| `license`      | `"MIT"`           | `undefined`        | License display broken                                  |
| `category`     | `"general"`       | `undefined`        | Category display broken                                 |
| `files.soul`   | `"SOUL.md"`       | `undefined`        | SOUL.md path is empty string → loader skips read        |
| `deprecated`   | `false`           | `undefined`        | Boolean check on undefined is truthy-falsey but fragile |

**Evidence**: `loader.ts:84` casts directly; no defaults are applied before or after.

### Impact

Every field listed above will be `undefined` if absent from `soul.json`, causing runtime display issues in the `system-prompt.ts` builder, `tools.ts` info formatter, and `commands.ts` soul listing.

### Fix

These defaults must be part of the `parseManifest` implementation.

---

## 🚫 BLOCKER #3: Legacy `skills: string[]` format not accepted

**Reference** (`.source/soul.ts:361-373`):

```ts
const skillsData = data.recommendedSkills || data.skills || [];
for (const skill of skillsData) {
  if (typeof skill === "string") {
    recommendedSkills.push({ name: skill, required: false });
  } else {
    recommendedSkills.push({
      name: skill.name,
      version: skill.version,
      required: skill.required || false,
    });
  }
}
```

**Current**: `loader.ts:84` — direct cast, no legacy handling.

The spec says tools **MUST** accept the legacy `skills: string[]` format. Without conversion code, a `soul.json` with `"skills": ["skill1", "skill2"]` will result in `recommended_skills` being `undefined` or type-mismatched.

### Impact

Any soul.json using the legacy `skills` format (instead of `recommendedSkills`) will have empty recommended skills. This affects backward compatibility with older soul packages.

### Fix

Include the legacy format handling in the `parseManifest` implementation.

---

## 🔴 MUST FIX #4: Sensor/actuator keyed-object→array conversion missing

**Reference** (`.source/soul.ts:429-455`):

```ts
// Sensors: {"lidar": {"type": "2D", "range": "10m"}} → [{name:"lidar", type:"2D", range:"10m"}]
const sensors: Sensor[] = [];
for (const [name, sensorData] of Object.entries(data.sensors || {})) {
  sensors.push({ name, type: sensorData.type, ... });
}
// Same pattern for actuators
```

**Current**: No conversion — `types.ts:94-113` defines `Sensor` and `Actuator` interfaces as arrays with a `name` field, but `loader.ts:84` does no keyed→array conversion.

**Spec format**: Keyed objects (`{"lidar": {"type": "2D"}}`) — this is the standard JSON representation.
**Types format**: Arrays with `name` field (`[{name:"lidar", type:"2D"}]`).

**Evidence**: `loader.ts:84`, `types.ts:94-113`, `.source/soul.ts:429-455`.

### Impact

If a spec-compliant `soul.json` uses keyed sensors/actuators, the manifests `sensors` and `actuators` arrays will be empty or contain wrong-format data. The `soul_info` tool renders sensors/actuators via `tools.ts:229-238` (hardware constraints section), so this information would be silently missing.

### Fix

Add keyed-object→array conversion for sensors and actuators in `parseManifest`.

---

## 🔴 MUST FIX #5: No `spec_version` validation

**Spec requirement**: `spec_version` must be one of `"0.3"`, `"0.4"`, `"0.5"`.

**Evidence**: No validation anywhere:

- `loader.ts`: No version check in `load()` or `readJsonFile()`
- `types.ts`: No `SpecVersionError` error type defined
- No validation function exists in any source file

### Impact

Souls declaring `"0.2"` or `"invalid"` as spec_version will load without warning. Downstream code may misbehave when consuming fields not present in older spec versions.

### Fix

Add validation after parseManifest (or during parsing) that rejects non-`"0.3"`/`"0.4"`/`"0.5"` spec_version values. Consider adding a `SpecVersionError` type to `types.ts`.

---

## 🔴 MUST FIX #6: No license SPDX allowlist validation

**Spec requirement**: License must be one of: `Apache-2.0`, `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `CC-BY-4.0`, `CC0-1.0`, `ISC`, `Unlicense`.

**Evidence**: No license validation exists anywhere in the codebase.

### Impact

Souls with non-standard or proprietary licenses will load without warning, violating the spec's intent that licensed souls follow the allowlist.

### Fix

Add validation during manifest loading that checks `license` against the allowlist and issues a warning (or error) for unlisted licenses.

---

## 🟡 SHOULD FIX #7: Field length/tag-count constraints not enforced

**Spec defines**:

| Field                | Constraint    | Current       |
| -------------------- | ------------- | ------------- |
| `description`        | max 160 chars | Not validated |
| `tags`               | max 10 items  | Not validated |
| `disclosure.summary` | max 200 chars | Not validated |

**Evidence**: No validation exists in `loader.ts`, `types.ts`, or any other source file.

These are soft limits per spec semantics — loading should succeed but emit warnings. No warning mechanism exists.

### Impact

Oversized descriptions, excessive tags, and lengthy disclosure summaries may cause truncation or formatting issues in downstream consumers (LLM context windows, UI rendering).

### Fix

Add length validation after parsing, with a warning mechanism. This requires deciding whether to expose warnings through a separate channel (since `Effect.Service` methods currently return `SoulManifest` without a warning list).

---

## 🟡 SHOULD FIX #8: `as T` type assertion in `soul-fs.ts`

**File**: `soul-fs.ts:30`

```ts
try: () => JSON.parse(content) as T,
```

### Issue

The `as T` cast bypasses runtime type checking. If the JSON shape doesn't match `SoulManifest`, the error surfaces as `undefined` fields later rather than at parse time. This is the architectural weakness that allows BLOCKER #1 to exist silently.

### Fix

Replace with a discriminatory parse that validates the JSON shape, or at minimum verify that the result is an object with the required top-level fields before returning. Alternatively, combine with `parseManifest` which provides the field mapping and defaulting in one pass.

---

## 🟢 NICE TO HAVE #9: No unit test coverage

**Evidence**: No `.test.ts` or `.spec.ts` files exist in `src/` (verified via `find`).

The `validation-strategy-20260515T115244.md` document defines:

- 7 unit test cases for `buildSystemPrompt`
- 8 unit test cases for `expandHome`
- 4 error class tests
- 25 edge cases (EC1-EC25)
- Integration test patterns using `FileSystem.makeNoop`

None of these are implemented.

### Impact

No regression protection. The pre-existing fixes (verified as 12 resolved issues) are only verifiable by manual inspection. Future changes risk reintroducing regressions.

### Fix

Add test files starting with Priority 1 (`buildSystemPrompt` — pure function, no Effect dependencies) and Priority 2 (`expandHome` — sync boundary function).

---

## 🟢 NICE TO HAVE #10: Enum string mapping skipped

**Reference** (`.source/soul.ts:408,419,476`):

```ts
mobility: Mobility[data.hardwareConstraints.mobility] || Mobility.STATIONARY;
contact_policy: ContactPolicy[data.safety.physical.contactPolicy] || ContactPolicy.NO_CONTACT;
environment: Environment[data.environment] || Environment.VIRTUAL;
interaction_mode: InteractionMode[data.interactionMode] || InteractionMode.TEXT;
```

**Current**: No enum mapping exists. The string values from JSON are stored directly into enum-typed fields. TypeScript treats this as valid because the enum const objects have string literal types `("virtual"|"embodied"|"hybrid")` that happen to match. BUT: if the JSON uses enum member names (e.g., `"EMBODIED"`) instead of values (`"embodied"`), the mapping breaks.

### Impact

Low for well-formed soul.json files that use the string literal values directly. Potentially broken for files using enum member names.

### Fix

Add enum mapping in `parseManifest` using the reference pattern (`EnumType[input] || EnumType.DEFAULT`).

---

## 🟢 NICE TO HAVE #11: No `SpecVersionError` or validation error types

**Current error types** (defined in `types.ts:163-178`):

- `SoulNotFoundError` — soul not found
- `ManifestParseError` — JSON parse failure
- `FileSystemError` — I/O error
- `SoulLoadError` — union of all 3

**Missing** (per spec-compliance doc):

- `SpecVersionError` — invalid spec_version
- `LicenseValidationError` — blocked SPDX identifier
- `TagCountError` — >10 tags
- `DescriptionLengthError` — >160 chars
- `SoulScanValidationError` — embodied soul without safety declarations

### Fix

Add at minimum `SpecVersionError` in `types.ts` and use it in validation. Others are lower priority.

---

## ✅ CORRECT: Areas with no issues

### Embodied agent types (`types.ts:5-32, 74-113, 135-140`)

All v0.5 embodied fields are correctly represented:

- `Environment` enum (lines 5-10): `virtual`, `embodied`, `hybrid`
- `InteractionMode` enum (lines 12-18): `text`, `voice`, `multimodal`, `gesture`
- `ContactPolicy` enum (lines 20-25): `no-contact`, `gentle-contact`, `full-contact`
- `Mobility` enum (lines 27-32): `stationary`, `mobile`, `limited`
- `HardwareConstraints` interface (lines 74-81): all 6 fields present
- `PhysicalSafety` interface (lines 83-88): all 4 fields present
- `Safety` / `Sensor` / `Actuator`: all present and correct
- `SoulManifest` embodied fields (lines 135-140): all 6 fields present

### Progressive disclosure levels (`loader.ts:69-179`, `system-prompt.ts:15-98`)

The 3-level progressive disclosure matches the spec exactly:

- Level 1: `soul.json` only
- Level 2: + `SOUL.md` and `IDENTITY.md`
- Level 3: + agents, style, heartbeat, user_template, examples

Verified: `loader.ts:100-115` (level 2), `loader.ts:117-164` (level 3), `system-prompt.ts:23-28` (level 1), `system-prompt.ts:31-39` (level 2), `system-prompt.ts:42-68` (level 3)

### System prompt embodied rendering (`system-prompt.ts:70-95`)

All non-virtual fields are correctly gated and rendered:

- `environment` check (line 71)
- `interaction_mode` check (line 75)
- `hardware_constraints` capabilities list (lines 79-89)
- `safety.physical.contact_policy` (lines 91-94)

### Error types sufficiency (`types.ts:163-178`)

The 3 error types + 1 union cover the core domain: resolution failure, parse failure, I/O failure. Adequate for current functionality.

### `FileSystem` import path (`soul-fs.ts:1`, `loader.ts:2`, `persistence.ts:2`)

All three files correctly use `@effect/platform/FileSystem` (not the namespace import from `@effect/platform`). ✅ FIXED from earlier regression.

### `ManagedRuntime` type args (`tools.ts:8`, `commands.ts:8`, `events.ts:9`)

All correctly use `ManagedRuntime<any, any>`. ✅ FIXED from earlier regression.

### `session_start` event filtering (`events.ts:23`)

Correctly filters to `"startup"` and `"new"` only. ✅ FIXED from earlier regression.

### `resources_discover` path order (`events.ts:79-84`)

Project-local paths first, then global. ✅ FIXED from earlier regression.

### `before_agent_start` appending behavior (`events.ts:124-126`)

Correctly appends with `\n\n---\n` separator. ✅ FIXED from earlier regression.

### Command/Ui notification usage (`commands.ts:27,51,142,154,156,191,227,236,247`)

All `ctx.ui.notify()` calls — no `console.log()`. ✅ FIXED from earlier regression.

### Error suggestion handling (`commands.ts:214-245`, `tools.ts:60-105`)

Both `/soul` command and `load_soul`/`soul_info` tools provide "Did you mean?" suggestions. ✅ FIXED from earlier regression.

---

## SUMMARY: Fix priorities

| Priority | Issue                                     | Files affected                          | Depends on            |
| -------- | ----------------------------------------- | --------------------------------------- | --------------------- |
| 🚫 P0    | Add `parseManifest`                       | `loader.ts`, `soul-fs.ts` (or new file) | —                     |
| 🚫 P0    | Default values                            | Part of `parseManifest`                 | P0 above              |
| 🚫 P0    | Legacy `skills` format                    | Part of `parseManifest`                 | P0 above              |
| 🔴 P1    | Sensor/actuator keyed→array               | Part of `parseManifest`                 | P0 above              |
| 🔴 P1    | `spec_version` validation                 | `loader.ts` + possibly `types.ts`       | P0 (to get the field) |
| 🔴 P1    | License allowlist validation              | `loader.ts`                             | P0 (to get the field) |
| 🟡 P2    | Length constraints (desc/tags/disclosure) | `loader.ts`                             | P0                    |
| 🟡 P2    | Replace `as T` cast                       | `soul-fs.ts:30`                         | —                     |
| 🟢 P3    | Unit tests                                | New `*.test.ts` files                   | —                     |
| 🟢 P3    | Enum string mapping                       | Part of `parseManifest`                 | P0                    |
| 🟢 P3    | Validation error types                    | `types.ts`                              | P0                    |

---

## Key file:line references

| Finding                                  | File                  | Line(s)               |
| ---------------------------------------- | --------------------- | --------------------- |
| No parseManifest — direct cast           | `loader.ts`           | 84                    |
| No defaults or field mapping             | `soul-fs.ts`          | 27-33                 |
| `as T` type assertion                    | `soul-fs.ts`          | 30                    |
| Ref: `parseManifest` with 15+ maps       | `src/.source/soul.ts` | 342-483               |
| Ref: Legacy skills format handling       | `src/.source/soul.ts` | 361-373               |
| Ref: Sensor keyed→array conversion       | `src/.source/soul.ts` | 429-440               |
| Ref: Actuator keyed→array conversion     | `src/.source/soul.ts` | 443-455               |
| Ref: Default values                      | `src/.source/soul.ts` | 457-473               |
| Ref: Enum string→member mapping          | `src/.source/soul.ts` | 408, 419, 476-477     |
| All embodied agent types present         | `types.ts`            | 5-32, 74-113, 135-140 |
| 3-level progressive disclosure correct   | `loader.ts`           | 69-179                |
| System prompt embodied rendering correct | `system-prompt.ts`    | 70-95                 |
| Error types defined                      | `types.ts`            | 163-178               |
| No test files exist                      | `src/`                | (verified via find)   |
| No spec_version validation               | `loader.ts`           | (entire file)         |
| No license validation                    | `loader.ts`           | (entire file)         |
| No length/tag validation                 | `loader.ts`           | (entire file)         |
