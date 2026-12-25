/**
 * Runs scenarios in real OMP sessions with OMP's mock model, and checks what the model reads.
 *
 * Usage: bun test/host/harness.ts [extension entry] [--scenario <name>]...
 *
 * Without `--scenario` it runs all of them. It prints one line of JSON for each scenario: its name,
 * and the failure if there is one. HOME must be a new folder inside the temporary folder of the
 * system, because the scenarios write souls and sessions to it.
 */
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import {
  createMockModel,
  registerMockApi,
  type MockResponse,
} from "@oh-my-pi/pi-ai/providers/mock";
import {
  createAgentSession,
  discoverAuthStorage,
  SessionManager,
  Settings,
  type AgentSession,
  type CreateAgentSessionOptions,
  type LoadExtensionsResult,
} from "@oh-my-pi/pi-coding-agent";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { scenario: { type: "string", multiple: true } },
});
const [entry = path.join(import.meta.dirname, "../../.pi/extensions/soul.ts")] =
  positionals;
const extension = path.resolve(entry);

const home = fs.realpathSync(os.homedir());
const temporary = fs.realpathSync(os.tmpdir());
if (!home.startsWith(`${temporary}${path.sep}`)) {
  throw new Error(
    `HOME must be a folder in ${temporary}, because the scenarios write to it.`
  );
}

const project = path.join(home, "project");
fs.mkdirSync(project);
fs.writeFileSync(path.join(project, "a.txt"), "One line to read.\n");
process.chdir(project);

for (const letter of ["a", "b"]) {
  const name = letter.toUpperCase();
  const folder = path.join(home, ".pi/agent/souls", `soul-${letter}`);
  const manifest = {
    specVersion: "0.5",
    name: `soul-${letter}`,
    displayName: `Soul ${name}`,
    version: "1.0.0",
    description: `Test soul ${name}`,
    files: { soul: "SOUL.md", heartbeat: "HEARTBEAT.md" },
  };
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "soul.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(folder, "SOUL.md"), `# Persona ${name}\n`);
  fs.writeFileSync(path.join(folder, "HEARTBEAT.md"), `Beat ${name}\n`);
}
/** The block that soul A adds to the system prompt. */
const SOUL_BLOCK_A = "\n\n── Personality\n\n# Persona A\n";
const SOUL_BLOCK_B = "\n\n── Personality\n\n# Persona B\n";

registerMockApi();
const agentDir = path.join(home, "agent");
const authStorage = await discoverAuthStorage(agentDir);
authStorage.keys.setRuntime("mock", "key");

type HeartbeatMode = "off" | number;

/** Saves the soul that new sessions start with, or none. The `/soul` of a session replaces it. */
function saveSoul(letter?: "a" | "b", heartbeatMode: HeartbeatMode = "off") {
  const file = path.join(home, ".pi/agent/.active-soul.json");
  fs.rmSync(file, { force: true });
  if (!letter) return;
  const saved = {
    soul: `soul-${letter}`,
    level: 3,
    updatedAt: 1,
    heartbeatMode,
  };
  fs.writeFileSync(file, JSON.stringify(saved));
}

/** One answer of the model. */
interface Step {
  /** The tool that the answer calls. An answer without one ends the run. */
  readonly tool?: string;
  readonly args?: Record<string, unknown>;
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
  readonly meanwhile?: () => Promise<unknown>;
}

const READ: Step = {
  tool: "read",
  args: { path: "a.txt", i: "Reading a line" },
};
const CUT_OFF: Step = { ...READ, stopReason: "length" };
const NETWORK_ERROR: Step = {
  ...READ,
  stopReason: "error",
  errorMessage: "fetch failed: socket hang up",
};
/** An answer that calls a tool and reports a growing context, so that OMP compacts during the run. */
const LONG_RUN = Array.from({ length: 14 }, (_, index): Step => ({
  ...READ,
  words: 1600,
  input: Math.min(58_000, 4_000 + 3_300 * (index + 1)),
}));
/** Three answers. After them, the context is so full that OMP compacts. */
const fillContext = (last: Step): Step[] => [
  { words: 2500 },
  { words: 2500 },
  last,
];

let gateCount = 0;
/** A tool call that runs until `open` is called. */
function gatedTool() {
  const gate = path.join(project, `gate-${++gateCount}`);
  const command = `until [ -e '${gate}' ]; do sleep 0.02; done`;
  return {
    step: {
      tool: "bash",
      args: { command, i: "Waiting for the gate" },
    } satisfies Step,
    open: () => fs.writeFileSync(gate, ""),
  };
}

/** What the model reads in one call. */
interface ModelCall {
  readonly systemPrompt: readonly string[];
  /** The messages, the oldest first, with their content as JSON. */
  readonly messages: readonly {
    readonly role: string;
    readonly text: string;
  }[];
  /** Whether OMP compacted the conversation since the call before. */
  readonly isCompacted: boolean;
}

