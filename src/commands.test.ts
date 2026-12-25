import fs from "node:fs";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { describe, it, expect } from "@effect/vitest";
import { Cause, Effect, Layer, Option } from "effect";

import piSoulAgent from "../.pi/extensions/soul";
import { parseSoulCommandArgs } from "./commands";
import { SoulLoadError } from "./errors";
import { createFakeHost } from "./fake-host.test-utils";
import { stubFolders } from "./folders.test-utils";
import { describeCause } from "./helpers/notify-ui";
import { ActiveSoulPersistence } from "./persistence";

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
        expect(result.message).toBe(
          "heartbeat must be off|lite|full or a positive whole number"
        );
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

/** A session with the extension, over new folders that hold only `files`. */
const startSession = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const host = createFakeHost();
  piSoulAgent(host.pi);
  return {
    at,
    host,
    logger: host.logger,
    savedSoul: (): unknown =>
      JSON.parse(fs.readFileSync(at(ACTIVE_SOUL), "utf8")),
  };
};

/** The persistence service, over the folders of the test. */
const persistenceLayer = ActiveSoulPersistence.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystemLayer, NodePathLayer))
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
const coderPrompt = "\n\n── Personality\n\nWrite code.";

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

    expect(host.notices.at(-1)).toEqual({
      message: twoSoulsListed,
      level: "info",
    });
  });

  it("tells a user without souls how to add one", async () => {
    const { host } = startSession();

    await host.run("soul-list");

    expect(host.notices).toEqual([
      {
        message:
          "No souls found. Create a souls/ directory with soul.json files.",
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
        message:
          "No souls found. Create a souls/ directory with soul.json files.",
        level: "error",
      },
    ]);
  });

  it("activates a soul by its manifest name, and saves its key", async () => {
    const { host, savedSoul } = startSession(twoSouls);

    await host.run("soul", "coder --level 3");

    expect(host.notices).toEqual([
      {
        message:
          "Now using soul: Coder (level 3). This soul will auto-load in future sessions.",
        level: "info",
      },
    ]);
    expect(savedSoul()).toEqual({
      soul: "coder-v2",
      level: 3,
      updatedAt: expect.any(Number),
      heartbeatMode: "lite",
    });
    expect(host.sent).toEqual([]);
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });
  });

  it.each([
    { successor: "", manifest: "{}", warning: "This soul is deprecated." },
    {
      successor: " and names its successor",
      manifest: '{ "supersededBy": "riico/zen" }',
      warning: "This soul is deprecated. Use riico/zen instead.",
    },
  ])(
    "warns about a deprecated soul$successor",
    async ({ manifest, warning }) => {
      const { host } = startSession({
        "~/.pi/agent/souls/old/soul.json": JSON.stringify({
          ...JSON.parse(manifest),
          displayName: "Old",
          deprecated: true,
        }),
        "~/.pi/agent/souls/old/SOUL.md": "Be old.",
      });

      await host.run("soul", "old");

      expect(host.notices).toEqual([
        {
          message:
            "Now using soul: Old (level 2). This soul will auto-load in future sessions.",
          level: "info",
        },
        { message: warning, level: "warning" },
      ]);
    }
  );

  it("shows why it cannot save, and leaves the soul of the session as it was", async () => {
    const { at, host } = startSession({
      ...twoSouls,
      [ACTIVE_SOUL]: '{ "soul": "coder-v2", "level": 2, "updatedAt": 1 }',
    });
    await host.prompt();
    fs.rmSync(at(ACTIVE_SOUL));
    fs.mkdirSync(at(`${ACTIVE_SOUL}/folder`), { recursive: true });

    await host.run("soul", "riico/zen");
    await host.run("soul", "--heartbeat full");
    await host.run("soul", "--clear");

    expect(host.notices).toEqual(
      [
        /^Error activating soul: FileSystemError: Failed to save active soul\n/,
        /^Error updating heartbeat mode: FileSystemError: Failed to save active soul\n/,
        /^Error deactivating soul: FileSystemError: Failed to clear active soul\n/,
      ].map((message) => ({
        message: expect.stringMatching(message),
        level: "error",
      }))
    );
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });
  });

  it("keeps the saved soul when the new one is not found", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "riico/zen");
    const saved = fs.readFileSync(at(ACTIVE_SOUL), "utf8");

    await host.run("soul", "ghost");

    expect(host.notices.at(-1)?.message).toMatch(
      /^Error activating soul: SoulLoadError: Soul "ghost" not found\n/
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
    expect(await host.prompt()).toBeUndefined();
  });

  it("clears the soul of the session after another process has removed the saved file", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "coder");
    fs.rmSync(at(ACTIVE_SOUL));

    await host.run("soul", "--clear");

    expect(host.notices.at(-1)).toEqual({
      message: "Soul deactivated. No soul will auto-load in future sessions.",
      level: "info",
    });
    expect(await host.prompt()).toBeUndefined();
  });

  it("has no soul to set the heartbeat mode on", async () => {
    const { at, host } = startSession(twoSouls);

    await host.run("soul", "--heartbeat lite");

    expect(host.notices).toEqual([
      {
        message: expect.stringMatching(
          /^Error updating heartbeat mode: FileSystemError: Failed to update heartbeat mode\n/
        ),
        level: "error",
      },
    ]);
    expect(fs.existsSync(at(ACTIVE_SOUL))).toBe(false);
  });
});

