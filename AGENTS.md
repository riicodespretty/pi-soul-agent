<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs (`describe`, `it`/`test`, `expect`, `vi`, hooks) from `vite-plus/test`, not from `vitest` or `@jest/globals`. A single `vite-plus` install provides them; `vp test` resolves its bundled Vitest 5 even if `vitest` is not in `package.json`, so run `tsc` and `vp lint` to catch leftover `vitest` imports that npm hoisting masks.

- Keep test configuration in the `test` block of `vite.config.ts` and remove `vitest.config.*` — Vitest loads `vitest.config.*` before `vite.config.ts` and ignores `test` settings in `vite.config.ts` while it exists.
- Custom matchers (`expect.extend`): declare methods directly on `interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>` inside `declare module 'vite-plus/test'` with `import 'vite-plus/test'`. Keeping `declare module 'vitest'` requires a direct `vitest` dependency pinned to Vite+'s exact bundled version. Return `R` for synchronous matchers and `Promise<void>` for asynchronous matchers. Avoid legacy `Assertion<T>` declarations that return the received type, `unknown` or `any`. Keep generic defaults identical or `tsc` reports `TS2428`.
- Register jest-dom matchers with `import '@testing-library/jest-dom/vitest'` in a file listed in `test.setupFiles` or in each test file that uses them. The root entry targets Jest. For type checking, include the TypeScript setup file in `tsconfig.json` or add `@testing-library/jest-dom/vitest` to `compilerOptions.types`. The `types` entry loads declarations only. With jest-dom `<8` or `TS2428`/`TS2320` in `node_modules` `.d.ts` files, set `skipLibCheck: true` and verify matcher types in `.ts` files with `@ts-expect-error` probes. For global test types without a direct `vitest` dependency, use `"vite-plus/test/globals"` in `tsconfig.json` `types` instead of `"vitest/globals"`.
- Migrating from Jest? Follow `node_modules/vite-plus/docs/guide/migrate-jest.md`: `vp migrate` does not convert Jest tests or config. Move `jest.config.*` into `test` in `vite.config.ts` (merge `setupFiles` + `setupFilesAfterEnv` into `test.setupFiles`), convert `jest.*` to `vi` from `vite-plus/test`, rewrite `moduleNameMapper` aliases/extension regexes (anchor with `^.*` and absolute paths), remove `'jest'` from `tsconfig` `types`, and uninstall `jest`, `ts-jest`/`babel-jest`, `@types/jest`, and `jest-environment-*`.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

# Project Guide (pi-soul-agent)

An extension for the OMP coding agent: activates a "SoulSpec" persona, a soul, adds it to the system prompt, and reminds the agent of it with heartbeats. It began as an Effect port of `@vtstech/pi-soul` — match Effect idiom (services, layers, `Schema`, typed errors, `ManagedRuntime`); it is a stated goal, not incidental.

Read `CONSTRAINTS.md` before you change code. It has the quality bar and the project rules.

## Design docs live in `docs/`

`docs/` is the source of truth. When the GitHub wiki is on, CI copies `docs/` to it. Start with `docs/README.md`: it describes each area and links every doc. The words that the code uses are in `docs/GLOSSARY.md`, and the decisions are in `docs/adr/`.

- Change a doc in `docs/` and not in the wiki. An edit in the wiki comes back as a pull request that also touches most of the other docs, although nobody changed them.
- Change a doc in the same pull request as the code that it explains. Add a row for a new doc to `docs/README.md`.
- A decision becomes an ADR. A reason that is too long for a code comment goes to `docs/code-rationale/`.
- Every file name in `docs/` is unique, whatever its folder, because the wiki has no folders. A name starts with its area, such as `architecture-overview.md`. An ADR starts with its number.
- Edit the glossary in `docs/GLOSSARY.md`. The root `GLOSSARY.md` is only a link to it.
- `docs/reviews/` and `docs/history-*/` are records of past work. Leave them as they are.

## Commands

```bash
vp install                                        # after each pull
vp check                                          # format, lint and types; --fix repairs the first two
bunx tsc --noEmit                                 # types, checked by TypeScript itself
bun run test                                      # all tests
bun run test src/events.test.ts                   # one file
bun run test --exclude test/host.test.ts          # without the real OMP sessions, which take the most time
bun run test --coverage                           # all tests with coverage, about half a minute
vp run test.mutation                              # mutation tests of all files, six to eight minutes
vp run test.mutation --mutate src/loader.ts       # mutation tests of one file
omp --no-extensions --extension .pi/extensions/soul.ts   # OMP with this checkout and no installed plugin
```

