import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@oh-my-pi/pi-coding-agent";
import { Effect, MutableRef } from "effect";
import type { Cause } from "effect";

import { heartbeatMessage } from "./heartbeat-notice";
import { describeCause, notifyUI, printableText } from "./helpers/notify-ui";
import { SoulSpecLoader } from "./loader";
import type { LoadedSoul } from "./loader";
import type { AppRuntime } from "./runtime";
import type { SoulSession } from "./session-soul";
import { lawLines } from "./system-prompt";
import type { HeartbeatMode, ParsedSoulCommand } from "./types";

const MAX_COMMON_INTERVAL = 1000;

const parseHeartbeatValue: (value: string) => ParsedSoulCommand = (value) => {
  if (value === "off" || value === "lite" || value === "full") {
    return { action: "heartbeat", mode: value };
  }

  const turns = /^\d+$/u.test(value) ? Number(value) : 0;

  if (turns < 1) {
    return {
      action: "error",
      message: "heartbeat must be off|lite|full or a positive whole number",
    };
  }

  return turns > MAX_COMMON_INTERVAL
    ? {
        action: "heartbeat",
        mode: turns,
        warning: `Heartbeat interval ${turns} is very large (> ${MAX_COMMON_INTERVAL} turns); reminders will be rare.`,
      }
    : { action: "heartbeat", mode: turns };
};

/** Reads the arguments of `/soul`. Without `--level`, a soul is activated at level 2. */
export const parseSoulCommandArgs: (args: string) => ParsedSoulCommand = (
  args
) => {
  const trimmed = args.trim();

  if (trimmed === "--help" || trimmed === "-h") {
    return { action: "help" };
  }

  if (trimmed === "--clear" || trimmed === "-c") {
    return { action: "deactivate" };
  }

  const heartbeatValue = /^--heartbeat\s+(?<value>\S+)$/iu.exec(trimmed)?.groups
    ?.value;

  if (heartbeatValue !== undefined) {
    return parseHeartbeatValue(heartbeatValue.toLowerCase());
  }

  const level =
    /--level\s*=\s*(?<level>\d+)/iu.exec(trimmed)?.groups?.level ??
    /--level\s+(?<level>\d+)/iu.exec(trimmed)?.groups?.level ??
    "2";

  return {
    action: "activate",
    soulName: trimmed.replace(/--level(?:\s*=|[^\S ]* )\s*\d+/iu, "").trim(),
    level: Math.max(1, Math.min(3, Number(level))),
  };
};

const heartbeatLevelNotice = (mode: HeartbeatMode, level: number) =>
  mode === "off" || level >= 3
    ? undefined
    : "Heartbeat needs level 3 to send reminders; will activate when this soul is loaded at level 3.";

/** The notice when no search folder has a soul. */
export const NO_SOULS_FOUND =
  "No souls found. Create a souls/ directory with soul.json files.";

const NO_ACTIVE_SOUL = "No active soul. Use /soul <name> to activate one.";

/** Turns a failure into an error notice that starts with `headline`. */
export const notifyFailure = (ctx: ExtensionContext, headline: string) =>
  Effect.catchCause((cause: Cause.Cause<unknown>) =>
    Effect.sync(() => {
      notifyUI(ctx, `${headline}: ${describeCause(cause)}`, "error");
    })
  );

const soulLineParts = ({ key, manifest }: LoadedSoul) => {
  const summary = manifest.disclosure?.summary ?? manifest.description ?? "";

  const namePart =
    manifest.displayName === key ? key : `${key} — ${manifest.displayName}`;

  return { namePart, summary };
};

/** The souls that tab completion offers. OMP reads completions synchronously, so a scan comes first. */
export type KnownSouls = MutableRef.MutableRef<readonly LoadedSoul[]>;

/** Reads the souls from disk into `knownSouls`, and returns them. */
export const scanSouls = (knownSouls: KnownSouls) =>
  SoulSpecLoader.use((loader) => loader.list()).pipe(
    Effect.map((souls) => MutableRef.setAndGet(knownSouls, souls))
  );

/**
 * Register the `/soul-list` command.
 * Lists all available SoulSpec personas by key (level 1 metadata).
 */
export const registerSoulListCommand = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  knownSouls: KnownSouls
) => {
  pi.registerCommand("soul-list", {
    description: "List all available SoulSpec personas",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      const souls = await runtime.runPromise(scanSouls(knownSouls));

      if (souls.length === 0) {
        notifyUI(ctx, NO_SOULS_FOUND, "error");

        return;
      }

      const lines = souls.map((s) => {
        const { namePart, summary } = soulLineParts(s);

        return summary ? `${namePart}\n  ${summary}` : namePart;
      });

      notifyUI(ctx, lines.join("\n"), "info");
    },
  });
};

