import { describe, expect, it } from "vitest";

import { startSession } from "./commands.test-utils";

const HELP = `Usage: /soul <name> [--level N]
       /soul --clear (or -c)
       /soul --heartbeat off|lite|full|<N>

Load and activate a SoulSpec persona.
  --level N    Progressive disclosure level (1-3, default 2)

Heartbeat mode:
  --heartbeat off    Disable heartbeat reminders
  --heartbeat lite   Every 6 turns (default)
  --heartbeat full   Mala ramp: fires 6, 18, 36, 108, then every 108
  --heartbeat <N>    Custom: every N turns (positive whole number)
  The turns count from the activation, and again from each compaction.

Tab-completion shows available souls with descriptions.

Examples:
  /soul developer
  /soul developer --level 3  (full disclosure)
  /soul --clear, -c          (deactivate current soul)
  /soul --heartbeat lite     (reduce heartbeat frequency)
  /soul --heartbeat full     (mala ramp-then-plateau)
  /soul --heartbeat 10       (custom: every 10 turns)`;

const clear = {
  description: "Deactivate current soul",
  label: "--clear, -c",
  value: "--clear",
};

const help = {
  description: "Show soul command help",
  label: "--help, -h",
  value: "--help",
};

const heartbeats = [
  {
    description: "Every 6 turns",
    label: "lite",
    value: "--heartbeat lite",
  },
  {
    description: "Ramp then plateau: 6, 18, 36, 108, then every 108",
    label: "full",
    value: "--heartbeat full",
  },
  {
    description: "Disable heartbeat reminders",
    label: "off",
    value: "--heartbeat off",
  },
];

describe("the flags that tab completion of /soul offers", () => {
  it.each([
    { prefix: "-", flags: [clear, help, ...heartbeats] },
    { prefix: "--c", flags: [clear] },
    { prefix: "-c", flags: [clear] },
    { prefix: "--h", flags: [help, ...heartbeats] },
    { prefix: "-h", flags: [help] },
    { prefix: "--HEART", flags: heartbeats },
    { prefix: "--x", flags: [] },
  ])("fit the prefix '$prefix'", ({ prefix, flags }) => {
    const { host } = startSession();

    expect(host.complete("soul", prefix)).toStrictEqual(flags);
  });
});

describe("the help of the commands", () => {
  it.each(["--help", "-h"])("is shown by /soul %s", async (flag) => {
    const { host } = startSession();

    await host.run("soul", flag);

    expect(host.notices).toStrictEqual([{ message: HELP, level: "info" }]);
  });

  it("tells which heartbeat modes are valid after an invalid one", async () => {
    const { host } = startSession();

    await host.run("soul", "--heartbeat often");

    expect(host.notices).toStrictEqual([
      {
        message: "heartbeat must be off|lite|full or a positive whole number",
        level: "error",
      },
    ]);
  });

  it("describes each command in OMP's list of commands", () => {
    const { host } = startSession();
    const description: unknown = expect.stringMatching(/\S/u);

    expect(host.descriptions()).toStrictEqual({
      soul: description,
      "soul-heartbeat": description,
      "soul-info": description,
      "soul-list": description,
    });
  });
});
