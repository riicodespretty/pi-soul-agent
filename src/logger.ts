import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { Layer, Logger, References } from "effect";

import { hasText } from "./types";

const DEBUG_ENABLED =
  typeof process !== "undefined" && process.env?.PI_EXTENSIONS_DEBUG === "1";

/** The part of `pi.logger` that receives Effect logs. */
export type HostLogger = Pick<
  ExtensionAPI["logger"],
  "debug" | "error" | "info" | "warn"
>;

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

        switch (options.logLevel) {
          case "Fatal":
          case "Error": {
            logger.error(text, context);
            break;
          }

          case "Warn": {
            logger.warn(text, context);
            break;
          }

          case "Info": {
            logger.info(text, context);
            break;
          }

          case "All":
          case "Debug":
          case "None":
          case "Trace": {
            logger.debug(text, context);
            break;
          }

          default: {
            options.logLevel satisfies never;
          }
        }
      }),
    ]),
    Layer.succeed(References.MinimumLogLevel, DEBUG_ENABLED ? "Debug" : "Info")
  );
