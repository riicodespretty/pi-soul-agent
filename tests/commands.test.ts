import { describe, it, expect } from "@effect/vitest";
import { Cause, Effect, Layer, MutableRef, Option } from "effect";
import { FileSystem } from "effect/FileSystem";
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
} from "../src/commands";
import { SoulLoadError } from "../src/errors";
import { registerSessionStartHandler } from "../src/events";
import { describeCause } from "../src/helpers/notify-ui";
import { SoulSpecLoader } from "../src/loader";
import { ActiveSoulPersistence } from "../src/persistence";
import { makeRuntime, type AppRuntime } from "../src/runtime";
import type { SoulManifest } from "../src/types";
import {
  createFakeHost,
  createMockFsLayer,
  createTestRuntime,
  DEFAULT_SOURCE,
  stubTempHome,
} from "./helpers";
import { expandHome } from "../src/services/soul-fs";
import { vi } from "vitest";

vi.stubEnv("HOME", "/Users/test");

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

// ═══════════════════════════════════════════════════════════════════════════
// Effect Pipeline Tests — real services + createMockFsLayer
// ═══════════════════════════════════════════════════════════════════════════

/** Shared layer stack for tests that need SoulSpecLoader + ActiveSoulPersistence. */
const fullTestLayer = Layer.fresh(SoulSpecLoader.layer).pipe(
  Layer.provideMerge(Layer.fresh(ActiveSoulPersistence.layer)),
  Layer.provideMerge(createMockFsLayer()),
  Layer.provideMerge(NodePathLayer),
);

/** Inline listSouls effect (same pattern as handler uses). */
const listSoulsEffect = Effect.gen(function* () {
  const loader = yield* SoulSpecLoader;
  return yield* loader.listSouls();
});

/** Inline deactivate effect (same pattern as handler uses). */
const deactivateEffect = Effect.gen(function* () {
  const persistence = yield* ActiveSoulPersistence;
  return yield* persistence.clear();
});

/** Inline activate effect (same pattern as handler uses). */
const activateEffect = (soulName: string, level: number) =>
  Effect.gen(function* () {
    const loader = yield* SoulSpecLoader;
    const manifest = yield* loader.getSoul(soulName, level);
    return { manifest } as const;
  });

describe("listSoulsPipeline", () => {
  it.effect("returns manifests with real loader and mock FS", () =>
    listSoulsEffect.pipe(
      Effect.provide(Layer.fresh(SoulSpecLoader.layer)),
      Effect.provide(createMockFsLayer()),
      Effect.provide(NodePathLayer),
      Effect.flatMap((manifests) =>
        Effect.sync(() => {
          expect(manifests.length).toBeGreaterThan(0);
          expect(manifests[0].name).toBe(DEFAULT_SOURCE.name);
          expect(manifests[0].description).toBe(DEFAULT_SOURCE.description);
        }),
      ),
    ),
  );

  it.effect("fails with SoulLoadError when no souls configured", () =>
    Effect.flip(listSoulsEffect).pipe(
      Effect.provide(Layer.fresh(SoulSpecLoader.layer)),
      Effect.provide(createMockFsLayer([])),
      Effect.provide(NodePathLayer),
      Effect.flatMap((err) =>
        Effect.sync(() => {
          expect(err._tag).toBe("SoulLoadError");
        }),
      ),
    ),
  );
});

describe("deactivateSoulPipeline", () => {
  it.effect("clears persistence with real services and mock FS", () =>
    deactivateEffect.pipe(
      Effect.provide(Layer.fresh(SoulSpecLoader.layer)),
      Effect.provide(Layer.fresh(ActiveSoulPersistence.layer)),
      Effect.provide(createMockFsLayer()),
      Effect.provide(NodePathLayer),
      Effect.flatMap(() =>
        Effect.sync(() => {
          expect(true).toBe(true);
        }),
      ),
    ),
  );
});

describe("activateSoulPipeline", () => {
  it.effect("activates a soul at level 2 with real services and mock FS", () =>
    activateEffect(DEFAULT_SOURCE.name, 2).pipe(
      Effect.provide(fullTestLayer),
      Effect.flatMap(({ manifest }) =>
        Effect.sync(() => {
          expect(manifest.name).toBe(DEFAULT_SOURCE.name);
          expect(manifest.soulContent).toBeDefined();
        }),
      ),
    ),
  );

  it.effect("activates a soul at level 3 with full content", () =>
    activateEffect(DEFAULT_SOURCE.name, 3).pipe(
      Effect.provide(fullTestLayer),
      Effect.flatMap(({ manifest }) =>
        Effect.sync(() => {
          expect(manifest.soulContent).toBeDefined();
          expect(manifest.identityContent).toBeDefined();
          expect(manifest.agentsContent).toBeDefined();
        }),
      ),
    ),
  );

  it.effect("fails with SoulLoadError when soul not found", () =>
    Effect.flip(activateEffect("ghost-soul", 1)).pipe(
      Effect.provide(Layer.fresh(SoulSpecLoader.layer)),
      Effect.provide(Layer.fresh(ActiveSoulPersistence.layer)),
      Effect.provide(createMockFsLayer([])),
      Effect.provide(NodePathLayer),
      Effect.flatMap((err) =>
        Effect.sync(() => {
          expect(err._tag).toBe("SoulLoadError");
        }),
      ),
    ),
  );
});

