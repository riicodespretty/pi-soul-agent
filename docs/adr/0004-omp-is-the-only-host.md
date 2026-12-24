# OMP is the only host

Status: accepted, implemented for [#9](https://github.com/riicodespretty/pi-soul-agent/issues/9). 2026-12-24.

## Context

The extension began as a port of [`@vtstech/pi-soul`](https://pi.dev/packages/@vtstech/pi-soul), which is made for the Pi coding agent. Up to version 1.2.1 the package named upstream Pi (`@earendil-works/pi-coding-agent`) as its host, although its README already recommended [OMP](https://omp.sh). OMP loads the same kind of extension, but its API has moved away from the one of Pi:

- `before_agent_start` gets the system prompt as a list of blocks. Pi gives one text. The code for Pi joined the blocks of OMP into one.
- `session_start` has no `reason` in OMP. The old handler looked for one, so it did nothing.
- OMP never sends `resources_discover`.
- OMP wants an answer to a tab completion at once. Pi also takes a promise.
- The design of [ADR 0003](0003-one-soul-per-session-with-a-pinned-prompt-block.md) needs `aside` messages, the event `session_clear` and the `revive` reason. OMP 19.0.0 has them. Pi 1.10.0 has none of them.

## Decision

The package supports OMP only, from version 19.0.0.

- `package.json` names the entry file under the key `omp`. The key `pi` is gone.
- `@oh-my-pi/pi-coding-agent` is an optional peer dependency. The user already has the host, because the host runs the plugin. With a required peer, the install of 1.2.1 put a second host with all its packages next to the plugin.
- The same package is a dev dependency, for the types and for the tests that run real OMP sessions. `src/` and `.pi/` import only types from it, so the plugin runs without it.
- The entry file `.pi/extensions/soul.ts`, the file `~/.pi/agent/.active-soul.json` with the default soul, and the search folders `~/.pi/agent/souls` and `.pi/souls` keep their names. Users keep their souls, their default soul and their links to the entry file when they update.

## Considered options

- **Support Pi and OMP** (rejected). Each handler would need two forms, and each test two hosts. The messages of ADR 0003 would need a second design, because Pi has no `aside`.
- **Move the entry file and the default soul to OMP's folders** (rejected). Every user would need a migration, and none of them would gain anything from it.

## Consequences

- Upstream Pi no longer works. This breaks the package for its users, so it needs a new major version.
- TypeScript checks the entry file against the types of OMP.
- OMP does not look for extensions in the `.pi/extensions` folder of a project. It loads the plugin when it is installed, or when `--extension` names the entry file.
- The tests in real OMP sessions use modules of OMP that are not part of its extension API. A new version of OMP can break these tests without a fault in the plugin.
