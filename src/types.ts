import { Effect, Schema as S, SchemaGetter } from "effect";

export const EnvironmentSchema = S.Literals(["virtual", "embodied", "hybrid"]);
export type Environment = S.Schema.Type<typeof EnvironmentSchema>;

export const InteractionModeSchema = S.Literals(["text", "voice", "multimodal", "gesture"]);
export type InteractionMode = S.Schema.Type<typeof InteractionModeSchema>;

export const ContactPolicySchema = S.Literals(["no-contact", "gentle-contact", "full-contact"]);
export type ContactPolicy = S.Schema.Type<typeof ContactPolicySchema>;

export const MobilitySchema = S.Literals(["stationary", "mobile", "limited"]);
export type Mobility = S.Schema.Type<typeof MobilitySchema>;

export type DeepPartial<T> = T extends (infer U)[]
  ? DeepPartial<U>[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export const AuthorSchema = S.Struct({
  name: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("Unknown"))),
  github: S.optionalKey(S.String),
  email: S.optionalKey(S.String),
});
export type Author = S.Schema.Type<typeof AuthorSchema>;

export const CompatibilitySchema = S.Struct({
  openclaw: S.optionalKey(S.String),
  models: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  frameworks: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  minTokenContext: S.optionalKey(S.Number),
});
export type Compatibility = S.Schema.Type<typeof CompatibilitySchema>;

export const SoulFilesSchema = S.Struct({
  soul: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("SOUL.md"))),
  identity: S.optionalKey(S.String),
  agents: S.optionalKey(S.String),
  heartbeat: S.optionalKey(S.String),
  style: S.optionalKey(S.String),
  userTemplate: S.optionalKey(S.String),
  avatar: S.optionalKey(S.String),
});
export type SoulFiles = S.Schema.Type<typeof SoulFilesSchema>;

export const SoulExamplesSchema = S.Struct({
  good: S.optionalKey(S.String),
  bad: S.optionalKey(S.String),
});
export type SoulExamples = S.Schema.Type<typeof SoulExamplesSchema>;

export const DisclosureSchema = S.Struct({
  summary: S.optionalKey(S.String),
});
export type Disclosure = S.Schema.Type<typeof DisclosureSchema>;

export const PhysicalSafetySchema = S.Struct({
  contactPolicy: ContactPolicySchema.pipe(S.withDecodingDefaultType(Effect.succeed("no-contact"))),
  emergencyProtocol: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("stop"))),
  operatingZone: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("indoor"))),
  maxSpeed: S.optionalKey(S.String),
});
export type PhysicalSafety = S.Schema.Type<typeof PhysicalSafetySchema>;

export const HardwareConstraintsSchema = S.Struct({
  hasDisplay: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  hasSpeaker: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  hasMicrophone: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  hasCamera: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  mobility: MobilitySchema.pipe(S.withDecodingDefaultType(Effect.succeed("stationary"))),
  manipulator: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
});
export type HardwareConstraints = S.Schema.Type<typeof HardwareConstraintsSchema>;

export const SafetySchema = S.Struct({
  physical: S.optionalKey(PhysicalSafetySchema),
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
          : { name: e.name, version: e.version, required: e.required ?? false },
      ),
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);

const SensorEntryEncodedSchema = S.Union([
  S.Boolean,
  S.Struct({
    type: S.optionalKey(S.String),
    range: S.optionalKey(S.String),
    fov: S.optionalKey(S.Number),
    resolution: S.optionalKey(S.String),
    fps: S.optionalKey(S.Number),
    channels: S.optionalKey(S.Number),
  }),
]);

const SensorEntryDecodedSchema = S.Struct({
  name: S.String,
  type: S.optional(S.String),
  range: S.optional(S.String),
  fov: S.optional(S.Number),
  resolution: S.optional(S.String),
  fps: S.optional(S.Number),
  channels: S.optional(S.Number),
});
export type Sensor = S.Schema.Type<typeof SensorEntryDecodedSchema>;

