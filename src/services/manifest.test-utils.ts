import { Effect, Schema } from "effect";

import { createTestRuntime } from "../folders.test-utils";
import { parseManifest } from "./soul-fs";

/** The path that the messages about a manifest name. */
export const FILE = "zen/soul.json";

/** A manifest as a test writes it. A field with `undefined` is not in the file. */
export type ManifestSource =
  | Schema.Json
  | Readonly<Record<string, Schema.Json | undefined>>;

const throughJson = (source: ManifestSource) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(source)
  );

/** Decodes `source` after a round trip through JSON, and records what goes to the log. */
export const decode = async (source: ManifestSource) => {
  const { logger, runtime } = createTestRuntime();

  const manifest = await runtime.runPromise(
    parseManifest(throughJson(source), FILE)
  );

  return { manifest, warnings: logger.warn.mock.calls };
};

/** The message of the error that stops the decoding of `source`. */
export const errorOf = async (source: ManifestSource) => {
  const { message } = await Effect.runPromise(
    Effect.flip(parseManifest(throughJson(source), FILE))
  );

  return message;
};

/** The log entry about an ignored value. */
export const ignored = (place: string, reason: string) => [
  `[manifest] Ignored ${place}: ${reason}`,
  { file: FILE },
];
