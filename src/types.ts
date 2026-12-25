import path from "node:path";

import {
  Array as Arr,
  Effect,
  Option,
  Order,
  Predicate,
  Schema as S,
  SchemaGetter,
  SchemaIssue,
} from "effect";

/** Whether a text is there and not empty. */
export const hasText = S.is(S.NonEmptyString);

const describeIssue = SchemaIssue.makeFormatterDefault();

const ignoreMisfit = (field: string) => (issue: SchemaIssue.Issue) =>
  Effect.as(
    Effect.logWarning(`[manifest] Ignored ${field}: ${describeIssue(issue)}`),
    Option.none()
  );

const lenient = <A extends S.Constraint>(field: string, schema: A) =>
  S.catchDecoding<A>(ignoreMisfit(field))(schema);

const lenientList = <A extends S.Codec<unknown>>(field: string, item: A) =>
  lenient(
    field,
    S.Array(S.Unknown).pipe(
      S.decodeTo(S.Array(S.toType(item)), {
        decode: SchemaGetter.transformEffect((values) =>
          Effect.all(
            Array.from(values, (value, index) =>
              S.decodeUnknownEffect(item)(value).pipe(
                Effect.asSome,
                Effect.catch(({ issue }) =>
                  ignoreMisfit(`${field}[${index}]`)(issue)
                )
              )
            )
          ).pipe(Effect.map(Arr.getSomes))
        ),
        encode: SchemaGetter.passthroughSubtype(),
      })
    )
  );

const OpenObjectSchema = S.Record(S.String, S.Unknown);

const nonEmptyText = (expected: string, isValid: (text: string) => boolean) =>
  S.String.check(S.makeFilter(isValid, { expected })).pipe(
    S.decode({
      decode: SchemaGetter.transformOptional(
        Option.filter((text) => text !== "")
      ),
      encode: SchemaGetter.passthrough(),
    })
  );

const staysInSoulFolder = (file: string) =>
  !path.win32.isAbsolute(file) &&
  !file.includes("\\") &&
  !file.includes("\0") &&
  !file.split("/").includes("..");

const SoulPathSchema = nonEmptyText(
  "a path inside the soul folder",
  staysInSoulFolder
);

const URL_START = /^[a-zA-Z][a-zA-Z\d+.-]*:(?:\/\/)?/u;

const URL_SCHEMES = new Set(["data", "file", "http", "https", "javascript"]);

const AvatarSchema = nonEmptyText(
  "a path inside the soul folder or an https:// URL",
  (avatar) => {
    const start = URL_START.exec(avatar)?.[0].toLowerCase() ?? "";

    return start.endsWith("//") || URL_SCHEMES.has(start.replace(":", ""))
      ? start === "https://" && URL.canParse(avatar)
      : staysInSoulFolder(avatar);
  }
);

/** Where a soul acts. A soul that is not `virtual` can have a body. */
export const EnvironmentSchema = S.Literals([
  "virtual",
  "embodied",
  "hybrid",
  "indoor",
  "outdoor",
  "mixed",
  "any",
]);

/** A word that `EnvironmentSchema` accepts. */
export type Environment = S.Schema.Type<typeof EnvironmentSchema>;

/** One way in which a soul communicates with people. */
export const InteractionModeSchema = S.Literals([
  "text",
  "voice",
  "gesture",
  "touch-screen",
  "haptic",
  "multimodal",
]);

/** A word that `InteractionModeSchema` accepts. */
export type InteractionMode = S.Schema.Type<typeof InteractionModeSchema>;

const InteractionModesSchema = S.Unknown.pipe(
  S.decodeTo(lenientList("interactionMode", InteractionModeSchema), {
    decode: SchemaGetter.transform(Arr.ensure),
    encode: SchemaGetter.passthroughSubtype(),
  }),
  S.decode({
    decode: SchemaGetter.transformOptional(
      Option.filter(Arr.isReadonlyArrayNonEmpty)
    ),
    encode: SchemaGetter.passthrough(),
  })
);

