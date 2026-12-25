# Rationale: the tests in real OMP sessions

`test/host.test.ts` starts `test/host/harness.ts` in five processes. Each one runs some scenarios in real OMP sessions with OMP's mock model, and checks what the model reads.

```sh
bun test/host/harness.ts [extension entry] [--scenario <name>]...
```

Without `--scenario`, the harness runs all scenarios. It prints one line of JSON for each: its name, and the failure if there is one.

## Each process has a new home folder

The scenarios write souls, the saved soul and sessions to the home folder. A new `HOME` for each process keeps them away from the files of the user, and from the other processes. The harness refuses a `HOME` outside the temporary folder of the system before it writes anything.

`makeOpenHost` does this check and the whole setup. An import of the modules writes nothing. The harness makes the path of the extension absolute before that call, because the setup changes the working folder.

All processes run at the same time. `PROCESS_OF` divides the scenarios so that the processes take about the same time.

## The test looks for the real `bun`

The `bun` in `PATH` can be a starter, such as the one of Vite+. A starter downloads its runtime again for each new home folder. So the test asks it once, with the normal `HOME`, for `process.execPath`, and starts every process with that path.

## Why `settle` waits

A message that comes late can start a call after OMP is idle. The scenarios must show that no such call comes, and no event reports a call that does not come. So `settle` waits until OMP is idle, gives it 100 ms more, and waits until it is idle again. The end of a scenario gives 500 ms.

Where a call must come, a scenario awaits `nextCall()` and does not wait for a time. It takes the promise before it opens the gate, so it cannot miss the call.

## The short form of a call

`shortForm` writes what matters in a call as one short text, so an expected run fits on one line:

| Sign | Meaning |
| --- | --- |
| <code>&#124;</code> at the start | OMP compacted the conversation before this call |
| `A` | The soul block of the system prompt holds soul A |
| `-` | There is no soul block |
| `>B` | The messages hold a message of soul B |
| `>clear` | The messages hold the message that no soul is active |
| `+hbB` | The messages hold a heartbeat of soul B |

## A timeout ends the process

A scenario that takes more than 120 seconds may still run. It can still change the saved soul, which the next scenario in the process would read. So the harness reports the timeout and stops. The test then reports the remaining scenarios of that process as not run.

## What some scenarios allow for

- **A compaction during a run** comes at another call from time to time. So the scenario of soul B does not expect a fixed list. Only the first call after a compaction may lack the message of soul B.
- **The count of beats during a run** starts at 0, because the prompt before the run was the activation turn.
- **A message of the user during a tool** with `interruptMode: "immediate"` makes OMP move the tool to the background and go on without it. Only in the mode `wait` does the scenario open the gate of the tool.
