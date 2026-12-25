# Rationale: src/commands.ts

## How `/soul --heartbeat` reads its value

`parseSoulCommandArgs` looks for the words `off`, `lite` and `full` first, and then for a whole number from 1 on. Anything else is an error with a message, such as `0`, `-3`, `1.5` or `often`. The command does not take the nearest valid value, as `--level` does, because nobody can say which one is meant: `0` could stand for `off` or for every turn.

A number above 1000 is accepted with a warning, because heartbeats are then very rare.

## A mode that is saved but does nothing yet

The loader reads `HEARTBEAT.md` only at Level 3. A mode that the user sets at a lower level is saved, but no heartbeat can come. `heartbeatLevelNotice` finds this case, and the command then shows a warning and leaves out the sentence "Takes effect on the next turn". The mode `off` needs no warning, because no heartbeat is expected.

`/soul <name>` always starts with the mode `lite`. So the way to `full` is to activate the soul at Level 3 first, and to set the mode after that.

## Why tab completion reads from memory

OMP wants the completions at once and does not wait for a file. So `scanSouls` keeps the list of souls in memory. It runs at the start of a session and in every soul command, and the completions only read the list. `/soul <name>` does not use this list. It looks on the disk, so it also finds a soul that was added a moment ago.

The completions insert the key of a soul and show its display name, because the key belongs to only one soul. `printableText` takes the control characters out of the text that they show, and `notifyUI` does the same for every notice: see [ADR 0005](../adr/0005-how-the-plugin-reads-soulspec.md).

## What `/soul-info` shows

It shows the soul as the session holds it, and not the files as they are now. An edit of a soul's file counts from the next `/soul <name>` or the next session on.

It also lists the safety laws. For a virtual soul, this is the only place where the laws of `soul.json` show up: see [ADR 0005](../adr/0005-how-the-plugin-reads-soulspec.md).

## What `/soul-heartbeat` leaves alone

The command sends the same message as a scheduled heartbeat. It neither reads nor changes the schedule or the mode: see [ADR 0002](../adr/0002-manual-soul-heartbeat-command.md).

It sends the message at once, also while the agent works. OMP then treats it like a message from the user. It moves a running shell command to the background, and if the model is writing its last answer, OMP calls it once more. A scheduled heartbeat waits for a moment that costs nothing.
