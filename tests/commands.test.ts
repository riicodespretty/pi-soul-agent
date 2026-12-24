import fs from "node:fs";
import { describe, it, expect } from "@effect/vitest";
import { Cause, Effect, Layer, MutableRef, Option } from "effect";
import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import {
  parseSoulCommandArgs,
  heartbeatLevelNotice,
  activateSoulPipeline,
  registerSoulCommand,
  registerSoulHeartbeatCommand,
  registerSoulInfoCommand,
  registerSoulListCommand,
  soulHeartbeatPipeline,
  type KnownSouls,
} from "../src/commands";
import { SoulLoadError } from "../src/errors";
import { registerSessionStartHandler } from "../src/events";
import { describeCause } from "../src/helpers/notify-ui";
import { SoulSpecLoader } from "../src/loader";
import { ActiveSoulPersistence } from "../src/persistence";
import { createFakeHost } from "./fake-host";
import { createTestRuntime, stubFolders } from "./helpers";

describe("parseSoulCommandArgs", () => {
  it("parses '--clear' as deactivate", () => {
    const result = parseSoulCommandArgs("--clear");
    expect(result.action).toBe("deactivate");
  });

  it("parses '-c' as deactivate", () => {
    const result = parseSoulCommandArgs("-c");
    expect(result.action).toBe("deactivate");
  });

  it("parsing 'off' or 'clear' without dashes is activate", () => {
    expect(parseSoulCommandArgs("off").action).toBe("activate");
    expect(parseSoulCommandArgs("clear").action).toBe("activate");
  });

  it("parses '--help' as help", () => {
    const result = parseSoulCommandArgs("--help");
    expect(result.action).toBe("help");
  });

  it("parses '-h' as help", () => {
    const result = parseSoulCommandArgs("-h");
    expect(result.action).toBe("help");
  });

  it("parses soul name without level defaults to level 2", () => {
    const result = parseSoulCommandArgs("developer");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("developer");
      expect(result.level).toBe(2);
    }
  });

  it("parses soul name with --level 3", () => {
    const result = parseSoulCommandArgs("developer --level 3");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("developer");
      expect(result.level).toBe(3);
    }
  });

  it("parses soul name with --level=3 syntax", () => {
    const result = parseSoulCommandArgs("developer --level=3");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("developer");
      expect(result.level).toBe(3);
    }
  });

  it("clamps level to 1-3 inclusive", () => {
    for (const [args, expected] of [
      ["dev --level 0", 1],
      ["dev --level 4", 3],
    ] as const) {
      const result = parseSoulCommandArgs(args);
      expect(result.action).toBe("activate");
      if (result.action === "activate") {
        expect(result.level).toBe(expected);
      }
    }
  });

  it("parses --level=1 as level 1", () => {
    const result = parseSoulCommandArgs("soul-a --level=1");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("soul-a");
      expect(result.level).toBe(1);
    }
  });

  it("parses empty string as activate with empty soulName", () => {
    const result = parseSoulCommandArgs("");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("");
      expect(result.level).toBe(2);
    }
  });

  it("trims whitespace from soul name", () => {
    const result = parseSoulCommandArgs("  my-soul  --level 1  ");
    expect(result.action).toBe("activate");
    if (result.action === "activate") {
      expect(result.soulName).toBe("my-soul");
      expect(result.level).toBe(1);
    }
  });

  it("parses '--heartbeat 10' as a custom integer interval", () => {
    const result = parseSoulCommandArgs("--heartbeat 10");
    expect(result.action).toBe("heartbeat");
    if (result.action === "heartbeat") {
      expect(result.mode).toBe(10);
      expect(result.warning).toBeUndefined();
    }
  });

  it("parses '--heartbeat off|lite|full' as mode words (words win over integer parse)", () => {
    for (const word of ["off", "lite", "full"] as const) {
      const result = parseSoulCommandArgs(`--heartbeat ${word}`);
      expect(result.action).toBe("heartbeat");
      if (result.action === "heartbeat") {
        expect(result.mode).toBe(word);
        expect(result.warning).toBeUndefined();
      }
    }
  });

  it("rejects 0, negative, fractional, and non-numeric heartbeat values (not clamped, not off)", () => {
    for (const bad of ["0", "-5", "2.5", "abc"]) {
      const result = parseSoulCommandArgs(`--heartbeat ${bad}`);
      expect(result.action).toBe("error");
      if (result.action === "error") {
        expect(result.message).toBe("heartbeat must be off|lite|full or a positive whole number");
      }
    }
  });

  it("accepts '--heartbeat 5000' but attaches a warning (> 1000)", () => {
    const result = parseSoulCommandArgs("--heartbeat 5000");
    expect(result.action).toBe("heartbeat");
    if (result.action === "heartbeat") {
      expect(result.mode).toBe(5000);
      expect(result.warning).toBeDefined();
      expect(result.warning).toContain("1000");
    }
  });
});

