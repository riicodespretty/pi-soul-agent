import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  createMockModel,
  registerMockApi,
} from "@oh-my-pi/pi-ai/providers/mock";
import {
  createAgentSession,
  discoverAuthStorage,
  SessionManager,
  Settings,
} from "@oh-my-pi/pi-coding-agent";
import type {
  AgentSession,
  CreateAgentSessionOptions,
  LoadExtensionsResult,
} from "@oh-my-pi/pi-coding-agent";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";

const home = fs.realpathSync(os.homedir());
const project = path.join(home, "project");

/** The block that soul A adds to the system prompt. */
export const SOUL_BLOCK_A = "\n\n── Personality\n\n# Persona A\n";

/** The block that soul B adds to the system prompt. */
export const SOUL_BLOCK_B = "\n\n── Personality\n\n# Persona B\n";

/** A soul that the harness writes into the home folder. */
export type SoulLetter = "a" | "b";

/** The number of turns between two heartbeats, or none at all. */
export type HeartbeatMode = "off" | number;

/** One answer of the model. */
export interface Step {
  /** The tool that the answer calls. An answer without one ends the run. */
  readonly tool?: "bash" | "read" | "yield";
  readonly args?: Readonly<Record<string, string>>;
  /** The length of the answer in words. */
  readonly words?: number;
  /** The input tokens that the provider reports. */
  readonly input?: number;
  /** How the answer breaks off. */
  readonly stopReason?: "length" | "error";
  readonly errorMessage?: string;
  /** The error that comes instead of an answer. */
  readonly failure?: string;
  /** Runs while the model writes the answer. */
  readonly meanwhile?: () => Promise<void>;
}

/** What the model reads in one call. */
export interface ModelCall {
  readonly systemPrompt: readonly string[];
  /** The messages, the oldest first, with their content as JSON. */
  readonly messages: readonly {
    readonly role: string;
    readonly text: string;
  }[];
  /** Whether OMP compacted the conversation since the call before. */
  readonly isCompacted: boolean;
}

/** One OMP session with the extension, and what the model reads in it. */
export interface Host {
  readonly session: AgentSession;
  readonly extensionsResult: LoadExtensionsResult;
  /** The calls for an answer. A call that writes the summary of a compaction is not one of them. */
  readonly calls: readonly ModelCall[];
  /** Sets the next answers of the model. After them, it answers without a tool. */
  readonly plan: (...steps: readonly Step[]) => void;
  /** Does `work`, and returns the calls that the model got until OMP is idle again. */
  readonly during: (work: () => Promise<void>) => Promise<string[]>;
  readonly prompt: (text: string) => Promise<string[]>;
  /** Resolves when the model gets the next call for an answer. */
  readonly nextCall: () => Promise<void>;
  /** Resolves when OMP starts the next tool. */
  readonly nextTool: () => Promise<void>;
  /** Fails when a call or an error came after the last step. */
  readonly finish: () => Promise<void>;
}

/** How a session of OMP starts. */
export interface HostOptions {
  /** The saved soul that the session starts with. */
  readonly soul?: SoulLetter;
  readonly heartbeatMode?: HeartbeatMode;
  readonly keepRecentTokens?: number;
  /** Keeps the session in a file. OMP can only fork or resume a session that has one. */
  readonly inFile?: boolean;
  readonly settings?: {
    readonly "compaction.enabled"?: boolean;
    readonly interruptMode?: "immediate" | "wait";
    readonly "retry.enabled"?: boolean;
  };
  readonly session?: CreateAgentSessionOptions;
}

/** Opens a session of OMP with the extension. */
export type OpenHost = (options?: HostOptions) => Promise<Host>;

/** Runs in sessions that it opens itself, and rejects when the model reads something unexpected. */
export type Scenario = (open: OpenHost) => Promise<void>;

const SOUL_FOLDERS = {
  home: path.join(home, ".pi/agent/souls"),
  project: path.join(project, ".pi/souls"),
};

