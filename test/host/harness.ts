import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { beatScenarios } from "./beat-scenarios.test-utils";
import { compactionScenarios } from "./compaction-scenarios.test-utils";
import { makeOpenHost, shortForm } from "./session.test-utils";
import type { Host, Scenario } from "./session.test-utils";
import { soulScenarios } from "./soul-scenarios.test-utils";

const scenarios = {
  ...soulScenarios,
  ...compactionScenarios,
  ...beatScenarios,
};

/** The name of a scenario, as `--scenario` takes it. */
export type ScenarioName = keyof typeof scenarios;

const SECONDS_PER_SCENARIO = 120;
const TIMEOUT = `It did not end in ${SECONDS_PER_SCENARIO} seconds.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { scenario: { type: "string", multiple: true } },
});

const [entry = path.join(import.meta.dirname, "../../.pi/extensions/soul.ts")] =
  positionals;

const openHost = await makeOpenHost(path.resolve(entry));

const failureOf = async (scenario: Scenario) => {
  const hosts: Host[] = [];
  let failure: string | undefined;

  try {
    await scenario(async (options) => {
      const host = await openHost(options);
      hosts.push(host);

      return host;
    });
    await Promise.all(
      hosts.map(async (host) => {
        await host.finish();
      })
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    const sessions = hosts.map(
      ({ calls }) => `\n  ${calls.map(shortForm).join(" ")}`
    );

    failure = `${reason}\nThe calls of each session:${sessions.join("")}`;
  } finally {
    await Promise.all(
      hosts.map(async ({ session }) => {
        await session.dispose();
      })
    );
  }

  return failure;
};

const scenarioByName = new Map<string, Scenario>(Object.entries(scenarios));

const runScenarios = async ([name, ...rest]: readonly string[]) => {
  const scenario = scenarioByName.get(name);

  if (scenario === undefined) {
    throw new Error(`There is no scenario "${name}".`);
  }

  const failure = await Promise.race([
    failureOf(scenario),
    sleep(SECONDS_PER_SCENARIO * 1000, TIMEOUT, { ref: false }),
  ]);

  fs.writeSync(1, `${JSON.stringify({ failure, scenario: name })}\n`);

  if (failure !== undefined) {
    process.exitCode = 1;
  }

  if (failure !== TIMEOUT && rest.length > 0) {
    await runScenarios(rest);
  }
};

await runScenarios(values.scenario ?? [...scenarioByName.keys()]);

process.exit();
