import { Option } from "effect";

import type { SoulManifest } from "./types";

const onOneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** One line for each fact that has a value. */
const factLines = (
  facts: Record<string, boolean | string | readonly string[] | undefined>
) =>
  Object.entries(facts).flatMap(([label, fact = ""]) => {
    const value =
      typeof fact === "boolean"
        ? fact
          ? "yes"
          : "no"
        : [fact].flat().join(", ");
    const text = onOneLine(value);
    return text ? [`${label}: ${text}`] : [];
  });

/** One line for each safety law, by priority. */
export const lawLines = ({ safety }: SoulManifest) =>
  (safety?.laws ?? []).map(
    ({ priority, rule, enforcement, scope }) =>
      `- Priority ${priority} (${enforcement}, scope: ${scope}): ${onOneLine(rule)}`
  );

function environmentLines(manifest: SoulManifest): string[] {
  const { environment, interactionMode, sensors, actuators } = manifest;
  const hardware = manifest.hardwareConstraints ?? {};
  const physical = manifest.safety?.physical ?? {};

  const parts = {
    display: hardware.hasDisplay,
    speaker: hardware.hasSpeaker,
    microphone: hardware.hasMicrophone,
    camera: hardware.hasCamera,
  };
  const partsWith = (presence: boolean) =>
    Object.entries(parts).flatMap(([part, stated]) =>
      stated === presence ? [part] : []
    );
  const details = (devices: object) =>
    Object.keys(devices).length > 0 ? JSON.stringify(devices) : undefined;

  const sentence =
    environment === "any" ? [] : [`You are an **${environment}** agent.`];
  return sentence.concat(
    factLines({
      "Primary interaction mode": interactionMode.some(
        (mode) => mode !== "text"
      )
        ? interactionMode
        : undefined,
      Hardware: partsWith(true),
      Safety:
        physical.contactPolicy && `${physical.contactPolicy} contact policy`,
      "Missing hardware": partsWith(false),
      Mobility: hardware.mobility,
      Manipulator: hardware.manipulator,
      Sensors: hardware.sensors,
      Actuators: hardware.actuators,
      Compute: hardware.compute,
      "Battery-powered": hardware.battery,
      "Sensor details": details(sensors),
      "Actuator details": details(actuators),
      "Emergency protocol": physical.emergencyProtocol,
      "Operating zone": physical.operatingZone,
      "Maximum speed": physical.maxSpeed,
      "Emergency stop": physical.emergencyStop,
      "Collision avoidance": physical.collisionAvoidance,
      "Soft exterior": physical.softExterior,
    })
  );
}

export function buildSystemPrompt(
  manifest: SoulManifest,
  level: number = 2
): string {
  const parts: string[] = [];

  const push = (
    prefix: string,
    content: string | null | undefined,
    minLevel: number = 1,
    guard: boolean = true
  ) =>
    Option.fromNullishOr(content).pipe(
      Option.filter(() => level >= minLevel && guard),
      Option.map((c) => parts.push(`${prefix}${c}`))
    );

  // ── Level 1: Basic info ─────────────────────────────────────────────────────
  if (level < 2) {
    push("# ", manifest.displayName, 1);
    push("\n", manifest.disclosure?.summary ?? manifest.description, 1);
  }

  // ── Level 2: Core persona ─────────────────────────────────────────────────────
  push("\n\n── Personality\n\n", manifest.soulContent, 2);
  push("\n\n── Identity\n\n", manifest.identityContent, 2);
  push("\n\n── Rules\n\n", manifest.rulesContent, 2);

  // ── Level 3: Extended behavior ────────────────────────────────────────────────
  push("\n\n── Style Guidelines\n\n", manifest.styleContent, 3);
  push("\n\n── Agent Behavior\n\n", manifest.agentsContent, 3);
  push("\n\n── User Message Template\n\n", manifest.userTemplateContent, 3);

  // ── Calibration examples ──────────────────────────────────────────────────────
  push(
    "\n\n── Calibration Examples",
    "",
    3,
    Boolean(manifest.examplesGoodContent ?? manifest.examplesBadContent)
  );
  push("\n\n── Good Outputs\n\n", manifest.examplesGoodContent, 3);
  push("\n\n── Outputs to Avoid\n\n", manifest.examplesBadContent, 3);

  // ── Environment: embodied agent constraints ───────────────────────────────────
  if (manifest.environment !== "virtual") {
    const environment = environmentLines(manifest);
    if (environment.length > 0)
      parts.push(`\n\n── Environment\n${environment.join("\n")}`);

    const laws = lawLines(manifest);
    if (laws.length > 0) parts.push(`\n\n── Safety Laws\n\n${laws.join("\n")}`);
  }

  return parts.join("");
}
