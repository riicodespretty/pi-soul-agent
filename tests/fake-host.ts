import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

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
