import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { createTestRuntime, manifestWith } from "../folders.test-utils";
import { parseManifest } from "./soul-fs";

const FILE = "zen/soul.json";

/** Decodes `manifest` after a round trip through JSON, and records what goes to the log. */
const decode = async (manifest: unknown) => {
  const { logger, runtime } = createTestRuntime();
  const decoded = await runtime.runPromise(
    parseManifest(JSON.parse(JSON.stringify(manifest)), FILE)
  );
  return { manifest: decoded, warnings: logger.warn.mock.calls };
};

const errorOf = (manifest: unknown) =>
  Effect.runPromise(
    parseManifest(JSON.parse(JSON.stringify(manifest)), FILE).pipe(
      Effect.flip,
      Effect.map(({ message }) => message)
    )
  );

const ignored = (place: string, reason: string) => [
  `[manifest] Ignored ${place}: ${reason}`,
  { file: FILE },
];

const TEXT_FILE_FIELDS = [
  "files.soul",
  "files.identity",
  "files.agents",
  "files.heartbeat",
  "files.style",
  "files.userTemplate",
  "files.rules",
  "examples.good",
  "examples.bad",
];

const HOSTILE_PATHS = [
  "../x",
  "..",
  "a/..",
  "a/../b",
  "a/../../x",
  "/etc/x",
  "//host/x",
  "/",
  "C:/x",
  "a\\..\\x",
  "\\x",
  "a\\b",
  "SOUL.md\0.png",
];

describe("the paths of a manifest", () => {
  const quote = (place: string) =>
    place
      .split(".")
      .map((key) => `["${key}"]`)
      .join("");

  it.each([
    ...TEXT_FILE_FIELDS.map((field) => ({
      field,
      expected: "a path inside the soul folder",
    })),
    {
      field: "files.avatar",
      expected: "a path inside the soul folder or an https:// URL",
    },
  ])(
    "must stay inside the soul folder in $field",
    async ({ field, expected }) => {
      for (const path of HOSTILE_PATHS) {
        expect([path, await errorOf(manifestWith(field, path))]).toEqual([
          path,
          `Failed to parse ${FILE}: Expected ${expected}\n  at ${quote(field)}`,
        ]);
      }
    }
  );

  it.each([...TEXT_FILE_FIELDS, "files.avatar"])(
    "may be any other relative path in %s",
    async (field) => {
      for (const path of [
        "SOUL.md",
        "./SOUL.md",
        "docs/en/soul.md",
        "my soul.md",
        "soul-12:30.md",
        "..soul",
        "a..b/...",
        "~/soul.md",
        "%2e%2e/soul.md",
        "日本/魂.md",
      ]) {
        const { manifest, warnings } = await decode(manifestWith(field, path));

        expect(manifest).toHaveProperty(field, path);
        expect(warnings).toEqual([]);
      }
    }
  );

  it.each([...TEXT_FILE_FIELDS.slice(1), "files.avatar"])(
    "count as not given when they are empty in %s",
    async (field) => {
      const { manifest, warnings } = await decode(manifestWith(field, ""));

      expect(manifest).not.toHaveProperty(field);
      expect(warnings).toEqual([]);
    }
  );

  it("have SOUL.md as the default of files.soul", async () => {
    expect((await decode({})).manifest.files.soul).toBe("SOUL.md");
    expect((await decode({ files: {} })).manifest.files.soul).toBe("SOUL.md");
    expect((await decode({ files: { soul: "" } })).manifest.files.soul).toBe(
      "SOUL.md"
    );
  });
});

describe("files.avatar", () => {
  it("may be an https:// URL", async () => {
    for (const avatar of [
      "https://example.com/face.png",
      "HTTPS://EXAMPLE.COM/face.png",
      "https://example.com/a/../face.png",
    ]) {
      expect((await decode({ files: { avatar } })).manifest.files.avatar).toBe(
        avatar
      );
    }
  });

  it.each([
    "http://example.com/face.png",
    "HTTP://EXAMPLE.COM/face.png",
    "http://",
    "https://",
    "https:/example.com/face.png",
    "ftp://example.com/face.png",
    "file:///etc/passwd",
    "file:/etc/passwd",
    "data:image/png;base64,iVBORw0KGgo=",
    "javascript:alert(1)",
    "../a.png",
  ])("must not be %s", async (avatar) => {
    expect(await errorOf({ files: { avatar } })).toBe(
      `Failed to parse ${FILE}: Expected a path inside the soul folder or an https:// URL\n  at ["files"]["avatar"]`
    );
  });

  it("has the display name as its alt text, unless the manifest gives one", async () => {
    const altOf = async (files: object) =>
      (await decode({ displayName: "Zen", files })).manifest.files.avatarAlt;

    expect(await altOf({ avatar: "face.png" })).toBe("Zen");
    expect(await altOf({ avatar: "face.png", avatarAlt: "" })).toBe("Zen");
    expect(await altOf({ avatar: "face.png", avatarAlt: "A calm face" })).toBe(
      "A calm face"
    );
  });
});

