# pi-soul-agent — Context

An extension for the OMP coding agent. It activates SoulSpec personas, adds them to the system prompt of the agent, and reminds the agent of them. It began as an Effect port of `@vtstech/pi-soul`.

## Souls

**Soul**: An AI-agent persona defined in SoulSpec format — a directory of `soul.json` plus companion Markdown files. _Avoid_: persona, character, profile

**SoulSpec**: The on-disk format of a Soul: the schema of the `soul.json` manifest plus the companion Markdown files. The code reads versions 0.5, 0.5.3 and the draft of 0.6. _Avoid_: spec, format

**Manifest**: The parsed, schema-validated contents of `soul.json` together with runtime-loaded Content fields (the `SoulManifest` type). `src/types.ts` is the source of truth. _Avoid_: config, spec

**Manifest data**: The subset of a Manifest that comes from `soul.json` on disk (the schema fields). Contrast with Content field.

**Content field**: A Manifest property whose value is read at runtime from a companion `.md` file (`soulContent`, `rulesContent`, `heartbeatContent`, …) — never present in `soul.json`. _Avoid_: body, markdown content

**Standard file**: A companion file that is read under its usual name when the manifest does not name it: `SOUL.md`, `IDENTITY.md`, `RULES.md`, `AGENTS.md`, `STYLE.md` or `HEARTBEAT.md`.

**Pack**: A Soul with `type: "pack"` in its manifest, new in the draft of SoulSpec 0.6. It can also bring skills, tools and memory. The code loads it like any other Soul and ignores these parts.

**Level** (progressive disclosure, 1–3): How much of a Soul is loaded. 1 = name and summary only; 2 = core persona (soul + identity + rules); 3 = full behavior (agents, style, heartbeat, user template, examples). _Avoid_: tier, depth, stage

**Search folder**: One of the eight ordered directories that are scanned for Souls; the first match wins. Five are home folders: `~/.omp/agent/souls`, `~/.pi/agent/souls`, `~/.clawsouls/souls`, `~/.openclaw/souls/clawsouls` and `~/.openclaw/souls`. Three are project folders, and belong to the working folder: `.omp/souls`, `.pi/souls` and `./souls`. The list is `SOUL_SEARCH_PATHS` in `src/loader.ts`. _Avoid_: search path

**Soul key**: The folder name of a Soul inside its Search folder: `<name>`, or `<owner>/<name>` one level deeper. `/soul` accepts it, and the Default soul stores it. The name in the manifest can differ. `/soul` tries it second. _Avoid_: soul name, id

**Origin**: The absolute path where a Soul was found: its Search folder and its Soul key. Links in it are not followed. The Default soul stores it and loads only from there, and only when the Search folder is one of the current session. _Avoid_: source, location

**Loader** (SoulSpecLoader): The Effect service that finds Souls in the Search folders, checks their Manifests and reads their files. It has no cache.

## Sessions

**Default soul**: The Soul saved in `~/.pi/agent/.active-soul.json` as `{ soul, origin, level, updatedAt, heartbeatMode }`. A new session starts with it, and reads it only from its Origin. An older file has no `origin`, and its Soul loads only from the home folders. `/soul` in any session replaces it. The code has older names for it: `ActiveSoul` and `ActiveSoulPersistence`. _Avoid_: global soul

**Session soul** (also Active Soul): The Soul that one session uses. It starts as the Default soul and changes only through `/soul` in that session. _Avoid_: current soul, selected soul

**Conversation**: What the model reads of a session. A Compaction between two Runs, `/clear`, and a new or resumed session replace it. A fork in the same window goes on with it. A fork in a new pane or window is a new session.

**Run**: Everything that the agent does for one prompt: the calls to the model and the tools between them.

**Turn**: One answer of the model, with the tools that it calls. A Run has one Turn or more.

**Compaction**: OMP replaces the older messages of a long session with a summary. The Heartbeat count restarts then.

**Head block**: The prompt text of the Session soul as the last block of the system prompt. The first prompt pins it: it stays the same until the Conversation is replaced. _Avoid_: soul prompt, injected prompt

**Soul notice**: A hidden message that tells the model that its Soul changed or was cleared. It has the type `soulspec` or `soulspec-clear`. _Avoid_: soul reminder

## Heartbeats

**Heartbeat**: A hidden reminder that holds a Soul's `HEARTBEAT.md`. Level 3 only. It comes on a schedule, or by hand as a Manual heartbeat. _Avoid_: ping, tick

**Beat**: One scheduled Heartbeat. It waits for the end of a tool step or for the next prompt, because it must not start a call to the model.

**Heartbeat mode**: `off` | `lite` (every 6 turns) | `full` (the mala ramp) | a custom positive integer N (every N turns). Governs the AUTOMATIC cadence only, measured from the Activation anchor; the Manual heartbeat command ignores it. Stored with the Default soul; `/soul <name>` sets it to `lite`. _Avoid_: frequency

**Manual heartbeat**: A user-triggered grounding: the `soul-heartbeat` command injects the Session soul's heartbeat content on demand, using the same hidden grounding payload as the automatic scheduler and independent of it. Ignores Heartbeat mode (fires even when `off`); gated only by active + Level 3 + heartbeat content present.

**Mala** / **beads**: The cadence spacing `full`-mode Heartbeats: reminders at 6, 18, 36, 108 turns after the Activation anchor, then every 108 thereafter (108 = 6 × 3 × 2 × 3, the full klesha count). The `[6, 3, 2, 3]` factors are cumulative _positions_ (prefix products), not repeating gaps.

**Activation anchor**: Turn 0 of the Heartbeat schedule. It is the first Turn after `/soul` changed the Soul or the Heartbeat mode, after `/clear`, or in a new or resumed session. A Compaction is an anchor too: it is turn 0 itself, and the next Turn counts 1.

## Agents with a body

**Environment**: Where a Soul acts: `virtual` (the default), `embodied`, `hybrid`, `indoor`, `outdoor`, `mixed` or `any`. All values but `virtual` add the Embodied vocabulary and the Safety laws to the system prompt.

**Embodied vocabulary** (Interaction mode, Sensors, Actuators, Hardware constraints, Physical safety): Soul fields that describe an agent with a body. The system prompt states each of them only when the manifest does and the Environment is not `virtual`.

**Safety law**: A rule in `safety.laws` of the manifest, with a priority, an enforcement (`hard` or `soft`) and a scope. The lowest priority number comes first. `/soul-info` shows the laws of every Soul, and the system prompt has them only when the Environment is not `virtual`.