const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";

/** A session with every command, over new folders that hold only `files`. */
const startSession = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const { logger, runtime } = createTestRuntime();
  const host = createFakeHost();
  const knownSouls: KnownSouls = MutableRef.make([]);
  registerSoulListCommand(host.pi, runtime, knownSouls);
  registerSoulCommand(host.pi, runtime, knownSouls);
  registerSoulInfoCommand(host.pi, runtime, knownSouls);
  registerSoulHeartbeatCommand(host.pi, runtime, knownSouls);
  registerSessionStartHandler(host.pi, runtime, knownSouls);
  return { at, host, logger };
};

/** The services of the pipelines, over the folders of the test. */
const servicesLayer = Layer.mergeAll(SoulSpecLoader.layer, ActiveSoulPersistence.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystemLayer, NodePathLayer)),
);

const twoSouls = {
  "~/.pi/agent/souls/coder-v2/soul.json":
    '{ "name": "coder", "displayName": "Coder", "description": "Writes code" }',
  "~/.pi/agent/souls/coder-v2/SOUL.md": "Write code.",
  "~/.pi/agent/souls/riico/zen/soul.json":
    '{ "name": "zen", "displayName": "riico/zen", "disclosure": { "summary": "Breathes" } }',
  "~/.pi/agent/souls/riico/zen/SOUL.md": "Breathe.",
};
const twoSoulsListed = "coder-v2 — Coder\n  Writes code\nriico/zen\n  Breathes";

describe("/soul-list", () => {
  it("shows every soul by its key, also after one of them is activated", async () => {
    const { host } = startSession(twoSouls);

    await host.run("soul-list");
    await host.run("soul", "coder");
    await host.run("soul-list");

    expect(host.notices[0]).toEqual({ message: twoSoulsListed, level: "info" });
    expect(host.notices[2]).toEqual({ message: twoSoulsListed, level: "info" });
  });

  it("shows every soul when /soul is the first command of the session", async () => {
    const { host } = startSession(twoSouls);

    await host.run("soul", "coder");
    await host.run("soul-list");

    expect(host.notices.at(-1)).toEqual({ message: twoSoulsListed, level: "info" });
  });

  it("tells a user without souls how to add one", async () => {
    const { host } = startSession();

    await host.run("soul-list");

    expect(host.notices).toEqual([
      {
        message: "No souls found. Create a souls/ directory with soul.json files.",
        level: "error",
      },
    ]);
  });
});

describe("/soul", () => {
  it("shows the available souls when the name is missing", async () => {
    const { host } = startSession(twoSouls);

    await host.run("soul");

    expect(host.notices).toEqual([
      {
        message: [
          "Usage: /soul <soul-name>\n\nAvailable souls:\n",
          "  • **coder-v2 — Coder**\n    Writes code",
          "  • **riico/zen**\n    Breathes",
          "\nUse /soul --clear (or -c) to deactivate the active soul.",
        ].join("\n"),
        level: "error",
      },
    ]);
  });

  it("tells a user without souls how to add one when the name is missing", async () => {
    const { host } = startSession();

    await host.run("soul");

    expect(host.notices).toEqual([
      {
        message: "No souls found. Create a souls/ directory with soul.json files.",
        level: "error",
      },
    ]);
  });

  it("activates a soul by its manifest name, and saves its key", async () => {
    const { at, host } = startSession(twoSouls);

    await host.run("soul", "coder --level 3");

    expect(host.notices).toEqual([
      {
        message: "Now using soul: Coder (level 3). This soul will auto-load in future sessions.",
        level: "info",
      },
    ]);
    expect(host.sent).toEqual([
      expect.objectContaining({
        customType: "soulspec",
        content: "\n\n── Personality\n\nWrite code.",
      }),
    ]);
    expect(JSON.parse(fs.readFileSync(at(ACTIVE_SOUL), "utf8"))).toEqual({
      soul: "coder-v2",
      level: 3,
      updatedAt: expect.any(Number),
      heartbeatMode: "lite",
    });
  });

  it("keeps the saved soul when the new one is not found", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "riico/zen");
    const saved = fs.readFileSync(at(ACTIVE_SOUL), "utf8");

    await host.run("soul", "ghost");

    expect(host.notices.at(-1)?.message).toMatch(
      /^Error activating soul: SoulLoadError: Soul "ghost" not found\n/,
    );
    expect(host.notices.at(-1)?.level).toBe("error");
    expect(fs.readFileSync(at(ACTIVE_SOUL), "utf8")).toBe(saved);
    expect(saved).toContain('"riico/zen"');
  });

  it("removes the saved soul with --clear", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "coder");

    await host.run("soul", "--clear");

    expect(host.notices.at(-1)).toEqual({
      message: "Soul deactivated. No soul will auto-load in future sessions.",
      level: "info",
    });
    expect(fs.existsSync(at(ACTIVE_SOUL))).toBe(false);
  });
});