/**
 * Register the `/soul` command.
 * Activate, deactivate, or get info about a soul.
 */
export const registerSoulCommand = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
  knownSouls: KnownSouls
) => {
  pi.registerCommand("soul", {
    description:
      "Activate a soul (/soul <name> [--level N]) or deactivate (/soul --clear, -c). Use /soul --help for details.",
    getArgumentCompletions: (prefix: string) => {
      if (prefix.startsWith("-")) {
        const flagCompletions = [];

        if ("--clear".startsWith(prefix) || "-c".startsWith(prefix)) {
          flagCompletions.push({
            value: "--clear",
            label: "--clear, -c",
            description: "Deactivate current soul",
          });
        }

        if ("--help".startsWith(prefix) || "-h".startsWith(prefix)) {
          flagCompletions.push({
            value: "--help",
            label: "--help, -h",
            description: "Show soul command help",
          });
        }

        if (
          "--heartbeat ".startsWith(prefix) ||
          "--heartbeat ".toLowerCase().startsWith(prefix.toLowerCase())
        ) {
          flagCompletions.push(
            {
              value: "--heartbeat lite",
              label: "lite",
              description: "Every 6 turns",
            },
            {
              value: "--heartbeat full",
              label: "full",
              description: "Ramp then plateau: 6, 18, 36, 108, then every 108",
            },
            {
              value: "--heartbeat off",
              label: "off",
              description: "Disable heartbeat reminders",
            }
          );
        }

        return flagCompletions;
      }

      return MutableRef.get(knownSouls)
        .filter((s) => s.key.startsWith(prefix))
        .map((s) => ({
          value: s.key,
          label: printableText(s.manifest.displayName),
          description: printableText(soulLineParts(s).summary),
        }));
    },
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const souls = await runtime.runPromise(scanSouls(knownSouls));

      const parsed = parseSoulCommandArgs(args);

      if (parsed.action === "help") {
        const helpMsg = [
          "Usage: /soul <name> [--level N]",
          "       /soul --clear (or -c)",
          "       /soul --heartbeat off|lite|full|<N>",
          "",
          "Load and activate a SoulSpec persona.",
          "  --level N    Progressive disclosure level (1-3, default 2)",
          "",
          "Heartbeat mode:",
          "  --heartbeat off    Disable heartbeat reminders",
          "  --heartbeat lite   Every 6 turns (default)",
          "  --heartbeat full   Mala ramp: fires 6, 18, 36, 108, then every 108",
          "  --heartbeat <N>    Custom: every N turns (positive whole number)",
          "  The turns count from the activation, and again from each compaction.",
          "",
          "Tab-completion shows available souls with descriptions.",
          "",
          "Examples:",
          "  /soul developer",
          "  /soul developer --level 3  (full disclosure)",
          "  /soul --clear, -c          (deactivate current soul)",
          "  /soul --heartbeat lite     (reduce heartbeat frequency)",
          "  /soul --heartbeat full     (mala ramp-then-plateau)",
          "  /soul --heartbeat 10       (custom: every 10 turns)",
        ].join("\n");

        notifyUI(ctx, helpMsg, "info");

        return;
      }

      if (parsed.action === "error") {
        notifyUI(ctx, parsed.message, "error");

        return;
      }

      if (parsed.action === "heartbeat") {
        const { mode, warning } = parsed;

        await runtime.runPromise(
          Effect.gen(function* setMode() {
            const { level } = yield* session.setHeartbeatMode(mode);

            if (warning !== undefined) {
              notifyUI(ctx, warning, "warning");
            }

            const levelNotice = heartbeatLevelNotice(mode, level);

            if (levelNotice !== undefined) {
              notifyUI(ctx, levelNotice, "warning");
            }

            const effectNote =
              levelNotice === undefined
                ? " Takes effect on the next turn."
                : "";

            notifyUI(
              ctx,
              mode === "off"
                ? "Heartbeat reminders disabled."
                : `Heartbeat mode set to ${mode}.${effectNote}`,
              "info"
            );
          }).pipe(notifyFailure(ctx, "Error updating heartbeat mode"))
        );

        return;
      }

      if (parsed.action === "deactivate") {
        await runtime.runPromise(
          Effect.gen(function* deactivateSoul() {
            yield* session.deactivate;
            notifyUI(
              ctx,
              "Soul deactivated. No soul will auto-load in future sessions.",
              "info"
            );
          }).pipe(notifyFailure(ctx, "Error deactivating soul"))
        );

        return;
      }

      if (!parsed.soulName) {
        if (souls.length === 0) {
          notifyUI(ctx, NO_SOULS_FOUND, "error");

          return;
        }

        let msg = "Usage: /soul <soul-name>\n\nAvailable souls:\n";

        for (const s of souls) {
          const { namePart, summary } = soulLineParts(s);
          msg += `\n  \u2022 **${namePart}**`;

          if (summary) {
            msg += `\n    ${summary}`;
          }
        }

        msg += "\n\nUse /soul --clear (or -c) to deactivate the active soul.";
        notifyUI(ctx, msg, "error");

        return;
      }

      await runtime.runPromise(
        Effect.gen(function* activateSoul() {
          const { level, manifest } = yield* session.activate(
            parsed.soulName,
            parsed.level
          );

          const { displayName, deprecated, supersededBy } = manifest;

          notifyUI(
            ctx,
            `Now using soul: ${displayName} (level ${level}). This soul will auto-load in future sessions.`,
            "info"
          );

          if (deprecated) {
            const successor =
              supersededBy === undefined || supersededBy === ""
                ? ""
                : ` Use ${supersededBy} instead.`;

            notifyUI(ctx, `This soul is deprecated.${successor}`, "warning");
          }
        }).pipe(notifyFailure(ctx, "Error activating soul"))
      );
    },
  });
};

