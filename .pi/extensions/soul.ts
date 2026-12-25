import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { MutableRef } from "effect";

import {
  registerSoulListCommand,
  registerSoulCommand,
  registerSoulInfoCommand,
  registerSoulHeartbeatCommand,
  type KnownSouls,
} from "../../src/commands";
import {
  registerBeforeAgentStartHandler,
  registerSessionHandlers,
  registerTurnEndHandler,
} from "../../src/events";
import { makeRuntime } from "../../src/runtime";
import { makeSoulSession } from "../../src/session-soul";

/**
 * Pi Soul Agent Extension Entry Point
 *
 * @param pi - The OMP extension API
 */
export default function piSoulAgent(pi: ExtensionAPI) {
  const runtime = makeRuntime(pi.logger);
  const session = makeSoulSession();
  const knownSouls: KnownSouls = MutableRef.make([]);

  // Register commands
  registerSoulListCommand(pi, runtime, knownSouls);
  registerSoulCommand(pi, runtime, session, knownSouls);
  registerSoulInfoCommand(pi, runtime, session, knownSouls);
  registerSoulHeartbeatCommand(pi, runtime, session, knownSouls);

  // Register event handlers
  registerSessionHandlers(pi, runtime, session, knownSouls);
  registerBeforeAgentStartHandler(pi, runtime, session);
  registerTurnEndHandler(pi, runtime, session);
}
