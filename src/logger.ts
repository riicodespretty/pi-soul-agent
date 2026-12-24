import { Effect, Layer, Logger, References } from "effect";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const DEBUG_ENABLED = typeof process !== "undefined" && process.env?.PI_EXTENSIONS_DEBUG === "1";

/** The part of `pi.logger` that receives Effect logs. */
export type HostLogger = Pick<ExtensionAPI["logger"], "debug" | "error" | "info" | "warn">;

/** Sends Effect logs to the host's log file instead of the console. */
export const loggerLayer = (logger: HostLogger) =>
  Layer.merge(
    Logger.layer([
      Logger.make((options) => {
        const { message, annotations, cause } = Logger.formatStructured.log(options);
        const text = String(message);
        const context = cause ? { ...annotations, cause } : annotations;

        switch (options.logLevel) {
          case "Fatal":
          case "Error":
            return logger.error(text, context);
          case "Warn":
            return logger.warn(text, context);
          case "Info":
            return logger.info(text, context);
          default:
            return logger.debug(text, context);
        }
      }),
    ]),
    Layer.succeed(References.MinimumLogLevel, DEBUG_ENABLED ? "Debug" : "Info"),
  );

const log = (logFn: typeof Effect.logDebug, module: string, message: string, ...args: unknown[]) =>
  args.length > 0
    ? logFn(`[${module}] ${message}`).pipe(Effect.annotateLogs({ args: JSON.stringify(args) }))
    : logFn(`[${module}] ${message}`);

/**
 * Shorthand: log a debug message from a named module.
 * Use as: `yield* logDebug("loader", "Loading soul", soulPath)`
 */
export const logDebug = (module: string, message: string, ...args: unknown[]) =>
  log(Effect.logDebug, module, message, ...args);

/**
 * Shorthand: log an info message from a named module.
 */
export const logInfo = (module: string, message: string, ...args: unknown[]) =>
  log(Effect.logInfo, module, message, ...args);

/**
 * Shorthand: log a warning message from a named module.
 */
export const logWarning = (module: string, message: string, ...args: unknown[]) =>
  log(Effect.logWarning, module, message, ...args);

/**
 * Shorthand: log an error message from a named module.
 */
export const logError = (module: string, message: string, ...args: unknown[]) =>
  log(Effect.logError, module, message, ...args);
