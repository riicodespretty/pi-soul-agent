import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Logger, ManagedRuntime } from "effect";
import { onTestFinished, vi } from "vitest";
import * as FileSystem from "effect/FileSystem";
import { systemError } from "effect/PlatformError";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { SOUL_SEARCH_PATHS, SoulSpecLoader } from "../src/loader";
import { ActiveSoulPersistence } from "../src/persistence";
import type { AppRuntime } from "../src/runtime";
import { expandHome, parseManifest } from "../src/services/soul-fs";
import type { DeepPartial, SoulFiles, SoulManifest, SoulManifestData } from "../src/types";

export type MockSoulManifest = DeepPartial<SoulManifestData> & {
  readonly name: string;
  readonly soulPath?: string;
  readonly contents?: Record<string, string>;
};

export const DEFAULT_SOURCE: SoulManifestData = {
  specVersion: "0.5",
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
    summary: "Infrastructure-obsessed DevOps engineer with strong CI/CD opinions.",
  },
  deprecated: false,
  repository: "https://github.com/clawsouls/souls",
  environment: "virtual",
  interactionMode: "text",
  sensors: {},
  actuators: {},
};

export const MOCK_SOUL_MANIFEST: SoulManifest = parseManifest(DEFAULT_SOURCE);

const enoent = (method: string, path: string) =>
  systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "No such file or directory",
    pathOrDescriptor: path,
  });

type EventHandler = (event: unknown, ctx: unknown) => unknown;
type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];

/** One fake OMP session. It records what the user sees and what the model receives. */
export function createFakeHost() {
  const handlers = new Map<string, EventHandler[]>();
  const commands = new Map<string, CommandOptions>();
  const notices: { message: string; level: string }[] = [];
  const sent: unknown[] = [];

  const api: unknown = {
    on(event: string, handler: EventHandler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    registerCommand(name: string, options: CommandOptions) {
      commands.set(name, options);
    },
    sendMessage(message: unknown) {
      sent.push(message);
    },
  };
  const context: unknown = {
    hasUI: true,
    ui: {
      notify(message: string, level: string) {
        notices.push({ message, level });
      },
    },
  };
  const commandContext = context as Parameters<CommandOptions["handler"]>[1];
  const pi = api as ExtensionAPI;

  return {
    pi,
    notices,
    sent,
    /** Sends an event to its handlers in order and returns their results. */
    async emit(event: string, payload: object = {}) {
      const results: unknown[] = [];
      for (const handler of handlers.get(event) ?? []) {
        results.push(await handler({ type: event, ...payload }, context));
      }
      return results;
    },
    async run(command: string, args = "") {
      await commands.get(command)?.handler(args, commandContext);
    },
    complete(command: string, prefix: string) {
      return commands.get(command)?.getArgumentCompletions?.(prefix);
    },
  };
}

/** The services of one extension instance over the mock file system. It writes no logs. */
export function createTestRuntime(souls?: MockSoulManifest[]): AppRuntime {
  return ManagedRuntime.make(
    Layer.mergeAll(SoulSpecLoader.layer, ActiveSoulPersistence.layer).pipe(
      Layer.provideMerge(Layer.mergeAll(createMockFsLayer(souls), NodePathLayer, Logger.layer([]))),
    ),
  );
}

/** Points `HOME` to a new temporary folder that holds `files`, until the test ends. */
export function stubTempHome(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-soul-agent-"));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), text);
  }
  const previousHome = process.env.HOME;
  vi.stubEnv("HOME", home);
  onTestFinished(() => {
    vi.stubEnv("HOME", previousHome);
    fs.rmSync(home, { recursive: true, force: true });
  });
}

export function createMockFsLayer(souls: MockSoulManifest[] = [MOCK_SOUL_MANIFEST]) {
  const expand = (p: string) => Effect.runSync(Effect.provide(expandHome(p), NodePathLayer));

  const dirs: Record<string, string[]> = {};
  for (const p of SOUL_SEARCH_PATHS) dirs[expand(p)] = [];
  const mkdir = (p: string) => (dirs[p] ??= []);

  const fileSystem: Record<string, string> = {};

  for (const soul of souls) {
    const { soulPath, contents, ...manifestFields } = soul;
    const merged: MockSoulManifest = {
      ...DEFAULT_SOURCE,
      ...manifestFields,
    };
    const soulName = merged.name;
    const baseDir = soulPath ?? expand(SOUL_SEARCH_PATHS[0]);
    const soulDir = `${baseDir}/${soulName}`;

    mkdir(baseDir).push(soulName);
    mkdir(soulDir);

    // Write soul.json
    fileSystem[`${soulDir}/soul.json`] = JSON.stringify(merged);

    // Auto-create content files from manifest.files entries (empty content)
    const mf = merged.files;
    if (mf) {
      (Object.keys(mf) as Array<keyof SoulFiles>).forEach((key) => {
        const path = mf[key];
        if (path) fileSystem[`${soulDir}/${path}`] = "";
      });
    }
    const examples = merged.examples;
    if (examples) {
      if (examples.good) fileSystem[`${soulDir}/${examples.good}`] = "";
      if (examples.bad) fileSystem[`${soulDir}/${examples.bad}`] = "";
    }
    if (contents) {
      for (const [path, body] of Object.entries(contents)) {
        fileSystem[`${soulDir}/${path}`] = body;
      }
    }
  }

  // 3. Writable storage for runtime writes (e.g. persistence files)
  const writableFs: Record<string, string> = {};

  // 4. Helper: check existence across all stores
  const existsInMock = (path: string) => path in dirs || path in fileSystem || path in writableFs;

  // 5. Build the layer
  return FileSystem.layerNoop({
    exists: (path) => Effect.succeed(existsInMock(path)),
    readFileString: (path) => {
      if (path in writableFs) return Effect.succeed(writableFs[path]);
      if (path in fileSystem) return Effect.succeed(fileSystem[path]);
      return Effect.fail(enoent("readFileString", path));
    },
    readDirectory: (path) => {
      const c = dirs[path];
      if (c !== undefined) return Effect.succeed([...c]);
      return Effect.fail(enoent("readDirectory", path));
    },
    makeDirectory: (_path: string, _options?: { readonly recursive?: boolean }) =>
      Effect.succeed(undefined),
    writeFileString: (path: string, content: string) =>
      Effect.sync(() => {
        writableFs[path] = content;
      }),
    remove: (path: string) =>
      Effect.sync(() => {
        delete writableFs[path];
      }),
  });
}
