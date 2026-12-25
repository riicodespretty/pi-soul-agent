import { describe, expect, it } from "@effect/vitest";
import type { Schema } from "effect";

import { manifestWith } from "../folders.test-utils";
import { inOrder } from "../in-order.test-utils";
import { decode, errorOf, FILE, ignored } from "./manifest.test-utils";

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

const quote = (place: string) =>
  place
    .split(".")
    .map((key) => `["${key}"]`)
    .join("");

const SCRIPT_SCHEME = "javascript";

const altOf = async (files: Readonly<Record<string, Schema.Json>>) => {
  const { manifest } = await decode({ displayName: "Zen", files });

  return manifest.files.avatarAlt;
};

describe("the paths of a manifest", () => {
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
      await inOrder(HOSTILE_PATHS, async (path) => {
        expect([path, await errorOf(manifestWith(field, path))]).toStrictEqual([
          path,
          `Failed to parse ${FILE}: Expected ${expected}\n  at ${quote(field)}`,
        ]);
      });
    }
  );

  it.each([...TEXT_FILE_FIELDS, "files.avatar"])(
    "may be any other relative path in %s",
    async (field) => {
      const paths = [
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
      ];

      await inOrder(paths, async (path) => {
        const { manifest, warnings } = await decode(manifestWith(field, path));

        expect(manifest).toHaveProperty(field, path);
        expect(warnings).toStrictEqual([]);
      });
    }
  );

  it.each([...TEXT_FILE_FIELDS.slice(1), "files.avatar"])(
    "count as not given when they are empty in %s",
    async (field) => {
      const { manifest, warnings } = await decode(manifestWith(field, ""));

      expect(manifest).not.toHaveProperty(field);
      expect(warnings).toStrictEqual([]);
    }
  );

  it("have SOUL.md as the default of files.soul", async () => {
    await expect(decode({})).resolves.toHaveProperty(
      "manifest.files.soul",
      "SOUL.md"
    );
    await expect(decode({ files: {} })).resolves.toHaveProperty(
      "manifest.files.soul",
      "SOUL.md"
    );
    await expect(decode({ files: { soul: "" } })).resolves.toHaveProperty(
      "manifest.files.soul",
      "SOUL.md"
    );
  });
});

describe("files.avatar", () => {
  it("may be an https:// URL", async () => {
    const avatars = [
      "https://example.com/face.png",
      "HTTPS://EXAMPLE.COM/face.png",
      "https://example.com/a/../face.png",
    ];

    await inOrder(avatars, async (avatar) => {
      await expect(decode({ files: { avatar } })).resolves.toHaveProperty(
        "manifest.files.avatar",
        avatar
      );
    });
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
    `${SCRIPT_SCHEME}:alert(1)`,
    "../a.png",
  ])("must not be %s", async (avatar) => {
    await expect(errorOf({ files: { avatar } })).resolves.toBe(
      `Failed to parse ${FILE}: Expected a path inside the soul folder or an https:// URL\n  at ["files"]["avatar"]`
    );
  });

  it("has the display name as its alt text, unless the manifest gives one", async () => {
    await expect(altOf({ avatar: "face.png" })).resolves.toBe("Zen");
    await expect(altOf({ avatar: "face.png", avatarAlt: "" })).resolves.toBe(
      "Zen"
    );
    await expect(
      altOf({ avatar: "face.png", avatarAlt: "A calm face" })
    ).resolves.toBe("A calm face");
  });
});

describe("the fields of SoulSpec 0.5 to 0.6", () => {
  it("give the author as an object, also when it is only a name", async () => {
    const { manifest } = await decode({ author: "Tom Lee" });

    expect(manifest.author).toStrictEqual({ name: "Tom Lee" });

    const author = { name: "Tom Lee", github: "TomLeeLive" };

    const { manifest: full } = await decode({ author });

    expect(full.author).toStrictEqual(author);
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
    await expect(decode({ environment })).resolves.toHaveProperty(
      "manifest.environment",
      environment
    );
  });

  it("do not accept another environment, because the safety laws depend on it", async () => {
    await expect(errorOf({ environment: "physical" })).resolves.toMatch(
      /\["environment"\]$/u
    );
  });

  it.each([
    { modes: ["text"] },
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

      expect(manifest.interactionMode).toStrictEqual(modes);
      expect(warnings).toStrictEqual([]);
    }
  );

  it("state about hardware and physical safety only what the manifest states", async () => {
    const stated: {
      hardwareConstraints?: Readonly<Record<string, Schema.Json>>;
      safety?: { physical: Readonly<Record<string, Schema.Json>> };
    }[] = [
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

    await inOrder(stated, async ({ hardwareConstraints, safety }) => {
      const { manifest, warnings } = await decode({
        hardwareConstraints,
        safety,
      });

      expect(manifest.hardwareConstraints).toStrictEqual(hardwareConstraints);
      expect(manifest.safety?.physical).toStrictEqual(safety?.physical);
      expect(warnings).toStrictEqual([]);
    });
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

    expect(manifest.sensors).toStrictEqual(sensors);
    expect(manifest.actuators).toStrictEqual(actuators);
    expect(warnings).toStrictEqual([]);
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
    expect(warnings).toStrictEqual([]);

    const { manifest: persona } = await decode({});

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

    expect(manifest.safety?.laws).toStrictEqual([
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
    expect(warnings).toStrictEqual([]);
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

    expect(manifest.safety?.laws).toStrictEqual([
      { priority: 1, rule: "Be kind", enforcement: "hard", scope: "all" },
      { priority: 2, rule: "Be brief", enforcement: "hard", scope: "self" },
    ]);
    expect(warnings).toStrictEqual([
      ignored("safety.laws.scope", 'Expected "all" | "self" | "operator"'),
      ignored("safety.laws.enforcement", 'Expected "hard" | "soft"'),
    ]);
  });

  it.each<{ fault: string; law: Schema.Json; reason: string }>([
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

    expect(manifest.safety?.laws.map(({ rule }) => rule)).toStrictEqual([
      "Stay too",
      "Stay",
    ]);
    expect(warnings).toStrictEqual([ignored("safety.laws[1]", reason)]);
  });
});