describe("/soul-info", () => {
  it("shows the key, the folder and the level of the active soul, and its prompt with --full or -f", async () => {
    const { at, host } = startSession({
      ...twoSouls,
      [ACTIVE_SOUL]: '{ "soul": "coder", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-info");
    await host.run("soul-info", "--full");
    await host.run("soul-info", "-f");

    const info = `Active soul: coder-v2 — Coder\n  Writes code\nPath: ${at("~/.pi/agent/souls/coder-v2")}\nLevel: 2`;
    const fullInfo = `${info}\n\n\n\n── Personality\n\nWrite code.`;
    expect(host.notices).toEqual([
      { message: info, level: "info" },
      { message: fullInfo, level: "info" },
      { message: fullInfo, level: "info" },
    ]);
  });

  it("lists the avatar and the laws by priority, and keeps the prompt of --full last", async () => {
    const { at, host } = startSession({
      "~/.pi/agent/souls/guard/soul.json": JSON.stringify({
        displayName: "Guard",
        description: "Watches",
        files: {
          avatar: "https://example.com/guard.png",
          avatarAlt: "A guard dog",
        },
        safety: {
          laws: [
            {
              priority: 2,
              rule: "Log every\n  change",
              enforcement: "soft",
              scope: "operator",
            },
            { priority: 1, rule: "Never delete data" },
          ],
        },
      }),
      "~/.pi/agent/souls/guard/SOUL.md": "Watch.",
      [ACTIVE_SOUL]: '{ "soul": "guard", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-info");
    await host.run("soul-info", "--full");

    const info = [
      "Active soul: guard — Guard",
      "  Watches",
      `Path: ${at("~/.pi/agent/souls/guard")}`,
      "Level: 2",
      "Avatar: https://example.com/guard.png (A guard dog)",
      "Safety laws:",
      "- Priority 1 (hard, scope: all): Never delete data",
      "- Priority 2 (soft, scope: operator): Log every change",
    ].join("\n");
    expect(host.notices).toEqual([
      { message: info, level: "info" },
      { message: `${info}\n\n\n\n── Personality\n\nWatch.`, level: "info" },
    ]);
  });

  it("shows the soul of the session and not a soul that another process has saved", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul-info");
    await host.run("soul", "coder");
    fs.writeFileSync(
      at(ACTIVE_SOUL),
      '{ "soul": "riico/zen", "level": 1, "updatedAt": 2 }'
    );

    await host.run("soul-info");

    expect(host.notices[0]).toEqual({
      message: "No active soul. Use /soul <name> to activate one.",
      level: "info",
    });
    expect(host.notices.at(-1)?.message).toMatch(
      /^Active soul: coder-v2 — Coder\n/
    );
  });

  it("shows why the saved soul cannot be loaded", async () => {
    const { host } = startSession({
      [ACTIVE_SOUL]: '{ "soul": "ghost", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-info");

    expect(host.notices).toEqual([
      {
        message: expect.stringMatching(
          /^Error getting soul info: SoulLoadError: Soul "ghost" not found\n/
        ),
        level: "error",
      },
    ]);
  });
});

describe("heartbeatMode persistence round-trip", () => {
  it.effect(
    "round-trips a custom integer heartbeat mode through save/load",
    () =>
      Effect.gen(function* () {
        stubFolders();
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save("zen", 3, 10);
        const loaded = yield* persistence.load();
        expect(Option.isSome(loaded)).toBe(true);
        if (Option.isSome(loaded)) {
          expect(loaded.value.heartbeatMode).toBe(10);
        }
      }).pipe(Effect.provide(persistenceLayer))
  );
});

describe("/soul --heartbeat (persist-and-warn on sub-Level-3 soul)", () => {
  const needsLevel3 = {
    message:
      "Heartbeat needs level 3 to send reminders; will activate when this soul is loaded at level 3.",
    level: "warning",
  };
  const setHeartbeatMode = async (
    level: number,
    previousMode: string,
    args: string
  ) => {
    const { host, savedSoul } = startSession({
      ...twoSouls,
      [ACTIVE_SOUL]: JSON.stringify({
        soul: "coder-v2",
        level,
        updatedAt: 1,
        heartbeatMode: previousMode,
      }),
    });
    await host.run("soul", `--heartbeat ${args}`);
    return { notices: host.notices, saved: savedSoul() };
  };

  it("persists a lite cadence on a Level-2 soul AND surfaces a Level-3 notice", async () => {
    const { notices, saved } = await setHeartbeatMode(2, "off", "lite");

    expect(saved).toMatchObject({
      soul: "coder-v2",
      level: 2,
      heartbeatMode: "lite",
    });
    expect(notices).toEqual([
      needsLevel3,
      { message: "Heartbeat mode set to lite.", level: "info" },
    ]);
  });

  it("persists a custom N cadence on a Level-1 soul AND surfaces a Level-3 notice", async () => {
    const { notices, saved } = await setHeartbeatMode(1, "off", "10");

    expect(saved).toMatchObject({
      soul: "coder-v2",
      level: 1,
      heartbeatMode: 10,
    });
    expect(notices).toEqual([
      needsLevel3,
      { message: "Heartbeat mode set to 10.", level: "info" },
    ]);
  });

  it("persists a lite cadence on a Level-3 soul with NO notice (no false warning)", async () => {
    const { notices, saved } = await setHeartbeatMode(3, "off", "lite");

    expect(saved).toMatchObject({
      soul: "coder-v2",
      level: 3,
      heartbeatMode: "lite",
    });
    expect(notices).toEqual([
      {
        message: "Heartbeat mode set to lite. Takes effect on the next turn.",
        level: "info",
      },
    ]);
  });

  it("warns about an interval of more than 1000 turns, and saves it", async () => {
    const { notices, saved } = await setHeartbeatMode(3, "off", "5000");

    expect(saved).toMatchObject({ heartbeatMode: 5000 });
    expect(notices).toEqual([
      {
        message: expect.stringContaining("5000 is very large"),
        level: "warning",
      },
      {
        message: "Heartbeat mode set to 5000. Takes effect on the next turn.",
        level: "info",
      },
    ]);
  });

  it("setting off on a sub-Level-3 soul persists with NO notice (nothing to fire)", async () => {
    const { notices, saved } = await setHeartbeatMode(2, "lite", "off");

    expect(saved).toMatchObject({
      soul: "coder-v2",
      level: 2,
      heartbeatMode: "off",
    });
    expect(notices).toEqual([
      { message: "Heartbeat reminders disabled.", level: "info" },
    ]);
  });

  it("a fresh activation defaults to lite, never inheriting the prior soul's cadence", async () => {
    const { host, savedSoul } = startSession(twoSouls);

    await host.run("soul", "coder");
    await host.run("soul", "--heartbeat full");
    expect(savedSoul()).toMatchObject({
      soul: "coder-v2",
      heartbeatMode: "full",
    });

    await host.run("soul", "riico/zen");
    expect(savedSoul()).toMatchObject({
      soul: "riico/zen",
      heartbeatMode: "lite",
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Command: /soul-heartbeat — manual grounding
// ═══════════════════════════════════════════════════════════════════════════

describe("/soul-heartbeat (manual grounding of the active soul)", () => {
  const withContent = {
    "~/.pi/agent/souls/zen/soul.json":
      '{ "files": { "soul": "SOUL.md", "heartbeat": "HEARTBEAT.md" } }',
    "~/.pi/agent/souls/zen/SOUL.md": "Breathe.",
    "~/.pi/agent/souls/zen/HEARTBEAT.md":
      "# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.\n",
  };
  const activeZen = (level: number, heartbeatMode: string) => ({
    [ACTIVE_SOUL]: JSON.stringify({
      soul: "zen",
      level,
      updatedAt: 1,
      heartbeatMode,
    }),
  });
  const heartbeat = {
    message: {
      customType: "soul-heartbeat-reminder",
      content:
        "<system-notice>\nSoul heartbeat grounding — active soul's HEARTBEAT.md:\n\n# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.\n</system-notice>",
      display: false,
    },
    options: undefined,
  };
  const groundManually = async (files: Record<string, string>) => {
    const { host } = startSession(files);
    await host.run("soul-heartbeat");
    return host;
  };

  it("active Level-3 soul with heartbeat content resolves to send, carrying that content", async () => {
    const { notices, sent } = await groundManually({
      ...withContent,
      ...activeZen(3, "lite"),
    });

    expect(sent).toEqual([heartbeat]);
    expect(notices).toEqual([
      {
        message: "Heartbeat sent. The active soul has been re-grounded.",
        level: "info",
      },
    ]);
  });

  it("heartbeatMode 'off' still resolves to send (mode is ignored)", async () => {
    const { sent } = await groundManually({
      ...withContent,
      ...activeZen(3, "off"),
    });

    expect(sent).toEqual([heartbeat]);
  });

  it("no active soul resolves to a no-active-soul refusal", async () => {
    const { notices, sent } = await groundManually(withContent);

    expect(sent).toEqual([]);
    expect(notices).toEqual([
      {
        message: "No active soul. Use /soul <name> to activate one.",
        level: "info",
      },
    ]);
  });

  it("active soul below Level 3 resolves to a level-too-low refusal carrying the level", async () => {
    const { notices, sent } = await groundManually({
      ...withContent,
      ...activeZen(2, "lite"),
    });

    expect(sent).toEqual([]);
    expect(notices).toEqual([
      {
        message:
          "Heartbeat content loads at Level 3; the active soul is at Level 2. Re-activate with /soul <name> --level 3 to enable it.",
        level: "info",
      },
    ]);
  });

  it("active Level-3 soul with no heartbeat content resolves to a no-content refusal", async () => {
    const { notices, sent } = await groundManually({
      ...withContent,
      "~/.pi/agent/souls/mute/soul.json": '{ "files": { "soul": "SOUL.md" } }',
      "~/.pi/agent/souls/mute/SOUL.md": "Be silent.",
      [ACTIVE_SOUL]: '{ "soul": "mute", "level": 3, "updatedAt": 1 }',
    });

    expect(sent).toEqual([]);
    expect(notices).toEqual([
      { message: "This soul has no heartbeat content.", level: "info" },
    ]);
  });

  it("does not move the schedule", async () => {
    const { host } = startSession({ ...withContent, ...activeZen(3, "off") });
    await host.run("soul", "--heartbeat 2");
    const turn = {
      message: { role: "assistant", stopReason: "toolUse" },
      toolResults: [{ toolName: "read", isError: false }],
    };
    await host.prompt();
    await host.emit("turn_end", turn);
    await host.emit("turn_end", turn);

    await host.run("soul-heartbeat");
    await host.emit("turn_end", turn);

    expect(host.sent).toEqual([
      heartbeat,
      { ...heartbeat, options: { deliverAs: "aside" } },
    ]);
  });
});

describe("tab completion of /soul", () => {
  const coder = {
    value: "coder-v2",
    label: "Coder",
    description: "Writes code",
  };
  const zen = {
    value: "riico/zen",
    label: "riico/zen",
    description: "Breathes",
  };

  it("answers with an array of flags, before any soul was listed", () => {
    const { host } = startSession(twoSouls);

    expect(host.complete("soul", "--c")).toEqual([
      {
        value: "--clear",
        label: "--clear, -c",
        description: "Deactivate current soul",
      },
    ]);
    expect(host.complete("soul", "--heartbeat ")).toEqual([
      {
        value: "--heartbeat lite",
        label: "lite",
        description: "Every 6 turns",
      },
      {
        value: "--heartbeat full",
        label: "full",
        description: "Ramp then plateau: 6, 18, 36, 108, then every 108",
      },
      {
        value: "--heartbeat off",
        label: "off",
        description: "Disable heartbeat reminders",
      },
    ]);
  });

  it("answers with an array of the souls that the session start has listed", async () => {
    const { host } = startSession(twoSouls);
    expect(host.complete("soul", "")).toEqual([]);

    await host.emit("session_start");

    expect(host.complete("soul", "")).toEqual([coder, zen]);
    expect(host.complete("soul", "coder")).toEqual([coder]);
    expect(host.complete("soul", "Coder")).toEqual([]);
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
  {
    fault: "broken JSON",
    manifest: "{ not json",
    reason: /\/broken\/soul\.json: .*JSON/,
  },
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

    expect(host.notices).toEqual([
      { message: "Soul auto-loaded: Coder", level: "info" },
    ]);
  });

  it("is logged when a session starts without a saved soul, and the others are counted", async () => {
    const { host, logger } = startSession(souls);

    await host.emit("session_start");

    expect(host.notices).toEqual([
      {
        message: "Souls available (2). Use /soul <name> to activate one.",
        level: "info",
      },
    ]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(reason),
      {}
    );
  });

  it("is logged by /soul-list, which shows the others", async () => {
    const { host, logger } = startSession(souls);

    await host.run("soul-list");

    expect(host.notices).toEqual([{ message: twoSoulsListed, level: "info" }]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(reason),
      {}
    );
  });
});

it("the text of a manifest is shown without control characters, which can command a terminal", async () => {
  const { host } = startSession({
    "~/.pi/agent/souls/zen/soul.json": JSON.stringify({
      displayName: "\u001b[2JZen",
      description: "Breathes\u001b]52;c;Y29weQ==\u0007\u009b2J\r\n\tslowly",
    }),
  });

  await host.run("soul-list");

  const description = "Breathes]52;c;Y29weQ==2J\n\tslowly";
  expect(host.notices).toEqual([
    { message: `zen — [2JZen\n  ${description}`, level: "info" },
  ]);
  expect(host.complete("soul", "")).toEqual([
    { value: "zen", label: "[2JZen", description },
  ]);
});

describe("error notices", () => {
  it("show the error and the extension's own stack frames, without nested causes", async () => {
    const { host } = startSession({
      "~/.pi/agent/souls/hollow/soul.json": "{}",
    });

    await host.run("soul", "hollow");

    expect(host.notices).toEqual([
      { message: expect.any(String), level: "error" },
    ]);
    const [headline, ...frames] = host.notices[0].message.split("\n");
    expect(headline).toMatch(
      /^Error activating soul: SoulLoadError: Failed to read .*\/hollow\/SOUL\.md: NotFound$/
    );
    expect(frames).not.toHaveLength(0);
    for (const frame of frames)
      expect(frame).toMatch(/^ {4}at .*\/src\/loader\.ts:\d+:\d+\)?$/);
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
      ].join("\n")
    );
  });
});

describe("ActiveSoulPersistence.load — Schema validation at the JSON boundary", () => {
  it.effect(
    "wrong-shape but syntactically-valid active-soul JSON is rejected as Option.none",
    () =>
      Effect.gen(function* () {
        stubFolders({ [ACTIVE_SOUL]: '{ "soul": 123, "level": "three" }' });

        const persistence = yield* ActiveSoulPersistence;
        const loaded = yield* persistence.load();

        expect(Option.isNone(loaded)).toBe(true);
      }).pipe(Effect.provide(persistenceLayer))
  );
});
