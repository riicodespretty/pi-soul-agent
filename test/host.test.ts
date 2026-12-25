import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";

import { Schema } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import type { ScenarioName } from "./host/harness";

const ROOT = path.join(import.meta.dirname, "..");
const PROCESS_SECONDS = 300;

const PROCESS_OF: Record<ScenarioName, number> = {
  "the soul is one more block after OMP's own blocks, and /soul adds one message": 1,
  "a rewind to before the soul message sends it again": 1,
  "a rewind to the tool step before the soul message sends it again": 1,
  "a run that OMP starts itself after a compaction gets the soul after its first tool": 1,
  "/soul --clear adds one message, and a compaction between runs empties the head": 1,
  "a resumed session sends the saved soul when the history ends with another one": 1,
  "/soul a after a message of soul b sends soul a, although it is in the head": 1,
  "the first soul of a session comes as a message, and OMP's own blocks stay": 1,
  "/clear puts the soul of the session into the head": 1,

  "a new session starts with the saved soul, and not with the soul of the last one": 2,
  "a new session takes no project soul in place of a saved soul that is gone": 2,
  "a fork keeps the head and the soul message": 2,
  "a fork during a tool on a beat turn starts no call": 2,
  "a fork during a tool after /soul b starts no call": 2,
  "/compact right after a resume starts no call, and the beats count from it": 2,
  "a compaction that drops the message of soul b takes soul b into the head": 2,
  "a compaction that drops the message of soul b takes a later soul a into the head": 2,
  "a compaction that keeps the message of soul b does not send it again": 2,
  "a compaction that keeps the message of soul b sends a later soul a": 2,
  "a compaction that keeps long messages does not send soul b again": 2,
  "a compaction that keeps long messages sends a later soul a": 2,

  "a compaction during a run keeps the head and sends the soul message again": 3,
  "a compaction before the first answer sends the soul message again, but only once": 3,
  "/soul b right before a prompt that compacts first sends one message": 3,
  "a compaction after the last turn starts no call, and takes soul b into the head": 3,
  "after a context overflow, the repeated call has the soul message again": 3,
  "a failed prompt and then /compact start no call": 3,
  "/soul b and /soul a during a tool send nothing": 3,
  "/soul b twice during a tool sends one message after it": 3,
  "/soul b and a message of the user during a tool send soul b once": 3,
  "/soul b during an answer that breaks off waits for the next prompt": 3,

  "a beat on the last turn of a run waits for the next prompt, and a compaction restarts the count": 4,
  "a session and its subagent in the same process both get their beats": 4,
  "Esc during a tool on a beat turn starts no call, and the beat comes once": 4,
  "/soul b drops the due beat of soul a, and the first beat of soul b is due 6 turns later": 4,
  "a compaction between runs drops a due beat": 4,
  "the final yield of a subagent on a beat turn starts no call": 4,
  "a beat after every turn comes with the call after each tool step": 4,
  "a beat on the turn of a failed tool comes after the next tool": 4,
  "beats keep their count through a run, and restart it at each compaction in it": 4,

  "a queued message that the user sends at once brings soul b or a beat, and no more calls": 5,
  "a run that OMP starts itself after /clear, still with the old block, gets the change": 5,
  "a run that OMP starts itself after /resume gets the soul after its first tool": 5,
  "/soul and a message of the user during each tool of a long run send each soul once": 5,
  "an answer that breaks off in a tool call on a beat turn starts no call": 5,
  "/soul-heartbeat between runs starts no call, and comes with the next prompt": 5,
  "a beat adds no call to a run with compaction off": 5,
  "a beat adds no call after an answer that is cut off once": 5,
  "a beat adds no call after an answer that is cut off four times": 5,
  "a beat adds no call after a rejected request": 5,
  "a beat adds no call after a network error": 5,
  "a beat adds no call after a network error without retries": 5,
  "the plugin has no handler that turns off the early start of subagents": 5,
};

const HarnessLine = Schema.fromJsonString(
  Schema.Struct({
    failure: Schema.optionalKey(Schema.String),
    scenario: Schema.String,
  })
);

const decodeLine = Schema.decodeUnknownSync(HarnessLine);

const findRealBun = () => {
  const bunOnPath = (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((folder) => path.join(folder, "bun"))
    .find((file) => fs.existsSync(file));

  if (bunOnPath === undefined) {
    throw new Error("bun is not in PATH");
  }

  return execFileSync(bunOnPath, ["-p", "process.execPath"], {
    cwd: ROOT,
    encoding: "utf-8",
  }).trim();
};

const runHarness = async (bun: string, scenarios: readonly string[]) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-soul-agent-host-"));
  const { PATH, TMPDIR } = process.env;

  const harness = spawn(
    bun,
    [
      "test/host/harness.ts",
      ...scenarios.flatMap((name) => ["--scenario", name]),
    ],
    {
      cwd: ROOT,
      env: { PATH, TMPDIR, HOME: home, LANG: "en_US.UTF-8" },
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: PROCESS_SECONDS * 1000,
    }
  );

  const [stdout, stderr] = await Promise.all([
    text(harness.stdout),
    text(harness.stderr),
    once(harness, "close"),
  ]);

  fs.rmSync(home, { force: true, recursive: true });

  const cause = harness.signalCode ?? `code ${harness.exitCode}`;

  return {
    ending: `The process ended with ${cause}.\n${stderr}`,
    stdout,
  };
};

describe("in a real OMP session", () => {
  const failures = new Map<string, string | undefined>();

  beforeAll(
    async () => {
      const bun = findRealBun();

      const runs = [...new Set(Object.values(PROCESS_OF))].map(
        async (number) => {
          const names = Object.entries(PROCESS_OF)
            .filter(([, itsNumber]) => itsNumber === number)
            .map(([name]) => name);

          const { ending, stdout } = await runHarness(bun, names);

          for (const name of names) {
            failures.set(name, `It did not run. ${ending}`);
          }

          for (const line of stdout.split("\n").filter(Boolean)) {
            const { failure, scenario } = decodeLine(line);
            failures.set(scenario, failure);
          }
        }
      );

      await Promise.all(runs);
    },
    (PROCESS_SECONDS + 60) * 1000
  );

  it.each(Object.keys(PROCESS_OF))("%s", (name) => {
    expect(failures.get(name)).toBeUndefined();
  });
});