- `bun test` is another command. It starts Bun's own test runner, which cannot run these tests.
- Coverage and the mutation score must be 100. The reports are in `coverage/` and `reports/mutation/`, and git ignores both.
- A Stryker worker leaves out `test/`, so only the unit tests in `src/` can detect a mutant.
- `// Stryker disable` is not allowed, because it is a suppression. Add a test for what a user or a caller can see, or remove the code that has no effect.
- There is no build and no dev server. OMP runs the TypeScript files.
- The config of Ultracite is a part of `vite.config.ts`. There is no `oxlint.config.ts` and no `oxfmt.config.ts`.
- `typescript` stays at version 6, because the lint plugins `github` and `sonarjs` do not load with version 7. `vp check` checks the types with version 7 all the same. `bunx ultracite doctor` does not notice a plugin that does not load, so run `vp check` after each upgrade.
- An automatic lint fix can change types and results. Run `bunx tsc --noEmit` and the tests after `vp check --fix`.
- The formatter leaves out `docs/reviews/`, `docs/history-*/`, `test/fixtures/` and this file. `vp install` writes the Vite+ block of this file with its own line breaks.
- OMP does not load `.pi/extensions` of a project by itself.

## Architecture — module map

| File                       | Role                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `.pi/extensions/soul.ts`   | Entry. OMP calls it once per open session. Makes the runtime and the session state, registers commands and handlers                       |
| `src/runtime.ts`           | `makeRuntime(logger)`: a `ManagedRuntime` with the two services over Node's file system and path module; type `AppRuntime`                |
| `src/session-soul.ts`      | `makeSoulSession()`: ALL state of one session — its soul, the pinned prompt block, the heartbeat count — and which message the model gets |
| `src/events.ts`            | Handlers for `session_start`, `session_switch`, `session_clear`, `session_compact`, `before_agent_start`, `turn_end`. They hold no state  |
| `src/commands.ts`          | Commands `soul`, `soul-list`, `soul-info`, `soul-heartbeat` (registered without `/` prefix), tab completion, `notifyFailure`              |
| `src/loader.ts`            | `SoulSpecLoader` service: `list()` finds all souls and cannot fail, `load(name, level)` reads one. No cache                               |
| `src/persistence.ts`       | `ActiveSoulPersistence` service: saves, loads and clears the default soul in `~/.pi/agent/.active-soul.json`                              |
| `src/system-prompt.ts`     | pure `buildSystemPrompt(manifest, level = 2)` and `lawLines(manifest)`                                                                    |
| `src/heartbeat-notice.ts`  | `heartbeatMessage(text)` and the type `HiddenMessage`                                                                                     |
| `src/types.ts`             | Effect `Schema` — SOURCE OF TRUTH for every soul.json shape                                                                               |
| `src/errors.ts`            | `ManifestParseError`, `FileSystemError`, `SoulLoadError`; the loader gives out only the last one                                          |
| `src/services/soul-fs.ts`  | `expandHome`, `parseManifest`, `readJsonFile`, `readSoulFile` (refuses a link that leads out of the soul folder). Only regular files      |
| `src/logger.ts`            | `loggerLayer(logger)`: Effect logs go to OMP's log file, never to the terminal                                                            |
| `src/helpers/notify-ui.ts` | `notifyUI`: the only way to show a notice. `printableText`: for soul text that OMP shows in another way. `describeCause`                  |

`docs/architecture/architecture-overview.md` says how they work together.

### Event-handler bridge (the repeated seam)

Each handler asks the session state or a service for an Effect, maps the result to a notice or to the answer that OMP expects, and runs it with `runtime.runPromise`. If the Effect can fail, `notifyFailure(ctx, headline)` turns the failure into an error notice. Only the notice of a new session runs with `runtime.runFork`, because it must come after the handler: see `docs/code-rationale/code-rationale-events.md`.

## Gotchas

- `tsconfig` sets `erasableSyntaxOnly: true` ⇒ **no `enum`**. Use `S.Literals([...])`, as `src/types.ts` does.
- A session and its subagents share one process. Put session state into `src/session-soul.ts`, never at module level.
- **The `turn_end` handler must not pause.** OMP does not wait for it, so a file read there makes every message late. See `docs/code-rationale/code-rationale-events.md`.
- **No handler for `tool_call`, `tool_result` or the tool approvals.** One such handler turns off OMP's early start of subagents for every user. A host scenario checks it.
- Souls load from eight ordered folders, **first match wins**: `SOUL_SEARCH_PATHS` in `src/loader.ts`. The key of a soul is its folder name, and the name in its manifest can differ. The saved default soul is an exception: `loadSaved` reads it only from its `origin`, or only from the five home folders when the file has no `origin`.
- `/soul-list` leaves out a broken soul and logs it to `~/.omp/logs/`. `/soul <name>` shows the reason.
- `/soul <name>` loads level 2 when no level is given, and heartbeats need level 3.
- `vitest` in `package.json` must stay at the version that `vite-plus` uses. `@vitest/coverage-v8` must have the same version as `vitest`.

