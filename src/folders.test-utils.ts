import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Schema } from "effect";
import { onTestFinished, vi } from "vitest";

import type { HostLogger } from "./logger";
import { makeRuntime } from "./runtime";
import type { SoulManifestData } from "./types";

vi.stubEnv("HOME", "/nonexistent");

export const DEFAULT_SOURCE = {
  specVersion: "0.5",
  type: "persona",
  name: "senior-devops-engineer",
  displayName: "Senior DevOps Engineer",
  version: "1.0.0",
  description:
    "Infrastructure-obsessed DevOps engineer with strong opinions on CI/CD, monitoring, and incident response.",
  author: {
    name: "TomLee",
    github: "TomLeeLive",
  },
  license: "Apache-2.0",
  tags: ["devops", "infrastructure", "cicd", "monitoring"],
  category: "work/devops",
  compatibility: {
    openclaw: ">=2026.2.0",
    models: ["anthropic/*", "openai/*"],
    frameworks: ["openclaw", "clawdbot", "zeroclaw", "cursor"],
  },
  allowedTools: ["browser", "exec", "web_search", "github"],
  recommendedSkills: [
    { name: "github", version: ">=1.0.0", required: false },
    { name: "healthcheck", required: true },
  ],
  files: {
    soul: "SOUL.md",
    identity: "IDENTITY.md",
    agents: "AGENTS.md",
    heartbeat: "HEARTBEAT.md",
    style: "STYLE.md",
    userTemplate: "USER_TEMPLATE.md",
    avatar: "avatar/avatar.png",
  },
  examples: {
    good: "examples/good-outputs.md",
    bad: "examples/bad-outputs.md",
  },
  disclosure: {
    summary:
      "Infrastructure-obsessed DevOps engineer with strong CI/CD opinions.",
  },
  deprecated: false,
  repository: "https://github.com/clawsouls/souls",
  environment: "virtual",
  interactionMode: ["text"],
  sensors: {},
  actuators: {},
} satisfies SoulManifestData;

/** A manifest that holds only `value`, at a place such as `files.soul`. */
export const manifestWith = (place: string, value: Schema.Json) => {
  let manifest = value;

  for (const key of place.split(".").toReversed()) {
    manifest = { [key]: manifest };
  }

  return manifest;
};

/**
 * Maps the home folder and the working folder to new temporary folders until the test ends.
 * They hold only `files`: the text of each file by its path, which starts with `~/` or is
 * relative to the working folder. Returns a function that gives the real path of such a path.
 */
export const stubFolders = (files: Record<string, string> = {}) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "pi-soul-agent-"))
  );

  const home = path.join(root, "home");
  const cwd = path.join(root, "project");

  const at = (file: string) =>
    file.startsWith("~/")
      ? path.join(home, file.slice(2))
      : path.join(cwd, file);

  fs.mkdirSync(home);
  fs.mkdirSync(cwd);

  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text);
  }

  const previousHome = process.env.HOME;
  const previousCwd = process.cwd();
  vi.stubEnv("HOME", home);
  process.chdir(cwd);
  onTestFinished(() => {
    vi.stubEnv("HOME", previousHome);
    process.chdir(previousCwd);
    fs.rmSync(root, { recursive: true, force: true });
  });

  return at;
};

/** The services of one extension instance over the real file system. `logger` records its calls. */
export const createTestRuntime = () => {
  const logger = {
    debug: vi.fn<HostLogger["debug"]>(),
    info: vi.fn<HostLogger["info"]>(),
    warn: vi.fn<HostLogger["warn"]>(),
    error: vi.fn<HostLogger["error"]>(),
  };

  return { logger, runtime: makeRuntime(logger) };
};