const PERSONA = /# Persona (\w)/;
const BEAT = /Beat (\w)/;

/**
 * The messages of a call in short form: `>B` is a message of soul B, `>clear` says that no soul is
 * active, and `+hbA` is a heartbeat of soul A. Any other message is its role.
 */
function marks({ messages }: ModelCall): string[] {
  return messages.map(({ role, text }) => {
    if (text.includes("No soul is active")) return ">clear";
    const persona = text.match(PERSONA)?.[1];
    if (persona) return `>${persona}`;
    const beat = text.match(BEAT)?.[1];
    return beat ? `+hb${beat}` : role;
  });
}

/**
 * A call in short form. `|A>B+hbB` means: OMP compacted before it, the soul block holds soul A, and
 * the messages hold soul B and then a heartbeat of soul B. A `-` stands for no soul block.
 */
function shortForm(call: ModelCall): string {
  const heads = call.systemPrompt.flatMap(
    (block) => block.match(PERSONA)?.[1] ?? []
  );
  const soulMarks = marks(call).filter((mark) => /^[>+]/.test(mark));
  return [
    call.isCompacted ? "|" : "",
    heads.join("") || "-",
    ...soulMarks,
  ].join("");
}

/** One OMP session with the extension, and what the model reads in it. */
interface Host {
  readonly session: AgentSession;
  readonly extensionsResult: LoadExtensionsResult;
  /** The calls for an answer. A call that writes the summary of a compaction is not one of them. */
  readonly calls: readonly ModelCall[];
  /** Sets the next answers of the model. After them, it answers without a tool. */
  plan(...steps: Step[]): void;
  /** Does `work`, and returns the calls that the model got until OMP is idle again. */
  during(work: () => Promise<unknown>): Promise<string[]>;
  prompt(text: string): Promise<string[]>;
  /** Resolves when OMP starts the next tool. */
  nextTool(): Promise<unknown>;
  /** Fails when a call or an error came after the last step. */
  finish(): Promise<void>;
}

interface HostOptions {
  /** The saved soul that the session starts with. */
  readonly soul?: "a" | "b";
  readonly heartbeatMode?: HeartbeatMode;
  readonly keepRecentTokens?: number;
  /** Keeps the session in a file. OMP can only fork or resume a session that has one. */
  readonly inFile?: boolean;
  readonly settings?: Record<string, unknown>;
  readonly session?: CreateAgentSessionOptions;
}