## Testing pattern

The Vite+ block above asks for test imports from `vite-plus/test`. This repository does not follow that: import test APIs from `@effect/vitest` or `vitest`. `@effect/vitest` adds `it.effect` and needs `vitest`, so `vitest` is a dependency here anyway, and `vite-plus/test` is only a second name for it.

The tests use the real services on real files. Nothing mocks the file system.

- A unit test is beside its module, such as `src/loader.test.ts`. Its helpers are in a `*.test-utils.ts` file. `test/` is only for the tests in real OMP sessions and for `test/fixtures/`. The package contains none of them.
- `stubFolders(files)` in `src/folders.test-utils.ts` maps the home folder and the working folder to new temporary folders that hold only `files`.
- `createFakeHost()` in `src/fake-host.test-utils.ts` is one fake OMP session. It sends events and commands to the extension, and records what the user sees and what the model gets.
- `inOrder(items, step)` in `src/in-order.test-utils.ts` runs steps one after the other. Use it in place of `await` in a loop, which is a lint error.
- `src/compatibility.test.ts` runs a complete soul from `test/fixtures/` through all levels and commands.

### Tests in real OMP sessions

`test/host.test.ts` runs the scenarios of `test/host/harness.ts` in real OMP sessions with OMP's mock model. Use a scenario for what the fake host cannot show: when a message reaches the model, what a compaction leaves over, and how many calls a run needs.

To add one, write it into `soul-scenarios`, `beat-scenarios` or `compaction-scenarios.test-utils.ts` in `test/host/`. `steps.test-utils.ts` has shared steps, and `session.test-utils.ts` opens the sessions. TypeScript then asks for its process number in `PROCESS_OF` in `test/host.test.ts`. The processes run at the same time, so choose the one with the least to do.

To run the harness by hand:

```bash
bun="$(bun -p process.execPath)"
HOME="$(mktemp -d)" "$bun" test/host/harness.ts --scenario "/clear puts the soul of the session into the head"
```

- It prints one line of JSON for each scenario, with the reason if it failed. Without `--scenario`, it runs all of them.
- `HOME` must be a new folder in the temporary folder of the system, because the scenarios write to it. The harness refuses any other.
- The first line finds the real `bun`. The `bun` of Vite+ is a small starter that downloads its runtime again for each new `HOME`.
- To test another version of the plugin, put the path of its `.pi/extensions/soul.ts` before `--scenario`.

<!-- BEGIN:ultracite-agent-rules -->

# Ultracite

This project lints and formats its code with Ultracite, which runs Oxlint + Oxfmt. The linter enforces the rules, so they aren't listed here. Run it and fix what it reports.

## Commands

- `bunx ultracite fix` formats the code and applies the fixes the linter can make itself.
- `bunx ultracite check` reports what's left and changes nothing.
- `bunx ultracite doctor` checks the setup when a command won't run.

`fix` and `check` take file paths, such as `bunx ultracite fix src/app.ts`. Use these commands instead of calling the linter or formatter directly, so the project's config applies.

## After you edit code

1. Run `fix` on the files you changed. Don't format by hand or with another tool.
2. Change the code to resolve whatever it still reports.
3. Run `check` on those files before you call the work done.

Leave problems in code you didn't touch, and say that you saw them.

## Fixing what it reports

- Fix the code, not the report. Write it the way the rule asks. Rewording a comment, renaming something or splitting a string until the rule stops matching isn't a fix.
- Don't add a disable comment, change the lint config, or use `any` or a type assertion to get past a rule, unless you're asked to.
- When a rule reports a bug, such as a promise nobody awaits, fix the behavior instead of hiding it.
- If a fix would change what the code does and that may not be wanted, stop and ask. Adding a hook dependency changes when an effect runs, making a lazy `import()` static changes when a module loads, and hoisting a regex with the `g` flag shares its position between calls.
- If the usual fix doesn't fit, leave the code and say why: a TODO that's still true, a long function that reads clearly from top to bottom, an order the code depends on.
- Make a clickable `<div>` a `<button>` or a link. Don't give the `<div>` a `role` and a key handler.
- Break an import cycle by moving the shared code into a module both sides import.

Configuration, presets and upgrades are covered by the `ultracite` skill, if you have it, and by https://www.ultracite.ai/llms.txt.

<!-- END:ultracite-agent-rules -->
