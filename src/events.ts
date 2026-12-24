import { Effect } from "effect";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { NO_SOULS_FOUND, notifyFailure, scanSouls, type KnownSouls } from "./commands";
import type { AppRuntime } from "./runtime";
import type { SoulSession } from "./session-soul";
import { notifyUI } from "./helpers/notify-ui";

/**
 * Register the handlers for the start, the change, the clearing and the compaction of a session.
 * A started or new session lists the souls for tab completion, and shows which soul it has.
 */
export function registerSessionHandlers(
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
  knownSouls: KnownSouls,
): void {
  const showSoul = (ctx: ExtensionContext) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const souls = yield* scanSouls(knownSouls);
        const soul = yield* session.current;

        if (soul) {
          notifyUI(ctx, `Soul auto-loaded: ${soul.manifest.displayName}`, "info");
        } else if (souls.length > 0) {
          const count = souls.length;
          notifyUI(ctx, `Souls available (${count}). Use /soul <name> to activate one.`, "info");
        } else {
          notifyUI(ctx, NO_SOULS_FOUND, "info");
        }
      }).pipe(notifyFailure(ctx, "Error in session_start")),
    );

  pi.on("session_start", (_event, ctx) => showSoul(ctx));

  pi.on("session_switch", async (event, ctx) => {
    if (event.reason === "fork") return;
    session.startConversation();
    if (event.reason === "new") await showSoul(ctx);
  });

  pi.on("session_clear", () => session.clear());

  pi.on("session_compact", (_event, ctx) =>
    runtime.runPromise(
      Effect.map(session.compact(ctx.sessionManager), (message) => {
        if (message) pi.sendMessage(message, { deliverAs: "steer" });
      }),
    ),
  );
}

/**
 * Register the `before_agent_start` event handler.
 * Adds the soul of the conversation as a block after the blocks of the system prompt, and the
 * message that goes with the prompt.
 */
export function registerBeforeAgentStartHandler(
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
): void {
  pi.on("before_agent_start", (event, ctx) => {
    if (event.reason === "revive") return undefined;

    return runtime.runPromise(
      session.startPrompt(ctx.sessionManager).pipe(
        Effect.map(({ head, message }) => {
          if (!head && !message) return undefined;
          return { systemPrompt: head ? [...event.systemPrompt, head] : undefined, message };
        }),
        notifyFailure(ctx, "Error injecting soul prompt"),
      ),
    );
  });
}

/**
 * Register the `turn_end` event handler.
 * Counts the turn, and sends a changed soul or a heartbeat before the next call of the run.
 */
export function registerTurnEndHandler(
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
): void {
  pi.on("turn_end", ({ message, toolResults }, ctx) => {
    const stopReason = message.role === "assistant" ? message.stopReason : undefined;
    const isAnswer = stopReason !== "error";
    // NOTE: a cut or failed answer has results for its tool calls too, but OMP has run none of them.
    const hasRunTools = stopReason === "toolUse" || stopReason === "stop";
    // NOTE: OMP does not say here that a run was stopped, but a tool that it cuts off has failed.
    const mayHaveStopped = toolResults.some(
      ({ toolName, isError }) => isError || toolName === "yield",
    );
    const runGoesOn = hasRunTools && toolResults.length > 0 && !mayHaveStopped;

    return runtime.runPromise(
      // NOTE: OMP does not wait for this handler, and a late message starts one more model call.
      Effect.map(session.endTurn({ isAnswer, runGoesOn }, ctx.sessionManager), (next) => {
        if (next) pi.sendMessage(next, { deliverAs: "aside" });
      }),
    );
  });
}
