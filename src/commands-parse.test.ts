import { describe, expect, it } from "vitest";

import { parseSoulCommandArgs } from "./commands";
import { startSession, twoSouls } from "./commands.test-utils";

describe(parseSoulCommandArgs, () => {
  it("parses '--clear' as deactivate", () => {
    expect(parseSoulCommandArgs("--clear")).toStrictEqual({
      action: "deactivate",
    });
  });

  it("parses '-c' as deactivate", () => {
    expect(parseSoulCommandArgs("-c")).toStrictEqual({ action: "deactivate" });
  });

  it("parsing 'off' or 'clear' without dashes is activate", () => {
    expect(parseSoulCommandArgs("off")).toStrictEqual({
      action: "activate",
      level: 2,
      soulName: "off",
    });
    expect(parseSoulCommandArgs("clear")).toStrictEqual({
      action: "activate",
      level: 2,
      soulName: "clear",
    });
  });

  it("parses '--help' as help", () => {
    expect(parseSoulCommandArgs("--help")).toStrictEqual({ action: "help" });
  });

  it("parses '-h' as help", () => {
    expect(parseSoulCommandArgs("-h")).toStrictEqual({ action: "help" });
  });

  it("parses soul name without level defaults to level 2", () => {
    expect(parseSoulCommandArgs("developer")).toStrictEqual({
      action: "activate",
      level: 2,
      soulName: "developer",
    });
  });

  it("parses soul name with --level 3", () => {
    expect(parseSoulCommandArgs("developer --level 3")).toStrictEqual({
      action: "activate",
      level: 3,
      soulName: "developer",
    });
  });

  it("parses soul name with --level=3 syntax", () => {
    expect(parseSoulCommandArgs("developer --level=3")).toStrictEqual({
      action: "activate",
      level: 3,
      soulName: "developer",
    });
  });

  it("clamps level to 1-3 inclusive", () => {
    expect(parseSoulCommandArgs("dev --level 0")).toStrictEqual({
      action: "activate",
      level: 1,
      soulName: "dev",
    });
    expect(parseSoulCommandArgs("dev --level 4")).toStrictEqual({
      action: "activate",
      level: 3,
      soulName: "dev",
    });
  });

  it("parses --level=1 as level 1", () => {
    expect(parseSoulCommandArgs("soul-a --level=1")).toStrictEqual({
      action: "activate",
      level: 1,
      soulName: "soul-a",
    });
  });

  it("parses empty string as activate with empty soulName", () => {
    expect(parseSoulCommandArgs("")).toStrictEqual({
      action: "activate",
      level: 2,
      soulName: "",
    });
  });

  it("trims whitespace from soul name", () => {
    expect(parseSoulCommandArgs("  my-soul  --level 1  ")).toStrictEqual({
      action: "activate",
      level: 1,
      soulName: "my-soul",
    });
  });

  it("parses '--heartbeat 10' as a custom integer interval", () => {
    expect(parseSoulCommandArgs("--heartbeat 10")).toStrictEqual({
      action: "heartbeat",
      mode: 10,
    });
  });

  it("parses '--heartbeat off|lite|full' as mode words (words win over integer parse)", () => {
    for (const mode of ["off", "lite", "full"]) {
      expect(parseSoulCommandArgs(`--heartbeat ${mode}`)).toStrictEqual({
        action: "heartbeat",
        mode,
      });
    }
  });

  it("rejects 0, negative, fractional, and non-numeric heartbeat values (not clamped, not off)", () => {
    for (const bad of ["0", "-5", "2.5", "abc"]) {
      expect(parseSoulCommandArgs(`--heartbeat ${bad}`)).toStrictEqual({
        action: "error",
        message: "heartbeat must be off|lite|full or a positive whole number",
      });
    }
  });

  it.each(["--help", "-h"])("parses '%s' between spaces as help", (flag) => {
    expect(parseSoulCommandArgs(`  ${flag} `)).toStrictEqual({
      action: "help",
    });
  });

  it("parses a heartbeat mode between spaces, and after two spaces", () => {
    expect(parseSoulCommandArgs("  --heartbeat  lite ")).toStrictEqual({
      action: "heartbeat",
      mode: "lite",
    });
  });

  it.each(["--heartbeat lite x", "x --heartbeat lite"])(
    "parses '%s' as the name of a soul",
    (args) => {
      expect(parseSoulCommandArgs(args)).toStrictEqual({
        action: "activate",
        level: 2,
        soulName: args,
      });
    }
  );

  it.each([1, 1000])(
    "accepts the heartbeat interval %i without a warning",
    (turns) => {
      expect(parseSoulCommandArgs(`--heartbeat ${turns}`)).toStrictEqual({
        action: "heartbeat",
        mode: turns,
      });
    }
  );

  it("warns about the heartbeat interval 1001", () => {
    expect(parseSoulCommandArgs("--heartbeat 1001")).toStrictEqual({
      action: "heartbeat",
      mode: 1001,
      warning:
        "Heartbeat interval 1001 is very large (> 1000 turns); reminders will be rare.",
    });
  });

  it.each([
    "--level = 3",
    "--level= 3",
    "--level  3",
    "--level 12",
    "--level=12",
  ])("reads level 3 from 'a %s', and leaves it out of the name", (flag) => {
    expect(parseSoulCommandArgs(`a ${flag}`)).toStrictEqual({
      action: "activate",
      level: 3,
      soulName: "a",
    });
  });

  it.each(["a --levelabc 3", "a --levelx=3"])(
    "reads no level from '%s'",
    (args) => {
      expect(parseSoulCommandArgs(args)).toStrictEqual({
        action: "activate",
        level: 2,
        soulName: args,
      });
    }
  );

  it("accepts '--heartbeat 5000' but attaches a warning (> 1000)", () => {
    expect(parseSoulCommandArgs("--heartbeat 5000")).toStrictEqual({
      action: "heartbeat",
      mode: 5000,
      warning:
        "Heartbeat interval 5000 is very large (> 1000 turns); reminders will be rare.",
    });
  });
});

describe("tab completion of /soul", () => {
  const coder = {
    description: "Writes code",
    label: "Coder",
    value: "coder-v2",
  };

  const zen = {
    description: "Breathes",
    label: "riico/zen",
    value: "riico/zen",
  };

  it("answers with an array of flags, before any soul was listed", () => {
    const { host } = startSession(twoSouls);

    expect(host.complete("soul", "--c")).toStrictEqual([
      {
        description: "Deactivate current soul",
        label: "--clear, -c",
        value: "--clear",
      },
    ]);
    expect(host.complete("soul", "--heartbeat ")).toStrictEqual([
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
    ]);
  });

  it("answers with an array of the souls that the session start has listed", async () => {
    const { host } = startSession(twoSouls);

    expect(host.complete("soul", "")).toStrictEqual([]);

    await host.emit("session_start");

    expect({
      "": host.complete("soul", ""),
      Coder: host.complete("soul", "Coder"),
      coder: host.complete("soul", "coder"),
      "riico/": host.complete("soul", "riico/"),
      zen: host.complete("soul", "zen"),
    }).toStrictEqual({
      "": [coder, zen],
      Coder: [],
      coder: [coder],
      "riico/": [zen],
      zen: [],
    });
  });

  it.each([
    { args: "coder", command: "soul" },
    { args: "", command: "soul-list" },
    { args: "", command: "soul-info" },
    { args: "", command: "soul-heartbeat" },
  ])("offers every soul after /$command $args", async ({ command, args }) => {
    const { host } = startSession(twoSouls);

    await host.run(command, args);

    expect(host.complete("soul", "")).toStrictEqual([coder, zen]);
  });
});
