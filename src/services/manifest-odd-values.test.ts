import { describe, expect, it } from "@effect/vitest";
import type { Schema } from "effect";

import { manifestWith } from "../folders.test-utils";
import { inOrder } from "../in-order.test-utils";
import { decode, FILE, ignored } from "./manifest.test-utils";

describe("an odd value in a field that 1.2.1 did not read", () => {
  it.each<{ field: string; odd: Schema.Json; reason: string }>([
    { field: "includes", odd: ["skills"], reason: "Expected object" },
    { field: "memory", odd: true, reason: "Expected object" },
    { field: "rules", odd: null, reason: "Expected object" },
    { field: "registry", odd: "listed", reason: "Expected object" },
    { field: "files.rules", odd: true, reason: "Expected string" },
    { field: "hardwareConstraints.compute", odd: 8, reason: "Expected string" },
    {
      field: "hardwareConstraints.battery",
      odd: "yes",
      reason: "Expected boolean",
    },
    {
      field: "hardwareConstraints.sensors",
      odd: "lidar",
      reason: "Expected array",
    },
    {
      field: "hardwareConstraints.actuators",
      odd: {},
      reason: "Expected array",
    },
    {
      field: "safety.physical.emergencyStop",
      odd: "yes",
      reason: "Expected boolean",
    },
    {
      field: "safety.physical.collisionAvoidance",
      odd: 1,
      reason: "Expected boolean",
    },
    {
      field: "safety.physical.softExterior",
      odd: null,
      reason: "Expected boolean",
    },
  ])("is dropped and logged in $field", async ({ field, odd, reason }) => {
    const { manifest, warnings } = await decode(manifestWith(field, odd));

    expect(manifest).not.toHaveProperty(field);
    expect(warnings).toStrictEqual([ignored(field, reason)]);
  });

  it.each<{
    field: string;
    odd: Schema.Json;
    reason: string;
    left: Schema.Json;
  }>([
    {
      field: "type",
      odd: "robot",
      reason: 'Expected "persona" | "pack"',
      left: "persona",
    },
    {
      field: "files.avatarAlt",
      odd: 5,
      reason: "Expected string",
      left: "Unknown",
    },
    {
      field: "safety.laws",
      odd: "Be kind",
      reason: "Expected array",
      left: [],
    },
    { field: "sensors", odd: ["lidar"], reason: "Expected object", left: {} },
    { field: "actuators", odd: "wheels", reason: "Expected object", left: {} },
  ])(
    "is dropped and logged in $field",
    async ({ field, odd, reason, left }) => {
      const { manifest, warnings } = await decode(manifestWith(field, odd));

      expect(manifest).toHaveProperty(field, left);
      expect(warnings).toStrictEqual([ignored(field, reason)]);
    }
  );

  it("is dropped from a list, and the other items stay", async () => {
    const { manifest, warnings } = await decode({
      interactionMode: ["telepathy", "voice", 5],
      hardwareConstraints: {
        sensors: ["lidar", 5],
        actuators: [null, "wheels"],
      },
    });

    expect(manifest.interactionMode).toStrictEqual(["voice"]);
    expect(manifest.hardwareConstraints).toStrictEqual({
      sensors: ["lidar"],
      actuators: ["wheels"],
    });
    expect(warnings.map(([text]) => text.split(": ")[0])).toStrictEqual([
      "[manifest] Ignored interactionMode[0]",
      "[manifest] Ignored interactionMode[2]",
      "[manifest] Ignored hardwareConstraints.sensors[1]",
      "[manifest] Ignored hardwareConstraints.actuators[0]",
    ]);
  });

  it("is dropped from the sensors and the actuators, and the others stay", async () => {
    const { manifest, warnings } = await decode({
      sensors: { gps: 5, imu: true, touch: ["head", 5] },
      actuators: { arm: null, wheels: true },
    });

    expect(manifest.sensors).toStrictEqual({ imu: true });
    expect(manifest.actuators).toStrictEqual({ wheels: true });
    expect(warnings).toHaveLength(3);

    for (const [text] of warnings) {
      expect(text).toMatch(/Ignored an entry of (?:sensors|actuators): /u);
    }
  });

  it.each(["telepathy", ["telepathy"], 5, null, {}])(
    "leaves the interaction mode text in place of %j",
    async (interactionMode) => {
      const { manifest, warnings } = await decode({ interactionMode });

      expect(manifest.interactionMode).toStrictEqual(["text"]);
      expect(warnings).toStrictEqual([
        [expect.stringContaining("interactionMode[0]"), { file: FILE }],
      ]);
    }
  );

  it("never stops a soul, whatever it is", async () => {
    const fields = [
      "type",
      "includes",
      "memory",
      "rules",
      "registry",
      "files.rules",
      "files.avatarAlt",
      "interactionMode",
      "hardwareConstraints.compute",
      "hardwareConstraints.battery",
      "hardwareConstraints.sensors",
      "hardwareConstraints.actuators",
      "safety.physical.emergencyStop",
      "safety.physical.collisionAvoidance",
      "safety.physical.softExterior",
      "safety.laws",
      "sensors.lidar",
      "actuators.arm",
    ];

    const values: Schema.Json[] = [
      null,
      true,
      0,
      -1.5,
      1e300,
      "",
      "text",
      [],
      [null],
      [[]],
      [{}],
      {},
      { a: [] },
    ];

    await inOrder(fields, async (field) => {
      await inOrder(values, async (value) => {
        const { manifest } = await decode(manifestWith(field, value));

        expect(manifest.files.soul).toBe("SOUL.md");
      });
    });
  });
});