/** Opens a session of OMP with the extension. */
async function openHost({
  soul,
  heartbeatMode,
  keepRecentTokens = 1,
  inFile = false,
  settings,
  session: sessionOptions,
}: HostOptions = {}): Promise<Host> {
  saveSoul(soul, heartbeatMode);

  const steps: Step[] = [];
  const calls: ModelCall[] = [];
  const errors: string[] = [];
  let reportedCalls = 0;
  let isCompacted = false;
  let wordCount = 0;
  const words = (length: number) =>
    Array.from({ length }, (_, index) => `w${++wordCount}x${index}`).join(" ");

  const model = createMockModel({
    contextWindow: 60_000,
    maxTokens: 4_000,
    handler: async ({ systemPrompt = [], messages }): Promise<MockResponse> => {
      const read = messages.map(({ role, content }) => ({
        role,
        text: JSON.stringify(content),
      }));
      if (read[0]?.text.includes("<conversation>")) {
        return { content: [words(60)], usage: { input: 1_000, output: 50 } };
      }

      calls.push({ systemPrompt, messages: read, isCompacted });
      isCompacted = false;

      const step = steps.shift() ?? {};
      await step.meanwhile?.();
      if (step.failure) return { throw: step.failure };
      const text = words(step.words ?? 60);
      const { tool, args = {}, stopReason, errorMessage, input = 1_000 } = step;
      return {
        content: tool
          ? [
              { type: "text", text },
              { type: "toolCall", name: tool, arguments: args },
            ]
          : [text],
        stopReason,
        errorMessage,
        usage: { input, output: 50 },
      };
    },
  });

  const { session, extensionsResult } = await createAgentSession({
    authStorage,
    agentDir,
    cwd: project,
    model,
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
  assert.deepEqual({ loadErrors: extensionsResult.errors }, { loadErrors: [] });

  const toolStarts = new EventEmitter();
  session.subscribe((event) => {
    switch (event.type) {
      case "tool_execution_start":
        toolStarts.emit("start");
        break;
      case "auto_compaction_end":
      case "manual_compaction_end":
        if (event.result) isCompacted = true;
    }
  });
  await initializeExtensions(session, {
    reportSendError: (_action, error) => errors.push(error.message),
    reportRuntimeError: ({ event, error }) => errors.push(`${event}: ${error}`),
  });

  /** Waits until OMP is idle. A message that comes late can start a call, so it waits a bit more. */
  const settle = async (ms: number) => {
    await session.waitForIdle();
    await sleep(ms);
    await session.waitForIdle();
  };
  const assertNothingLate = () => {
    const lateCalls = calls.slice(reportedCalls).map(shortForm);
    assert.deepEqual({ lateCalls, errors }, { lateCalls: [], errors: [] });
  };

  const during: Host["during"] = async (work) => {
    assertNothingLate();
    await work();
    await settle(100);
    const newCalls = calls.slice(reportedCalls).map(shortForm);
    reportedCalls = calls.length;
    return newCalls;
  };

  return {
    session,
    extensionsResult,
    calls,
    during,
    plan: (...next) => steps.push(...next),
    prompt: (text) => during(() => session.prompt(text)),
    nextTool: () => once(toolStarts, "start"),
    async finish() {
      await settle(500);
      assertNothingLate();
    },
  };
}

type Scenario = (open: typeof openHost) => Promise<void>;

/** Checks that every call has the blocks of OMP, and after them the blocks of the soul. */
function assertBlocks(
  { calls }: Host,
  ompBlocks: readonly string[],
  soulBlocks: string[]
) {
  for (const { systemPrompt } of calls) {
    assert.deepEqual(systemPrompt, [...ompBlocks, ...soulBlocks]);
  }
}

/** Runs commands while the first of three tools runs. Returns the calls of the run. */
async function commandsDuringTool(host: Host, ...commands: string[]) {
  const gate = gatedTool();
  host.plan(gate.step, READ, READ);
  return host.during(async () => {
    const toolStart = host.nextTool();
    const run = host.session.prompt("two");
    await toolStart;
    for (const command of commands) await host.session.prompt(command);
    gate.open();
    await run;
  });
}

/**
 * Queues a message of the user while a tool runs, and then sends it at once, as an empty Enter in
 * the editor does. OMP stops the run for it. Returns the calls until the tool ends.
 */
async function sendAtOnceDuringTool(host: Host, command?: string) {
  await host.prompt("one");
  const gate = gatedTool();
  host.plan(gate.step);
  const run = await host.during(async () => {
    const toolStart = host.nextTool();
    const stopped = host.session.prompt("two");
    await toolStart;
    if (command) await host.session.prompt(command);
    await host.session.prompt("also", { streamingBehavior: "followUp" });
    await host.session.abort({
      reason: USER_INTERRUPT_LABEL,
      deliverQueuedMessages: true,
      detachTools: true,
    });
    await stopped;
  });
  await host.during(async () => {
    const { length } = host.calls;
    gate.open();
    while (host.calls.length === length) await sleep(20);
  });
  return run;
}

/** Lets OMP start a run itself, as it does when a job in the background has finished. */
const wake = (host: Host) =>
  host.during(() =>
    host.session.sendCustomMessage(
      {
        customType: "job",
        content: "The job is done.",
        display: false,
        attribution: "agent",
      },
      { triggerTurn: true }
    )
  );

/**
 * Does what `/fork` does while a tool runs, after `command` if there is one. This starts no call,
 * and the first call of the fork is `expected`.
 */
const forkDuringTool =
  (
    heartbeatMode: HeartbeatMode,
    command: string | undefined,
    expected: string
  ): Scenario =>
  async (open) => {
    const host = await open({ soul: "a", heartbeatMode, inFile: true });
    await host.prompt("one");
    host.plan(gatedTool().step);
    const stopped = await host.during(async () => {
      const toolStart = host.nextTool();
      const run = host.session.prompt("two");
      await toolStart;
      if (command) await host.session.prompt(command);
      await host.session.abort();
      await host.session.fork();
      await run;
    });
    const forked = await host.prompt("three");
    assert.deepEqual(
      { stopped, forked },
      { stopped: ["A"], forked: [expected] }
    );
  };

/**
 * A prompt whose answers are `steps` leads to `calls` when every turn has a beat, and to as many
 * calls without heartbeats.
 */
const sameCallsWithBeats =
  (
    steps: Step[],
    calls: string[],
    settings?: HostOptions["settings"]
  ): Scenario =>
  async (open) => {
    const rows: Record<string, string[]> = {};
    for (const heartbeatMode of ["off", 1] as const) {
      const host = await open({ soul: "a", heartbeatMode, settings });
      await host.prompt("one");
      host.plan(...steps);
      rows[heartbeatMode] = await host.prompt("two");
    }
    assert.deepEqual(rows, { off: calls.map(() => "A"), 1: calls });
  };

/**
 * A session with soul a gets a message of soul b, and then a compaction that keeps the last
 * `keepRecentTokens` tokens. Then `soul` is active, and the next call is `expected`.
 */
const afterCompaction =
  (keepRecentTokens: number, soul: "a" | "b", expected: string): Scenario =>
  async (open) => {
    const host = await open({ soul: "a", keepRecentTokens });
    host.plan({ words: 900 }, { words: 900 });
    await host.prompt("one");
    await host.prompt("two");
    await host.session.prompt("/soul soul-b");
    const before = await host.prompt("three");
    await host.session.compact();
    if (soul === "a") await host.session.prompt("/soul soul-a");
    const after = await host.prompt("four");
    assert.deepEqual({ before, after }, { before: ["A>B"], after: [expected] });
  };

const scenarios = {
  "the soul is one more block after OMP's own blocks, and /soul adds one message":
    async (open) => {
      const plain = await open();
      const host = await open({ soul: "a" });
      const none = await plain.prompt("one");
      const first = await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      const changed = await host.prompt("two");
      await host.session.prompt("/soul soul-b");
      const again = await host.prompt("three");
      assert.deepEqual(
        { none, first, changed, again },
        { none: ["-"], first: ["A"], changed: ["A>B"], again: ["A>B"] }
      );
      const [{ systemPrompt }] = plain.calls;
      assertBlocks(host, systemPrompt, [SOUL_BLOCK_A]);
      assert.deepEqual(host.calls.map(marks), [
        ["user"],
        ["user", "assistant", "user", ">B"],
        ["user", "assistant", "user", ">B", "assistant", "user"],
      ]);
      const [one, two, three] = host.calls.map(({ messages }) => messages);
      assert.deepEqual(two.slice(0, one.length), one);
      assert.deepEqual(three.slice(0, two.length), two);
    },

  "a rewind to before the soul message sends it again": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt("/soul soul-b");
    const changed = await host.prompt("two");
    const firstPrompt = host.session.sessionManager
      .getBranch()
      .find(
        (entry) => entry.type === "message" && entry.message.role === "user"
      );
    assert.ok(firstPrompt);
    await host.session.navigateTree(firstPrompt.id);
    const rewound = await host.prompt("three");
    assert.deepEqual(
      { changed, rewound },
      { changed: ["A>B"], rewound: ["A>B"] }
    );
    assert.deepEqual(marks(host.calls[2]), ["user", ">B"]);
  },

  "a rewind to the tool step before the soul message sends it again": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const changed = await commandsDuringTool(host, "/soul soul-b");
    const toolStep = host.session.sessionManager
      .getBranch()
      .find(
        (entry) =>
          entry.type === "message" && entry.message.role === "toolResult"
      );
    assert.ok(toolStep);
    await host.session.navigateTree(toolStep.id);
    const rewound = await host.prompt("three");
    assert.deepEqual(
      { changed, rewound },
      { changed: ["A", "A>B", "A>B", "A>B"], rewound: ["A>B"] }
    );
  },

  "a run that OMP starts itself after a compaction gets the soul after its first tool":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.prompt("two");
      const woken = await wake(host);
      await host.session.compact();
      host.plan(READ, READ);
      const compacted = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, compacted, next },
        { woken: ["A"], compacted: ["|-", "->A", "->A"], next: ["->A"] }
      );
    },

  "/soul --clear adds one message, and a compaction between runs empties the head":
    async (open) => {
      const plain = await open();
      await plain.prompt("one");
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul --clear");
      const cleared = await host.prompt("two");
      const later = await host.prompt("three");
      await host.session.compact();
      const compacted = await host.prompt("four");
      assert.deepEqual(
        { cleared, later, compacted },
        { cleared: ["A>clear"], later: ["A>clear"], compacted: ["|-"] }
      );
      const [{ systemPrompt }] = plain.calls;
      assert.deepEqual(host.calls.at(-1)?.systemPrompt, systemPrompt);
    },

  "a beat on the last turn of a run waits for the next prompt, and a compaction restarts the count":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2 });
      const before = [];
      for (const text of ["t0", "t1", "t2", "t3"])
        before.push(...(await host.prompt(text)));
      await host.session.compact();
      const after = [];
      for (const text of ["c1", "c2", "c3"])
        after.push(...(await host.prompt(text)));
      assert.deepEqual(
        { before, after },
        { before: ["A", "A", "A", "A+hbA"], after: ["|A", "A", "A+hbA"] }
      );
    },

  "a resumed session sends the saved soul when the history ends with another one":
    async (open) => {
      const first = await open({ soul: "a" });
      await first.prompt("one");
      await first.session.prompt("/soul soul-b");
      await first.prompt("two");
      const { sessionManager } = first.session;
      const resumedWithA = await open({
        soul: "a",
        session: { sessionManager },
      });
      const a = await resumedWithA.prompt("three");
      const resumedWithB = await open({
        soul: "b",
        session: { sessionManager },
      });
      const b = await resumedWithB.prompt("four");
      assert.deepEqual({ a, b }, { a: ["A>B>A"], b: ["B>B>A>B"] });
    },

  "/soul a after a message of soul b sends soul a, although it is in the head":
    async (open) => {
      const host = await open({ soul: "a", keepRecentTokens: 100_000 });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      const b = await host.prompt("two");
      await assert.rejects(host.session.compact(), /Nothing to compact/);
      await host.session.prompt("/soul soul-a");
      const a = await host.prompt("three");
      assert.deepEqual({ b, a }, { b: ["A>B"], a: ["A>B>A"] });
    },

  "a compaction during a run keeps the head and sends the soul message again":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      host.plan(...LONG_RUN);
      await host.prompt("two");
      const [{ systemPrompt }, ...run] = host.calls;
      assertBlocks(host, systemPrompt.slice(0, -1), [SOUL_BLOCK_A]);
      assert.equal(run.length, LONG_RUN.length + 1);
      // NOTE: the compactions come at other calls from time to time. Only the first call after one may lack soul b.
      const firstCompaction = run.findIndex(({ isCompacted }) => isCompacted);
      const hasB = run.map((call) => shortForm(call).endsWith(">B"));
      assert.ok(
        firstCompaction > 0 && hasB.lastIndexOf(true) > firstCompaction
      );
      assert.ok(
        run.every(({ isCompacted }, index) => isCompacted || hasB[index])
      );
    },

  "the first soul of a session comes as a message, and OMP's own blocks stay":
    async (open) => {
      const host = await open();
      const none = await host.prompt("one");
      await host.session.prompt("/soul soul-a");
      const first = await host.prompt("two");
      assert.deepEqual({ none, first }, { none: ["-"], first: ["->A"] });
      const [{ systemPrompt }] = host.calls;
      assertBlocks(host, systemPrompt, []);
    },

  "/clear puts the soul of the session into the head": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt("/soul soul-b");
    const changed = await host.prompt("two");
    await host.session.resetSessionContext();
    const cleared = await host.prompt("three");
    assert.deepEqual(
      { changed, cleared },
      { changed: ["A>B"], cleared: ["B"] }
    );
    assert.equal(host.calls.at(-1)?.systemPrompt.at(-1), SOUL_BLOCK_B);
  },

  "a new session starts with the saved soul, and not with the soul of the last one":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      await host.prompt("two");
      saveSoul("a");
      await host.session.newSession();
      const next = await host.prompt("three");
      assert.deepEqual({ next }, { next: ["A"] });
    },

  "a fork keeps the head and the soul message": async (open) => {
    const host = await open({ soul: "a", inFile: true });
    await host.prompt("one");
    await host.session.prompt("/soul soul-b");
    await host.prompt("two");
    assert.equal(await host.session.fork(), true);
    const forked = await host.prompt("three");
    assert.deepEqual({ forked }, { forked: ["A>B"] });
  },

  "a compaction that drops the message of soul b takes soul b into the head":
    afterCompaction(50, "b", "|B"),
  "a compaction that drops the message of soul b takes a later soul a into the head":
    afterCompaction(50, "a", "|A"),
  "a compaction that keeps the message of soul b does not send it again":
    afterCompaction(400, "b", "|B>B"),
  "a compaction that keeps the message of soul b sends a later soul a":
    afterCompaction(400, "a", "|A>B>A"),
  "a compaction that keeps long messages does not send soul b again":
    afterCompaction(1500, "b", "|B>B"),
  "a compaction that keeps long messages sends a later soul a": afterCompaction(
    1500,
    "a",
    "|A>B>A"
  ),

  "a session and its subagent in the same process both get their beats": async (
    open
  ) => {
    const parent = await open({ soul: "a", heartbeatMode: 2 });
    const { preparedExtensions } = parent.extensionsResult;
    const subagent = await open({
      soul: "a",
      heartbeatMode: 2,
      session: {
        additionalExtensionPaths: undefined,
        preloadedPreparedExtensions: preparedExtensions,
      },
    });
    const rows: Record<string, string[]> = { parent: [], subagent: [] };
    for (const text of ["one", "two", "three", "four"]) {
      rows.parent.push(...(await parent.prompt(text)));
      rows.subagent.push(...(await subagent.prompt(text)));
    }
    assert.deepEqual(rows, {
      parent: ["A", "A", "A", "A+hbA"],
      subagent: ["A", "A", "A", "A+hbA"],
    });
  },

  "Esc during a tool on a beat turn starts no call, and the beat comes once":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2 });
      await host.prompt("one");
      await host.prompt("two");
      host.plan({
        tool: "bash",
        args: { command: "sleep 5", i: "Waiting for Esc" },
      });
      const stopped = await host.during(async () => {
        const toolStart = host.nextTool();
        const run = host.session.prompt("three");
        await toolStart;
        host.session.clearQueue({ forInterrupt: true });
        await host.session.abort({ reason: USER_INTERRUPT_LABEL });
        await run;
      });
      const next = await host.prompt("four");
      assert.deepEqual({ stopped, next }, { stopped: ["A"], next: ["A+hbA"] });
    },

  "a fork during a tool on a beat turn starts no call": forkDuringTool(
    1,
    undefined,
    "A+hbA"
  ),
  "a fork during a tool after /soul b starts no call": forkDuringTool(
    "off",
    "/soul soul-b",
    "A>B"
  ),

  "a compaction before the first answer sends the soul message again, but only once":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      host.plan({ input: 20_000, words: 6000 }, { input: 58_000 });
      const before = [];
      for (const text of ["two", "three", "four"])
        before.push(...(await host.prompt(text)));
      const compacted = await host.prompt("five");
      const next = await host.prompt("six");
      assert.deepEqual(
        { before, compacted, next },
        { before: ["A>B", "A>B", "A>B"], compacted: ["|A>B"], next: ["A>B"] }
      );
    },

  "/soul b right before a prompt that compacts first sends one message": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    host.plan({ input: 20_000, words: 6000 }, { input: 58_000 });
    for (const text of ["two", "three", "four"]) await host.prompt(text);
    await host.session.prompt("/soul soul-b");
    const compacted = await host.prompt("five");
    const next = await host.prompt("six");
    assert.deepEqual(
      { compacted, next },
      { compacted: ["|A>B"], next: ["A>B"] }
    );
  },

  "a compaction after the last turn starts no call, and takes soul b into the head":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      host.plan(...fillContext({ input: 58_000 }));
      await host.prompt("two");
      await host.prompt("three");
      const last = await host.prompt("four");
      const next = await host.prompt("five");
      assert.deepEqual({ last, next }, { last: ["A>B"], next: ["|B"] });
    },

  "after a context overflow, the repeated call has the soul message again":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      await host.session.prompt("/soul soul-b");
      host.plan(
        ...fillContext({
          failure: "prompt is too long: 250000 tokens > 200000 maximum",
        })
      );
      await host.prompt("two");
      await host.prompt("three");
      const overflow = await host.prompt("four");
      assert.deepEqual({ overflow }, { overflow: ["A>B", "|A>B"] });
    },

  "/soul b and /soul a during a tool send nothing": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const run = await commandsDuringTool(host, "/soul soul-b", "/soul soul-a");
    assert.deepEqual({ run }, { run: ["A", "A", "A", "A"] });
  },

  "/soul b twice during a tool sends one message after it": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    const run = await commandsDuringTool(host, "/soul soul-b", "/soul soul-b");
    assert.deepEqual({ run }, { run: ["A", "A>B", "A>B", "A>B"] });
  },

  "/soul b and a message of the user during a tool send soul b once": async (
    open
  ) => {
    const rows: Record<string, string[]> = {};
    for (const interruptMode of ["immediate", "wait"]) {
      const host = await open({ soul: "a", settings: { interruptMode } });
      await host.prompt("one");
      const gate = gatedTool();
      host.plan(gate.step, READ);
      rows[interruptMode] = await host.during(async () => {
        const toolStart = host.nextTool();
        const running = host.session.prompt("two");
        await toolStart;
        await host.session.prompt("/soul soul-b");
        await host.session.prompt("three", { streamingBehavior: "steer" });
        // NOTE: in the other mode, OMP moves the tool to the background and goes on without it.
        if (interruptMode === "wait") gate.open();
        await running;
      });
    }
    assert.deepEqual(rows, {
      immediate: ["A", "A>B", "A>B"],
      wait: ["A", "A>B", "A>B"],
    });
  },

  "a queued message that the user sends at once brings soul b or a beat, and no more calls":
    async (open) => {
      const plain = await sendAtOnceDuringTool(
        await open({ soul: "a", heartbeatMode: "off" })
      );
      const soulB = await sendAtOnceDuringTool(
        await open({ soul: "a" }),
        "/soul soul-b"
      );
      const beat = await sendAtOnceDuringTool(
        await open({ soul: "a", heartbeatMode: 1 })
      );
      assert.deepEqual(
        { plain, soulB, beat },
        { plain: ["A", "A"], soulB: ["A", "A>B"], beat: ["A", "A+hbA"] }
      );
    },

  "a run that OMP starts itself after /clear, still with the old block, gets the change":
    async (open) => {
      const host = await open({ soul: "a" });
      await sendAtOnceDuringTool(host);
      await host.session.prompt("/soul --clear");
      await host.session.resetSessionContext();
      host.plan(READ, READ);
      const woken = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, next },
        { woken: ["A", "A>clear", "A>clear"], next: ["A>clear"] }
      );
    },

  "a run that OMP starts itself after /resume gets the soul after its first tool":
    async (open) => {
      const host = await open({ soul: "a", inFile: true });
      await host.prompt("one");
      const { sessionFile } = host.session;
      assert.ok(sessionFile);
      await host.session.newSession();
      await host.prompt("two");
      await host.session.switchSession(sessionFile, { keepModel: true });
      host.plan(READ, READ);
      const woken = await wake(host);
      const next = await host.prompt("three");
      assert.deepEqual(
        { woken, next },
        { woken: ["-", "->A", "->A"], next: ["->A"] }
      );
    },

  "/soul and a message of the user during each tool of a long run send each soul once":
    async (open) => {
      const host = await open({
        soul: "a",
        settings: { interruptMode: "wait" },
      });
      await host.prompt("one");
      const gates = LONG_RUN.map(() => gatedTool());
      host.plan(
        ...LONG_RUN.map((step, index) => ({ ...step, ...gates[index].step }))
      );
      const run = await host.during(async () => {
        let toolStart = host.nextTool();
        const running = host.session.prompt("two");
        for (const [index, gate] of gates.entries()) {
          await toolStart;
          toolStart = host.nextTool();
          await host.session.prompt(
            index % 2 ? "/soul soul-a" : "/soul soul-b"
          );
          await host.session.prompt(`also ${index}`, {
            streamingBehavior: "steer",
          });
          gate.open();
        }
        await running;
      });
      assert.deepEqual(
        run.filter((call) => /(>[AB])\1/.test(call)),
        []
      );
      assert.ok(run.some((call) => call.startsWith("|")));
      const lastSouls = run.map((call) => call.at(-1));
      const changes = lastSouls.filter(
        (soul, index) => soul !== lastSouls[index - 1]
      );
      assert.equal(changes.join(""), `A${"BA".repeat(LONG_RUN.length / 2)}`);
    },

  "/soul b drops the due beat of soul a, and the first beat of soul b is due 6 turns later":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 1 });
      await host.prompt("one");
      await host.prompt("two");
      await host.session.prompt("/soul soul-b --level 3");
      const calls = [];
      for (const text of ["t0", "t1", "t2", "t3", "t4", "t5", "t6"]) {
        calls.push(...(await host.prompt(text)));
      }
      const next = await host.prompt("next");
      assert.deepEqual(
        { calls, next },
        { calls: calls.map(() => "A>B"), next: ["A>B+hbB"] }
      );
      assert.equal(calls.length, 7);
    },

  "a compaction between runs drops a due beat": async (open) => {
    const host = await open({ soul: "a", heartbeatMode: 1 });
    await host.prompt("one");
    await host.prompt("two");
    await host.session.compact();
    const compacted = await host.prompt("three");
    const next = await host.prompt("four");
    assert.deepEqual(
      { compacted, next },
      { compacted: ["|A"], next: ["A+hbA"] }
    );
  },

  "the final yield of a subagent on a beat turn starts no call": async (
    open
  ) => {
    const host = await open({
      soul: "a",
      heartbeatMode: 1,
      session: { requireYieldTool: true },
    });
    await host.prompt("one");
    host.plan({ tool: "yield", args: { data: "done" } });
    const last = await host.prompt("two");
    assert.deepEqual({ last }, { last: ["A"] });
  },

  "a beat after every turn comes with the call after each tool step": async (
    open
  ) => {
    const host = await open({ soul: "a", heartbeatMode: 1 });
    await host.prompt("one");
    host.plan(READ, READ, READ);
    const run = await host.prompt("two");
    assert.deepEqual(
      { run },
      { run: ["A", "A+hbA", "A+hbA+hbA", "A+hbA+hbA+hbA"] }
    );
  },

  "a beat on the turn of a failed tool comes after the next tool": async (
    open
  ) => {
    const host = await open({ soul: "a", heartbeatMode: 2 });
    await host.prompt("one");
    host.plan(
      READ,
      { ...READ, args: { path: "missing.txt", i: "Failing" } },
      READ
    );
    const run = await host.prompt("two");
    assert.deepEqual({ run }, { run: ["A", "A", "A", "A+hbA"] });
  },

  "beats keep their count through a run, and restart it at each compaction in it":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 3 });
      await host.prompt("one");
      host.plan(...LONG_RUN);
      await host.prompt("two");
      const [, ...run] = host.calls;
      assert.equal(run.length, LONG_RUN.length + 1);
      // NOTE: the prompt before the run was the activation turn, which counts 0.
      let turns = 0;
      const beatsAreDue = run.map(({ isCompacted }) => {
        const isDue = turns > 0 && turns % 3 === 0;
        turns = isCompacted ? 1 : turns + 1;
        return isDue;
      });
      const beatsCame = run.map((call) => {
        const messages = marks(call);
        return messages
          .slice(messages.lastIndexOf("assistant") + 1)
          .includes("+hbA");
      });
      assert.deepEqual(beatsCame, beatsAreDue);
      const firstCompaction = run.findIndex(({ isCompacted }) => isCompacted);
      assert.ok(
        firstCompaction > 0 && beatsAreDue.lastIndexOf(true) > firstCompaction
      );
    },

  "an answer that breaks off in a tool call on a beat turn starts no call":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 1 });
      await host.prompt("one");
      host.plan({
        ...READ,
        stopReason: "error",
        errorMessage: "invalid_request: broken answer",
      });
      const broken = await host.prompt("two");
      const next = await host.prompt("three");
      assert.deepEqual({ broken, next }, { broken: ["A"], next: ["A+hbA"] });
    },

  "/soul b during an answer that breaks off waits for the next prompt": async (
    open
  ) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    host.plan({
      ...READ,
      stopReason: "error",
      errorMessage: "invalid_request: broken answer",
      meanwhile: () => host.session.prompt("/soul soul-b"),
    });
    const broken = await host.prompt("two");
    const next = await host.prompt("three");
    assert.deepEqual({ broken, next }, { broken: ["A"], next: ["A>B"] });
  },

  "a failed prompt and then /compact start no call": async (open) => {
    const host = await open({ soul: "a" });
    await host.prompt("one");
    await host.session.prompt("/soul soul-b");
    host.plan({ failure: "invalid_request: no answer" });
    const failed = await host.prompt("two");
    const compaction = await host.during(() => host.session.compact());
    const next = await host.prompt("three");
    assert.deepEqual(
      { failed, compaction, next },
      { failed: ["A>B"], compaction: [], next: ["|B>B"] }
    );
  },

  "/compact right after a resume starts no call, and the beats count from it":
    async (open) => {
      const host = await open({ soul: "a", heartbeatMode: 2, inFile: true });
      for (const text of ["one", "two", "three"]) await host.prompt(text);
      const { sessionFile } = host.session;
      assert.ok(sessionFile);
      await host.session.newSession();
      await host.prompt("four");
      await host.session.switchSession(sessionFile, { keepModel: true });
      const compaction = await host.during(() => host.session.compact());
      const after = [];
      for (const text of ["r1", "r2", "r3"])
        after.push(...(await host.prompt(text)));
      assert.deepEqual(
        { compaction, after },
        { compaction: [], after: ["|A", "A", "A+hbA"] }
      );
    },

  "/soul-heartbeat between runs starts no call, and comes with the next prompt":
    async (open) => {
      const host = await open({ soul: "a" });
      await host.prompt("one");
      const command = await host.during(() =>
        host.session.prompt("/soul-heartbeat")
      );
      const next = await host.prompt("two");
      assert.deepEqual({ command, next }, { command: [], next: ["A+hbA"] });
    },

  "a beat adds no call to a run with compaction off": sameCallsWithBeats(
    [READ, READ],
    ["A", "A+hbA", "A+hbA+hbA"],
    { "compaction.enabled": false }
  ),
  "a beat adds no call after an answer that is cut off once":
    sameCallsWithBeats([CUT_OFF], ["A", "A"]),
  "a beat adds no call after an answer that is cut off four times":
    sameCallsWithBeats(
      [CUT_OFF, CUT_OFF, CUT_OFF, CUT_OFF],
      ["A", "A", "A", "A"]
    ),
  "a beat adds no call after a rejected request": sameCallsWithBeats(
    [
      {
        ...READ,
        stopReason: "error",
        errorMessage: "400 invalid_request_error: bad",
      },
    ],
    ["A"]
  ),
  "a beat adds no call after a network error": sameCallsWithBeats(
    [NETWORK_ERROR],
    ["A"]
  ),
  "a beat adds no call after a network error without retries":
    sameCallsWithBeats([NETWORK_ERROR], ["A"], { "retry.enabled": false }),

  "the plugin has no handler that turns off the early start of subagents":
    async (open) => {
      const { session } = await open({ soul: "a" });
      const handled = [
        "tool_call",
        "tool_result",
        "tool_approval_requested",
        "tool_approval_resolved",
      ].filter((event) => session.extensionRunner?.hasHandlers(event));
      assert.deepEqual(handled, []);
      assert.equal(session.extensionRunner?.hasHandlers("turn_end"), true);
    },
} satisfies Record<string, Scenario>;

