# Rationale: the unit tests

This doc covers the tests of the loader, the manifest, the system prompt and the session state in `src/`. The tests of the whole extension have [their own doc](code-rationale-events.test.md).

## `HOME` is replaced for every test

`src/folders.test-utils.ts` sets `HOME` to `/nonexistent` as soon as a test file imports it. The loader searches in the home folder, and the saved soul is there too. Without this, a test that maps no folders would read the souls of the person who runs it, or overwrite their saved soul. `stubFolders` puts a temporary folder in its place until the test ends.

## Two reads of the saved soul are held

A prompt can wait for the saved soul while something else happens. Two tests in `src/session-soul.test.ts` check such a moment: the read fails while a turn and a compaction wait for it, and a soul is activated before the read ends. A real read is over too soon to put anything in between.

`createHeldRuntime` therefore uses the real services on real files, and holds only the first `stat` of the saved file. A test awaits `started` before it changes a file or activates a soul. Without that, the read may not have begun, and the test would check another order. `release` then lets the real `stat` go on. So a deleted file gives the real error of the persistence service, and not an invented one.

In the case where the read succeeds, the test writes soul a back into the file before `release`. The activation of soul b has saved b there. A late read would find b too, and the test could not tell which of the two won.

## The recording file system fails on an unknown method

`recordCalls` shows which paths the loader touches. With it, tests prove that no file outside of the soul folder and no avatar is read. It passes on the five methods that the loader uses, and records each call. All other methods come from `makeNoop` and fail. When the loader starts to use another method, a test fails until that method is recorded too. A file system that passed on every method would let such a call go unseen.

## The folder listing is reversed once

The first soul with a key wins, so the order of the names matters. File systems and runtimes return names in different orders. One test in `src/loader-list.test.ts` reverses each listing, and expects the same result.

## Pipes are made before the tests

A read of a pipe can wait forever, so two tests check that the loader does not read one. Node.js cannot make a pipe, and `mkfifo` is a separate process. `preparePipe` starts it in `beforeAll`, so that its start does not count toward the time limit of a test. The test then only moves the pipe into place.

## Stryker runs the tests in processes

`stryker.config.json` sets the Vitest pool to `forks`. `stubFolders` calls `process.chdir`, because the loader searches in the working folder. Node.js refuses that call in a worker thread, so the tests fail in the pool `threads`. In the pool `forks`, each worker is a process with its own working folder.

## Four mutants end in a runtime error

A static mutant is in code that runs while a module loads. Four functions in `src/types.ts` build schemas at that time: `lenient`, `lenientList`, `nonEmptyText` and `deviceMap`. For each of them, one mutant returns nothing in place of the schema. The module then does not load, and no test can start.

Stryker calls this a runtime error and leaves it out of the score. A test cannot change that. The mutant does not go unseen, because the plugin would not start with such a change. So `ci` allows a runtime error of a static mutant, and fails on every other one.

## The test session keeps the system prompt

OMP keeps the system prompt when a run ends. `TestSession` does the same, and `loseHead` stands for the moments when OMP builds its own blocks again. `prompt` leaves out a head or a message that is not there, so that a test sees the difference between no message and an unexpected one.
