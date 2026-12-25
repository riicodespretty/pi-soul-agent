# Type-cast policy

A cast such as `value as Soul` tells TypeScript what a value is, and nothing checks it. When the value is something else, the error shows up later and in another place. So the production files in `src/` and `.pi/` have no casts except `as const`, and new code should not add any.

`vp check` reports a cast without a `// SAFETY:` comment that says why it is right. In a production file, such a comment is no excuse. No tool checks that, so reviewers do.

## What to use instead of a cast

**Data from outside: decode it with a schema.** Text from a file and entries of a saved session can hold anything. A schema turns it into a type:

- `readJsonFile` in `src/services/soul-fs.ts` decodes the result of `JSON.parse` as a JSON value.
- `parseManifest` in `src/services/soul-fs.ts` decodes a `soul.json` with `SoulManifestDataSchema`.
- `load` in `src/persistence.ts` decodes the default soul with `ActiveSoulSchema`.
- `isLastRead` in `src/session-soul.ts` checks the details of a saved message with `isSoulDetails`.

**An object literal: use `satisfies`, or give the variable or the function a type.** Both check the literal. A cast does not.

- `beatScenarios` in `test/host/beat-scenarios.test-utils.ts` ends with `satisfies Record<string, Scenario>`. TypeScript checks each scenario and still knows the names of all of them.
- `session` in `src/session-soul.ts` has the type `SoulSession`. The lint rules ask for a typed variable or `satisfies`, and not for a return type.

**A caught error: keep it `unknown`.** A program can throw any value.

- `readJsonFile` in `src/services/soul-fs.ts` puts the caught value into an error type, with `String(cause)` as its text.
- `describeCause` in `src/helpers/notify-ui.ts` lets Effect describe the failure.

**A type with a long name: take it from its source.** `AppRuntime` in `src/runtime.ts` is `ReturnType<typeof makeRuntime>`, so it changes together with the function.

## Where a cast is fine

- **`as const`** makes the type of a literal exact. It claims nothing that is not there.
- **Test doubles for OMP.** `src/fake-host.test-utils.ts` implements only the few parts of OMP's interface that the plugin uses. TypeScript would ask for all of them, so the file has some casts, each with a `// SAFETY:` comment. Keep them in this one file. The tests in real OMP sessions show that the real host behaves the same way.
