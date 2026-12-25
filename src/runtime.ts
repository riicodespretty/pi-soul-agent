import { layer as NodeFileSystemLayer } from "@effect/platform-node/NodeFileSystem";
import { layer as NodePathLayer } from "@effect/platform-node/NodePath";
import { Layer, ManagedRuntime } from "effect";

import { SoulSpecLoader } from "./loader";
import { loggerLayer } from "./logger";
import type { HostLogger } from "./logger";
import { ActiveSoulPersistence } from "./persistence";

/** Builds the services of one extension instance. Effect logs go to `logger`, the host's log file. */
export const makeRuntime = (logger: HostLogger) =>
  ManagedRuntime.make(
    Layer.mergeAll(SoulSpecLoader.layer, ActiveSoulPersistence.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(NodeFileSystemLayer, NodePathLayer, loggerLayer(logger))
      )
    )
  );

/** The runtime that `makeRuntime` builds. */
export type AppRuntime = ReturnType<typeof makeRuntime>;