/** How far a soul with a body may touch people. */
export const ContactPolicySchema = S.Literals([
  "no-contact",
  "gentle-contact",
  "full-contact",
]);

/** A word that `ContactPolicySchema` accepts. */
export type ContactPolicy = S.Schema.Type<typeof ContactPolicySchema>;

const AuthorObjectSchema = S.Struct({
  name: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("Unknown"))),
  github: S.optionalKey(S.String),
  email: S.optionalKey(S.String),
});

/** The author of a soul. A bare text in the manifest becomes the name. */
export const AuthorSchema = S.Union([S.String, AuthorObjectSchema]).pipe(
  S.decodeTo(S.toType(AuthorObjectSchema), {
    decode: SchemaGetter.transform((author) =>
      Predicate.isString(author) ? { name: author } : author
    ),
    encode: SchemaGetter.passthroughSubtype(),
  })
);

/** The decoded author, always with a name. */
export type Author = S.Schema.Type<typeof AuthorSchema>;

/** The models and tools for which the author wrote the soul. */
export const CompatibilitySchema = S.Struct({
  openclaw: S.optionalKey(S.String),
  models: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  frameworks: S.Array(S.String).pipe(
    S.withDecodingDefaultType(Effect.succeed([]))
  ),
  minTokenContext: S.optionalKey(S.Number),
});

/** The decoded compatibility entry, with an empty list for each missing one. */
export type Compatibility = S.Schema.Type<typeof CompatibilitySchema>;

/** The files that a manifest names. Each path must stay in the soul folder, and the avatar can be an `https://` URL. */
export const SoulFilesSchema = S.Struct({
  soul: SoulPathSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed("SOUL.md"))
  ),
  identity: S.optionalKey(SoulPathSchema),
  agents: S.optionalKey(SoulPathSchema),
  heartbeat: S.optionalKey(SoulPathSchema),
  style: S.optionalKey(SoulPathSchema),
  userTemplate: S.optionalKey(SoulPathSchema),
  rules: S.optionalKey(
    lenient("files.rules", S.String).pipe(S.decodeTo(SoulPathSchema))
  ),
  avatar: S.optionalKey(AvatarSchema),
  avatarAlt: S.optionalKey(lenient("files.avatarAlt", S.String)),
});

/** The decoded file entries. Only `soul` always has a path. */
export type SoulFiles = S.Schema.Type<typeof SoulFilesSchema>;

/** The paths of the good and the bad example answers. */
export const SoulExamplesSchema = S.Struct({
  good: S.optionalKey(SoulPathSchema),
  bad: S.optionalKey(SoulPathSchema),
});

/** The decoded example paths. */
export type SoulExamples = S.Schema.Type<typeof SoulExamplesSchema>;

/** The short text that lists show in place of the description. */
export const DisclosureSchema = S.Struct({
  summary: S.optionalKey(S.String),
});

/** The decoded disclosure entry. */
export type Disclosure = S.Schema.Type<typeof DisclosureSchema>;

/** The limits of a body that can move or touch people. */
export const PhysicalSafetySchema = S.Struct({
  contactPolicy: S.optionalKey(ContactPolicySchema),
  emergencyProtocol: S.optionalKey(S.String),
  operatingZone: S.optionalKey(S.String),
  maxSpeed: S.optionalKey(S.String),
  emergencyStop: S.optionalKey(
    lenient("safety.physical.emergencyStop", S.Boolean)
  ),
  collisionAvoidance: S.optionalKey(
    lenient("safety.physical.collisionAvoidance", S.Boolean)
  ),
  softExterior: S.optionalKey(
    lenient("safety.physical.softExterior", S.Boolean)
  ),
});

/** The decoded physical limits. A missing one is unknown and not `false`. */
export type PhysicalSafety = S.Schema.Type<typeof PhysicalSafetySchema>;

