# One soul per session, with a pinned prompt block

Status: accepted, implemented for [#9](https://github.com/riicodespretty/pi-soul-agent/issues/9). 2026-12-24. It extends [ADR 0001](0001-heartbeat-anchors-to-activation.md). The [glossary](../GLOSSARY.md) explains the words that this page uses.

## Context

Version 1.2.1 kept no soul for a session. It read the default soul from the disk on every prompt and after every turn, and one object for the whole process decided which heartbeat to send. Users met four faults:

- **The prompt cache missed.** A provider keeps the start of a conversation in a cache, which makes the next call faster and cheaper. The plugin joined OMP's system prompt blocks into one text and put the default soul at its end. A `/soul` in any window changed that text in every running session, so the provider had to read the whole conversation again.
- **Sessions took heartbeats from each other.** OMP runs a session and its subagents in one process. The shared object knew a heartbeat only by its soul and its turn number. When two sessions had the same soul, only the first one to reach a turn sent the heartbeat.
- **A compaction did not restart the heartbeats.** OMP compacts a long conversation: it replaces the older messages with a summary. The count went on, so with `full` the next heartbeat could be a hundred turns away.
- **Messages disturbed the work.** A changed soul went out at once and interrupted the running tools. A heartbeat on the last turn of a run started one more model call.

## Decision

### The session owns its soul

`src/session-soul.ts` holds all state of one session: its soul, the pinned block, the turn count and the heartbeat that waits. OMP makes one instance of the extension for each open session, also for each subagent, and each instance makes its own state. Nothing about a session lives at module level.

A session starts with the default soul, which is saved in `~/.pi/agent/.active-soul.json`. After that, only a `/soul` in the same session changes it. `/soul` also saves the new soul as the default for later sessions. When the user opens another session in the same window with `/new` or `/resume`, OMP keeps the instance, and the state starts again with the default soul.

### The soul is one more block at the end, and it is pinned

The plugin leaves OMP's system prompt blocks as they are and adds the text of the soul as the last block, the head block. The first prompt pins it. From then on, the plugin returns the same text for every prompt, whatever `/soul`, another window or an editor changes.

The block changes only when the conversation itself is replaced, because the cache is lost then anyway: after a compaction between two runs, after `/clear`, and in a new or resumed session. A fork in the same window goes on with the same conversation, so it keeps the block. A compaction in the middle of a run keeps it too, because OMP goes on with the same system prompt and the provider caches it again. But when a message of the user joins the run right after such a compaction, OMP asks for the block again, and it then holds the current soul.

OMP can also start a run without a new prompt. It does so when a command in the background has finished, or when the user sends `.` or `/retry` after a run that stopped without an answer. It does not ask for the block then, and it uses the system prompt that it has:

- After a compaction or a rewind, OMP has built that prompt anew, and the block is missing. A compaction in the middle of such a run removes the block too.
- After `/clear`, `/new` or `/resume`, the prompt can still have the old block.

So the plugin checks at the end of each turn what is there. By then, the provider has cached the conversation like this, and the plugin leaves it like this until the conversation is replaced. A missing block stays out, and an old block stays in. When the current soul is not the one in the block, it comes as a message.

### A changed soul comes as a message at the end

When the soul changes after the first prompt, the model gets a hidden message, the soul notice. It holds the whole text of the new soul and says that it replaces every earlier persona, also the one in the system prompt. After `/soul --clear`, the notice says that no soul is active. The start of the conversation stays the same, so the cache still fits.

### The history tells what the model read last

Before each prompt and after each tool step, the plugin compares the soul of the session with the soul that the model read last. It sends a notice only when the two texts differ. The soul that the model read last is the newest soul notice in the session history. Without a notice, it is the head block.

The plugin looks only at entries that OMP still sends to the model: those after the last `/clear`, and those that the last compaction kept. When OMP has cut a part out of a notice, the plugin counts it as another soul and sends the notice again.

One notice can be missing in the history for a moment: the one that OMP still has in its queue for the next call. When the user has written a message during the same tool, OMP first asks the plugin what belongs to that message. So the plugin remembers the soul of the queued notice until the next turn ends. After that, the history is right again. The memory must not last longer: a rewind can take the notice out of the history, and the plugin then has to send it once more.

### Messages wait for a moment that costs nothing

A message goes out at one of three moments:

1. **With the next prompt.** OMP waits for the `before_agent_start` handler, and sends its message together with the prompt.
2. **After a tool step, when the run goes on.** The `turn_end` handler sends the message as an `aside`. OMP adds it to the next call without interrupting anything.
3. **After a compaction, while the last prompt has no answer yet.** The compaction may have removed a notice that the model had read. The `session_compact` handler then sends it again as a `steer`, which OMP puts into the first call of the run. A notice that still goes with this prompt was not in the history before the compaction, so it is not sent twice.

Any other moment has a price. A message that arrives while a tool runs interrupts the tool. A message that is left over at the end of a run makes OMP call the model once more, also after Esc and after the `yield` that ends a subagent.

So the plugin sends a message after a turn only when another call surely follows. That is the case when the answer ended without an error, it called tools, all of them have ended without a failure, and none of them is `yield`. An answer that was cut off in a tool call has tool results too, and the run can end there. But OMP has run none of its tools, and marks each result as failed.

A failed tool does not end a run by itself. But `/fork` or the time limit of `omp -p --max-time` can stop a run while a tool runs, and the `turn_end` event does not say so. Only the tool itself shows it: nearly every tool reports a failure when OMP cuts it off. A command can also go on in the background. OMP moves it there when the user sends a waiting message at once. OMP then stops the run and starts a new one for the message of the user. So after a failed tool, or after one that goes on in the background, the plugin waits for the next tool step or the next prompt. Its message comes a little later, but it does not start the work again that the user has stopped.

At most one message goes out at a time. A soul notice comes before a heartbeat, and the heartbeat then waits for the next moment.

### A compaction restarts the heartbeats

A compaction is turn 0, and the next turn counts 1. With `lite`, the next heartbeat comes on the 6th turn after it. `full` starts its ramp again. The reason is the one of ADR 0001: the ramp gives frequent reminders at the start, and after a compaction the model starts again from a summary. A heartbeat that was waiting is dropped.

`/clear`, a new session and a resumed session start a new schedule, as an activation does. The next turn is then turn 0.

## Considered options

- **Keep the shared object, and add the number of compactions to its key** (rejected). All sessions of a process would still share the key, so they would still take heartbeats from each other.
- **Store a flag for each notice that was sent** (rejected). OMP can call `before_agent_start` more than once for one prompt and drop the earlier result. A rewind, a resume or a compaction can take a notice out of the conversation. After each of these, the flag would be wrong. The history is right in all of these cases. The memory of a queued notice is no such flag, because it ends with the next turn at the latest.
- **Give a heartbeat to OMP's queue for the next prompt**, `nextTurn` (rejected). The plugin cannot take it back, so a heartbeat of the old soul would still arrive after `/soul`.
- **Send messages from a `tool_result` handler** (rejected). OMP waits for such a handler and adds its text after the tool results, so a message would always be in time. But OMP starts the subagents of a `task` call early, while the model still writes the call (`task.speculativeLaunch`, on by default). It stops doing so as soon as any extension has a handler for tool events. Every user of the plugin would lose this in every session, also without a soul. So the plugin has neither a `tool_call` nor a `tool_result` handler, and a test in a real OMP session checks that.
- **Add the soul in a `context` handler** (not built). OMP calls such a handler before every model call and waits for it. In a trial, it closed the two limits below that leave one call without the right soul. But it changes only that one call, and what it adds is not in the history. A changed soul has to stay, so it would still need its message, and the handler would be a second mechanism next to it.

## Known limits

- **An extension that loads first makes messages late.** OMP does not wait for `turn_end` handlers, and it calls the extensions one after another, in the order in which it loaded them. When another extension with such a handler loads before this plugin, a message in the middle of a run misses the next model call. It is enough that the handler exists, even when it does nothing. The message arrives one call later, and if the run ends there, OMP makes one more call for it. If the handler takes longer than a model call, messages come later still, and a soul notice can come twice. Messages that go out with a prompt are not affected. To avoid the limit for most extensions, [load this plugin first](https://github.com/riicodespretty/pi-soul-agent/blob/main/README.md#load-this-plugin-first). This does not always help: for a new session in the terminal, OMP first loads the extensions that it needs for its first screen, such as one with a keyboard shortcut, and those that are new or updated.
- **One call can miss a changed soul.** When OMP compacts in the middle of a run, a soul notice can disappear into the summary. The plugin sends it again after the next tool step. In the one call before that, the model reads only the pinned soul.
- **One call can have no soul, or an old one.** When OMP starts a run without a new prompt, it does not ask the plugin before the first call. If the block is not in its system prompt, this call has no soul. If the soul has changed since the last run, this call has the old soul. The current soul comes as a message after the first tool step, or with the next prompt. The call after a compaction in such a run has no soul either.
- **A fork in a new pane or window starts with the default soul.** OMP opens a copy of the conversation there in a new process, and this process does not know the pinned block. So the fork pins the default soul, as a resumed session does. If a `/soul` has changed the default since the old session pinned its block, the fork gets another block, and the provider's cache does not fit. In the Tern terminal, `/fork` alone already opens a new pane.
- **A run that stops right after a tool.** Between the end of a successful tool and the end of its turn, there is a short moment. When something other than Esc stops the run in this moment, such as `/fork`, the plugin does not see it. If a message is due, it goes out, and OMP starts the model again. That run can go on and use tools, although it was stopped. When the user sends a waiting message at once in this moment, the message of the plugin comes twice. A tool that ends without a failure when OMP cuts it off makes this moment as long as the tool runs. A `task` call does so when it waits for its subagent, which needs an agent with `blocking: true`. Tools of other extensions can do so too. When the time limit of `omp -p --max-time` hits this moment, OMP can print an error instead of the partial answer. OMP's loop knows that the run is over (`willContinue`). If the `turn_end` event said so too, this limit would be gone.
- **A prompt that starts while an older message still waits.** The soul message can then come twice. One of 160 random test sessions showed it, and not in every run. The cause is not proven. The model reads one message too many, but it does not miss the soul.
- **Live steering of OpenAI models.** With the setting `providers.openaiLiveSteering`, a message of the user can reach the model in the middle of an answer. The setting is off by default. At the end of such a turn, OMP holds all other messages back, and the `turn_end` event does not say so. A heartbeat that is due there can cost one more call, and a soul that changed during the answer can come twice. This was measured with a mock model, and not with a model of OpenAI.
- **Two copies of the plugin disturb each other.** If OMP loads the plugin from two places in one session, such as an installed copy and a checkout, the model gets two soul blocks and each heartbeat twice. Only one copy gets the `/soul` command. After it, the two copies tell the model different souls in turn. A link to the installed copy is no second copy, because OMP loads the same file only once.
- **A change of the provider after a compaction.** Some providers compact a conversation in a format that only they can read. After a switch to another provider, OMP ignores that compaction, and the plugin does not know it. One soul notice can then be missing or come twice. This limit comes from the source of OMP and has no test.

## Consequences

- `/soul` in one window does not change a running session in another window. It sets the default for new sessions.
- A subagent is a session of its own. It starts with the default soul and counts its own turns.
- A changed soul costs its text once, as a message. The old soul stays in the system prompt until the conversation is replaced, so the notice has to say which one counts.
- A session reads its default soul once. After that, no prompt and no turn reads a file.
- When the default soul cannot be read, the user sees why, and the prompt goes out without a soul. The next prompt tries again.
