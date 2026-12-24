# pi-soul-agent docs

pi-soul-agent is an extension for [OMP](https://omp.sh), a coding agent for the terminal. It gives the agent a persona that is written in the [SoulSpec](https://github.com/clawsouls/soulspec) format. Such a persona is called a **soul**. While the agent works, the extension reminds it of its soul from time to time. Each reminder is called a **heartbeat**. Every session has its own soul and its own heartbeats.

These pages explain how the extension works and why it was built that way. To install and use it, read the [README of the repository](https://github.com/riicodespretty/pi-soul-agent/blob/main/README.md).

## Start here

1. [Glossary](GLOSSARY.md): the words that the code and these pages use.
2. [Architecture overview](architecture/architecture-overview.md): the modules and how they work together.
3. [Decisions](#decisions): the choices behind the design, each with its reasons.

## Areas

| Area                                 | Folder                  | What it holds                                                                |
| ------------------------------------ | ----------------------- | ---------------------------------------------------------------------------- |
| [Glossary](GLOSSARY.md)              | `docs/GLOSSARY.md`      | The words that the code and these pages use                                  |
| [Decisions](#decisions)              | `docs/adr/`             | What was decided, why, and which other options were turned down              |
| [Architecture](#architecture)        | `docs/architecture/`    | How the modules work together                                                |
| [Code rationale](#code-rationale)    | `docs/code-rationale/`  | Why single source files are written the way they are                         |
| [Reviews](#reviews)                  | `docs/reviews/`         | Three reviews of the first version                                           |
| [History: port](#history-port)       | `docs/history-port/`    | Tasks 1 to 4: how the code moved to the Effect library                       |
| [History: loader](#history-loader)   | `docs/history-loader/`  | Tasks 5, 6, 7, 9 and 10: how the code that finds and reads souls was rebuilt |
| [History: testing](#history-testing) | `docs/history-testing/` | Task 8: how the tests stopped depending on each other and on one machine     |

The first four areas describe the extension, and they change together with the code. The other four are records of past work. They stay as they were written, so the code, the file names and the line numbers in them can be out of date.

## Decisions

An architecture decision record (ADR) explains one decision: the problem, the choice, the options that were turned down, and what follows from it.

| ADR                                                                 | Decision                                                                                                                                                  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0001](adr/0001-heartbeat-anchors-to-activation.md)                 | The heartbeat count starts when a soul becomes active, not when the session starts.                                                                       |
| [0002](adr/0002-manual-soul-heartbeat-command.md)                   | The command `/soul-heartbeat` sends a heartbeat at once and does not move the schedule.                                                                   |
| [0003](adr/0003-one-soul-per-session-with-a-pinned-prompt-block.md) | Each session has its own soul. Its text in the system prompt stays the same, a changed soul comes as a message, and a compaction restarts the heartbeats. |
| [0004](adr/0004-omp-is-the-only-host.md)                            | The extension runs only in OMP, from version 19 on, and not in Pi any more.                                                                               |
| [0005](adr/0005-how-the-plugin-reads-soulspec.md)                   | How the extension finds a soul, which files it reads, and which parts reach the model.                                                                    |

## Architecture

| Doc                                                                           | What it holds                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [Architecture overview](architecture/architecture-overview.md)                | The modules, the state of a session, the events, the commands and the errors                                  |
| [Type-cast policy](architecture/architecture-type-safety.md)                  | What to use instead of a type cast, and where a cast is fine                                                  |
| [Heartbeat wedge triage](architecture/architecture-heartbeat-wedge-triage.md) | A record of the bug behind ADR 0001: heartbeats could stop for the rest of a session. Version 1.1.0 fixed it. |

## Code rationale

Reasons that would make a long code comment go here.

| Doc                                                         | Source file                               | What it explains                                                                                          |
| ----------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [Commands](code-rationale/code-rationale-commands.md)       | `src/commands.ts`                         | How `/soul --heartbeat` checks its value, and why tab completion reads from memory                        |
| [Errors](code-rationale/code-rationale-errors.md)           | `src/errors.ts`                           | Why the loader shows only one kind of error to its callers                                                |
| [Events](code-rationale/code-rationale-events.md)           | `src/events.ts` and `src/session-soul.ts` | How the turns are counted, when a message may go out, and how the extension knows what the model has read |
| [Event tests](code-rationale/code-rationale-events.test.md) | `tests/events.test.ts`                    | How the tests run the whole extension, and where each expected turn number comes from                     |
| [Types](code-rationale/code-rationale-types.md)             | `src/types.ts`                            | Why some fields of a manifest are strict and others are not                                               |

## Reviews

Three reviews of the first version that used Effect, all from 15 May 2026.

| Doc                                                       | What it checks                                          |
| --------------------------------------------------------- | ------------------------------------------------------- |
| [Code quality](reviews/reviews-code-quality.md)           | Dead code, names, duplication and file structure        |
| [Runtime safety](reviews/reviews-runtime-safety.md)       | Cancellation, error handling, the cache and file access |
| [SoulSpec compliance](reviews/reviews-spec-compliance.md) | How well the code followed SoulSpec 0.5                 |

## How to read the history

The three history areas hold the working papers of ten tasks from May 2026, TP-001 to TP-010. AI agents wrote them step by step. Most file names say who wrote the page:

- A **scout** lists what the code does at that time.
- A **researcher** collects patterns from other projects and compares options.
- An **oracle** looks for mistakes in the work of the others.
- A **context builder** or a **planner** writes the plan. Its name is often "handoff plan".
- A **worker** makes the change, and **reviewers** check it.
- A **synthesis** sums up several steps. When a task has one, it is the best place to start.

The text of these pages uses older file names. For example, `docs/TP-006/00-synthesis.md` is now `history-loader-TP-006-00-synthesis.md`. Some commits that the pages name, such as `0097cb1`, are not in this repository.

## History: port

The extension began as a port of [`@vtstech/pi-soul`](https://pi.dev/packages/@vtstech/pi-soul). These tasks moved its code to [Effect](https://effect.website), a TypeScript library for typed errors, services and resources.

### TP-001 and TP-002: write the port

| Doc                                                                                                                   | What it holds                                                         |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [Implementation strategy](history-port/TP-001-002/history-port-TP-001-002-implementation-strategy-20260515T110654.md) | The approach, its risks and the open questions                        |
| [Final plan](history-port/TP-001-002/history-port-TP-001-002-final-handoff-plan-20260515T110654.md)                   | Every step of both tasks                                              |
| [Review: correctness](history-port/TP-001-002/history-port-TP-001-002-review-correctness-20260515T113446.md)          | Compares the tools, commands and events of the port with the original |
| [Review: structure](history-port/TP-001-002/history-port-TP-001-002-review-structure-20260515T112916.md)              | How the files depend on each other, and how easy they are to test     |
| [Review: type safety](history-port/TP-001-002/history-port-TP-001-002-review-typesafety-20260515T113446.md)           | The TypeScript errors in the port and their causes                    |

### TP-003: check the port

| Doc                                                                                                   | What it holds                                              |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [Patterns audit](history-port/TP-003/history-port-TP-003-patterns-audit-20260515T115244.md)           | How the port uses Effect, and how it copes with failures   |
| [SoulSpec compliance](history-port/TP-003/history-port-TP-003-spec-compliance-20260515T115244.md)     | Compares the port with SoulSpec 0.5, field by field        |
| [Validation strategy](history-port/TP-003/history-port-TP-003-validation-strategy-20260515T115244.md) | Known faults, what to test first, and a list of edge cases |

### TP-004: handle errors without `try/catch`

| Doc                                                                                                                             | What it holds                                                  |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [External reference](history-port/TP-004/parallel-handoff-plan/history-port-TP-004-parallel-handoff-plan-external-reference.md) | How Effect code returns errors to its host without `try/catch` |
| [Local context](history-port/TP-004/parallel-handoff-plan/history-port-TP-004-parallel-handoff-plan-local-context.md)           | The 15 `try/catch` blocks in the code at that time             |
| [Final plan](history-port/TP-004/parallel-handoff-plan/history-port-TP-004-parallel-handoff-plan-final-handoff-plan.md)         | How to replace them, file by file                              |

## History: loader

The loader is the module that finds souls on the disk, reads their files and checks them. Its code is in `src/loader.ts`.

### TP-005: a new interface for the loader

| Doc                                                                                                                                 | What it holds                                                |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Plan, version 1](history-loader/TP-005/history-loader-TP-005-handoff-plan.md)                                                      | Four new methods. The old ones stay as thin wrappers.        |
| [Plan, version 2](history-loader/TP-005/history-loader-TP-005-v2-handoff-plan.md)                                                   | Takes in the findings of steps 4 to 6                        |
| [Plan, version 3](history-loader/TP-005/history-loader-TP-005-v3-handoff-plan.md)                                                   | Removes the old methods                                      |
| [Plan, version 4](history-loader/TP-005/history-loader-TP-005-v4-final-plan.md)                                                     | The final plan, which became the new loader                  |
| [Step 1: researcher](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-01-researcher.md)                | SoulSpec 0.5, and ways to cache in Effect                    |
| [Step 2: context builder](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-02-context-builder.md)      | The old loader and the code that uses it                     |
| [Step 3: synthesis](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-03-synthesis.md)                  | Version 1 of the plan in the words of this step              |
| [Step 4: scout](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-04-scout.md)                          | The cache, the callers and the path lookup of the old loader |
| [Step 5: researcher](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-05-researcher.md)                | Effect patterns for the new loader                           |
| [Step 6: oracle](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-06-oracle-challenge.md)              | Weak points of version 1                                     |
| [Step 7: planner](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-07-planner.md)                      | Version 2 of the plan in the words of the planner            |
| [Step 8: scout](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-08-scout-breaking-audit.md)           | What version 3 changes against version 2                     |
| [Step 9: researcher](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-09-researcher-best-practices.md) | One line: a status note                                      |
| [Step 10: oracle](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-10-oracle-breaking-challenge.md)    | The differences between versions 2 and 3, with the reasons   |
| [Step 11: planner](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-11-planner-v3-validation.md)       | Checks version 3 against the goals and the findings          |
| [Step 12: oracle](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-12-oracle-drift-audit.md)           | Checks the claims of versions 1 to 3 against the code        |
| [Step 13: planner](history-loader/TP-005/subagent-outputs/history-loader-TP-005-subagent-outputs-13-planner-v4.md)                  | Version 4 of the plan in the words of the planner            |

### TP-006: review the new loader

| Doc                                                                                               | What it holds                                             |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| [Synthesis](history-loader/TP-006/history-loader-TP-006-00-synthesis.md)                          | What the three reviewers found, sorted by priority        |
| [Review 1: the plan](history-loader/TP-006/history-loader-TP-006-01-plan-compliance-review.md)    | Whether the code follows the plan. All 14 checks pass.    |
| [Review 2: Effect](history-loader/TP-006/history-loader-TP-006-02-effect-ts-review.md)            | Whether the code uses Effect and handles errors correctly |
| [Review 3: cache and tests](history-loader/TP-006/history-loader-TP-006-03-cache-tests-review.md) | The cache, the edge cases and the quality of the tests    |
| [Oracle](history-loader/TP-006/history-loader-TP-006-04-oracle-assessment.md)                     | Checks the findings of the three reviewers                |
| [Plan](history-loader/TP-006/history-loader-TP-006-05-handoff-plan.md)                            | The faults and how to fix them                            |

### TP-007: tests that hide errors

Some tests turned every error into `null`. When such a test failed, nobody could see why.

| Doc                                                                                                | What it holds                                            |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [Synthesis](history-loader/TP-007/history-loader-TP-007-00-synthesis.md)                           | The question, the findings and the next step             |
| [Step 1: researcher](history-loader/TP-007/history-loader-TP-007-01-researcher-source-patterns.md) | How the Effect project itself tests for errors           |
| [Step 2: scout](history-loader/TP-007/history-loader-TP-007-02-scout-codebase-inventory.md)        | Every place that hides an error, and a list of all tests |
| [Step 3: researcher](history-loader/TP-007/history-loader-TP-007-03-researcher-tradeoffs.md)       | Options to replace the pattern                           |
| [Step 4: oracle](history-loader/TP-007/history-loader-TP-007-04-oracle-challenge.md)               | Checks the findings against the code                     |
| [Step 5: context builder](history-loader/TP-007/history-loader-TP-007-05-context-builder.md)       | The plan in the words of the context builder             |
| [Step 6: plan](history-loader/TP-007/history-loader-TP-007-06-handoff-plan.md)                     | The approved plan                                        |
| [Step 7: worker](history-loader/TP-007/history-loader-TP-007-07-worker-implementation.md)          | What changed in the tests                                |

### TP-009: error handling in the loader

| Doc                                                                                                                                                   | What it holds                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [Step 1: researcher](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-01-researcher-external.md)                                         | Which catch function of Effect belongs where           |
| [Step 2: scout](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-02-scout-local.md)                                                      | The places in the loader that handle errors            |
| [Step 3: researcher](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-03-researcher-tradeoffs.md)                                        | Options for each of these places                       |
| [Step 4: synthesis](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-04-synthesis-delegate.md)                                           | Sums up steps 1 to 3 and proposes the changes          |
| [Step 5: oracle](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-05-oracle-challenge.md)                                                | Where these findings contradict each other or the code |
| [Step 8: worker](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-08-worker-implementation.md)                                           | The four changes to the loader                         |
| [Step 9: reviewer](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-09-reviewer-correctness.md)                                          | Correctness                                            |
| [Step 10: reviewer](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-10-reviewer-patterns.md)                                            | Use of the Effect patterns                             |
| [Step 11: reviewer](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-11-reviewer-simplicity.md)                                          | Simplicity of the new code                             |
| [Step 12: synthesis](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-12-synthesis-delegate.md)                                          | Sums up the three reviews                              |
| [Progress](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-progress.md)                                                                 | The task list of the researchers                       |
| [Status note](history-loader/TP-009/fc7c5879/history-loader-TP-009-fc7c5879-context.md)                                                               | One line                                               |
| [First helper: researcher](history-loader/TP-009/fc7c5879/parallel-0/0-researcher/history-loader-TP-009-fc7c5879-parallel-0-0-researcher-research.md) | A shorter text of step 1                               |
| [Second helper: scout](history-loader/TP-009/fc7c5879/parallel-0/1-scout/history-loader-TP-009-fc7c5879-parallel-0-1-scout-context.md)                | A summary of step 2                                    |
| [Third helper: researcher](history-loader/TP-009/fc7c5879/parallel-0/2-researcher/history-loader-TP-009-fc7c5879-parallel-0-2-researcher-research.md) | A summary of step 3                                    |

### TP-010: repeated code in the loader

| Doc                                                                                                                                                   | What it holds                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [Step 1: researcher](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-01-researcher-external.md)                                         | How Effect code avoids repeated error handling |
| [Step 2: scout](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-02-scout-local.md)                                                      | Repeated and needless code in the loader       |
| [Step 3: researcher](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-03-researcher-tradeoffs.md)                                        | Options and their risks                        |
| [Step 4: synthesis](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-04-synthesis-delegate.md)                                           | Sums up steps 1 to 3 and proposes the changes  |
| [Step 5: oracle](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-05-oracle-challenge.md)                                                | What the research got wrong                    |
| [Step 6: context builder](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-06-context-builder.md)                                        | Checks steps 1 to 5 against the code           |
| [Step 7: plan](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-07-handoff-plan.md)                                                      | The plan for the worker                        |
| [Step 8: worker](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-08-worker-implementation.md)                                           | The changes to the loader                      |
| [Step 9: reviewer](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-09-reviewer-correctness.md)                                          | Correctness                                    |
| [Step 10: reviewer](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-10-reviewer-dry.md)                                                 | Whether the repeated code is gone              |
| [Step 11: reviewer](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-11-reviewer-simplicity.md)                                          | Simplicity of the new code                     |
| [Step 12: synthesis](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-12-synthesis-delegate.md)                                          | Sums up the three reviews                      |
| [Progress](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-progress.md)                                                                 | The task list of the scout                     |
| [Context builder's summary](history-loader/TP-010/de209a3f/history-loader-TP-010-de209a3f-context.md)                                                 | A summary of steps 6 and 7                     |
| [First helper: researcher](history-loader/TP-010/de209a3f/parallel-0/0-researcher/history-loader-TP-010-de209a3f-parallel-0-0-researcher-research.md) | A summary of step 1                            |
| [Second helper: scout](history-loader/TP-010/de209a3f/parallel-0/1-scout/history-loader-TP-010-de209a3f-parallel-0-1-scout-context.md)                | A summary of step 2                            |
| [Third helper: researcher](history-loader/TP-010/de209a3f/parallel-0/2-researcher/history-loader-TP-010-de209a3f-parallel-0-2-researcher-research.md) | A summary of step 3                            |

### Loose notes about the loader

These pages lay in the root folder of the repository. Six of them are copies of pages from TP-005.

| Doc                                                                                   | What it holds                                          |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [Code context](history-loader/history-loader-context.md)                              | Every branch in the loader, and how the tests cover it |
| [Research](history-loader/history-loader-research.md)                                 | Effect patterns that replace long `if/else` chains     |
| [Progress](history-loader/history-loader-progress.md)                                 | A review of the new loader from TP-005                 |
| [Oracle: findings](history-loader/history-loader-oracle-findings.md)                  | Seven weak points of the first plan for TP-005         |
| [Oracle: questions](history-loader/history-loader-oracle-challenge.md)                | A summary of the weak points, with five questions      |
| [Oracle: version 3](history-loader/history-loader-oracle-breaking-challenge.md)       | A copy of TP-005, step 10                              |
| [Oracle: drift audit](history-loader/history-loader-oracle-drift-audit.md)            | A copy of TP-005, step 12                              |
| [Researcher: findings](history-loader/history-loader-researcher-findings.md)          | A copy of TP-005, step 5                               |
| [Researcher: status note](history-loader/history-loader-researcher-best-practices.md) | A copy of TP-005, step 9                               |
| [Scout: findings](history-loader/history-loader-scout-findings.md)                    | A copy of TP-005, step 4                               |
| [Scout: version 3](history-loader/history-loader-scout-breaking-audit.md)             | A copy of TP-005, step 8                               |

## History: testing

### TP-008: tests that depend on each other

The tests shared one cache, and they passed only on a machine that had a certain soul installed.

| Doc                                                                                                    | What it holds                                     |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| [Synthesis](history-testing/TP-008/history-testing-TP-008-00-synthesis.md)                             | The 31 weak spots in the tests, and the next step |
| [Step 1: researcher](history-testing/TP-008/history-testing-TP-008-01-researcher-external-patterns.md) | How Effect projects keep their tests apart        |
| [Step 2: scout](history-testing/TP-008/history-testing-TP-008-02-scout-codebase-inventory.md)          | Every weak spot, with its place in the code       |
| [Step 3: researcher](history-testing/TP-008/history-testing-TP-008-03-researcher-tradeoffs.md)         | Options for each problem                          |
| [Step 4: oracle](history-testing/TP-008/history-testing-TP-008-04-oracle-audit.md)                     | What the research missed                          |
| [Step 4: plan](history-testing/TP-008/history-testing-TP-008-04-handoff-plan.md)                       | The approved plan                                 |
| [Note on the plan](history-testing/TP-008/history-testing-TP-008-handoff-plan.md)                      | Which points of the oracle went into the plan     |
| [Step 5: worker](history-testing/TP-008/history-testing-TP-008-05-worker-implementation.md)            | What changed in the tests                         |
| [Step 6: reviewer](history-testing/TP-008/history-testing-TP-008-06-reviewer-correctness.md)           | Correctness                                       |
| [Step 7: reviewer](history-testing/TP-008/history-testing-TP-008-07-reviewer-tests.md)                 | Quality of the new tests                          |
| [Step 8: reviewer](history-testing/TP-008/history-testing-TP-008-08-reviewer-typesafety.md)            | Type safety                                       |
| [Progress, first list](history-testing/TP-008/8db4a67b/history-testing-TP-008-8db4a67b-progress.md)    | An empty task list                                |
| [Progress, second list](history-testing/TP-008/8ddaa37e/history-testing-TP-008-8ddaa37e-progress.md)   | An empty task list                                |

## Change a doc

- The files in `docs/` are the source. When the GitHub wiki is on, CI copies them to it, and this page becomes its Home page.
- Change a doc here and not in the wiki. An edit in the wiki comes back as a pull request, and that pull request also touches most of the other docs, although nobody changed them.
- Change a doc in the same pull request as the code that it explains.
- Give a new doc a file name that no other doc has, whatever its folder, because the wiki has no folders. Start the name with its area, such as `architecture-overview.md`. An ADR starts with the next free number.
- Add a row for the new doc to this page.
- Leave the reviews and the history as they are.
- Edit the glossary in `docs/GLOSSARY.md`. The `GLOSSARY.md` in the root folder is only a link to it.
