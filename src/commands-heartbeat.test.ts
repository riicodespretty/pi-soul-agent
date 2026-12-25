import fs from "node:fs";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { describe, it, expect } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";

import piSoulAgent from "../.pi/extensions/soul";
import { createFakeHost } from "./fake-host.test-utils";
import { stubFolders } from "./folders.test-utils";
import { ActiveSoulPersistence } from "./persistence";

const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const startSession = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const host = createFakeHost();
  piSoulAgent(host.pi);

  return {
    host,
    savedSoul: () => readJson(fs.readFileSync(at(ACTIVE_SOUL), "utf-8")),
  };
};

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

const setHeartbeatMode = async (
  level: number,
  previousMode: string,
  args: string
) => {
  const { host, savedSoul } = startSession({
    ...twoSouls,
    [ACTIVE_SOUL]: JSON.stringify({
      level,
      heartbeatMode: previousMode,
      soul: "coder-v2",
      updatedAt: 1,
    }),
  });

  await host.run("soul", `--heartbeat ${args}`);

  return { notices: host.notices, saved: savedSoul() };
};

const activeZen = (level: number, heartbeatMode: string) => ({
  [ACTIVE_SOUL]: JSON.stringify({
    heartbeatMode,
    level,
    soul: "zen",
    updatedAt: 1,
  }),
});

const groundManually = async (files: Record<string, string>) => {
  const { host } = startSession(files);
  await host.run("soul-heartbeat");

  return host;
};

describe("heartbeatMode persistence round-trip", () => {
  it.effect(
    "round-trips a custom integer heartbeat mode through save/load",
    () =>
      Effect.gen(function* saveAndLoad() {
        stubFolders();
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save("zen", 3, 10);
        const loaded = yield* persistence.load();

        expect(
          loaded.pipe(Option.map(({ heartbeatMode }) => heartbeatMode))
        ).toStrictEqual(Option.some(10));
      }).pipe(Effect.provide(persistenceLayer))
  );
});

describe("/soul --heartbeat (persist-and-warn on sub-Level-3 soul)", () => {
  const needsLevel3 = {
    message:
      "Heartbeat needs level 3 to send reminders; will activate when this soul is loaded at level 3.",
    level: "warning",
  };

  it("persists a lite cadence on a Level-2 soul AND surfaces a Level-3 notice", async () => {
    const { notices, saved } = await setHeartbeatMode(2, "off", "lite");

    expect(saved).toMatchObject({
      soul: "coder-v2",
      level: 2,
      heartbeatMode: "lite",
    });
    expect(notices).toStrictEqual([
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
    expect(notices).toStrictEqual([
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
    expect(notices).toStrictEqual([
      {
        message: "Heartbeat mode set to lite. Takes effect on the next turn.",
        level: "info",
      },
    ]);
  });

  it("warns about an interval of more than 1000 turns, and saves it", async () => {
    const { notices, saved } = await setHeartbeatMode(3, "off", "5000");

    const warning: unknown = expect.stringContaining("5000 is very large");

    expect(saved).toMatchObject({ heartbeatMode: 5000 });
    expect(notices).toStrictEqual([
      { level: "warning", message: warning },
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
    expect(notices).toStrictEqual([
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

describe("/soul-heartbeat (manual grounding of the active soul)", () => {
  const withContent = {
    "~/.pi/agent/souls/zen/soul.json":
      '{ "files": { "soul": "SOUL.md", "heartbeat": "HEARTBEAT.md" } }',
    "~/.pi/agent/souls/zen/SOUL.md": "Breathe.",
    "~/.pi/agent/souls/zen/HEARTBEAT.md":
      "# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.\n",
  };

  const heartbeat = {
    message: {
      customType: "soul-heartbeat-reminder",
      content:
        "<system-notice>\nSoul heartbeat grounding — active soul's HEARTBEAT.md:\n\n# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.\n</system-notice>",
      display: false,
    },
  };

  it("active Level-3 soul with heartbeat content resolves to send, carrying that content", async () => {
    const { notices, sent } = await groundManually({
      ...withContent,
      ...activeZen(3, "lite"),
    });

    expect(sent).toStrictEqual([heartbeat]);
    expect(notices).toStrictEqual([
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

    expect(sent).toStrictEqual([heartbeat]);
  });

  it("no active soul resolves to a no-active-soul refusal", async () => {
    const { notices, sent } = await groundManually(withContent);

    expect(sent).toStrictEqual([]);
    expect(notices).toStrictEqual([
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

    expect(sent).toStrictEqual([]);
    expect(notices).toStrictEqual([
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

    expect(sent).toStrictEqual([]);
    expect(notices).toStrictEqual([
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

    expect(host.sent).toStrictEqual([
      heartbeat,
      { ...heartbeat, options: { deliverAs: "aside" } },
    ]);
  });
});
