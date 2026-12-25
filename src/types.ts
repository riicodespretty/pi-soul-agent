import { win32 } from "node:path";

import {
  Array as Arr,
  Effect,
  Option,
  Order,
  Schema as S,
  SchemaGetter,
  SchemaIssue,
} from "effect";

const describeIssue = SchemaIssue.makeFormatterDefault();

/** Logs why the value of `field` does not fit, and gives none in its place. */
const ignoreMisfit = (field: string) => (issue: SchemaIssue.Issue) =>
  Effect.as(
    Effect.logWarning(`[manifest] Ignored ${field}: ${describeIssue(issue)}`),
    Option.none()
  );

/** Decodes like `schema`, but leaves out a value that does not fit. */
const lenient = <A extends S.Constraint>(field: string, schema: A) =>
  S.catchDecoding<A>(ignoreMisfit(field))(schema);

/** A list that leaves out each item that does not fit. */
const lenientList = <A extends S.Codec<unknown>>(field: string, item: A) =>
  lenient(
    field,
    S.Array(S.Unknown).pipe(
      S.decodeTo(S.Array(S.toType(item)), {
        decode: SchemaGetter.transformEffect((values) =>
          Effect.forEach(values, (value, index) =>
            S.decodeUnknownEffect(item)(value).pipe(
              Effect.asSome,
              Effect.catch(({ issue }) =>
                ignoreMisfit(`${field}[${index}]`)(issue)
              )
            )
          ).pipe(Effect.map(Arr.getSomes))
        ),
        encode: SchemaGetter.passthroughSubtype(),
      })
    )
  );

const OpenObjectSchema = S.Record(S.String, S.Unknown);

/** A text that counts as not given when it is empty. */
const nonEmptyText = (expected: string, isValid: (text: string) => boolean) =>
  S.String.check(S.makeFilter(isValid, { expected })).pipe(
    S.decode({
      decode: SchemaGetter.transformOptional(
        Option.filter((text) => text !== "")
      ),
      encode: SchemaGetter.passthrough(),
    })
  );

const staysInSoulFolder = (path: string) =>
  !win32.isAbsolute(path) &&
  !path.includes("\\") &&
  !path.includes("\0") &&
  !path.split("/").includes("..");

const SoulPathSchema = nonEmptyText(
  "a path inside the soul folder",
  staysInSoulFolder
);

const AvatarSchema = nonEmptyText(
  "a path inside the soul folder or an https:// URL",
  (avatar) =>
    /^[a-z][a-z\d+.-]*:\/\/|^(https?|file|data|javascript):/i.test(avatar)
      ? /^https:\/\//i.test(avatar) && URL.canParse(avatar)
      : staysInSoulFolder(avatar)
);

export const EnvironmentSchema = S.Literals([
  "virtual",
  "embodied",
  "hybrid",
  "indoor",
  "outdoor",
  "mixed",
  "any",
]);
export type Environment = S.Schema.Type<typeof EnvironmentSchema>;

export const InteractionModeSchema = S.Literals([
  "text",
  "voice",
  "gesture",
  "touch-screen",
  "haptic",
  "multimodal",
]);
export type InteractionMode = S.Schema.Type<typeof InteractionModeSchema>;

/** One mode or a list in the manifest. An empty list counts as not given. */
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

export const ContactPolicySchema = S.Literals([
  "no-contact",
  "gentle-contact",
  "full-contact",
]);
export type ContactPolicy = S.Schema.Type<typeof ContactPolicySchema>;

const AuthorObjectSchema = S.Struct({
  name: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("Unknown"))),
  github: S.optionalKey(S.String),
  email: S.optionalKey(S.String),
});

export const AuthorSchema = S.Union([S.String, AuthorObjectSchema]).pipe(
  S.decodeTo(S.toType(AuthorObjectSchema), {
    decode: SchemaGetter.transform((author) =>
      typeof author === "string" ? { name: author } : author
    ),
    encode: SchemaGetter.passthroughSubtype(),
  })
);
export type Author = S.Schema.Type<typeof AuthorSchema>;

export const CompatibilitySchema = S.Struct({
  openclaw: S.optionalKey(S.String),
  models: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  frameworks: S.Array(S.String).pipe(
    S.withDecodingDefaultType(Effect.succeed([]))
  ),
  minTokenContext: S.optionalKey(S.Number),
});
export type Compatibility = S.Schema.Type<typeof CompatibilitySchema>;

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
export type SoulFiles = S.Schema.Type<typeof SoulFilesSchema>;

export const SoulExamplesSchema = S.Struct({
  good: S.optionalKey(SoulPathSchema),
  bad: S.optionalKey(SoulPathSchema),
});
export type SoulExamples = S.Schema.Type<typeof SoulExamplesSchema>;

export const DisclosureSchema = S.Struct({
  summary: S.optionalKey(S.String),
});
export type Disclosure = S.Schema.Type<typeof DisclosureSchema>;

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
export type PhysicalSafety = S.Schema.Type<typeof PhysicalSafetySchema>;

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
export type HardwareConstraints = S.Schema.Type<
  typeof HardwareConstraintsSchema
>;

export const SafetyLawSchema = S.Struct({
  priority: S.Int,
  rule: S.String.check(
    S.makeFilter((rule) => /\S/.test(rule), {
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
export type SafetyLaw = S.Schema.Type<typeof SafetyLawSchema>;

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
export type RecommendedSkill = S.Schema.Type<typeof SkillEntryDecodedSchema>;

export const RecommendedSkillsSchema = S.Array(SkillEntryEncodedSchema).pipe(
  S.decodeTo(S.Array(SkillEntryDecodedSchema), {
    decode: SchemaGetter.transform((entries) =>
      entries.map((e) =>
        typeof e === "string"
          ? { name: e, required: false }
          : { name: e.name, version: e.version, required: e.required ?? false }
      )
    ),
    encode: SchemaGetter.passthroughSubtype(),
  })
);

/** The sensors or the actuators of a soul, by name. */
const deviceMap = (field: string) => {
  const device = S.Union([S.Boolean, OpenObjectSchema, S.Array(S.String)]);
  return lenient(
    field,
    S.Record(S.String, lenient(`an entry of ${field}`, device))
  ).pipe(S.withDecodingDefaultType(Effect.succeed({})));
};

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
export type SoulManifestData = S.Schema.Type<typeof SoulManifestDataSchema>;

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

export interface SoulManifest
  extends WritableSoulManifestProps, SoulManifestData {
  readonly files: SoulFiles & { readonly avatarAlt: string };
}

export const HeartbeatModeSchema = S.Union([
  S.Literals(["off", "lite", "full"]),
  S.Int.check(S.isGreaterThan(0)),
]);
export type HeartbeatMode = S.Schema.Type<typeof HeartbeatModeSchema>;

export const ActiveSoulSchema = S.Struct({
  soul: S.String,
  level: S.Number,
  updatedAt: S.Number,
  heartbeatMode: HeartbeatModeSchema.pipe(
    S.withDecodingDefaultType(Effect.succeed("lite"))
  ),
});
export type ActiveSoul = S.Schema.Type<typeof ActiveSoulSchema>;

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
export type ParsedSoulCommand = S.Schema.Type<typeof ParsedSoulCommandSchema>;
