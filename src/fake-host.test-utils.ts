import { once } from "node:events";

import type {
  CompactionEntry,
  ExtensionAPI,
  ExtensionHandler,
  SessionEntry,
} from "@oh-my-pi/pi-coding-agent";
import { vi } from "vitest";

import type { HiddenMessage } from "./heartbeat-notice";
import { inOrder } from "./in-order.test-utils";
import type { HostLogger } from "./logger";

type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];

type CommandContext = Parameters<CommandOptions["handler"]>[1];

type SendOptions = Parameters<ExtensionAPI["sendMessage"]>[1];

type NewEntry<Entry = SessionEntry> = Entry extends SessionEntry
  ? Omit<Entry, "id" | "parentId" | "timestamp">
  : never;

interface ToolResult {
  toolName: string;
  isError: boolean;
  details?: { async: { state: string } };
}

interface EventFields {
  reason?: string;
  prompt?: string;
  systemPrompt?: string[];
  turnIndex?: number;
  message?: { role: string; stopReason: string };
  toolResults?: ToolResult[];
}

interface PromptResult {
  systemPrompt?: string[];
  message?: HiddenMessage;
}

type EventHandler = (
  event: never,
  ctx: CommandContext
) => ReturnType<ExtensionHandler<object, object>>;

interface Notice {
  message: string;
  level: string;
}

/**
 * The entries of one fake OMP session, the oldest first. `add` returns the id of the new entry.
 * `addMessage` adds a message that the model reads. `addCompaction` adds a compaction that keeps
 * no entry, unless its fields name one.
 */
export const createBranch = () => {
  const entries: SessionEntry[] = [];
  let count = 0;

  const add = (entry: NewEntry) => {
    count += 1;
    const id = `entry-${count}`;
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
    add,
    entries,
    addCompaction: (fields: Partial<CompactionEntry> = {}) =>
      add({
        type: "compaction",
        summary: "",
        tokensBefore: 0,
        firstKeptEntryId: "",
        ...fields,
      }),
    addMessage: (message: HiddenMessage) =>
      add({ type: "custom_message", ...message }),
    getBranch: () => [...entries],
  };
};

/**
 * One fake OMP session. It records what the user sees in `notices`, and what the model receives
 * in `sent`. `branch` has the session entries that the handlers see. `prompt` returns the result
 * without its undefined fields, because OMP reads them like missing ones. `context` is what each
 * handler receives, and `hasUI: false` makes it the context of a host that cannot show notices.
 */
export const createFakeHost = ({ hasUI = true } = {}) => {
  const handlers = new Map<string, EventHandler[]>();
  const commands = new Map<string, CommandOptions>();
  const notices: Notice[] = [];
  const sent: { message: HiddenMessage; options?: SendOptions }[] = [];
  const branch = createBranch();
  const screen = new EventTarget();
  let currentPrompt: readonly string[] = [];

  const logger = {
    debug: vi.fn<HostLogger["debug"]>(),
    error: vi.fn<HostLogger["error"]>(),
    info: vi.fn<HostLogger["info"]>(),
    warn: vi.fn<HostLogger["warn"]>(),
  };

  const apiLogger: HostLogger = logger;

  const on: ExtensionAPI["on"] = (event: string, handler: EventHandler) => {
    handlers.set(event, [...(handlers.get(event) ?? []), handler]);
  };

  // SAFETY: the extension sends every message as the object form of OMP's `sendMessage`, with the fields of HiddenMessage.
  const sendMessage = ((message: HiddenMessage, options: SendOptions) => {
    sent.push(options ? { message, options } : { message });
    branch.addMessage(message);
  }) as ExtensionAPI["sendMessage"];

  // SAFETY: the extension uses only `logger`, `on`, `registerCommand` and `sendMessage` of OMP's ExtensionAPI.
  const pi = {
    on,
    sendMessage,
    logger: apiLogger,
    registerCommand: (name: string, options: CommandOptions) => {
      commands.set(name, options);
    },
  } as ExtensionAPI;

  // SAFETY: the extension uses only `hasUI`, `ui.notify`, `sessionManager.getBranch` and `getSystemPrompt` of OMP's context.
  const context = {
    hasUI,
    getSystemPrompt: () => currentPrompt,
    sessionManager: { getBranch: branch.getBranch },
    ui: {
      notify: (message: string, level: string) => {
        notices.push({ level, message });
        screen.dispatchEvent(new Event("notice"));
      },
    },
  } as CommandContext;

  const emit = async (event: string, fields: EventFields = {}) =>
    await inOrder(handlers.get(event) ?? [], async (handler) => {
      // SAFETY: each test gives the event the fields that the handlers of the extension read from OMP's event.
      const payload = { type: event, ...fields } as never;
      const result = await handler(payload, context);

      // SAFETY: only `before_agent_start` returns a value to OMP, and it has at most `systemPrompt` and `message`.
      return result as PromptResult | undefined;
    });

  return {
    branch,
    context,
    emit,
    logger,
    notices,
    pi,
    sent,
    complete: (command: string, prefix: string) =>
      commands.get(command)?.getArgumentCompletions?.(prefix),
    descriptions: () =>
      Object.fromEntries(
        [...commands].map(([name, { description }]) => [name, description])
      ),
    nextNotice: async () => {
      await once(screen, "notice");
    },
    prompt: async (systemPrompt = ["You are a coding agent."]) => {
      const [result] = await emit("before_agent_start", {
        prompt: "hi",
        reason: "prompt",
        systemPrompt,
      });

      if (result?.message) {
        branch.addMessage(result.message);
      }

      currentPrompt = result?.systemPrompt ?? systemPrompt;

      return (
        result && {
          ...(result.systemPrompt && { systemPrompt: result.systemPrompt }),
          ...(result.message && { message: result.message }),
        }
      );
    },
    run: async (command: string, args = "") => {
      await commands.get(command)?.handler(args, context);
    },
  };
};
