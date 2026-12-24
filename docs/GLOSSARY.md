# pi-soul-agent — Context

A Pi coding-agent extension that activates SoulSpec personas and injects them into the
agent's system prompt. An Effect-TS learning port of `@vtstech/pi-soul`.

## Language

**Soul**:
An AI-agent persona defined in SoulSpec format — a directory of `soul.json` plus companion
Markdown files.
_Avoid_: persona, character, profile

**SoulSpec**:
The on-disk format (v0.5) a Soul conforms to: the `soul.json` manifest schema plus its
companion Markdown files.
_Avoid_: spec, format

**Manifest**:
The parsed, schema-validated contents of `soul.json` together with runtime-loaded Content
fields (the `SoulManifest` type). `src/types.ts` is the source of truth.
_Avoid_: config, spec

**Manifest data**:
The subset of a Manifest that comes from `soul.json` on disk (the schema fields). Contrast
with Content field.

**Content field**:
A Manifest property whose value is read at runtime from a companion `.md` file
(`soulContent`, `identityContent`, `heartbeatContent`, …) — never present in `soul.json`.
_Avoid_: body, markdown content

**Level** (progressive disclosure, 1–3):
How much of a Soul is loaded. 1 = metadata only; 2 = core persona (soul + identity);
3 = full behavior (agents, style, heartbeat, user template, examples).
_Avoid_: tier, depth, stage

**Active Soul**:
The currently-activated Soul, persisted to `~/.pi/agent/.active-soul.json` as
`{ soul, level, updatedAt, heartbeatMode }`.
_Avoid_: current soul, selected soul

**Search paths**:
The four ordered directories scanned for Souls; first match wins —
`~/.pi/agent/souls`, `~/.openclaw/souls/clawsouls`, `.pi/souls`, `./souls`.

**Loader** (SoulSpecLoader):
The Effect service that discovers, parses, filters, and caches Souls.

**Upgrade-only cache**:
The Loader's per-Soul cache that raises a Soul's cached Level but never lowers it.

**Heartbeat**:
A hidden, periodic system reminder built from a Soul's `HEARTBEAT.md`, re-injected on
`turn_end`. Level-3 only.
_Avoid_: ping, tick

**Heartbeat mode**:
`off` | `lite` (every 6 turns) | `full` (the mala ramp) | a custom positive integer N
(every N turns). Governs the AUTOMATIC cadence only, measured from the Activation anchor; the
Manual heartbeat command ignores it. Stored on the Active Soul; defaults to `lite`.
_Avoid_: frequency

**Manual heartbeat**:
A user-triggered grounding: the `soul-heartbeat` command injects the active Soul’s heartbeat
content on demand, using the same hidden grounding payload as the automatic scheduler and
independent of it. Ignores Heartbeat mode (fires even when `off`); gated only by active + Level 3 +
heartbeat content present.

**Mala** / **beads**:
The cadence spacing `full`-mode Heartbeats: reminders at 6, 18, 36, 108 turns after
activation, then every 108 thereafter (108 = 6 × 3 × 2 × 3, the full klesha count). The
`[6, 3, 2, 3]` factors are cumulative _positions_ (prefix products), not repeating gaps.

**Activation anchor**:
The moment a Soul becomes active — the zero point from which its Heartbeat schedule is
measured. Re-anchors (the schedule restarts) whenever the Active Soul changes.

**Environment**:
A Soul's deployment context: `virtual` | `embodied` | `hybrid`. Non-virtual values unlock
the embodied vocabulary in the built system prompt.

**Embodied vocabulary** (Interaction mode, Sensors, Actuators, Hardware constraints,
Contact policy):
Soul fields describing a physical agent. Emitted into the system prompt only when
Environment is non-virtual.
