import { MutableRef } from "effect";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { makeRuntime } from "../../src/runtime";
import {
  registerSoulListCommand,
  registerSoulCommand,
  registerSoulInfoCommand,
  registerSoulHeartbeatCommand,
  type KnownSouls,
} from "../../src/commands";
import {
  registerSessionStartHandler,
  registerBeforeAgentStartHandler,
  registerHeartbeatReminderHandler,
} from "../../src/events";

/**
 * Pi Soul Agent Extension Entry Point
 *
 * @param pi - The OMP extension API
 */
export default function piSoulAgent(pi: ExtensionAPI) {
  const runtime = makeRuntime(pi.logger);
  const knownSouls: KnownSouls = MutableRef.make([]);

  // Register commands
  registerSoulListCommand(pi, runtime, knownSouls);
  registerSoulCommand(pi, runtime, knownSouls);
  registerSoulInfoCommand(pi, runtime, knownSouls);
  registerSoulHeartbeatCommand(pi, runtime, knownSouls);

  // Register event handlers
  registerSessionStartHandler(pi, runtime, knownSouls);
  registerBeforeAgentStartHandler(pi, runtime);
  registerHeartbeatReminderHandler(pi, runtime);
}
