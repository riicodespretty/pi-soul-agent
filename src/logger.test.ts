import { Cause, Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import { createFakeHost } from "./fake-host.test-utils";
import { loggerLayer } from "./logger";

const logToHost = (effect: Effect.Effect<void>) => {
  const { logger } = createFakeHost();

  Effect.runSync(effect.pipe(Effect.provide(loggerLayer(logger))));

  return {
    debug: logger.debug.mock.calls,
    error: logger.error.mock.calls,
    info: logger.info.mock.calls,
    warn: logger.warn.mock.calls,
  };
};

const logEachLevel = Effect.gen(function* logEachLevel() {
  yield* Effect.logFatal("fatal");
  yield* Effect.logError("error");
  yield* Effect.logWarning("warn");
  yield* Effect.logInfo("info");
  yield* Effect.logDebug("debug");
});

const withoutDebug = {
  debug: [],
  error: [
    ["fatal", {}],
    ["error", {}],
  ],
  info: [["info", {}]],
  warn: [["warn", {}]],
};

describe(loggerLayer, () => {
  it.each([undefined, "0"])(
    "sends each level to its method, without debug logs when PI_EXTENSIONS_DEBUG is %s",
    (value) => {
      vi.stubEnv("PI_EXTENSIONS_DEBUG", value);

      expect(logToHost(logEachLevel)).toStrictEqual(withoutDebug);
    }
  );

  it("sends debug logs too when PI_EXTENSIONS_DEBUG is 1", () => {
    vi.stubEnv("PI_EXTENSIONS_DEBUG", "1");

    expect(logToHost(logEachLevel)).toStrictEqual({
      ...withoutDebug,
      debug: [["debug", {}]],
    });
  });

  it("adds the cause of a failure to the annotations", () => {
    const { error } = logToHost(
      Effect.logError("failed", Cause.fail("no disk")).pipe(
        Effect.annotateLogs({ file: "soul.json" })
      )
    );

    const cause: unknown = expect.stringContaining("no disk");

    expect(error).toStrictEqual([["failed", { cause, file: "soul.json" }]]);
  });
});
