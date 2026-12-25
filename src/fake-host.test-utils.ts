import type {
  CompactionEntry,
  ExtensionAPI,
  SessionEntry,
} from "@oh-my-pi/pi-coding-agent";
import { vi } from "vitest";

import type { HiddenMessage } from "./heartbeat-notice";

type EventHandler = (event: unknown, ctx: unknown) => unknown;
type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];
type SendOptions = Parameters<ExtensionAPI["sendMessage"]>[1];
type NewEntry<Entry = SessionEntry> = Entry extends SessionEntry
  ? Omit<Entry, "id" | "parentId" | "timestamp">
  : never;

/** The entries of one fake OMP session, the oldest first. */
export function createBranch() {
  const entries: SessionEntry[] = [];
  let count = 0;
  /** Adds an entry and returns its id. */
  const add = (entry: NewEntry) => {
    const id = `entry-${++count}`;
    const parentId = entries.at(-1)?.id ?? null;
    entries.push({
      ...entry,
      id,
      parentId,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
    return id;
  };
  return {
    entries,
    getBranch: () => [...entries],
    add,
    /** Adds a message that the model reads. */
    addMessage: (message: HiddenMessage) =>
      add({ type: "custom_message", ...message }),
    /** Adds a compaction. It keeps no entry, unless `fields` name one. */
    addCompaction: (fields: Partial<CompactionEntry> = {}) =>
      add({
        type: "compaction",
        summary: "",
        tokensBefore: 0,
        firstKeptEntryId: "",
        ...fields,
      }),
  };
}

/** One fake OMP session. It records what the user sees and what the model receives. */
export function createFakeHost() {
  const handlers = new Map<string, EventHandler[]>();
  const commands = new Map<string, CommandOptions>();
  const notices: { message: string; level: string }[] = [];
  const sent: { message: HiddenMessage; options: SendOptions }[] = [];
  const branch = createBranch();
  /** The system prompt that the model has. OMP keeps it when a run ends. */
  let currentPrompt: readonly string[] = [];
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  const api: unknown = {
    logger,
    on(event: string, handler: EventHandler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    registerCommand(name: string, options: CommandOptions) {
      commands.set(name, options);
    },
    sendMessage(message: HiddenMessage, options: SendOptions) {
      sent.push({ message, options });
      branch.addMessage(message);
    },
  };
  const context: unknown = {
    hasUI: true,
    ui: {
      notify(message: string, level: string) {
        notices.push({ message, level });
      },
    },
    sessionManager: { getBranch: branch.getBranch },
    getSystemPrompt: () => currentPrompt,
  };
  const commandContext = context as Parameters<CommandOptions["handler"]>[1];
  const pi = api as ExtensionAPI;

  /** Sends an event to its handlers in order and returns their results. */
  const emit = async (event: string, payload: object = {}) => {
    const results: unknown[] = [];
    for (const handler of handlers.get(event) ?? []) {
      results.push(await handler({ type: event, ...payload }, context));
    }
    return results;
  };

  return {
    pi,
    logger,
    notices,
    /** Every message that the extension sent, with its options such as `deliverAs`. */
    sent,
    /** The session entries that the handlers see. A sent message is one of them at once. */
    branch,
    emit,
    /** Sends a prompt and returns the result. Its message becomes a session entry, as in OMP. */
    async prompt(systemPrompt = ["You are a coding agent."]) {
      const event = { reason: "prompt", prompt: "hi", systemPrompt };
      const [answer] = await emit("before_agent_start", event);
      const result = answer as
        | { systemPrompt?: string[]; message?: HiddenMessage }
        | undefined;
      if (result?.message) branch.addMessage(result.message);
      currentPrompt = result?.systemPrompt ?? systemPrompt;
      return result;
    },
    async run(command: string, args = "") {
      await commands.get(command)?.handler(args, commandContext);
    },
    complete(command: string, prefix: string) {
      return commands.get(command)?.getArgumentCompletions?.(prefix);
    },
  };
}
