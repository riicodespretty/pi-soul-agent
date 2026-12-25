# Architecture overview

pi-soul-agent is an extension for [OMP](https://omp.sh). It gives the agent a soul, tells the model when the soul changes, and reminds the model of it with heartbeats. The [glossary](../GLOSSARY.md) explains these words.

The code began as a port of `@vtstech/pi-soul` to [Effect](https://effect.website). Idiomatic Effect is a goal of the project: services, layers, schemas, typed errors and one runtime.

## Modules

| File                       | What it does                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `.pi/extensions/soul.ts`   | The entry. It makes the runtime and the session state, and registers the commands and the event handlers.                       |
| `src/runtime.ts`           | `makeRuntime` builds the services that all handlers use.                                                                        |
| `src/session-soul.ts`      | `makeSoulSession` holds the state of one session. It decides what goes into the system prompt and which message the model gets. |
| `src/events.ts`            | Turns the events of OMP into calls of the session state, and sends the messages that come back.                                 |
| `src/commands.ts`          | The commands `/soul`, `/soul-list`, `/soul-info` and `/soul-heartbeat`, and the tab completion.                                 |
| `src/loader.ts`            | The service `SoulSpecLoader`. `list` finds all souls, and `load` reads one of them.                                             |
| `src/persistence.ts`       | The service `ActiveSoulPersistence`. It saves, loads and clears the default soul in `~/.pi/agent/.active-soul.json`.            |
| `src/system-prompt.ts`     | `buildSystemPrompt` turns a soul into the text that the model reads. It reads no file.                                          |
| `src/heartbeat-notice.ts`  | The message of a heartbeat.                                                                                                     |
| `src/types.ts`             | The schemas for `soul.json` and for the default soul. The TypeScript types come from them.                                      |
| `src/errors.ts`            | The three error types.                                                                                                          |
| `src/services/soul-fs.ts`  | Reads JSON, manifests and the text files of a soul. It checks that a file is a regular one and lies in the soul folder.         |
| `src/logger.ts`            | Sends the logs of Effect to the log file of OMP, from the level Info on. `PI_EXTENSIONS_DEBUG=1` lowers the level to Debug.     |
| `src/helpers/notify-ui.ts` | Shows a notice to the user, removes control characters from such texts, and describes an error in words.                        |

## One instance for each session

OMP calls the default export of `.pi/extensions/soul.ts` once for each open session, also for each subagent. Each call makes its own runtime and its own session state. So two sessions in one process share nothing but the files on the disk.

`makeRuntime` puts `SoulSpecLoader` and `ActiveSoulPersistence` on top of the file system and the path module of Node, and on top of the logger. It returns a `ManagedRuntime`, and `AppRuntime` is its type.

## The state of a session

`src/session-soul.ts` knows four things:

- **The soul.** It begins as the default soul. The first caller reads it from the disk, and all others wait for the same read.
- **The head block**: the soul text that is the last block of the system prompt.
- **The schedule**: the turns since the activation or the last compaction, and whether a heartbeat waits.
- **Whether the model has answered the last prompt.** If OMP compacts before that, the plugin sends a lost soul notice again at once.

It does not store which soul the model read last. It finds that in the session history each time. Only a notice that OMP still has in its queue is not there yet, so the state remembers it until the next turn ends. [ADR 0003](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md) has the rules and the reasons.

## Events

| Event                | What the plugin does                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session_start`      | Looks for souls, so that tab completion knows them. Loads the default soul and shows its name, or shows how many souls there are.                                                                                                               |
| `session_switch`     | `new`: starts again with the default soul, and shows the same notice when OMP has emptied the screen. `resume`: starts again with the default soul, without a notice. `fork`: changes nothing. OMP sends it only for a fork in the same window. |
| `session_clear`      | Starts a new conversation with the same soul.                                                                                                                                                                                                   |
| `session_compact`    | Restarts the heartbeats. Between two runs, the next prompt then pins a new head block. Before the first answer to a prompt, it sends a lost soul notice again.                                                                                  |
| `before_agent_start` | Adds the head block after the blocks of OMP, and sends at most one message with the prompt. Does nothing on `revive`, when OMP wakes a parked subagent.                                                                                         |
| `turn_end`           | Counts the turn, and checks whether the system prompt still has the head block. If the run surely goes on, it sends at most one message.                                                                                                        |

The plugin has no handler for tool events, on purpose: ADR 0003 says why.

## Messages to the model

The user does not see these messages.

| Type                      | What it says                                                | Where the text comes from |
| ------------------------- | ----------------------------------------------------------- | ------------------------- |
| `soulspec`                | The soul has changed. It holds the whole text of the soul.  | `src/session-soul.ts`     |
| `soulspec-clear`          | No soul is active any more.                                 | `src/session-soul.ts`     |
| `soul-heartbeat-reminder` | A heartbeat, scheduled or by hand. It holds `HEARTBEAT.md`. | `src/heartbeat-notice.ts` |

## Commands

| Command                    | What it does                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/soul <name> [--level N]` | Loads a soul for this session and saves it as the default. The level is 2 when none is given.        |
| `/soul --clear`            | Leaves this session without a soul, and later sessions without a default.                            |
| `/soul --heartbeat <mode>` | Sets how often heartbeats come, also in the default.                                                 |
| `/soul-list`               | Lists all souls by key.                                                                              |
| `/soul-info [--full]`      | Shows the soul of this session: summary, folder, level, avatar and safety laws, and the prompt text. |
| `/soul-heartbeat`          | Sends a heartbeat at once.                                                                           |

Each command also looks for souls again, so tab completion knows new ones. OMP wants the completions at once, so they come from memory.

## From OMP to Effect and back

OMP calls plain functions that return a promise. The code behind them is written in Effect. Each handler takes the same steps:

1. It asks the session state or a service for an Effect.
2. `Effect.map` turns the result into a notice for the user, or into the answer that OMP expects.
3. `notifyFailure` turns a failure into an error notice that names the cause. An Effect that cannot fail does not need this step. TypeScript knows which ones can.
4. `runtime.runPromise` runs the Effect. Only the notice of a new session runs with `runtime.runFork`, because it [must come after the handler](../code-rationale/code-rationale-events.md#the-notice-of-a-new-session-comes-late).

## Errors

| Error                | What failed                                                                           |
| -------------------- | ------------------------------------------------------------------------------------- |
| `ManifestParseError` | A JSON file that is not valid JSON, or a `soul.json` that does not fit the schema     |
| `FileSystemError`    | A file that cannot be read, or the default soul that cannot be read, saved or removed |
| `SoulLoadError`      | A soul that cannot be loaded. It is the only error that `SoulSpecLoader` gives out.   |

`/soul --heartbeat` without a soul gives a `FileSystemError` too.

`list` never fails. It logs a broken soul and goes on with the next one. So a broken soul or folder does not hide the souls next to it.

## Further reading

- [ADR 0003](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md): the state of a session, the pinned block and the messages.
- [ADR 0004](../adr/0004-omp-is-the-only-host.md): why the plugin runs only in OMP.
- [ADR 0005](../adr/0005-how-the-plugin-reads-soulspec.md): how the plugin finds souls and reads SoulSpec.
- [Heartbeat wedge triage](architecture-heartbeat-wedge-triage.md): a record of the fixed bug that led to ADR 0001.