/**
 * Register the `/soul-info` command.
 * Shows active soul details with the avatar and the safety laws, and optionally the full system prompt.
 */
export const registerSoulInfoCommand = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
  knownSouls: KnownSouls
) => {
  pi.registerCommand("soul-info", {
    description:
      "Show active soul info: name, summary, path, level. Add --full (or -f) for the full system prompt.",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      await runtime.runPromise(scanSouls(knownSouls));

      const showFull = args.trim() === "--full" || args.trim() === "-f";

      await runtime.runPromise(
        Effect.gen(function* showSoulInfo() {
          const soul = yield* session.current;

          if (!soul) {
            notifyUI(ctx, NO_ACTIVE_SOUL, "info");

            return;
          }

          const { namePart, summary } = soulLineParts(soul);
          const { avatar, avatarAlt } = soul.manifest.files;
          const laws = lawLines(soul.manifest);

          let msg = `Active soul: ${namePart}`;

          if (summary) {
            msg += `\n  ${summary}`;
          }

          msg += `\nPath: ${soul.path}`;
          msg += `\nLevel: ${soul.level}`;

          if (avatar !== undefined && avatar !== "") {
            msg += `\nAvatar: ${avatar} (${avatarAlt})`;
          }

          if (laws.length > 0) {
            msg += `\nSafety laws:\n${laws.join("\n")}`;
          }

          if (showFull) {
            msg += `\n\n${soul.prompt}`;
          }

          notifyUI(ctx, msg, "info");
        }).pipe(notifyFailure(ctx, "Error getting soul info"))
      );
    },
  });
};

/**
 * Register the `/soul-heartbeat` command.
 * Injects the active soul's heartbeat grounding on demand, reusing the
 * scheduler's hidden reminder payload. Ignores heartbeat mode; gated only by an
 * active, Level-3 soul with heartbeat content.
 */
export const registerSoulHeartbeatCommand = (
  pi: ExtensionAPI,
  runtime: AppRuntime,
  session: SoulSession,
  knownSouls: KnownSouls
) => {
  pi.registerCommand("soul-heartbeat", {
    description:
      "Ground the active soul now: inject its heartbeat content on demand (independent of heartbeat mode).",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      await runtime.runPromise(scanSouls(knownSouls));

      await runtime.runPromise(
        Effect.gen(function* sendHeartbeat() {
          const soul = yield* session.current;

          if (!soul) {
            notifyUI(ctx, NO_ACTIVE_SOUL, "info");

            return;
          }

          const { level, manifest } = soul;

          if (level < 3) {
            notifyUI(
              ctx,
              `Heartbeat content loads at Level 3; the active soul is at Level ${level}. Re-activate with /soul <name> --level 3 to enable it.`,
              "info"
            );

            return;
          }

          const { heartbeatContent } = manifest;

          if (heartbeatContent === undefined || heartbeatContent === "") {
            notifyUI(ctx, "This soul has no heartbeat content.", "info");

            return;
          }

          pi.sendMessage(heartbeatMessage(heartbeatContent));
          notifyUI(
            ctx,
            "Heartbeat sent. The active soul has been re-grounded.",
            "info"
          );
        }).pipe(notifyFailure(ctx, "Error running manual heartbeat"))
      );
    },
  });
};