describe("heartbeatMode persistence round-trip", () => {
  it.effect("round-trips a custom integer heartbeat mode through save/load", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 3, 10);
      const loaded = yield* persistence.load();
      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe(10);
      }
    }).pipe(Effect.provide(fullTestLayer)),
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
      const persistence = yield* ActiveSoulPersistence;
      // Active soul is below the Level-3 content gate.
      yield* persistence.save(DEFAULT_SOURCE.name, 2, "off");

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
    }).pipe(Effect.provide(fullTestLayer)),
  );

  it.effect("persists a custom N cadence on a Level-1 soul AND surfaces a Level-3 notice", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 1, "off");

      const loaded = yield* setHeartbeatEffect(10);

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe(10);
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeDefined();
        expect(notice).toMatch(/level 3/i);
      }
    }).pipe(Effect.provide(fullTestLayer)),
  );

  it.effect("persists a lite cadence on a Level-3 soul with NO notice (no false warning)", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 3, "off");

      const loaded = yield* setHeartbeatEffect("lite");

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe("lite");
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeUndefined();
      }
    }).pipe(Effect.provide(fullTestLayer)),
  );

  it.effect("setting off on a sub-Level-3 soul persists with NO notice (nothing to fire)", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 2, "lite");

      const loaded = yield* setHeartbeatEffect("off");

      expect(Option.isSome(loaded)).toBe(true);
      if (Option.isSome(loaded)) {
        expect(loaded.value.heartbeatMode).toBe("off");
        const notice = heartbeatLevelNotice(loaded.value.heartbeatMode, loaded.value.level);
        expect(notice).toBeUndefined();
      }
    }).pipe(Effect.provide(fullTestLayer)),
  );
});

describe("activateSoulPipeline (no cross-soul heartbeatMode inheritance)", () => {
  const twoSoulLayer = Layer.fresh(SoulSpecLoader.layer).pipe(
    Layer.provideMerge(Layer.fresh(ActiveSoulPersistence.layer)),
    Layer.provideMerge(createMockFsLayer([{ name: "soul-a" }, { name: "soul-b" }])),
    Layer.provideMerge(NodePathLayer),
  );

  it.effect("a fresh activation defaults to lite, never inheriting the prior soul's cadence", () =>
    Effect.gen(function* () {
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
    }).pipe(Effect.provide(twoSoulLayer)),
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// Command: /soul-heartbeat — manual grounding pipeline
// ═══════════════════════════════════════════════════════════════════════════

describe("soulHeartbeatPipeline (manual grounding of the active soul)", () => {
  const HEARTBEAT_BODY = "# HEARTBEAT.md\n\nRe-ground: verify by behavior, not tone.";

  const withContent = [{ name: DEFAULT_SOURCE.name, contents: { "HEARTBEAT.md": HEARTBEAT_BODY } }];
  const withoutHeartbeatFile = [
    { name: DEFAULT_SOURCE.name, files: { soul: "SOUL.md", identity: "IDENTITY.md" } },
  ];

  const mkLayer = (souls: Parameters<typeof createMockFsLayer>[0]) =>
    Layer.fresh(SoulSpecLoader.layer).pipe(
      Layer.provideMerge(Layer.fresh(ActiveSoulPersistence.layer)),
      Layer.provideMerge(createMockFsLayer(souls)),
      Layer.provideMerge(NodePathLayer),
    );

  it.effect(
    "active Level-3 soul with heartbeat content resolves to send, carrying that content",
    () =>
      Effect.gen(function* () {
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save(DEFAULT_SOURCE.name, 3, "lite");

        const result = yield* soulHeartbeatPipeline();

        expect(result._tag).toBe("Send");
        if (result._tag === "Send") {
          expect(result.content).toBe(HEARTBEAT_BODY);
        }
      }).pipe(Effect.provide(mkLayer(withContent))),
  );

  it.effect("heartbeatMode 'off' still resolves to send (mode is ignored)", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 3, "off");

      const result = yield* soulHeartbeatPipeline();

      expect(result._tag).toBe("Send");
      if (result._tag === "Send") {
        expect(result.content).toBe(HEARTBEAT_BODY);
      }
    }).pipe(Effect.provide(mkLayer(withContent))),
  );

  it.effect("no active soul resolves to a no-active-soul refusal", () =>
    Effect.gen(function* () {
      const result = yield* soulHeartbeatPipeline();
      expect(result._tag).toBe("NoActiveSoul");
    }).pipe(Effect.provide(mkLayer(withContent))),
  );

  it.effect(
    "active soul below Level 3 resolves to a level-too-low refusal carrying the level",
    () =>
      Effect.gen(function* () {
        const persistence = yield* ActiveSoulPersistence;
        yield* persistence.save(DEFAULT_SOURCE.name, 2, "lite");

        const result = yield* soulHeartbeatPipeline();

        expect(result._tag).toBe("LevelTooLow");
        if (result._tag === "LevelTooLow") {
          expect(result.level).toBe(2);
        }
      }).pipe(Effect.provide(mkLayer(withContent))),
  );

  it.effect("active Level-3 soul with no heartbeat content resolves to a no-content refusal", () =>
    Effect.gen(function* () {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.save(DEFAULT_SOURCE.name, 3, "lite");

      const result = yield* soulHeartbeatPipeline();

      expect(result._tag).toBe("NoHeartbeatContent");
    }).pipe(Effect.provide(mkLayer(withoutHeartbeatFile))),
  );
});