describe("/soul-info", () => {
  it("shows the key, the folder and the level of the active soul, and its prompt with --full", async () => {
    const { at, host } = startSession({
      ...twoSouls,
      [ACTIVE_SOUL]: '{ "soul": "coder", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-info");
    await host.run("soul-info", "--full");

    const info = `Active soul: coder-v2 — Coder\n  Writes code\nPath: ${at("~/.pi/agent/souls/coder-v2")}\nLevel: 2`;
    expect(host.notices).toEqual([
      { message: info, level: "info" },
      { message: `${info}\n\n\n\n── Personality\n\nWrite code.`, level: "info" },
    ]);
  });
});

describe("heartbeatMode persistence round-trip", () => {
  it.effect("round-trips a custom integer heartbeat mode through save/load", () =>
    Effect.gen(function* () {
      stubFolders();
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 3, 10);
      const loaded = yield* persistence.load();
      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe(10);
      }
    }).pipe(Effect.provide(servicesLayer)),
  );
});

describe("setHeartbeatPipeline (persist-and-warn on sub-Level-3 soul)", () => {
  // Mirrors the /soul --heartbeat handler pipeline: persist the mode, then read
  // the active soul's level to decide whether a "needs Level 3" notice fires.
  const setHeartbeatEffect = (mode: Parameters<typeof heartbeatLevelNotice>[0]) =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.updateHeartbeatMode(mode);
      const loaded = yield* persistence.load();
      return loaded;
    });

  it.effect("persists a lite cadence on a Level-2 soul AND surfaces a Level-3 notice", () =>
    Effect.gen(function* () {
      stubFolders();
      const persistence = yield* ActiveSoulPersistence;
      // Active soul is below the Level-3 content gate.
      yield* persistence.save("zen", 2, "off");

      const loaded = yield* setHeartbeatEffect("lite");

      // (a) the setting is PERSISTED, not swallowed.
      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe("lite");
        expect(loaded.value.level).toBe(2);
        // (b) a notice mentioning Level 3 is surfaced.
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeDefined();
        expect(notice).toMatch(/level 3/i);
      }
    }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("persists a custom N cadence on a Level-1 soul AND surfaces a Level-3 notice", () =>
    Effect.gen(function* () {
      stubFolders();
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 1, "off");

      const loaded = yield* setHeartbeatEffect(10);

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe(10);
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeDefined();
        expect(notice).toMatch(/level 3/i);
      }
    }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("persists a lite cadence on a Level-3 soul with NO notice (no false warning)", () =>
    Effect.gen(function* () {
      stubFolders();
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 3, "off");

      const loaded = yield* setHeartbeatEffect("lite");

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe("lite");
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeUndefined();
      }
    }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("setting off on a sub-Level-3 soul persists with NO notice (nothing to fire)", () =>
    Effect.gen(function* () {
      stubFolders();
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 2, "lite");

      const loaded = yield* setHeartbeatEffect("off");

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe("off");
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeUndefined();
      }
    }).pipe(Effect.provide(servicesLayer)),
  );
});

