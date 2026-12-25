# Rationale: tests/events.test.ts

## The tests run the whole extension

`startHost` makes a temporary home folder with real soul files. Then it calls the entry `.pi/extensions/soul.ts` with the fake host from `tests/fake-host.ts`. The tests send events and commands as OMP does. They check what the user sees and what the model receives, and not which functions run inside.

The rules of the session state have their own tests in `tests/session-soul.test.ts`. What the real OMP does with the messages is the subject of `tests/host.test.ts`.

## Where the expected turn numbers come from

`drive` runs a number of turns, and each of them calls a tool. Before a turn, it runs the `/soul` commands that the test names for it. It numbers the turns from 1. The heartbeat count starts later: the activation turn counts 0 ([ADR 0001](../adr/0001-heartbeat-anchors-to-activation.md)). So a soul that is activated before turn 7 gets its first `lite` heartbeat on turn 13.

| What the test does                        | Heartbeats at these counts      | Expected turns      |
| ----------------------------------------- | ------------------------------- | ------------------- |
| Activates the soul before turn 7, `lite`  | 6                               | 13                  |
| Activates it before turn 10, `lite`       | 6                               | 16                  |
| Activates it before turn 1, `lite`        | 6, 12                           | 7, 13               |
| Activates it before turn 1, `full`        | 6, 18, 36, 108, 216             | 7, 19, 37, 109, 217 |
| Activates it before turn 1 and before 8   | 6, and 6 after the second start | 7, 14               |
| Activates it before turn 1, every 4 turns | 4, 8, 12                        | 5, 9, 13            |
| Activates it before turn 5, every 3 turns | 3, 6, 9                         | 8, 11, 14           |

The second row is the case of issue #1. An older version sent no heartbeat for the rest of a session when no soul was active on turn 6.

## Two sessions in one process

One test calls the entry twice with two fake hosts. Both sessions have the same soul and the same mode, and both must get their heartbeats. This is the case in which older versions sent only one.

## One test looks before it waits

OMP does not wait for the `turn_end` handler. So the test "sends a heartbeat before the handler returns" checks the sent messages first and waits for the handler after that. A test that waits first would not notice a pause in the handler.

## What the fake host cannot show

It puts each sent message into the session history at once. The real OMP does that when the next call starts. So these tests say which message goes out and how, but not when the model reads it. The tests in real OMP sessions say that.
