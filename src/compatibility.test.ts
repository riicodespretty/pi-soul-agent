import fs from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import piSoulAgent from "../.pi/extensions/soul";
import { createFakeHost } from "./fake-host.test-utils";
import { createTestRuntime, stubFolders } from "./folders.test-utils";
import { inOrder } from "./in-order.test-utils";
import { SoulSpecLoader } from "./loader";
import { buildSystemPrompt } from "./system-prompt";

const FIXTURE = path.join(
  import.meta.dirname,
  "../test/fixtures/souls/evidence-coder-v2"
);

const textOf = (file: string) =>
  fs.readFileSync(path.join(FIXTURE, file), "utf-8");

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const installFixture = () => {
  const at = stubFolders();
  fs.cpSync(FIXTURE, at("~/.omp/agent/souls/evidence-coder-v2"), {
    recursive: true,
  });
};

const loadFixture = async (level: number) => {
  installFixture();
  const { logger, runtime } = createTestRuntime();

  const soul = await runtime.runPromise(
    SoulSpecLoader.use((loader) => loader.load("evidence-coder", level))
  );

  return { logger, soul };
};

const startWithFixture = async () => {
  installFixture();
  const host = createFakeHost();
  piSoulAgent(host.pi);
  await host.run("soul", "evidence-coder --level 3");

  return host;
};

const LEVEL_3_SECTIONS: readonly (readonly [heading: string, file?: string])[] =
  [
    ["Personality", "SOUL.md"],
    ["Identity", "IDENTITY.md"],
    ["Style Guidelines", "STYLE.md"],
    ["Agent Behavior", "AGENTS.md"],
    ["Calibration Examples"],
    ["Good Outputs", "examples/good-outputs.md"],
  ];

const promptOf = (sections: typeof LEVEL_3_SECTIONS) =>
  sections
    .flatMap(([heading, file]) => [
      `\n\n── ${heading}`,
      file === undefined ? "" : `\n\n${textOf(file)}`,
    ])
    .join("");

const LEVEL_3_PROMPT = promptOf(LEVEL_3_SECTIONS);

const LAWS = [
  "Never send customer records to a service outside the company.",
  "Touch a production host only with a ticket number.",
  "Ask before a benchmark that takes longer than ten minutes.",
  "Prefer the profiler that the project already has.",
];

describe("a soul with the shape of bodhisattva-coder 4.0.0", () => {
  it("parses every field of its manifest, with the laws by priority", async () => {
    const { logger, soul } = await loadFixture(1);

    expect(soul.key).toBe("evidence-coder-v2");
    expect(readJson(JSON.stringify(soul.manifest))).toStrictEqual({
      specVersion: "0.5",
      type: "persona",
      name: "evidence-coder",
      displayName: "Evidence Coder",
      version: "2.1.0",
      description:
        "A pair programmer who measures first and explains with the numbers.",
      author: { name: "pi-soul-agent tests", github: "riicodespretty" },
      license: "MIT",
      tags: ["coding", "measurement"],
      category: "work/engineering",
      compatibility: {
        openclaw: ">=2026.2.0",
        models: ["anthropic/*", "openai/*"],
        frameworks: ["openclaw", "omp"],
        minTokenContext: 32_000,
      },
      allowedTools: ["read", "bash"],
      recommendedSkills: [
        { name: "profiler", version: ">=1.2.0", required: true },
        { name: "flame-graphs", required: false },
      ],
      files: {
        soul: "SOUL.md",
        identity: "IDENTITY.md",
        agents: "AGENTS.md",
        heartbeat: "HEARTBEAT.md",
        style: "STYLE.md",
        avatarAlt: "Evidence Coder",
      },
      examples: { good: "examples/good-outputs.md" },
      disclosure: {
        summary: "Runs a benchmark before it names the slow part.",
      },
      deprecated: false,
      environment: "virtual",
      interactionMode: ["text"],
      safety: {
        laws: [
          { priority: 0, rule: LAWS[0], enforcement: "hard", scope: "all" },
          {
            priority: 1,
            rule: LAWS[1],
            enforcement: "hard",
            scope: "operator",
          },
          { priority: 2, rule: LAWS[2], enforcement: "soft", scope: "self" },
          { priority: 3, rule: LAWS[3], enforcement: "soft", scope: "all" },
        ],
      },
      sensors: {},
      actuators: {},
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      level: 1,
      prompt:
        "# Evidence Coder\nRuns a benchmark before it names the slow part.",
    },
    { level: 2, prompt: promptOf(LEVEL_3_SECTIONS.slice(0, 2)) },
    { level: 3, prompt: LEVEL_3_PROMPT },
  ])("has the exact prompt of level $level", async ({ level, prompt }) => {
    const { soul } = await loadFixture(level);

    expect(buildSystemPrompt(soul.manifest, level)).toBe(prompt);
  });

  it("has no law and no heartbeat text in its prompt", async () => {
    const host = await startWithFixture();
    const heartbeatLines = textOf("HEARTBEAT.md").split("\n").filter(Boolean);

    const result = await host.prompt(["OMP"]);

    expect(result).toStrictEqual({ systemPrompt: ["OMP", LEVEL_3_PROMPT] });

    const prompt = result?.systemPrompt?.at(-1);

    for (const text of [...LAWS, ...heartbeatLines]) {
      expect(prompt).not.toContain(text);
    }
  });

  it("sends HEARTBEAT.md on the 6th turn, and again on the 6th turn after a compaction", async () => {
    const host = await startWithFixture();

    const toolTurn = {
      message: { role: "assistant", stopReason: "toolUse" },
      toolResults: [{ toolName: "read", isError: false }],
    };

    const sendingTurns = async (count: number) => {
      const turns = Array.from({ length: count }, (_, index) => index + 1);

      const sending = await inOrder(turns, async (turn) => {
        const { length } = host.sent;
        await host.emit("turn_end", toolTurn);

        return host.sent.length > length ? [turn] : [];
      });

      return sending.flat();
    };

    await host.prompt();
    const activation = await sendingTurns(1);
    const before = await sendingTurns(8);
    host.branch.addCompaction();
    await host.emit("session_compact");
    const after = await sendingTurns(6);

    expect({ activation, before, after }).toStrictEqual({
      activation: [],
      before: [6],
      after: [6],
    });

    const content: unknown = expect.stringContaining(
      textOf("HEARTBEAT.md").trim()
    );

    const heartbeat = {
      message: { content, customType: "soul-heartbeat-reminder" },
      options: { deliverAs: "aside" },
    };

    expect(host.sent).toMatchObject([heartbeat, heartbeat]);
  });

  it("shows its laws in /soul-info, and its exact prompt at the end of /soul-info --full", async () => {
    const host = await startWithFixture();

    await host.run("soul-info");
    await host.run("soul-info", "--full");

    const [, info, full] = host.notices.map(({ message }) => message);

    expect(info).toMatch(/^Active soul: evidence-coder-v2 — Evidence Coder\n/u);
    expect(info).toContain(
      [
        "\nSafety laws:",
        `- Priority 0 (hard, scope: all): ${LAWS[0]}`,
        `- Priority 1 (hard, scope: operator): ${LAWS[1]}`,
        `- Priority 2 (soft, scope: self): ${LAWS[2]}`,
        `- Priority 3 (soft, scope: all): ${LAWS[3]}`,
      ].join("\n")
    );
    expect(full).toBe(`${info}\n\n${LEVEL_3_PROMPT}`);
  });
});