describe("activateSoulPipeline (no cross-soul heartbeatMode inheritance)", () => {
  it.effect("a fresh activation defaults to lite, never inheriting the prior soul's cadence", () =>
    Effect.gen(function* () {
      stubFolders({
        "~/.pi/agent/souls/soul-a/soul.json": "{}",
        "~/.pi/agent/souls/soul-a/SOUL.md": "",
        "~/.pi/agent/souls/soul-b/soul.json": "{}",
        "~/.pi/agent/souls/soul-b/SOUL.md": "",
      });
      const persistence = yield* ActiveSoulPersistence;

      yield* activateSoulPipeline("soul-a", 2);
      yield* persistence.updateHeartbeatMode("full");

      const afterA = yield* persistence.load();
      expect(Option.isSome(afterA)).toBe(true);
      if (Option.isSome(afterA)) {
        expect(afterA.value.soul).toBe("soul-a");
        expect(afterA.value.heartbeatMode).toBe("full");
      }

      yield* activateSoulPipeline("soul-b", 2);

      const afterB = yield* persistence.load();
      expect(Option.isSome(afterB)).toBe(true);
      if (Option.isSome(afterB)) {
        expect(afterB.value.soul).toBe("soul-b");
        expect(afterB.value.heartbeatMode).toBe("lite");
      }
    }).pipe(Effect.provide(servicesLayer)),
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// Command: /soul-heartbeat — manual grounding pipeline
// ═══════════════════════════════════════════════════════════════════════════

describe("soulHeartbeatPipeline (manual grounding of the active soul)", () => {
  const HEARTBEAT_BODY = "# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.";

  const withContent = {
    "~/.pi/agent/souls/zen/soul.json": '{ "files": { "heartbeat": "HEARTBEAT.md" } }',
    "~/.pi/agent/souls/zen/SOUL.md": "",
    "~/.pi/agent/souls/zen/HEARTBEAT.md": HEARTBEAT_BODY,
  };
  const withoutHeartbeatFile = {
    "~/.pi/agent/souls/zen/soul.json": "{}",
    "~/.pi/agent/souls/zen/SOUL.md": "",
  };

  it.effect(
    "active Level-3 soul with heartbeat content resolves to send, carrying that content",
    () =>
      Effect.gen(function* () {
        stubFolders(withContent);
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save("zen", 3, "lite");

        const result = yield* soulHeartbeatPipeline();

        expect(result._tag).toBe("Send");
        if (result._tag === "Send") {
          expect(result.content).toBe(HEARTBEAT_BODY);
        }
      }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("heartbeatMode 'off' still resolves to send (mode is ignored)", () =>
    Effect.gen(function* () {
      stubFolders(withContent);
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 3, "off");

      const result = yield* soulHeartbeatPipeline();

      expect(result._tag).toBe("Send");
      if (result._tag === "Send") {
        expect(result.content).toBe(HEARTBEAT_BODY);
      }
    }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("no active soul resolves to a no-active-soul refusal", () =>
    Effect.gen(function* () {
      stubFolders(withContent);
      const result = yield* soulHeartbeatPipeline();
      expect(result._tag).toBe("NoActiveSoul");
    }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect(
    "active soul below Level 3 resolves to a level-too-low refusal carrying the level",
    () =>
      Effect.gen(function* () {
        stubFolders(withContent);
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save("zen", 2, "lite");

        const result = yield* soulHeartbeatPipeline();

        expect(result._tag).toBe("LevelTooLow");
        if (result._tag === "LevelTooLow") {
          expect(result.level).toBe(2);
        }
      }).pipe(Effect.provide(servicesLayer)),
  );

  it.effect("active Level-3 soul with no heartbeat content resolves to a no-content refusal", () =>
    Effect.gen(function* () {
      stubFolders(withoutHeartbeatFile);
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save("zen", 3, "lite");

      const result = yield* soulHeartbeatPipeline();

      expect(result._tag).toBe("NoHeartbeatContent");
    }).pipe(Effect.provide(servicesLayer)),
  );
});

describe("tab completion of /soul", () => {
  const coder = { value: "coder-v2", label: "Coder", description: "Writes code" };
  const zen = { value: "riico/zen", label: "riico/zen", description: "Breathes" };

  it("answers with an array of flags, before any soul was listed", () => {
    const { host } = startSession(twoSouls);

    expect(host.complete("soul", "--c")).toEqual([
      { value: "--clear", label: "--clear, -c", description: "Deactivate current soul" },
    ]);
    expect(host.complete("soul", "--heartbeat ")).toEqual([
      { value: "--heartbeat lite", label: "lite", description: "Every 6 turns" },
      {
        value: "--heartbeat full",
        label: "full",
        description: "Ramp then plateau: 6, 18, 36, 108, then every 108",
      },
      { value: "--heartbeat off", label: "off", description: "Disable heartbeat reminders" },
    ]);
  });

  it("answers with an array of the souls that the session start has listed", async () => {
    const { host } = startSession(twoSouls);
    expect(host.complete("soul", "")).toEqual([]);

    await host.emit("session_start");

    expect(host.complete("soul", "")).toEqual([coder, zen]);
    expect(host.complete("soul", "riico/")).toEqual([zen]);
    expect(host.complete("soul", "zen")).toEqual([]);
  });

  it.each([
    { command: "soul", args: "coder" },
    { command: "soul-list", args: "" },
    { command: "soul-info", args: "" },
    { command: "soul-heartbeat", args: "" },
  ])("offers every soul after /$command $args", async ({ command, args }) => {
    const { host } = startSession(twoSouls);

    await host.run(command, args);

    expect(host.complete("soul", "")).toEqual([coder, zen]);
  });
});

describe.each([
  { fault: "broken JSON", manifest: "{ not json", reason: /\/broken\/soul\.json: .*JSON/ },
  {
    fault: "an invalid field",
    manifest: '{ "specVersion": 5 }',
    reason: /\/broken\/soul\.json: [^]*specVersion/,
  },
])("a soul with $fault in its manifest", ({ manifest, reason }) => {
  const souls = {
    ...twoSouls,
    "~/.pi/agent/souls/broken/soul.json": manifest,
  };

  it("does not stop the start of a session with a saved soul", async () => {
    const { host } = startSession({
      ...souls,
      [ACTIVE_SOUL]: '{ "soul": "coder-v2", "level": 2, "updatedAt": 1 }',
    });

    await host.emit("session_start");

    expect(host.notices).toEqual([{ message: "Soul auto-loaded: Coder", level: "info" }]);
  });

  it("is logged when a session starts without a saved soul, and the others are counted", async () => {
    const { host, logger } = startSession(souls);

    await host.emit("session_start");

    expect(host.notices).toEqual([
      { message: "Souls available (2). Use /soul <name> to activate one.", level: "info" },
    ]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(reason), {});
  });

  it("is logged by /soul-list, which shows the others", async () => {
    const { host, logger } = startSession(souls);

    await host.run("soul-list");

    expect(host.notices).toEqual([{ message: twoSoulsListed, level: "info" }]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(reason), {});
  });
});

describe("error notices", () => {
  it("show the error and the extension's own stack frames, without nested causes", async () => {
    const { host } = startSession({ "~/.pi/agent/souls/hollow/soul.json": "{}" });

    await host.run("soul", "hollow");

    expect(host.notices).toEqual([{ message: expect.any(String), level: "error" }]);
    const [headline, ...frames] = host.notices[0].message.split("\n");
    expect(headline).toMatch(
      /^Error activating soul: SoulLoadError: Failed to read .*\/hollow\/SOUL\.md: NotFound$/,
    );
    expect(frames).not.toHaveLength(0);
    for (const frame of frames) expect(frame).toMatch(/^ {4}at .*\/src\/loader\.ts:\d+:\d+\)?$/);
  });

  it("name the error once when Bun leaves its class name out of the stack", () => {
    const error = new SoulLoadError({
      message: 'Expected string\n  at ["name"]',
      cause: new Error("inner"),
    });
    error.stack = [
      'Error: Expected string\n  at ["name"]',
      "    at soulLoadError (/plugin/src/loader.ts:22:14)",
      "    at runLoop (/plugin/node_modules/effect/dist/internal/effect.js:526:90)",
      "    at runInAsyncScope (node:async_hooks:210:23)",
    ].join("\n");

    expect(describeCause(Cause.fail(error))).toBe(
      [
        'SoulLoadError: Expected string\n  at ["name"]',
        "    at soulLoadError (/plugin/src/loader.ts:22:14)",
      ].join("\n"),
    );
  });
});

describe("ActiveSoulPersistence.load — Schema validation at the JSON boundary", () => {
  it.effect("wrong-shape but syntactically-valid active-soul JSON is rejected as Option.none", () =>
    Effect.gen(function* () {
      stubFolders({ [ACTIVE_SOUL]: '{ "soul": 123, "level": "three" }' });

      const persistence = yield* ActiveSoulPersistence;
      const loaded = yield* persistence.load();

      expect(Option.isNone(loaded)).toBe(true);
    }).pipe(Effect.provide(servicesLayer)),
  );
});