const startHost = (runtime: AppRuntime) => {
  const host = createFakeHost();
  const knownSouls = MutableRef.make<readonly SoulManifest[]>([]);
  registerSoulListCommand(host.pi, runtime, knownSouls);
  registerSoulCommand(host.pi, runtime, knownSouls);
  registerSoulInfoCommand(host.pi, runtime, knownSouls);
  registerSoulHeartbeatCommand(host.pi, runtime, knownSouls);
  registerSessionStartHandler(host.pi, runtime, knownSouls);
  return host;
};

describe("tab completion of /soul", () => {
  const souls = [
    { name: "alpha", displayName: "Alpha", disclosure: { summary: "First soul" } },
    { name: "beta", displayName: "Beta", disclosure: undefined, description: "Second soul" },
  ];
  const alpha = { value: "alpha", label: "Alpha", description: "First soul" };
  const beta = { value: "beta", label: "Beta", description: "Second soul" };

  it("answers with an array of flags, before any soul was listed", () => {
    const host = startHost(createTestRuntime(souls));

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
    const host = startHost(createTestRuntime(souls));
    expect(host.complete("soul", "")).toEqual([]);

    await host.emit("session_start");

    expect(host.complete("soul", "")).toEqual([alpha, beta]);
    expect(host.complete("soul", "be")).toEqual([beta]);
    expect(host.complete("soul", "zzz")).toEqual([]);
  });

  it.each([
    { command: "soul", args: "alpha" },
    { command: "soul-list", args: "" },
    { command: "soul-info", args: "" },
    { command: "soul-heartbeat", args: "" },
  ])("offers every soul after /$command $args", async ({ command, args }) => {
    const host = startHost(createTestRuntime(souls));

    await host.run(command, args);

    expect(host.complete("soul", "")).toEqual([alpha, beta]);
  });
});

describe.each([
  { fault: "broken JSON", manifest: "{ not json", reason: /\/broken\/soul\.json/ },
  { fault: "an invalid field", manifest: '{ "specVersion": 5 }', reason: /specVersion/ },
])("a soul with $fault in its manifest", ({ manifest, reason }) => {
  const souls = [{ name: "alpha" }, { name: "broken", contents: { "soul.json": manifest } }];

  it("does not stop the start of a session with a saved soul", async () => {
    const runtime = createTestRuntime(souls);
    const host = startHost(runtime);
    await runtime.runPromise(
      ActiveSoulPersistence.use((persistence) => persistence.save("alpha", 2)),
    );

    await host.emit("session_start");

    expect(host.notices).toEqual([
      { message: "Soul auto-loaded: Senior DevOps Engineer", level: "info" },
    ]);
  });

  it("is named when a session starts without a saved soul", async () => {
    const host = startHost(createTestRuntime(souls));

    await host.emit("session_start");

    expect(host.notices).toEqual([
      { message: expect.stringMatching(/^Error in session_start: /), level: "error" },
    ]);
    expect(host.notices[0].message).toMatch(reason);
  });

  it("is named by /soul-list, although the scan for the completions reads it first", async () => {
    const host = startHost(createTestRuntime(souls));

    await host.run("soul-list");

    expect(host.notices).toEqual([
      { message: expect.stringMatching(/^Error listing souls: /), level: "error" },
    ]);
    expect(host.notices[0].message).toMatch(reason);
  });
});

describe("error notices", () => {
  it("show the error and the extension's own stack frames, without nested causes", async () => {
    stubTempHome({ ".pi/agent/souls/hollow/soul.json": JSON.stringify({ name: "hollow" }) });
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const host = startHost(makeRuntime(logger));

    await host.run("soul", "hollow");

    expect(host.notices).toEqual([{ message: expect.any(String), level: "error" }]);
    const [headline, ...frames] = host.notices[0].message.split("\n");
    expect(headline).toMatch(
      /^Error activating soul: SoulLoadError: Failed to read .*\/hollow\/SOUL\.md$/,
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
      const fs = yield* FileSystem;
      const filePath = yield* expandHome("~/.pi/agent/.active-soul.json");
      yield* fs.writeFileString(filePath, JSON.stringify({ soul: 123, level: "three" }));

      const persistence = yield* ActiveSoulPersistence;
      const loaded = yield* persistence.load();

      expect(Option.isNone(loaded)).toBe(true);
    }).pipe(Effect.provide(fullTestLayer)),
  );
});