export const SensorsSchema = S.Record(S.String, SensorEntryEncodedSchema).pipe(
  S.decodeTo(S.Record(S.String, SensorEntryDecodedSchema), {
    decode: SchemaGetter.transform((encoded) =>
      Object.fromEntries(
        Object.entries(encoded).map(([name, val]) => [
          name,
          typeof val === "boolean" ? { name } : { name, ...val },
        ]),
      ),
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);

const ActuatorEntryEncodedSchema = S.Struct({
  type: S.optionalKey(S.String),
  maxSpeed: S.optionalKey(S.String),
  payload: S.optionalKey(S.String),
  reach: S.optionalKey(S.String),
  force: S.optionalKey(S.String),
  dof: S.optionalKey(S.Number),
  resolution: S.optionalKey(S.String),
});

const ActuatorEntryDecodedSchema = S.Struct({
  name: S.String,
  type: S.optional(S.String),
  maxSpeed: S.optional(S.String),
  payload: S.optional(S.String),
  reach: S.optional(S.String),
  force: S.optional(S.String),
  dof: S.optional(S.Number),
  resolution: S.optional(S.String),
});
export type Actuator = S.Schema.Type<typeof ActuatorEntryDecodedSchema>;

export const ActuatorsSchema = S.Record(S.String, ActuatorEntryEncodedSchema).pipe(
  S.decodeTo(S.Record(S.String, ActuatorEntryDecodedSchema), {
    decode: SchemaGetter.transform((encoded) =>
      Object.fromEntries(Object.entries(encoded).map(([name, val]) => [name, { name, ...val }])),
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);

export const SoulManifestDataSchema = S.Struct({
  specVersion: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("0.5"))),
  name: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("unknown"))),
  displayName: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("Unknown"))),
  version: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("1.0.0"))),
  description: S.String.pipe(S.withDecodingDefaultType(Effect.succeed(""))),
  author: AuthorSchema.pipe(S.withDecodingDefaultType(Effect.succeed({ name: "Unknown" }))),
  license: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("MIT"))),
  tags: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  category: S.String.pipe(S.withDecodingDefaultType(Effect.succeed("general"))),
  compatibility: CompatibilitySchema.pipe(
    S.withDecodingDefaultType(Effect.succeed({ models: [], frameworks: [] })),
  ),
  allowedTools: S.Array(S.String).pipe(S.withDecodingDefaultType(Effect.succeed([]))),
  files: SoulFilesSchema.pipe(S.withDecodingDefaultType(Effect.succeed({ soul: "SOUL.md" }))),
  examples: S.optionalKey(SoulExamplesSchema),
  disclosure: S.optionalKey(DisclosureSchema),
  deprecated: S.Boolean.pipe(S.withDecodingDefaultType(Effect.succeed(false))),
  supersededBy: S.optionalKey(S.String),
  repository: S.optionalKey(S.String),
  environment: EnvironmentSchema.pipe(S.withDecodingDefaultType(Effect.succeed("virtual"))),
  interactionMode: InteractionModeSchema.pipe(S.withDecodingDefaultType(Effect.succeed("text"))),
  hardwareConstraints: S.optionalKey(HardwareConstraintsSchema),
  safety: S.optionalKey(SafetySchema),
  sensors: SensorsSchema.pipe(S.withDecodingDefaultType(Effect.succeed({}))),
  actuators: ActuatorsSchema.pipe(S.withDecodingDefaultType(Effect.succeed({}))),
  recommendedSkills: RecommendedSkillsSchema.pipe(S.withDecodingDefaultType(Effect.succeed([]))),
});
export type SoulManifestData = S.Schema.Type<typeof SoulManifestDataSchema>;

export interface WritableSoulManifestProps {
  soulContent?: string;
  identityContent?: string;
  agentsContent?: string;
  styleContent?: string;
  heartbeatContent?: string;
  userTemplateContent?: string;
  examplesGoodContent?: string;
  examplesBadContent?: string;
  avatarPath?: string;
}

export interface SoulManifest extends WritableSoulManifestProps, SoulManifestData {}

export const HeartbeatModeSchema = S.Union([
  S.Literals(["off", "lite", "full"]),
  S.Int.check(S.isGreaterThan(0)),
]);
export type HeartbeatMode = S.Schema.Type<typeof HeartbeatModeSchema>;

export const ActiveSoulSchema = S.Struct({
  soul: S.String,
  level: S.Number,
  updatedAt: S.Number,
  heartbeatMode: HeartbeatModeSchema.pipe(S.withDecodingDefaultType(Effect.succeed("lite"))),
});
export type ActiveSoul = S.Schema.Type<typeof ActiveSoulSchema>;

export const ParsedSoulCommandSchema = S.Union([
  S.Struct({ action: S.Literal("help") }),
  S.Struct({ action: S.Literal("deactivate") }),
  S.Struct({ action: S.Literal("activate"), soulName: S.String, level: S.Number }),
  S.Struct({ action: S.Literal("error"), message: S.String }),
  S.Struct({
    action: S.Literal("heartbeat"),
    mode: HeartbeatModeSchema,
    warning: S.optionalKey(S.String),
  }),
]);
export type ParsedSoulCommand = S.Schema.Type<typeof ParsedSoulCommandSchema>;