describe("the fields of SoulSpec 0.5 to 0.6", () => {
  it("give the author as an object, also when it is only a name", async () => {
    const { manifest } = await decode({ author: "Tom Lee" });
    expect(manifest.author).toEqual({ name: "Tom Lee" });

    const author = { name: "Tom Lee", github: "TomLeeLive" };
    expect((await decode({ author })).manifest.author).toEqual(author);
  });

  it.each([
    "virtual",
    "embodied",
    "hybrid",
    "indoor",
    "outdoor",
    "mixed",
    "any",
  ])("accept the environment %s", async (environment) => {
    expect((await decode({ environment })).manifest.environment).toBe(
      environment
    );
  });

  it("do not accept another environment, because the safety laws depend on it", async () => {
    expect(await errorOf({ environment: "physical" })).toMatch(
      /\["environment"\]$/
    );
  });

  it.each([
    { given: undefined, modes: ["text"] },
    { given: "voice", modes: ["voice"] },
    { given: "multimodal", modes: ["multimodal"] },
    { given: ["text", "voice"], modes: ["text", "voice"] },
    {
      given: ["touch-screen", "haptic", "gesture"],
      modes: ["touch-screen", "haptic", "gesture"],
    },
    { given: [], modes: ["text"] },
  ])(
    "give the interaction mode $given as the list $modes",
    async ({ given, modes }) => {
      const { manifest, warnings } = await decode({ interactionMode: given });

      expect(manifest.interactionMode).toEqual(modes);
      expect(warnings).toEqual([]);
    }
  );

  it("state about hardware and physical safety only what the manifest states", async () => {
    const stated = [
      {},
      { hardwareConstraints: {}, safety: { physical: {} } },
      {
        hardwareConstraints: { battery: false },
        safety: { physical: { maxSpeed: "1.0 m/s" } },
      },
      {
        hardwareConstraints: {
          hasDisplay: true,
          hasSpeaker: false,
          hasMicrophone: true,
          hasCamera: false,
          mobility: "tracked, 20 cm wide",
          manipulator: false,
          sensors: ["camera", "lidar"],
          actuators: ["wheels"],
          compute: "edge-tpu",
          battery: true,
        },
        safety: {
          physical: {
            contactPolicy: "gentle-contact",
            emergencyProtocol: "alert_operator",
            operatingZone: "both",
            maxSpeed: "0.5m/s",
            emergencyStop: true,
            collisionAvoidance: true,
            softExterior: false,
          },
        },
      },
    ];

    for (const { hardwareConstraints, safety } of stated) {
      const { manifest, warnings } = await decode({
        hardwareConstraints,
        safety,
      });

      expect(manifest.hardwareConstraints).toEqual(hardwareConstraints);
      expect(manifest.safety?.physical).toEqual(safety?.physical);
      expect(warnings).toEqual([]);
    }
  });

  it("give sensors and actuators as they are", async () => {
    const sensors = {
      lidar: { type: "2D", range: "12m", fov: 360 },
      imu: true,
      gps: false,
      touchSensors: ["chest", "head"],
    };
    const actuators = {
      arm: { type: "6DOF", payload: "2kg", reach: "0.5m" },
      head: { dof: 2, range: { pan: 180, tilt: 60 } },
    };

    const { manifest, warnings } = await decode({ sensors, actuators });

    expect(manifest.sensors).toEqual(sensors);
    expect(manifest.actuators).toEqual(actuators);
    expect(warnings).toEqual([]);
  });

  it("give the pack fields as they are, and count a soul without a type as a persona", async () => {
    const pack = {
      type: "pack",
      includes: { skills: ["review"], memory: true },
      memory: { format: "markdown", sync: { remote: null } },
      rules: { file: "RULES.md" },
      registry: { listed: true, scanScore: 48 },
    };

    const { manifest, warnings } = await decode(pack);
    expect(manifest).toMatchObject(pack);
    expect(warnings).toEqual([]);

    const persona = (await decode({})).manifest;
    expect(persona.type).toBe("persona");
    for (const field of ["includes", "memory", "rules", "registry"]) {
      expect(persona).not.toHaveProperty(field);
    }
  });
});

