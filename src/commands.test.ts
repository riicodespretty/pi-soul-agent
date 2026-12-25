import fs from "node:fs";

import { describe, it, expect } from "@effect/vitest";
import { Cause, Effect, Option } from "effect";

import {
  ACTIVE_SOUL,
  bareSoul,
  persistenceLayer,
  startSession,
  twoSouls,
} from "./commands.test-utils";
import { SoulLoadError } from "./errors";
import { stubFolders } from "./folders.test-utils";
import { describeCause } from "./helpers/notify-ui";
import { ActiveSoulPersistence } from "./persistence";

const twoSoulsListed = "coder-v2 — Coder\n  Writes code\nriico/zen\n  Breathes";
const coderPrompt = "\n\n── Personality\n\nWrite code.";

describe("/soul-list", () => {
  it("shows every soul by its key, also after one of them is activated", async () => {
    const { host } = startSession(twoSouls);

    await host.run("soul-list");
    await host.run("soul", "coder");
    await host.run("soul-list");

    expect(host.notices[0]).toStrictEqual({
      message: twoSoulsListed,
      level: "info",
    });
    expect(host.notices[2]).toStrictEqual({
      message: twoSoulsListed,
      level: "info",
    });
  });

  it("shows every soul when /soul is the first command of the session", async () => {
    const { host } = startSession(twoSouls);

    await host.run("soul", "coder");
    await host.run("soul-list");

    expect(host.notices.at(-1)).toStrictEqual({
      message: twoSoulsListed,
      level: "info",
    });
  });

  it("tells a user without souls how to add one", async () => {
    const { host } = startSession();

    await host.run("soul-list");

    expect(host.notices).toStrictEqual([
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

    expect(host.notices).toStrictEqual([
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

    expect(host.notices).toStrictEqual([
      {
        message:
          "No souls found. Create a souls/ directory with soul.json files.",
        level: "error",
      },
    ]);
  });

  it("activates a soul by its manifest name, and saves its key", async () => {
    const { at, host, savedSoul } = startSession(twoSouls);

    await host.run("soul", "coder --level 3");

    const updatedAt: unknown = expect.any(Number);

    expect(host.notices).toStrictEqual([
      {
        message:
          "Now using soul: Coder (level 3). This soul will auto-load in future sessions.",
        level: "info",
      },
    ]);
    expect(savedSoul()).toStrictEqual({
      updatedAt,
      soul: "coder-v2",
      origin: at("~/.pi/agent/souls/coder-v2"),
      level: 3,
      heartbeatMode: "lite",
    });
    expect(host.sent).toStrictEqual([]);
    await expect(host.prompt(["A"])).resolves.toStrictEqual({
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

      expect(host.notices).toStrictEqual([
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

    expect(host.notices).toStrictEqual(
      [
        /^Error activating soul: FileSystemError: Failed to save active soul\n/u,
        /^Error updating heartbeat mode: FileSystemError: Failed to save active soul\n/u,
        /^Error deactivating soul: FileSystemError: Failed to clear active soul\n/u,
      ].map((pattern) => {
        const message: unknown = expect.stringMatching(pattern);

        return { level: "error", message };
      })
    );
    await expect(host.prompt(["A"])).resolves.toStrictEqual({
      systemPrompt: ["A", coderPrompt],
    });
  });

  it("keeps the saved soul when the new one is not found", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "riico/zen");
    const saved = fs.readFileSync(at(ACTIVE_SOUL), "utf-8");

    await host.run("soul", "ghost");

    expect(host.notices.at(-1)?.message).toMatch(
      /^Error activating soul: SoulLoadError: Soul "ghost" not found\n/u
    );
    expect(host.notices.at(-1)?.level).toBe("error");
    expect(fs.readFileSync(at(ACTIVE_SOUL), "utf-8")).toBe(saved);
    expect(saved).toContain('"riico/zen"');
  });

  it("removes the saved soul with --clear", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "coder");

    await host.run("soul", "--clear");

    expect(host.notices.at(-1)).toStrictEqual({
      message: "Soul deactivated. No soul will auto-load in future sessions.",
      level: "info",
    });
    expect(fs.readdirSync(at("~/.pi/agent"))).toStrictEqual(["souls"]);
    await expect(host.prompt()).resolves.toBeUndefined();
  });

  it("clears the soul of the session after another process has removed the saved file", async () => {
    const { at, host } = startSession(twoSouls);
    await host.run("soul", "coder");
    fs.rmSync(at(ACTIVE_SOUL));

    await host.run("soul", "--clear");

    expect(host.notices.at(-1)).toStrictEqual({
      message: "Soul deactivated. No soul will auto-load in future sessions.",
      level: "info",
    });
    await expect(host.prompt()).resolves.toBeUndefined();
  });

  it("has no soul to set the heartbeat mode on", async () => {
    const { at, host } = startSession(twoSouls);

    await host.run("soul", "--heartbeat lite");

    const message: unknown = expect.stringMatching(
      /^Error updating heartbeat mode: FileSystemError: Failed to update heartbeat mode\n/u
    );

    expect(host.notices).toStrictEqual([{ level: "error", message }]);
    expect(fs.readdirSync(at("~/.pi/agent"))).toStrictEqual(["souls"]);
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
    await host.run("soul-info", " --full ");
    await host.run("soul-info", " -f ");

    const info = `Active soul: coder-v2 — Coder\n  Writes code\nPath: ${at("~/.pi/agent/souls/coder-v2")}\nLevel: 2`;
    const fullInfo = `${info}\n\n\n\n── Personality\n\nWrite code.`;

    expect(host.notices).toStrictEqual([
      { message: info, level: "info" },
      { message: fullInfo, level: "info" },
      { message: fullInfo, level: "info" },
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

    expect(host.notices).toStrictEqual([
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

    expect(host.notices[0]).toStrictEqual({
      message: "No active soul. Use /soul <name> to activate one.",
      level: "info",
    });
    expect(host.notices.at(-1)?.message).toMatch(
      /^Active soul: coder-v2 — Coder\n/u
    );
  });

  it("shows why the saved soul cannot be loaded", async () => {
    const { host } = startSession({
      [ACTIVE_SOUL]: '{ "soul": "ghost", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-info");

    const message: unknown = expect.stringMatching(
      /^Error getting soul info: SoulLoadError: The default soul did not load\. Choose a soul with \/soul <name>\. Soul "ghost" not found\n/u
    );

    expect(host.notices).toStrictEqual([{ level: "error", message }]);
  });
});

describe.each([
  {
    fault: "broken JSON",
    manifest: "{ not json",
    reason: /\/broken\/soul\.json: .*JSON/u,
  },
  {
    fault: "an invalid field",
    manifest: '{ "specVersion": 5 }',
    reason: /\/broken\/soul\.json: [^]*specVersion/u,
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

    expect(host.notices).toStrictEqual([
      { message: "Soul auto-loaded: Coder", level: "info" },
    ]);
  });

  it("is logged when a session starts without a saved soul, and the others are counted", async () => {
    const { host } = startSession(souls);

    await host.emit("session_start");

    expect(host.notices).toStrictEqual([
      {
        message: "Souls available (2). Use /soul <name> to activate one.",
        level: "info",
      },
    ]);
    expect(host.logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(reason),
      {}
    );
  });

  it("is logged by /soul-list, which shows the others", async () => {
    const { host } = startSession(souls);

    await host.run("soul-list");

    expect(host.notices).toStrictEqual([
      { message: twoSoulsListed, level: "info" },
    ]);
    expect(host.logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(reason),
      {}
    );
  });
});

describe("texts of a manifest", () => {
  it("the text of a manifest is shown without control characters, which can command a terminal", async () => {
    const { host } = startSession({
      "~/.pi/agent/souls/zen/soul.json": JSON.stringify({
        displayName: "\u001B[2JZen",
        description: "Breathes\u001B]52;c;Y29weQ==\u0007\u009B2J\r\n\tslowly",
      }),
    });

    await host.run("soul-list");

    const description = "Breathes]52;c;Y29weQ==2J\n\tslowly";

    expect(host.notices).toStrictEqual([
      { message: `zen — [2JZen\n  ${description}`, level: "info" },
    ]);
    expect(host.complete("soul", "")).toStrictEqual([
      { value: "zen", label: "[2JZen", description },
    ]);
  });
});

describe("a soul without a description", () => {
  it("has no empty line in the notices that show it", async () => {
    const { at, host } = startSession({
      ...bareSoul,
      [ACTIVE_SOUL]: '{ "soul": "bare", "level": 2, "updatedAt": 1 }',
    });

    await host.run("soul-list");
    await host.run("soul");
    await host.run("soul-info");

    expect(host.notices).toStrictEqual([
      { message: "bare — Bare", level: "info" },
      {
        message: [
          "Usage: /soul <soul-name>\n\nAvailable souls:\n",
          "  • **bare — Bare**",
          "\nUse /soul --clear (or -c) to deactivate the active soul.",
        ].join("\n"),
        level: "error",
      },
      {
        message: `Active soul: bare — Bare\nPath: ${at("~/.pi/agent/souls/bare")}\nLevel: 2`,
        level: "info",
      },
    ]);
  });
});

describe("error notices", () => {
  it("show the error and the extension's own stack frames, without nested causes", async () => {
    const { host } = startSession({
      "~/.pi/agent/souls/hollow/soul.json": "{}",
    });

    await host.run("soul", "hollow");

    const message: unknown = expect.any(String);

    expect(host.notices).toStrictEqual([{ level: "error", message }]);

    const [headline, ...frames] = host.notices[0].message.split("\n");

    expect(headline).toMatch(
      /^Error activating soul: SoulLoadError: Failed to read .*\/hollow\/SOUL\.md: NotFound$/u
    );
    expect(frames).not.toHaveLength(0);

    for (const frame of frames) {
      expect(frame).toMatch(/^ {4}at .*\/src\/loader\.ts:\d+:\d+\)?$/u);
    }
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
      Effect.gen(function* loadInvalidFile() {
        stubFolders({ [ACTIVE_SOUL]: '{ "soul": 123, "level": "three" }' });

        const persistence = yield* ActiveSoulPersistence;
        const loaded = yield* persistence.load();

        expect(loaded).toStrictEqual(Option.none());
      }).pipe(Effect.provide(persistenceLayer))
  );
});