export type ScenarioName = keyof typeof scenarios;

/** Runs a scenario. Returns why it failed, with the calls of each session, or nothing. */
async function run(scenario: Scenario): Promise<string | undefined> {
  const hosts: Host[] = [];
  try {
    await scenario(async (options) => {
      const host = await openHost(options);
      hosts.push(host);
      return host;
    });
    await Promise.all(hosts.map((host) => host.finish()));
    return undefined;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const sessions = hosts.map(
      ({ calls }) => `\n  ${calls.map(shortForm).join(" ")}`
    );
    return `${reason}\nThe calls of each session:${sessions.join("")}`;
  } finally {
    await Promise.all(hosts.map(({ session }) => session.dispose()));
  }
}

const SECONDS_PER_SCENARIO = 120;
const TIMEOUT = `It did not end in ${SECONDS_PER_SCENARIO} seconds.`;

const scenarioByName = new Map<string, Scenario>(Object.entries(scenarios));
let exitCode = 0;
for (const name of values.scenario ?? scenarioByName.keys()) {
  const scenario = scenarioByName.get(name);
  if (!scenario) throw new Error(`There is no scenario "${name}".`);
  const failure = await Promise.race([
    run(scenario),
    sleep(SECONDS_PER_SCENARIO * 1000, TIMEOUT, { ref: false }),
  ]);
  fs.writeSync(1, `${JSON.stringify({ scenario: name, failure })}\n`);
  if (failure) exitCode = 1;
  // NOTE: a scenario that hangs can still change the saved soul of the next one.
  if (failure === TIMEOUT) break;
}
process.exit(exitCode);
