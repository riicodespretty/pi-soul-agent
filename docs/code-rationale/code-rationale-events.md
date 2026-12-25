# Rationale: src/events.ts and src/session-soul.ts

`src/events.ts` only translates: it turns an event of OMP into a call of the session state, and sends the message that comes back. The rules are in `src/session-soul.ts`. [ADR 0003](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md) has the decisions. This page explains the details that look odd in the code.

## The count starts at -1

`turn_end` adds 1 to the count. After an activation, the next turn is the activation turn and must count 0 ([ADR 0001](../adr/0001-heartbeat-anchors-to-activation.md)), so a new schedule starts at -1. A compaction is itself turn 0, so its schedule starts at 0 and the next turn counts 1.

## What a conversation remembers

A conversation in `src/session-soul.ts` has these fields:

- `head` holds the soul text that the system prompt has, if there is one. While it is free (`isFree`), the next prompt pins the current soul in its place, unless a turn ends first.
- `turns` counts the turns since the activation turn or the last compaction.
- `beat` says whether a heartbeat is due or offered.
- `awaitsAnswer` is true until the model has answered the last prompt.
- `queued` holds the soul text of a message that OMP has for the next call of the run. When `queued` is there without a text, the message said that no soul is active.

In all of these fields, a missing soul text stands for no soul.

The read of the saved soul is not in the conversation, because it belongs to the session. It does not exist until somebody needs the soul. A failed read removes it, so the next prompt tries again.

## The next heartbeat is not stored

`isBeat` finds it from the count and the mode. `full` is the ramp 6, 18, 36, and after it every multiple of 108. These numbers are the products of 6, 3, 2 and 3 from left to right. An older version stored the turn of the next heartbeat. When this value stopped moving, no heartbeat came for the rest of the session. A value that is not stored cannot go wrong.

## A heartbeat is due, and then offered

A heartbeat that has to wait is `due`. When it goes out with a prompt, it is `offered` and not yet gone, because OMP can ask for the same prompt twice and drop the first answer. The second answer has to hold the heartbeat again. When a turn ends, the model has read it, and `endTurn` removes it.

A heartbeat that goes out after a tool step is gone at once, because OMP does not drop it.

## The `turn_end` handler must not pause

OMP does not wait for this handler. While it runs, OMP already prepares the next call, and a message that comes too late can start one more call. So `endTurn` reads no file. It uses the soul that the session already holds. `runPromise` runs such an Effect at once, and the message is out before the handler returns. A test checks that.

A step that pauses, such as reading a file, would break this without an error.

So the soul has to be there before the first turn ends. A normal prompt reads it. But OMP can also go on with an old prompt and not ask the plugin, for example when the user sends `.` after a `/resume`. That is why the handlers of `session_start` and `session_switch` read the soul too. After a resume, a failure stays silent there. The next prompt tries again and shows the error.

## The notice of a new session comes late

After `/new`, OMP waits for the handlers of `session_switch` and then empties the screen. A notice from inside the handler would be gone before anybody sees it. So the handler waits only until the soul is there. The notice comes on its own after that. It has to read the search folders first, and OMP empties the screen while the plugin still waits for the disk. Another extension can still make the notice disappear: with a slow handler for `session_switch`, or with a slow `setup` when it opens the new session itself.

A test checks that the notice comes after the handler is done.

## When a run goes on

After a turn, the model surely gets another call only when OMP has run the tools of its answer and nothing has stopped the run. The event shows five signs that no call may follow:

- **No tool result.** The answer called no tool, so the run ends.
- **A `yield`.** It hands over the result of a subagent and ends its run.
- **A failed tool.** OMP cut it off because the run was stopped, or did not run it because the answer was cut off. The event does not say why a tool failed, so an ordinary failure counts too, and the message waits for one more step. A few tools report no failure when they are cut off, which is a [known limit](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md#known-limits).
- **A tool that goes on in the background.** Its details have an `async` job with the state `running`. The model can start such a job itself, and then the message only comes one step later. But OMP also moves a running command to the background when the user sends a waiting message at once. This stops the run. OMP asks the plugin before it delivers the message of the user, so a soul notice or a heartbeat goes with it. Sent at the end of the turn, it would cost one more call.
- **An answer with the stop reason `error`.** Its tools count as failed too, but there is one exception. Cursor runs its tools itself, while the model still writes. When the answer breaks off after that, the results are good ones, and the run is over all the same.

A turn with the stop reason `error` is not an answer. OMP repeats the call, so the model still has to read the message of this prompt.

## Which soul the model read last

`isLastRead` looks for the newest soul notice, but only in the part of the history that OMP still sends to the model word for word. `firstReadableIndex` finds where this part begins:

- After a `/clear`, it begins behind the `reset_boundary` entry.
- After a compaction, it begins at the entry that the compaction names in `firstKeptEntryId`. If there is no such entry, it begins at the compaction.
- A compaction by OpenAI replaces the kept entries too. Then the part begins behind the entry in `providerReplayThroughEntryId`.

An `aside` is not in the history until the next call. Until then, `queued` holds its soul text, and `changeMessage` compares with `queued` and not with the history. `endTurn` removes `queued` first, because by then the message is in the history. There are two exceptions:

- When something stops the run right after a tool, OMP ends one more turn without an answer, and it can still hold the message then. It adds the message to the history before the next new prompt, so nothing goes out twice. But when it delivers a waiting message of the user first, the message of the plugin comes twice.
- With live steering, OMP can hold the message even longer.

Both are [known limits](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md#known-limits).

After a compaction, `compact` asks two questions: had the model read the soul before the compaction, and does it still read it now? Only a soul that got lost in between goes out again. A message that was not in the history before the compaction needs no copy, because it still goes with the prompt. For the first question, it looks at the history up to the compaction entry.

OMP can also cut a long text out of an old message. A notice that was cut counts as another soul, so the plugin sends the soul again. For the same reason, the soul text stands outside of the `<system-notice>` tag: OMP can cut a long text that stands between two tags.

The details of a notice hold the exact soul text, and the comparison uses them and not the content of the message. They are saved data, so a schema checks them first.

## The block can be missing, or an old one

`ctx.getSystemPrompt()` returns the system prompt that OMP has now. `endTurn` looks for the text of the head block in it. The block is missing when OMP has started the run itself, without `before_agent_start`, and has built its system prompt anew before that. `endTurn` then sets the head to none. So `isLastRead` no longer counts it as read, and `startPrompt` does not bring it back.

After `/clear`, `/new` or `/resume`, the next prompt pins the current soul. But OMP can start a run itself before that prompt, and its system prompt can still have the old block. OMP keeps it when it has delivered a waiting message of the user itself, until the next new prompt. So a new conversation begins with the old head, and this head is free. The next prompt replaces it, but a turn that still finds it in the system prompt pins it.

The check uses `includes`, because an extension that loads later can join all blocks into one text.

## `/soul` during the first read

The first prompt can arrive while the default soul is still being read, and so can a `/soul`. The user's command wins. `change` gives the new soul to everybody who still waits for the old read.

## Each step keeps its conversation

`startPrompt`, `endTurn` and `compact` take the conversation into a variable before they wait for the soul. If `/clear` starts a new conversation in the meantime, they finish in the old one and leave the new one alone.
