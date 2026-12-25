import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { Effect, Schema as S } from "effect";

import { NO_SOULS_FOUND, notifyFailure, scanSouls } from "./commands";
import type { KnownSouls } from "./commands";
import { notifyUI } from "./helpers/notify-ui";
import type { AppRuntime } from "./runtime";
import type { SoulSession } from "./session-soul";
import { hasText } from "./types";

/**
 * Register the handlers for the start, the change, the clearing and the compaction of a session.
 * A started or new session lists the souls for tab completion, and shows which soul it has. A
 * resumed session only reads its soul, because it can go on with an old prompt.
 */
export const registerSessionHandlers = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
  knownSouls: KnownSouls
) => {
  const showSoul = (ctx: ExtensionContext) =>
    Effect.gen(function* scanAndNotify() {
      const souls = yield* scanSouls(knownSouls);
      const soul = yield* session.current;

      if (soul) {
        notifyUI(ctx, `Soul auto-loaded: ${soul.manifest.displayName}`, "info");
      } else if (souls.length > 0) {
        const count = souls.length;
        notifyUI(
          ctx,
          `Souls available (${count}). Use /soul <name> to activate one.`,
          "info"
        );
      } else {
        notifyUI(ctx, NO_SOULS_FOUND, "info");
      }
    }).pipe(notifyFailure(ctx, "Error in session_start"));

  pi.on("session_start", async (_event, ctx) => {
    await runtime.runPromise(showSoul(ctx));
  });

  pi.on("session_switch", async (event, ctx) => {
    if (event.reason === "fork") {
      return;
    }

    session.startConversation();
    await runtime.runPromise(Effect.ignore(session.current));

    if (event.reason === "new") {
      runtime.runFork(showSoul(ctx));
    }
  });

  pi.on("session_clear", () => {
    session.clear();
  });

  pi.on("session_compact", async (_event, ctx) => {
    await runtime.runPromise(
      Effect.gen(function* sendLostSoul() {
        const message = yield* session.compact(ctx.sessionManager);

        if (message) {
          pi.sendMessage(message, { deliverAs: "steer" });
        }
      })
    );
  });
};

/**
 * Register the `before_agent_start` event handler.
 * Adds the soul of the conversation as a block after the blocks of the system prompt, and the
 * message that goes with the prompt.
 */
export const registerBeforeAgentStartHandler = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession
) => {
  pi.on("before_agent_start", async (event, ctx) =>
    event.reason === "revive"
      ? undefined
      : await runtime.runPromise(
          session.startPrompt(ctx.sessionManager).pipe(
            Effect.map(({ head, message }) => {
              const systemPrompt = hasText(head)
                ? [...event.systemPrompt, head]
                : undefined;

              return systemPrompt || message
                ? { systemPrompt, message }
                : undefined;
            }),
            notifyFailure(ctx, "Error injecting soul prompt")
          )
        )
  );
};

const isInBackground = S.is(
  S.Struct({ async: S.Struct({ state: S.Literal("running") }) })
);

const isFailedCall = S.is(S.Struct({ stopReason: S.Literal("error") }));

/**
 * Register the `turn_end` event handler.
 * Counts the turn, and sends a changed soul or a heartbeat before the next call of the run.
 */
export const registerTurnEndHandler = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession
) => {
  pi.on("turn_end", async ({ message, toolResults }, ctx) => {
    const isAnswer = !isFailedCall(message);

    const runGoesOn =
      isAnswer &&
      toolResults.length > 0 &&
      toolResults.every(
        ({ toolName, isError, details }) =>
          !isError && !isInBackground(details) && toolName !== "yield"
      );

    const turn = { isAnswer, runGoesOn, systemPrompt: ctx.getSystemPrompt() };

    await runtime.runPromise(
      Effect.gen(function* sendNext() {
        const next = yield* session.endTurn(turn, ctx.sessionManager);

        if (next) {
          pi.sendMessage(next, { deliverAs: "aside" });
        }
      })
    );
  });
};
