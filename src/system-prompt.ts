import { Option, Predicate } from "effect";

import type { SoulManifest } from "./types";

const onOneLine = (text: string) => text.replaceAll(/\s+/gu, " ").trim();

type Fact = boolean | string | readonly string[];

const factValue = (fact: Fact) => {
  if (Predicate.isBoolean(fact)) {
    return fact ? "yes" : "no";
  }

  return [fact].flat().join(", ");
};

const factLines = (facts: Record<string, Fact | undefined>) =>
  Object.entries(facts).flatMap(([label, fact = ""]) => {
    const text = onOneLine(factValue(fact));

    return text ? [`${label}: ${text}`] : [];
  });

/** One line for each safety law, by priority. */
export const lawLines = ({ safety }: SoulManifest) =>
  (safety?.laws ?? []).map(
    ({ priority, rule, enforcement, scope }) =>
      `- Priority ${priority} (${enforcement}, scope: ${scope}): ${onOneLine(rule)}`
  );

const deviceDetails = (devices: SoulManifest["sensors" | "actuators"]) =>
  Object.keys(devices).length > 0 ? JSON.stringify(devices) : undefined;

const environmentLines = (manifest: SoulManifest) => {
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

  const sentence =
    environment === "any" ? [] : [`You are an **${environment}** agent.`];

  return [
    ...sentence,
    ...factLines({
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
      "Sensor details": deviceDetails(sensors),
      "Actuator details": deviceDetails(actuators),
      "Emergency protocol": physical.emergencyProtocol,
      "Operating zone": physical.operatingZone,
      "Maximum speed": physical.maxSpeed,
      "Emergency stop": physical.emergencyStop,
      "Collision avoidance": physical.collisionAvoidance,
      "Soft exterior": physical.softExterior,
    }),
  ];
};

/** The text that the model reads for a soul. A higher level adds more of its files. */
export const buildSystemPrompt = (manifest: SoulManifest, level = 2) => {
  const parts: string[] = [];

  const push = (
    prefix: string,
    content: string | null | undefined,
    minLevel = 1,
    guard = true
  ) =>
    Option.fromNullishOr(content).pipe(
      Option.filter(() => level >= minLevel && guard),
      Option.map((c) => parts.push(`${prefix}${c}`))
    );

  if (level < 2) {
    push("# ", manifest.displayName, 1);
    push("\n", manifest.disclosure?.summary ?? manifest.description, 1);
  }

  push("\n\n── Personality\n\n", manifest.soulContent, 2);
  push("\n\n── Identity\n\n", manifest.identityContent, 2);
  push("\n\n── Rules\n\n", manifest.rulesContent, 2);

  push("\n\n── Style Guidelines\n\n", manifest.styleContent, 3);
  push("\n\n── Agent Behavior\n\n", manifest.agentsContent, 3);
  push("\n\n── User Message Template\n\n", manifest.userTemplateContent, 3);

  push(
    "\n\n── Calibration Examples",
    "",
    3,
    Boolean(manifest.examplesGoodContent ?? manifest.examplesBadContent)
  );
  push("\n\n── Good Outputs\n\n", manifest.examplesGoodContent, 3);
  push("\n\n── Outputs to Avoid\n\n", manifest.examplesBadContent, 3);

  if (manifest.environment !== "virtual") {
    const environment = environmentLines(manifest);

    if (environment.length > 0) {
      parts.push(`\n\n── Environment\n${environment.join("\n")}`);
    }

    const laws = lawLines(manifest);

    if (laws.length > 0) {
      parts.push(`\n\n── Safety Laws\n\n${laws.join("\n")}`);
    }
  }

  return parts.join("");
};