/** Writes a soul whose persona and heartbeat have the letter `name`. Returns its folder. */
export const writeSoul = (
  place: "home" | "project",
  key: string,
  name: string
) => {
  const folder = path.join(SOUL_FOLDERS[place], key);

  const manifest = {
    specVersion: "0.5",
    name: key,
    displayName: `Soul ${name}`,
    version: "1.0.0",
    description: `Test soul ${name}`,
    files: { soul: "SOUL.md", heartbeat: "HEARTBEAT.md" },
  };

  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "soul.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(folder, "SOUL.md"), `# Persona ${name}\n`);
  fs.writeFileSync(path.join(folder, "HEARTBEAT.md"), `Beat ${name}\n`);

  return folder;
};

const prepareHome = () => {
  const temporary = fs.realpathSync(os.tmpdir());

  if (!home.startsWith(`${temporary}${path.sep}`)) {
    throw new Error(
      `HOME must be a folder in ${temporary}, because the scenarios write to it.`
    );
  }

  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "a.txt"), "One line to read.\n");
  process.chdir(project);

  for (const letter of ["a", "b"]) {
    writeSoul("home", `soul-${letter}`, letter.toUpperCase());
  }
};

/** Saves the soul that new sessions start with, or none. The `/soul` of a session replaces it. */
export const saveSoul = (
  letter?: SoulLetter,
  heartbeatMode: HeartbeatMode = "off"
) => {
  const file = path.join(home, ".pi/agent/.active-soul.json");
  fs.rmSync(file, { force: true });

  if (letter !== undefined) {
    const saved = {
      soul: `soul-${letter}`,
      level: 3,
      updatedAt: 1,
      heartbeatMode,
    };

    fs.writeFileSync(file, JSON.stringify(saved));
  }
};

let gateCount = 0;

/** A tool call that runs until `open` is called. */
export const gatedTool = () => {
  gateCount += 1;
  const gate = path.join(project, `gate-${gateCount}`);
  const command = `until [ -e '${gate}' ]; do sleep 0.02; done`;

  return {
    step: {
      tool: "bash",
      args: { command, i: "Waiting for the gate" },
    } satisfies Step,
    open: () => {
      fs.writeFileSync(gate, "");
    },
  };
};

const PERSONA = /# Persona (?<letter>\w)/u;
const BEAT = /Beat (?<letter>\w)/u;

/**
 * The messages of a call in short form: `>B` is a message of soul B, `>clear` says that no soul is
 * active, and `+hbA` is a heartbeat of soul A. Any other message is its role.
 */
export const marks = ({ messages }: ModelCall) =>
  messages.map(({ role, text }) => {
    if (text.includes("No soul is active")) {
      return ">clear";
    }

    const persona = PERSONA.exec(text)?.groups?.letter;

    if (persona !== undefined) {
      return `>${persona}`;
    }

    const beat = BEAT.exec(text)?.groups?.letter;

    return beat === undefined ? role : `+hb${beat}`;
  });

/**
 * A call in short form. `|A>B+hbB` means: OMP compacted before it, the soul block holds soul A, and
 * the messages hold soul B and then a heartbeat of soul B. A `-` stands for no soul block.
 */
export const shortForm = (call: ModelCall) => {
  const heads = call.systemPrompt.flatMap(
    (block) => PERSONA.exec(block)?.groups?.letter ?? []
  );

  return [
    call.isCompacted ? "|" : "",
    heads.length === 0 ? "-" : heads.join(""),
    ...marks(call).filter((mark) => /^[>+]/u.test(mark)),
  ].join("");
};