describe("safety.laws", () => {
  it("are sorted by priority, and are hard and for all unless the manifest says otherwise", async () => {
    const { manifest, warnings } = await decode({
      safety: {
        laws: [
          { priority: 10, rule: "Tenth" },
          { priority: 2, rule: "Second", enforcement: "soft", scope: "self" },
          { priority: 0, rule: "First of two" },
          { priority: 0, rule: "Second of two", scope: "operator" },
        ],
      },
    });

    expect(manifest.safety?.laws).toEqual([
      { priority: 0, rule: "First of two", enforcement: "hard", scope: "all" },
      {
        priority: 0,
        rule: "Second of two",
        enforcement: "hard",
        scope: "operator",
      },
      { priority: 2, rule: "Second", enforcement: "soft", scope: "self" },
      { priority: 10, rule: "Tenth", enforcement: "hard", scope: "all" },
    ]);
    expect(warnings).toEqual([]);
  });

  it("keep a law with an unknown enforcement or scope, with the default in its place", async () => {
    const { manifest, warnings } = await decode({
      safety: {
        laws: [
          { priority: 1, rule: "Be kind", scope: "user" },
          { priority: 2, rule: "Be brief", enforcement: null, scope: "self" },
        ],
      },
    });

    expect(manifest.safety?.laws).toEqual([
      { priority: 1, rule: "Be kind", enforcement: "hard", scope: "all" },
      { priority: 2, rule: "Be brief", enforcement: "hard", scope: "self" },
    ]);
    expect(warnings).toEqual([
      ignored("safety.laws.scope", 'Expected "all" | "self" | "operator"'),
      ignored("safety.laws.enforcement", 'Expected "hard" | "soft"'),
    ]);
  });

  it.each([
    {
      fault: "no rule",
      law: { priority: 1 },
      reason: 'Missing key\n  at ["rule"]',
    },
    {
      fault: "no priority",
      law: { rule: "Hi" },
      reason: 'Missing key\n  at ["priority"]',
    },
    {
      fault: "an empty rule",
      law: { priority: 1, rule: "" },
      reason: 'Expected a text that is not blank\n  at ["rule"]',
    },
    {
      fault: "a blank rule",
      law: { priority: 1, rule: " \n" },
      reason: 'Expected a text that is not blank\n  at ["rule"]',
    },
    {
      fault: "a number as its rule",
      law: { priority: 1, rule: 1 },
      reason: 'Expected string\n  at ["rule"]',
    },
    {
      fault: "a fraction as its priority",
      law: { priority: 0.5, rule: "Hi" },
      reason: 'Expected an integer\n  at ["priority"]',
    },
    {
      fault: "a text as its priority",
      law: { priority: "1", rule: "Hi" },
      reason: 'Expected number\n  at ["priority"]',
    },
    { fault: "no object", law: "Be kind", reason: "Expected object" },
    { fault: "null in its place", law: null, reason: "Expected object" },
  ])("drop a law with $fault, and keep the others", async ({ law, reason }) => {
    const { manifest, warnings } = await decode({
      safety: {
        laws: [
          { priority: 3, rule: "Stay" },
          law,
          { priority: 2, rule: "Stay too" },
        ],
      },
    });

    expect(manifest.safety?.laws.map(({ rule }) => rule)).toEqual([
      "Stay too",
      "Stay",
    ]);
    expect(warnings).toEqual([ignored("safety.laws[1]", reason)]);
  });
});

describe("an odd value in a field that 1.2.1 did not read", () => {
  it.each([
    {
      field: "type",
      odd: "robot",
      reason: 'Expected "persona" | "pack"',
      left: "persona",
    },
    { field: "includes", odd: ["skills"], reason: "Expected object" },
    { field: "memory", odd: true, reason: "Expected object" },
    { field: "rules", odd: null, reason: "Expected object" },
    { field: "registry", odd: "listed", reason: "Expected object" },
    { field: "files.rules", odd: true, reason: "Expected string" },
    {
      field: "files.avatarAlt",
      odd: 5,
      reason: "Expected string",
      left: "Unknown",
    },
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

      if (left) expect(manifest).toHaveProperty(field, left);
      else expect(manifest).not.toHaveProperty(field);
      expect(warnings).toEqual([ignored(field, reason)]);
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

    expect(manifest.interactionMode).toEqual(["voice"]);
    expect(manifest.hardwareConstraints).toEqual({
      sensors: ["lidar"],
      actuators: ["wheels"],
    });
    expect(warnings.map(([text]) => text.split(": ")[0])).toEqual([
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

    expect(manifest.sensors).toEqual({ imu: true });
    expect(manifest.actuators).toEqual({ wheels: true });
    expect(warnings).toHaveLength(3);
    for (const [text] of warnings)
      expect(text).toMatch(/Ignored an entry of (sensors|actuators): /);
  });

  it.each(["telepathy", ["telepathy"], 5, null, {}])(
    "leaves the interaction mode text in place of %j",
    async (interactionMode) => {
      const { manifest, warnings } = await decode({ interactionMode });

      expect(manifest.interactionMode).toEqual(["text"]);
      expect(warnings).toEqual([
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
    const values = [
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

    for (const field of fields) {
      for (const value of values) {
        const { manifest } = await decode(manifestWith(field, value));
        expect(manifest.files.soul).toBe("SOUL.md");
      }
    }
  });
});
