import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { Deferred, Effect, Layer, ManagedRuntime } from "effect";
import { FileSystem } from "effect/FileSystem";
import { expect } from "vitest";

import { createBranch } from "./fake-host.test-utils";
import { createTestRuntime, stubFolders } from "./folders.test-utils";
import type { HiddenMessage } from "./heartbeat-notice";
import { inOrder } from "./in-order.test-utils";
import { SoulSpecLoader } from "./loader";
import { loggerLayer } from "./logger";
import { ActiveSoulPersistence } from "./persistence";
import type { AppRuntime } from "./runtime";
import { makeSoulSession } from "./session-soul";
import type { Turn } from "./session-soul";
import { hasText } from "./types";
import type { HeartbeatMode } from "./types";

/** The file with the saved soul. */
export const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";

/** The text of the file with the saved soul. */
export const savedSoul = (
  soul: string,
  heartbeatMode: HeartbeatMode = "lite",
  level = 3
) => JSON.stringify({ heartbeatMode, level, soul, updatedAt: 1 });

/** The files of a soul with a persona and a heartbeat text. */
export const soulFiles = (name: string) => ({
  [`~/.pi/agent/souls/${name}/soul.json`]: JSON.stringify({
    files: { soul: "SOUL.md", heartbeat: "HEARTBEAT.md" },
  }),
  [`~/.pi/agent/souls/${name}/SOUL.md`]: `Persona ${name}`,
  [`~/.pi/agent/souls/${name}/HEARTBEAT.md`]: `Beat ${name}`,
});

/** The files of the souls a and b, and of the soul silent, which has no heartbeat text. */
export const souls = {
  ...soulFiles("a"),
  ...soulFiles("b"),
  "~/.pi/agent/souls/silent/soul.json": '{ "files": { "soul": "SOUL.md" } }',
  "~/.pi/agent/souls/silent/SOUL.md": "Persona silent",
};

const nameOf = (message?: HiddenMessage) => {
  if (message?.customType === "soulspec-clear") {
    return "no soul";
  }

  return /(?:Persona|Beat) \w+/u
    .exec(message?.content ?? "")?.[0]
    .replace("Persona", "soul");
};

interface PromptNames {
  head?: string;
  message?: string;
}

/**
 * One session. Its methods do what OMP does at each moment, and return the names of the texts:
 * "soul a" for the message with soul a, "Beat a" for its heartbeat, "no soul" for a clear message.
 */
export class TestSession {
  readonly branch = createBranch();
  readonly #session = makeSoulSession();
  readonly #runtime: AppRuntime;
  #systemPrompt: string[] = [];

  constructor(runtime: AppRuntime = createTestRuntime().runtime) {
    this.#runtime = runtime;
  }

  async activate(name: string, level = 3) {
    return await this.#runtime.runPromise(this.#session.activate(name, level));
  }

  async deactivate() {
    await this.#runtime.runPromise(this.#session.deactivate);
  }

  async setHeartbeatMode(mode: HeartbeatMode) {
    return await this.#runtime.runPromise(this.#session.setHeartbeatMode(mode));
  }

  /** A prompt that the model reads. With `isDropped`, OMP drops the result and asks again later. */
  async prompt({ isDropped = false } = {}) {
    const { head, message } = await this.#runtime.runPromise(
      this.#session.startPrompt(this.branch)
    );

    if (message && !isDropped) {
      this.branch.addMessage(message);
    }

    if (!isDropped) {
      this.#systemPrompt = hasText(head) ? ["OMP", head] : ["OMP"];
    }

    const names: PromptNames = {};
    const headName = /(?<=Persona )\w+/u.exec(head ?? "")?.[0];
    const messageName = nameOf(message);

    if (headName !== undefined) {
      names.head = headName;
    }

    if (messageName !== undefined) {
      names.message = messageName;
    }

    return names;
  }

  /** OMP builds its own blocks again, as it does after a compaction or a rewind between runs. */
  loseHead() {
    this.#systemPrompt = ["OMP"];
  }

  /** A turn that calls a tool, so the run goes on. */
  async toolTurn() {
    return await this.#endTurn({ isAnswer: true, runGoesOn: true });
  }

  /** The same, up to the moment when OMP has queued the message and not yet stored it. */
  async queueingTurn() {
    const turn = {
      isAnswer: true,
      runGoesOn: true,
      systemPrompt: this.#systemPrompt,
    };

    return nameOf(
      await this.#runtime.runPromise(this.#session.endTurn(turn, this.branch))
    );
  }

  async lastTurn() {
    return await this.#endTurn({ isAnswer: true, runGoesOn: false });
  }

  /** A turn that ends with an error, such as a context overflow. */
  async failedTurn() {
    return await this.#endTurn({ isAnswer: false, runGoesOn: false });
  }

  async compact(fields?: Parameters<typeof this.branch.addCompaction>[0]) {
    this.branch.addCompaction(fields);

    return await this.#read(this.#session.compact(this.branch));
  }

  clear() {
    this.branch.add({ type: "reset_boundary" });
    this.#session.clear();
  }

  openNew() {
    this.branch.entries.length = 0;
    this.#session.startConversation();
  }

  /** Opens the session again that has the entries of the branch. */
  resume() {
    this.#session.startConversation();
  }

  /** Runs `count` turns with tool calls, and returns the numbers of those that sent a heartbeat. */
  async beats(count: number) {
    const turns = Array.from({ length: count }, (_, index) => index + 1);
    const names = await inOrder(turns, async () => await this.toolTurn());

    return turns.filter((turn) => names[turn - 1]?.startsWith("Beat") === true);
  }

  async #endTurn(turn: Omit<Turn, "systemPrompt">) {
    const systemPrompt = this.#systemPrompt;

    return await this.#read(
      this.#session.endTurn({ ...turn, systemPrompt }, this.branch)
    );
  }

  async #read(sending: Effect.Effect<HiddenMessage | undefined>) {
    const message = await this.#runtime.runPromise(sending);

    if (message) {
      this.branch.addMessage(message);
    }

    return nameOf(message);
  }
}

/** Something that happens to a session between two prompts. */
export type SessionAct = (session: TestSession) => Promise<void> | void;

/** A session with soul a in the head, after its first prompt. */
export const startWithA = async (heartbeatMode?: HeartbeatMode) => {
  const at = stubFolders({
    ...souls,
    [ACTIVE_SOUL]: savedSoul("a", heartbeatMode),
  });

  const session = new TestSession();

  await expect(session.prompt()).resolves.toStrictEqual({ head: "a" });

  return { at, session };
};

/**
 * The services over the real file system, with one read held.
 * The first `stat` of `file` resolves `started`, and goes on after `release`.
 */
export const createHeldRuntime = (file: string) => {
  const { logger } = createTestRuntime();
  const start = Deferred.makeUnsafe<boolean>();
  const gate = Deferred.makeUnsafe<boolean>();

  const heldFileSystem = Layer.effect(
    FileSystem,
    FileSystem.useSync((files) => ({
      ...files,
      stat: (path: string) =>
        path === file
          ? Deferred.succeed(start, true).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.andThen(files.stat(path))
            )
          : files.stat(path),
    }))
  ).pipe(Layer.provide(NodeFileSystemLayer));

  const runtime = ManagedRuntime.make(
    Layer.mergeAll(SoulSpecLoader.layer, ActiveSoulPersistence.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(heldFileSystem, NodePathLayer, loggerLayer(logger))
      )
    )
  );

  return {
    runtime,
    release: () => {
      Deferred.doneUnsafe(gate, Effect.succeed(true));
    },
    started: Effect.runPromise(Deferred.await(start)),
  };
};
