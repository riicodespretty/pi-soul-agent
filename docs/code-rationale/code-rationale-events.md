# Rationale: src/events.ts and src/session-soul.ts

`src/events.ts` only translates: it turns an event of OMP into a call of the session state, and sends the message that comes back. The rules are in `src/session-soul.ts`. [ADR 0003](../adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md) has the decisions. This page explains the details that look odd in the code.

## The count starts at -1

`turn_end` adds 1 to the count. After an activation, the next turn is the activation turn and must count 0 ([ADR 0001](../adr/0001-heartbeat-anchors-to-activation.md)), so a new schedule starts at -1. A compaction is itself turn 0, so its schedule starts at 0 and the next turn counts 1.

## The next heartbeat is not stored

`isBeat` finds it from the count and the mode. `full` is the ramp 6, 18, 36, and after it every multiple of 108. These numbers are the products of 6, 3, 2 and 3 from left to right. An older version stored the turn of the next heartbeat. When this value stopped moving, no heartbeat came for the rest of the session. A value that is not stored cannot go wrong.

## A heartbeat is due, and then offered

A heartbeat that has to wait is `due`. When it goes out with a prompt, it is `offered` and not yet gone, because OMP can ask for the same prompt twice and drop the first answer. The second answer has to hold the heartbeat again. When a turn ends, the model has read it, and `endTurn` removes it.

A heartbeat that goes out after a tool step is gone at once, because OMP does not drop it.

## The `turn_end` handler must not pause

OMP does not wait for this handler. While it runs, OMP already prepares the next call, and a message that comes too late can start one more call. So `endTurn` reads no file. It uses the soul that the session already holds. `runPromise` runs such an Effect at once, and the message is out before the handler returns. A test checks that.

A step that pauses, such as reading a file, would break this without an error.

## When a run goes on

After a turn, the model gets another call only when OMP has run the tools of its answer. Tool results alone do not show that. OMP also writes results for an answer that failed, was stopped or was cut off, although it has run none of its tools. So `hasRunTools` looks at the stop reason first. It accepts `toolUse` and `stop`, as OMP does.

`mayHaveStopped` looks for two signs that no call follows:

- **A `yield`.** It hands over the result of a subagent and ends its run.
- **A failed tool.** It can be one that OMP cut off because the run was stopped. The event does not say why a tool failed, so an ordinary failure counts too, and the message waits for one more step.

A turn with the stop reason `error` is not an answer. OMP repeats the call, so the model still has to read the message of this prompt.

## Which soul the model read last

`isLastRead` looks for the newest soul notice, but only in the part of the history that OMP still sends to the model word for word. `firstReadableIndex` finds where this part begins:

- After a `/clear`, it begins behind the `reset_boundary` entry.
- After a compaction, it begins at the entry that the compaction names in `firstKeptEntryId`. If there is no such entry, it begins at the compaction.
- A compaction by OpenAI replaces the kept entries too. Then the part begins behind the entry in `providerReplayThroughEntryId`.

An `aside` is not in the history until the next call. `queued` holds its soul text and the newest entry at that time. While this entry is still the newest one, `changeMessage` compares with `queued` and not with the history.

After a compaction, `compact` asks two questions: had the model read the soul before the compaction, and does it still read it now? Only a soul that got lost in between goes out again. For the first question, it looks at the history up to the compaction entry.

OMP can also cut a long text out of an old message. A notice that was cut counts as another soul, so the plugin sends the soul again. For the same reason, the soul text stands outside of the `<system-notice>` tag: OMP can cut a long text that stands between two tags.

The details of a notice hold the exact soul text, and the comparison uses them and not the content of the message. They are saved data, so a schema checks them first.

## `/soul` during the first read

The first prompt can arrive while the default soul is still being read, and so can a `/soul`. The user's command wins. `change` gives the new soul to everybody who still waits for the old read.

## Each step keeps its conversation

`startPrompt`, `endTurn` and `compact` take the conversation into a variable before they wait for the soul. If `/clear` starts a new conversation in the meantime, they finish in the old one and leave the new one alone.