/** Prepares the home folder and OMP, and returns the function that opens sessions with `extension`. */
export const makeOpenHost = async (extension: string) => {
  prepareHome();
  registerMockApi();

  const agentDir = path.join(home, "agent");
  const authStorage = await discoverAuthStorage(agentDir);
  authStorage.keys.setRuntime("mock", "key");

  const openHost = async ({
    soul,
    heartbeatMode,
    keepRecentTokens = 1,
    inFile = false,
    settings,
    session: sessionOptions,
  }: HostOptions = {}) => {
    saveSoul(soul, heartbeatMode);

    const steps: Step[] = [];
    const calls: ModelCall[] = [];
    const errors: string[] = [];
    const signals = new EventTarget();
    let reportedCalls = 0;
    let isCompacted = false;
    let wordCount = 0;

    const words = (length: number) =>
      Array.from({ length }, (_, index) => {
        wordCount += 1;

        return `w${wordCount}x${index}`;
      }).join(" ");

    const model = createMockModel({
      contextWindow: 60_000,
      maxTokens: 4000,
      handler: async ({ systemPrompt = [], messages }) => {
        const read = messages.map(({ role, content }) => ({
          role,
          text: JSON.stringify(content),
        }));

        if (read.at(0)?.text.includes("<conversation>") === true) {
          return { content: [words(60)], usage: { input: 1000, output: 50 } };
        }

        calls.push({ isCompacted, systemPrompt, messages: read });
        isCompacted = false;
        signals.dispatchEvent(new Event("call"));

        const step = steps.shift() ?? {};
        await step.meanwhile?.();

        if (step.failure !== undefined) {
          return { throw: step.failure };
        }

        const text = words(step.words ?? 60);

        const {
          tool,
          args = {},
          stopReason,
          errorMessage,
          input = 1000,
        } = step;

        return {
          content:
            tool === undefined
              ? [text]
              : [
                  { type: "text", text },
                  { type: "toolCall", name: tool, arguments: args },
                ],
          usage: { input, output: 50 },
          errorMessage,
          stopReason,
        };
      },
    });

    const { session, extensionsResult } = await createAgentSession({
      agentDir,
      authStorage,
      model,
      cwd: project,
      settings: Settings.isolated({
        "compaction.keepRecentTokens": keepRecentTokens,
        "compaction.strategy": "context-full",
        ...settings,
      }),
      sessionManager: inFile
        ? SessionManager.create(
            project,
            fs.mkdtempSync(path.join(home, "sessions-"))
          )
        : SessionManager.inMemory(project),
      additionalExtensionPaths: [extension],
      disableExtensionDiscovery: true,
      skills: [],
      enableMCP: false,
      enableLsp: false,
      ...sessionOptions,
    });

    assert.deepEqual(
      { loadErrors: extensionsResult.errors },
      { loadErrors: [] }
    );

    session.subscribe((event) => {
      if (event.type === "tool_execution_start") {
        signals.dispatchEvent(new Event("tool"));
      } else if (
        (event.type === "auto_compaction_end" ||
          event.type === "manual_compaction_end") &&
        event.result !== undefined
      ) {
        isCompacted = true;
      }
    });

    await initializeExtensions(session, {
      reportSendError: (_action, error) => {
        errors.push(error.message);
      },
      reportRuntimeError: ({ event, error }) => {
        errors.push(`${event}: ${error}`);
      },
    });

    const settle = async (ms: number) => {
      await session.waitForIdle();
      await sleep(ms);
      await session.waitForIdle();
    };

    const assertNothingLate = () => {
      const lateCalls = calls.slice(reportedCalls).map(shortForm);
      assert.deepEqual({ errors, lateCalls }, { errors: [], lateCalls: [] });
    };

    const during = async (work: () => Promise<void>) => {
      assertNothingLate();
      await work();
      await settle(100);
      const newCalls = calls.slice(reportedCalls).map(shortForm);
      reportedCalls = calls.length;

      return newCalls;
    };

    return {
      calls,
      during,
      extensionsResult,
      session,
      finish: async () => {
        await settle(500);
        assertNothingLate();
      },
      nextCall: async () => {
        await once(signals, "call");
      },
      nextTool: async () => {
        await once(signals, "tool");
      },
      plan: (...next) => {
        steps.push(...next);
      },
      prompt: async (text) =>
        await during(async () => {
          await session.prompt(text);
        }),
    } satisfies Host;
  };

  return openHost satisfies OpenHost;
};
