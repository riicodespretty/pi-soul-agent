<div align="center">

# 🪷 pi-soul-agent

**SoulSpec personas for the [OMP](https://omp.sh) coding agent — built with [Effect](https://effect.website)**

[![OMP plugin](https://img.shields.io/badge/OMP-plugin-blueviolet)](https://omp.sh)
[![Effect](https://img.shields.io/badge/Effect-v4-purple)](https://effect.website)
[![Install](https://img.shields.io/badge/Install-omp%20plugin%20install-blue)](#installation)

</div>

---

pi-soul-agent gives your coding agent a persona, called a **soul**. A soul is a folder with a few text files. They say who the agent is, how it speaks and how it works. The plugin adds these texts to the system prompt. While the agent works, the plugin reminds it of its soul from time to time. Such a reminder is called a **heartbeat**.

Souls use the [SoulSpec](https://github.com/clawsouls/soulspec) format. You can write your own, or install one that somebody shared.

This is also a learning project: see [About this project](#about-this-project).

---

## Installation

You need OMP 19.0.0 or later. `omp --version` shows which one you have.

```bash
omp plugin install git:github.com/riicodespretty/pi-soul-agent
# also works:
# omp plugin install github:riicodespretty/pi-soul-agent
# omp plugin install https://github.com/riicodespretty/pi-soul-agent
```

Then restart OMP.

### Update

Run the same command again and restart OMP. To stay on one version, add its tag:

```bash
omp plugin install git:github.com/riicodespretty/pi-soul-agent#v1.2.1
```

Older versions behave differently, so read the README of the tag that you install.

### Turn off or remove

The first command turns the plugin off, the second turns it on again, and the third removes it:

```bash
omp plugin disable pi-soul-agent
omp plugin enable pi-soul-agent
omp plugin uninstall pi-soul-agent
```

### Load this plugin first

You need this only if you use other extensions too.

OMP calls its extensions one after another, in the order in which it loaded them. Some extensions react to the end of each turn (`turn_end`). When OMP loads such an extension before this plugin, a heartbeat or a changed soul in the middle of a run reaches the model one call late. If the run ends there, OMP calls the model once more, and you pay for that call.

A link in OMP's extension folder puts this plugin before most other installed plugins:

```bash
mkdir -p ~/.omp/agent/extensions
ln -s ~/.omp/plugins/node_modules/pi-soul-agent ~/.omp/agent/extensions/pi-soul-agent
```

- OMP still loads the plugin only once.
- Some extensions still load earlier: single files and real folders with a `package.json` in `~/.omp/agent/extensions`, and all extensions in the `.omp/extensions` folder of a project.
- Another linked folder in `~/.omp/agent/extensions` can load earlier too. OMP reads all links at the same time, so their order can change with each start.
- An extension with a keyboard shortcut, a model provider or a message renderer loads earlier too. OMP needs these for its first screen, so from the second start on it loads them before all others. The link does not change that.
- While the link exists, `omp plugin disable pi-soul-agent` does not stop the plugin. Remove the link too:

```bash
rm ~/.omp/agent/extensions/pi-soul-agent
```

---

## Get a soul

Browse the souls on [clawsouls.ai/souls](https://clawsouls.ai/souls), and install one with the ClawSouls tool:

```bash
bun i -g clawsouls
clawsouls install clawsouls/surgical-coder

# or without installing the tool:
bunx clawsouls install clawsouls/surgical-coder
```

The tool saves souls in `~/.openclaw/souls/`. The plugin looks there and in [other folders](#soul-folders). To make your own soul, see [Write a soul](#write-a-soul).

---

## Use a soul

Type these commands in OMP:

```text
/soul-list                       lists the souls on your machine
/soul surgical-coder --level 3   gives the agent a soul
/soul-info                       shows the soul of this session
/soul --clear                    takes the soul away
```

| Command                    | What it does                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `/soul <name> [--level N]` | Gives this session a soul, and makes it the default for new sessions                              |
| `/soul --clear`            | Takes the soul away from this session, and from new sessions                                      |
| `/soul --heartbeat <mode>` | Sets how often heartbeats come                                                                    |
| `/soul --help`             | Shows how to use `/soul`                                                                          |
| `/soul-list`               | Lists all souls                                                                                   |
| `/soul-info [--full]`      | Shows the soul: name, folder, level, avatar and safety laws. `--full` adds the text for the model |
| `/soul-heartbeat`          | Sends a heartbeat now                                                                             |

After `/soul `, the tab key completes the names of souls. After a dash, it completes `--clear`, `--help` and `--heartbeat`. `-c`, `-h` and `-f` are the short forms of `--clear`, `--help` and `--full`.

### Levels

The level says how much of a soul the model gets. Each level adds text, and text costs tokens.

| Level | What the model gets                                                               |
| ----- | --------------------------------------------------------------------------------- |
| 1     | The name and a one-line summary                                                   |
| 2     | The persona: `SOUL.md`, `IDENTITY.md` and `RULES.md`. This is the default.        |
| 3     | Also `STYLE.md`, `AGENTS.md`, the user template, the examples, and the heartbeats |

### Each session has its own soul

- **This session.** `/soul <name>` changes the soul of the session that you are in. Other open sessions keep theirs.
- **New sessions** start with the default soul: the one that you chose last, in any window. An old session that you resume starts with it too, and so does a fork in a new pane or window.
- **Subagents** are sessions of their own. They start with the default soul, and they get their own heartbeats.
- **Changes on the way.** Before your first prompt, a new soul goes straight into the system prompt. Later, the model gets it as a hidden message: with your next prompt, or when the running tools are done. The system prompt keeps the old soul for now, because your provider has the start of the conversation in a cache. With a changed system prompt, this cache would be useless, and the next call slow and expensive. The new soul moves into the system prompt after `/clear`, or after a compaction between two prompts. In a compaction, OMP replaces the older part of a long session with a summary.
- **Edited files.** The plugin reads a soul when a session starts and when you run `/soul <name>`. So run that command again after you edit a soul, with the same level.

### Heartbeats

In a long session, an agent can lose sight of its soul. So the plugin sends it the text of `HEARTBEAT.md` from time to time. You do not see these messages. They need a soul with a `HEARTBEAT.md`, loaded at level 3.

`/soul --heartbeat <mode>` sets how often they come:

| Mode                   | When a heartbeat comes                               |
| ---------------------- | ---------------------------------------------------- |
| `lite`                 | Every 6 turns. This is the default.                  |
| `full`                 | On turns 6, 18, 36 and 108, and then every 108 turns |
| a number, such as `10` | Every 10 turns. Any whole number from 1 on works.    |
| `off`                  | Never                                                |

A turn is one answer of the model with the tools that it uses. The count begins with the turn after `/soul`, which counts as 0. It begins again:

- when you change the soul or the mode with `/soul`,
- after a compaction,
- after `/clear`, and in a new or resumed session.

`/soul <name>` sets the mode to `lite` again. So choose the soul first and the mode after it.

A heartbeat waits for a moment that costs nothing: the end of a tool step without an error, or your next prompt. It does not interrupt a tool, and it starts no extra call to the model. Other extensions can disturb this: see [Load this plugin first](#load-this-plugin-first).

**The beads behind `full`.** The mode follows a Buddhist [mala](https://en.wikipedia.org/wiki/Japamala), a string of 108 beads: frequent reminders at the beginning, and then a slow and steady pulse.

| Heartbeat | Turn | Gap | Bead     | Meaning                                            |
| --------- | ---- | --- | -------- | -------------------------------------------------- |
| 1         | 6    | 6   | Senses   | Touch, taste, smell, sight, hearing, consciousness |
| 2         | 18   | 12  | Feelings | Pleasant, unpleasant, neutral                      |
| 3         | 36   | 18  | States   | Attached, or detached                              |
| 4         | 108  | 72  | Times    | Past, present, future                              |
| 5         | 216  | 108 | —        | From here on, one heartbeat every 108 turns        |

Each turn number is the one before it times the next factor of 6 × 3 × 2 × 3 = 108. That is the number of mental disturbances ([kleshas](<https://en.wikipedia.org/wiki/Kleshas_(Buddhism)>)) to overcome.

**A heartbeat by hand.** `/soul-heartbeat` sends one now, also when the mode is `off`. It does not move the schedule. If the soul has no heartbeat to send, the command says why. Use it between two prompts, and it goes to the model with the next one. While the agent works, OMP treats it like a message from you: it can move a running command to the background, and it can cost one more call.

---

## Soul folders

The plugin looks in these folders. If two of them have a soul with the same name, the first one counts.

| Order | Folder                         | What it is for                                       |
| ----- | ------------------------------ | ---------------------------------------------------- |
| 1     | `~/.omp/agent/souls/`          | Your own souls                                       |
| 2     | `~/.pi/agent/souls/`           | Your own souls, in the folder of earlier versions    |
| 3     | `~/.clawsouls/souls/`          | A folder of the ClawSouls tool                       |
| 4     | `~/.openclaw/souls/clawsouls/` | Souls by ClawSouls, installed with its tool          |
| 5     | `~/.openclaw/souls/`           | Souls by other authors, installed with the same tool |
| 6     | `.omp/souls/`                  | Souls of the project that you work in                |
| 7     | `.pi/souls/`                   | The same, in the folder of earlier versions          |
| 8     | `./souls/`                     | Souls in the current folder                          |

A soul is a folder with a `soul.json`. Its folder name is its name for `/soul`. A soul can also lie one level deeper, in a folder of its author: its name is then `<author>/<name>`. `/soul` also accepts the `name` from the `soul.json`. Upper and lower case matter.

The plugin skips folders without a `soul.json`, hidden folders, folders with control characters in their name, and `_backup`, where the ClawSouls tool keeps old copies.

### Write a soul

```text
~/.omp/agent/souls/
└── zen-coder/
    ├── soul.json       # required: the manifest
    ├── SOUL.md         # required for levels 2 and 3: the persona
    ├── IDENTITY.md     # optional: the name and the role
    ├── RULES.md        # optional: hard rules
    ├── STYLE.md        # optional: how the agent writes
    ├── AGENTS.md       # optional: how the agent works
    └── HEARTBEAT.md    # optional: the text of the heartbeats
```

The manifest describes the soul:

```json
{
  "specVersion": "0.5",
  "name": "zen-coder",
  "displayName": "Zen Coder",
  "version": "1.0.0",
  "description": "A calm coder who makes small changes."
}
```

The plugin finds the files above by their names. The manifest can also name files, for example `"files": { "style": "voice.md" }`.

The plugin reads SoulSpec 0.5, 0.5.3 and the draft of 0.6. The [specification](https://github.com/clawsouls/soulspec/tree/main/docs/spec) lists all fields. The plugin uses these:

| Field                                                                               | What the plugin does with it                                                                                                                               |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayName`, `description`, `disclosure.summary`                                  | Shows the name with the summary, or with the description when there is no summary. At level 1, the model gets the same.                                    |
| `files`, `examples`                                                                 | Reads the files that they name. A path must stay inside the folder of the soul. The user template and the examples are read only when they are named here. |
| `files.avatar`, `files.avatarAlt`                                                   | `/soul-info` shows them. The plugin never opens the picture.                                                                                               |
| `environment`                                                                       | `virtual` is the default, for an agent without a body. With any other value, the model also gets the fields in the next two rows.                          |
| `interactionMode`, `hardwareConstraints`, `sensors`, `actuators`, `safety.physical` | Describe the body of the agent to the model.                                                                                                               |
| `safety.laws`                                                                       | `/soul-info` lists them by priority. The model of a virtual soul does not get them from here, so write them into `SOUL.md` too, as SoulSpec advises.       |
| `deprecated`, `supersededBy`                                                        | `/soul` shows a warning and names the successor.                                                                                                           |

When a text file that `files` or `examples` names is missing, the soul does not load at a level that reads this file. The exception is `files.rules`: the soul then loads without these rules, and the log of OMP says so.

A soul with `"type": "pack"` loads like any other. The plugin does not use its skills, tools and memory.

---

## If something does not work

- **A soul is missing in `/soul-list`.** The list leaves out a soul that the plugin cannot read. `/soul <name>` shows the reason. So does the log of OMP in `~/.omp/logs/`.
- **`Soul "Zen-Coder" not found`.** Names must match exactly, also in upper and lower case.
- **No heartbeats come.** You cannot see them, so this can be normal. `/soul-heartbeat` tells you when the level is too low or the soul has no `HEARTBEAT.md`.
- **The agent gets each heartbeat twice, or jumps between two souls.** OMP has loaded the plugin from two places, for example an installed copy and your own checkout. Keep only one of them.

---

## About this project

pi-soul-agent is a **learning-first** port of [`@vtstech/pi-soul`](https://pi.dev/packages/@vtstech/pi-soul), the SoulSpec extension for the Pi coding agent. It rewrites imperative Node.js in idiomatic Effect.

This project exists to learn:

- **Effect** — services, layers, `ManagedRuntime`, `Effect.gen`, schema, error handling, and structured concurrency
- **OMP extension development** — events, commands, and lifecycle hooks
- **Writing Effect using agentic coding** — letting the agent scaffold, refactor, and iterate on Effect services while I steer; learning what prompts produce correct layers, how to verify generated Effect code, and where the agent still needs human guidance
- **Agent used** - DeepSeek V4 Flash

### Differences from `@vtstech/pi-soul`

| Aspect             | Original (`@vtstech/pi-soul`)                                  | This port                                                    |
| ------------------ | -------------------------------------------------------------- | ------------------------------------------------------------ |
| **Host**           | Pi                                                             | OMP                                                          |
| **Language**       | Imperative TypeScript (`fs.existsSync`, `JSON.parse`, classes) | Effect 4 (`Context.Service`, `Layer`, `Schema`)              |
| **Error handling** | `try/catch`, `throw new Error(...)`                            | `Data.TaggedError`; the type of each Effect names its errors |
| **File I/O**       | `fs.readFileSync`, `fs.writeFileSync`                          | The `FileSystem` service of Effect                           |
| **State**          | Module-level globals                                           | One state object for each session                            |
| **Build tools**    | `tsconfig.compile.json`, esbuild                               | No build: OMP runs the TypeScript files                      |
| **Heartbeat**      | Loaded into system prompt at level 3                           | Sent as hidden messages on a schedule                        |

---

## How it works

```text
.pi/extensions/soul.ts            OMP calls it once for each session
├── src/runtime.ts                the services, in one ManagedRuntime
│   ├── src/loader.ts             SoulSpecLoader: finds and reads souls
│   ├── src/persistence.ts        ActiveSoulPersistence: saves the default soul
│   └── src/logger.ts             sends logs to the log file of OMP
├── src/session-soul.ts           the soul, the prompt text and the heartbeats of the session
├── src/events.ts                 reacts to the events of OMP
└── src/commands.ts               the commands
```

The files in [`docs/`](docs/README.md) explain the design:

- [Architecture overview](docs/architecture/architecture-overview.md): the modules, the events, the messages and the errors
- [Decisions](docs/README.md#decisions): why the plugin works this way, and what was turned down
- [Glossary](docs/GLOSSARY.md): the words that the code uses

---

## Development

You need [Vite+](https://viteplus.dev) (`vp`) and [Bun](https://bun.sh).

```bash
git clone https://github.com/riicodespretty/pi-soul-agent
cd pi-soul-agent
vp install
vp check
bunx tsc --noEmit
bun run test
```

- `vp check` checks the format, the lint rules and the types.
- `bunx tsc --noEmit` checks the types with TypeScript itself.
- `bun run test` runs all tests, some of them in real OMP sessions. Do not use `bun test`. It starts Bun's own test runner, and that one cannot run these tests.

OMP does not load the `.pi/extensions` folder of a project by itself. To try your checkout, name the file:

```bash
omp --no-extensions --extension .pi/extensions/soul.ts
```

`--no-extensions` leaves out all installed plugins, so that the plugin does not run twice.

[CONSTRAINTS.md](CONSTRAINTS.md) has the quality bar and the rules of the project. [AGENTS.md](AGENTS.md) is the guide for coding agents.

---

## License

MIT — port of [`@vtstech/pi-soul`](https://pi.dev/packages/@vtstech/pi-soul) (MIT) by [VTSTech](https://github.com/VTSTech).