/** The hardware that a body has or lacks. */
export const HardwareConstraintsSchema = S.Struct({
  hasDisplay: S.optionalKey(S.Boolean),
  hasSpeaker: S.optionalKey(S.Boolean),
  hasMicrophone: S.optionalKey(S.Boolean),
  hasCamera: S.optionalKey(S.Boolean),
  mobility: S.optionalKey(S.String),
  manipulator: S.optionalKey(S.Boolean),
  sensors: S.optionalKey(lenientList("hardwareConstraints.sensors", S.String)),
  actuators: S.optionalKey(
    lenientList("hardwareConstraints.actuators", S.String)
  ),
  compute: S.optionalKey(lenient("hardwareConstraints.compute", S.String)),
  battery: S.optionalKey(lenient("hardwareConstraints.battery", S.Boolean)),
});

/** The decoded hardware. A missing part is unknown and not absent. */
export type HardwareConstraints = S.Schema.Type<
  typeof HardwareConstraintsSchema
>;

/** One safety law. It is `hard` and holds for `all` unless the manifest says otherwise. */
export const SafetyLawSchema = S.Struct({
  priority: S.Int,
  rule: S.String.check(
    S.makeFilter((rule) => /\S/u.test(rule), {
      expected: "a text that is not blank",
    })
  ),
  enforcement: lenient(
    "safety.laws.enforcement",
    S.Literals(["hard", "soft"])
  ).pipe(S.withDecodingDefaultType(Effect.succeed("hard"))),
  scope: lenient(
    "safety.laws.scope",
    S.Literals(["all", "self", "operator"])
  ).pipe(S.withDecodingDefaultType(Effect.succeed("all"))),
});

/** A decoded law, always with an enforcement and a scope. */
export type SafetyLaw = S.Schema.Type<typeof SafetyLawSchema>;

/** The physical limits and the laws, with the lowest priority number first. */
export const SafetySchema = S.Struct({
  physical: S.optionalKey(PhysicalSafetySchema),
  laws: lenientList("safety.laws", SafetyLawSchema).pipe(
    S.decode({
      decode: SchemaGetter.transform(
        Arr.sortWith(({ priority }) => priority, Order.Number)
      ),
      encode: SchemaGetter.passthrough(),
    }),
    S.withDecodingDefaultType(Effect.succeed([]))
  ),
});

/** The decoded safety entry with sorted laws. */
export type Safety = S.Schema.Type<typeof SafetySchema>;

const SkillEntryEncodedSchema = S.Union([
  S.String,
  S.Struct({
    name: S.String,
    version: S.optionalKey(S.String),
    required: S.optionalKey(S.Boolean),
  }),
]);

const SkillEntryDecodedSchema = S.Struct({
  name: S.String,
  version: S.optional(S.String),
  required: S.Boolean,
});

/** A skill that the author recommends. It is optional unless `required` is true. */
export type RecommendedSkill = S.Schema.Type<typeof SkillEntryDecodedSchema>;

/** The recommended skills. A bare text in the manifest becomes the name of an optional skill. */
export const RecommendedSkillsSchema = S.Array(SkillEntryEncodedSchema).pipe(
  S.decodeTo(S.Array(SkillEntryDecodedSchema), {
    decode: SchemaGetter.transform((entries) =>
      entries.map((entry) =>
        Predicate.isString(entry)
          ? { name: entry, required: false }
          : {
              name: entry.name,
              version: entry.version,
              required: entry.required ?? false,
            }
      )
    ),
    encode: SchemaGetter.passthroughSubtype(),
  })
);

const deviceMap = (field: string) => {
  const device = S.Union([S.Boolean, OpenObjectSchema, S.Array(S.String)]);

  return lenient(
    field,
    S.Record(S.String, lenient(`an entry of ${field}`, device))
  ).pipe(S.withDecodingDefaultType(Effect.succeed({})));
};

