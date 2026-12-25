import fs from "node:fs";

import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { Layer, Schema } from "effect";

import piSoulAgent from "../.pi/extensions/soul";
import { createFakeHost } from "./fake-host.test-utils";
import { stubFolders } from "./folders.test-utils";
import { ActiveSoulPersistence } from "./persistence";

/** The file with the saved soul. */
export const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** The extension in a fake host, over new folders that hold only `files`. */
export const startSession = (files: Record<string, string> = {}) => {
  const at = stubFolders(files);
  const host = createFakeHost();
  piSoulAgent(host.pi);

  return {
    at,
    host,
    savedSoul: () => readJson(fs.readFileSync(at(ACTIVE_SOUL), "utf-8")),
  };
};

/** The persistence service over the real file system. */
export const persistenceLayer = ActiveSoulPersistence.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeFileSystemLayer, NodePathLayer))
);

/** The files of the soul bare, whose manifest has no description. */
export const bareSoul = {
  "~/.pi/agent/souls/bare/soul.json": '{ "displayName": "Bare" }',
  "~/.pi/agent/souls/bare/SOUL.md": "Be bare.",
};

/** The files of the soul coder, whose folder has another name, and of the soul zen, which has an owner. */
export const twoSouls = {
  "~/.pi/agent/souls/coder-v2/soul.json":
    '{ "name": "coder", "displayName": "Coder", "description": "Writes code" }',
  "~/.pi/agent/souls/coder-v2/SOUL.md": "Write code.",
  "~/.pi/agent/souls/riico/zen/soul.json":
    '{ "name": "zen", "displayName": "riico/zen", "disclosure": { "summary": "Breathes" } }',
  "~/.pi/agent/souls/riico/zen/SOUL.md": "Breathe.",
};
