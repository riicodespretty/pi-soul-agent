# Rationale: src/events.test.ts

## The tests run the whole extension

`startHost` makes a temporary home folder with real soul files. Then it calls the entry `.pi/extensions/soul.ts` with the fake host from `src/fake-host.test-utils.ts`. The tests send events and commands as OMP does. They check what the user sees and what the model receives, and not which functions run inside.

The rules of the session state have their own tests in `src/session-soul.test.ts`. What the real OMP does with the messages is the subject of `test/host.test.ts`.

## Where the expected turn numbers come from

`drive` runs a number of turns, and each of them calls a tool. Before a turn, it runs the `/soul` commands that the test names for it. It numbers the turns from 1. The heartbeat count starts later: the activation turn counts 0 ([ADR 0001](../adr/0001-heartbeat-anchors-to-activation.md)). So a soul that is activated before turn 7 gets its first `lite` heartbeat on turn 13.

| What the test does | Heartbeats at these counts | Expected turns |
| --- | --- | --- |
| Activates the soul before turn 7, `lite` | 6 | 13 |
| Activates it before turn 10, `lite` | 6 | 16 |
| Activates it before turn 1, `lite` | 6, 12 | 7, 13 |
| Activates it before turn 1, `full` | 6, 18, 36, 108, 216 | 7, 19, 37, 109, 217 |
| Activates it before turn 1 and before 8 | 6, and 6 after the second start | 7, 14 |
| Activates it before turn 1, every 4 turns | 4, 8, 12 | 5, 9, 13 |
| Activates it before turn 5, every 3 turns | 3, 6, 9 | 8, 11, 14 |

The second row is the case of issue #1. An older version sent no heartbeat for the rest of a session when no soul was active on turn 6.

The fourth row shows a ramp and then a plateau. The gaps grow from 12 to 18 and to 72 turns. From the fourth heartbeat on, the gap stays at 108 turns.

`src/compatibility.test.ts` runs 9 turns, a compaction and 6 more turns. The first turn is the activation, so the first heartbeat comes on the 6th of the 8 turns after it. The compaction starts the count again, so the next heartbeat comes on the 6th turn after it. A count that ran through the compaction would send it on the 4th.

## Two sessions in one process

One test calls the entry twice with two fake hosts. Both sessions have the same soul and the same mode, and both must get their heartbeats. This is the case in which older versions sent only one.

## One test looks before it waits

OMP does not wait for the `turn_end` handler. So the test "sends a heartbeat before the handler returns" checks the sent messages first and waits for the handler after that. A test that waits first would not notice a pause in the handler.

## A notice is awaited and not polled

After `session_switch` with `new`, the handler returns before the notice is there, because OMP then empties the screen. `nextNotice()` of the fake host is a promise that the next `ui.notify` call resolves. The test empties the list of notices first, as OMP does, and then awaits it.

## The parts of OMP that the fake host copies

- OMP keeps the system prompt of the last prompt after a run ends. So `getSystemPrompt()` answers with it in every later event.
- The message in the result of `before_agent_start` becomes a session entry. So `prompt` adds it to the branch.
- OMP reads an undefined field of that result like a missing one. So `prompt` leaves such a field out, and a test can compare the whole result.
- The fake host has only the parts of OMP's interface that the extension uses. Its casts are the only ones in the tests, and each has a `SAFETY:` line that names these parts.

## What the fake host cannot show

It puts each sent message into the session history at once. The real OMP does that when the next call starts. So these tests say which message goes out and how, but not when the model reads it. The tests in real OMP sessions say that.