/** The content of `soul.json`, with a default for each field that the plugin needs. */
export const SoulManifestDataSchema = S.Struct({
  specVersion: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("0.5"))),
  type: lenient("type", S.Literals(["persona", "pack"])).pipe(
    S.withDecodingDefaultType(Effect.succeed("persona"))
  ),
  name: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("unknown"))),
  displayName: S.String.pipe(
    S.withDecodingDefaultType(Effect.succeed("Unknown"))
  ),
  version: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("1.0.0"))),
  description: S.String.pipe(S.withDecodingDefaultType(Effect.succeed(""))),
  author: AuthorSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed({ name: "Unknown" }))
  ),
  license: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("MIT"))),
  tags: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  category: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("general"))),
  compatibility: CompatibilitySchema.pipe(
    S.withDecodingDefaultType(Effect.succeed({ models: [], frameworks: [] }))
  ),
  allowedTools: S.Array(S.String).pipe(
    S.withDecodingDefaultType(Effect.succeed([]))
  ),
  files: SoulFilesSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed({ soul: "SOUL.md" }))
  ),
  examples: S.optionalKey(SoulExamplesSchema),
  disclosure: S.optionalKey(DisclosureSchema),
  deprecated: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  supersededBy: S.optionalKey(S.String),
  repository: S.optionalKey(S.String),
  environment: EnvironmentSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed("virtual"))
  ),
  interactionMode: InteractionModesSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed(["text"]))
  ),
  hardwareConstraints: S.optionalKey(HardwareConstraintsSchema),
  safety: S.optionalKey(SafetySchema),
  sensors: deviceMap("sensors"),
  actuators: deviceMap("actuators"),
  recommendedSkills: RecommendedSkillsSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed([]))
  ),
  includes: S.optionalKey(lenient("includes", OpenObjectSchema)),
  memory: S.optionalKey(lenient("memory", OpenObjectSchema)),
  rules: S.optionalKey(lenient("rules", OpenObjectSchema)),
  registry: S.optionalKey(lenient("registry", OpenObjectSchema)),
});

/** The decoded `soul.json`, before the texts of its files are read. */
export type SoulManifestData = S.Schema.Type<typeof SoulManifestDataSchema>;

/** The texts that the loader reads from the files of a soul. A missing one was not read. */
export interface WritableSoulManifestProps {
  soulContent?: string;
  identityContent?: string;
  rulesContent?: string;
  agentsContent?: string;
  styleContent?: string;
  heartbeatContent?: string;
  userTemplateContent?: string;
  examplesGoodContent?: string;
  examplesBadContent?: string;
}

/** The manifest together with the texts of its files. */
export interface SoulManifest
  extends WritableSoulManifestProps, SoulManifestData {
  readonly files: SoulFiles & { readonly avatarAlt: string };
}

/** How often heartbeats come: a named schedule, or a number N for every N turns. */
export const HeartbeatModeSchema = S.Union([
  S.Literals(["off", "lite", "full"]),
  S.Int.check(S.isGreaterThan(0)),
]);

/** A mode that `HeartbeatModeSchema` accepts. */
export type HeartbeatMode = S.Schema.Type<typeof HeartbeatModeSchema>;

const AbsolutePathSchema = S.String.check(
  S.makeFilter((folder) => path.isAbsolute(folder))
);

/**
 * The saved default soul. `origin` is the folder where it was found. An older file can lack it, and
 * an older file without a heartbeat mode counts as `lite`.
 */
export const ActiveSoulSchema = S.Struct({
  soul: S.String,
  origin: S.optionalKey(AbsolutePathSchema),
  level: S.Number,
  updatedAt: S.Number,
  heartbeatMode: HeartbeatModeSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed("lite"))
  ),
});

/** The decoded default soul. */
export type ActiveSoul = S.Schema.Type<typeof ActiveSoulSchema>;

/** What the user asks for with the arguments of `/soul`. */
export const ParsedSoulCommandSchema = S.Union([
  S.Struct({ action: S.Literal("help") }),
  S.Struct({ action: S.Literal("deactivate") }),
  S.Struct({
    action: S.Literal("activate"),
    soulName: S.String,
    level: S.Number,
  }),
  S.Struct({ action: S.Literal("error"), message: S.String }),
  S.Struct({
    action: S.Literal("heartbeat"),
    mode: HeartbeatModeSchema,
    warning: S.optionalKey(S.String),
  }),
]);

/** One request of the user, told apart by `action`. */
export type ParsedSoulCommand = S.Schema.Type<typeof ParsedSoulCommandSchema>;
