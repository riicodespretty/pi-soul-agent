import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { Layer, Logger, References } from "effect";
import type { LogLevel } from "effect";

import { hasText } from "./types";

/** The part of `pi.logger` that receives Effect logs. */
export type HostLogger = Pick<
  ExtensionAPI["logger"],
  "debug" | "error" | "info" | "warn"
>;

const HOST_METHODS = new Map<LogLevel.LogLevel, keyof HostLogger>([
  ["Fatal", "error"],
  ["Error", "error"],
  ["Warn", "warn"],
  ["Info", "info"],
]);

/** Sends Effect logs to the host's log file instead of the console. */
export const loggerLayer = (logger: HostLogger) =>
  Layer.merge(
    Logger.layer([
      Logger.make((options) => {
        const { message, annotations, cause } =
          Logger.formatStructured.log(options);

        const text = String(message);

        const context = hasText(cause)
          ? { ...annotations, cause }
          : annotations;

        logger[HOST_METHODS.get(options.logLevel) ?? "debug"](text, context);
      }),
    ]),
    Layer.succeed(
      References.MinimumLogLevel,
      process.env.PI_EXTENSIONS_DEBUG === "1" ? "Debug" : "Info"
    )
  );
