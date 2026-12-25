# Constraints

This is the quality bar of the repository. Only the maintainer may lower it.

## Numbers

| What | Bar | Check | Owner |
| --- | --- | --- | --- |
| Format and lint errors | 0 | `vp check` | The pre-commit hook |
| Type errors | 0 | `bunx tsc --noEmit` | The gate |
| Failing tests | 0 | `bun run test` | The gate |
| Skipped tests | 0 | `vp check` | The pre-commit hook |
| Suppressions | 0 | The floor guard | The gate |
| Complexity of a function | 15 | `vp check` | The pre-commit hook |
| Cognitive complexity of a function | 15 | `vp check` | The pre-commit hook |
| Code lines in a file | 500 | `vp check` | The pre-commit hook |
| Coverage of statements, branches, functions and lines | 100 | `bun run test --coverage` | CI |
| Mutation score | 100 | `vp run test.mutation` | CI |

The first five were 0 on 2026-12-24. The next three are upper limits, and no file was over them on 2026-12-25. The last two are percentages and lower limits.

- **Lint errors** include warnings: `denyWarnings` in `vite.config.ts` makes `vp check` fail on them. The rules are the Ultracite presets `core`, `vitest`, `anti-slop` and `landmines`, and the plugins `github`, `jsdoc`, `sonarjs` and `tsdoc`.
- **Code lines** leave out blank lines and comments.
- **Skipped tests** are lint errors too: `vite.config.ts` forbids `.skip`, `.skipIf`, `.runIf`, `.todo` and `.only` in `*.test.ts`, `*.test-utils.ts` and `test/`.
- **Suppressions** are comments that turn a check off, such as `@ts-ignore` or `oxlint-disable`.
- **Coverage** counts the production files in `.pi/` and `src/`. The limits are in `vite.config.ts`.
- **The mutation score** is the share of mutants that the tests detect. A mutant is a copy of the code with one small change. The limit is in `stryker.config.json`.
- **Mutants that no test decides** are not allowed. No mutant may end in a timeout. A runtime error is allowed only for a static mutant that stops a module from loading. Stryker does not fail on either of them, but CI fails on a timeout and on a runtime error of a mutant that is not static.
- **The pre-commit hook** repairs and checks the staged files. The gate keeps the same command and runs it on all files.
- **The gate** is `gate run` of the `go` skill. Its commands are in `.go-factory.json`. It runs mutation tests only on the changed files.
- **CI** is `.github/workflows/ci.yml`. It runs on each pull request, on each push to `main`, and by hand. The job `checks` runs `vp check`, `bunx tsc --noEmit` and `bun run test --coverage`. The job `mutation` runs the mutation tests in four parts. The job `ci` passes only when both of them passed. CI does not run the floor guard.
- **The required check** is `ci`. `main` requires it once the maintainer has applied the ruleset. Admins can bypass it for a release.
- **A pull request from `wiki-sync`** starts no check by itself, because the workflow token opens it. Push one commit to its branch to start `ci`.
- **The floor guard** is a part of the gate. It compares a branch with `main`, and fails on a new suppression or a deleted test. It does not count `it.effect` tests, so review must look for deleted ones.

## Project rules

1. **No session state at module level.** A session and its subagents run in one process. With shared state, they take heartbeats from each other. Owner: review.
2. **Never join, change or reorder the system prompt blocks of OMP.** The soul is one more block at the end, so the provider's prompt cache stays valid. Owner: `bun run test`.
3. **`src/` and `.pi/` import OMP's packages, `@oh-my-pi/*`, only with `import type`.** A production install does not contain them, and the code must not depend on OMP supplying them. Owner: `vp check`.
4. **No `enum`.** Use string literals. Owner: the type check, through `erasableSyntaxOnly` in `tsconfig.json`.

## Gates that are off

Before its date, turn the gate on or give it a new reason and date.

- **Separate format and lint slots**, until 2027-03-24. `vp check` runs both, so `.go-factory.json` turns them off.
- **Dead code**, until 2027-03-24. Knip is not installed. The type check finds unused locals and parameters, but no unused exports.
- **Security scan**, until 2027-03-24. The repository has no scanner of its own. The gate would run any scanner that it finds on the machine, so `.go-factory.json` turns this one off.
- **End-to-end tests**, until 2027-03-24. The plugin has no web page, so this slot of the gate has no command. `bun run test` has tests with real OMP sessions, and CI runs them.
- **Import rules of the gate**, until 2027-03-24. The only import rule is project rule 3, and `vp check` owns it.
