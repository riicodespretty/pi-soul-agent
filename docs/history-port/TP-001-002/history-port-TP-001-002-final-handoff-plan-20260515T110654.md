# Final Handoff Plan: Port SoulSpec Pi Extension to Effect TS

## Mission Statement

Port the 1128-line SoulSpec Pi extension (at `src/.source/soul.ts`, read-only) from imperative TypeScript with Node `fs`/`path`/`os` to Effect TS v3.21.2 with `@effect/platform` FileSystem, preserving all external API contracts exactly. Execute in two sequential tasks: TP-001 (scaffold strip + effect setup) then TP-002 (full migration).

---

## Step-by-Step Execution Plan

### TP-001: Strip Scaffolding and Add Effect TS

#### Step 1: Delete scaffolding files

```bash
rm src/main.ts
rm src/counter.ts
rm src/style.css
rm -r src/assets/
rm src/shared/debug.ts
rmdir src/shared/ 2>/dev/null || true  # only if now empty
```

**Check:** `ls src/` should show only `.source/` (if visible), `services/` (to be created), and no scaffold files.

#### Step 2: Strip `index.html`

Replace `/Users/pc/Developer/projects/pi-soul-agent/index.html` with minimal shell:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>pi-soul-agent</title>
  </head>
  <body>
    <!-- Pi Soul Agent Extension — loaded via .pi/extensions/soul.ts -->
  </body>
</html>
```

Remove: `<div id="app">`, `<script type="module" src="/src/main.ts">`, `<link rel="icon">`.

#### Step 3: Update `AGENTS.md`

Replace `/Users/pc/Developer/projects/pi-soul-agent/AGENTS.md` with this, keeping the `VITE PLUS START/END` wrapper:

```markdown
<!--VITE PLUS START-->

# pi-soul-agent — SoulSpec Pi Extension

Pi Coding Agent extension for SoulSpec persona management, built with Effect TS.

## Tech Stack

- **Runtime:** Effect TS ^3.21.2 + @effect/platform ^0.96.x
- **Build:** Vite+ (Vite + Rolldown + Vitest + tsdown + Oxlint + Oxfmt)
- **Language:** TypeScript 6.x with strict settings
- **Package manager:** bun

## Key Conventions

- All services use `Effect.Service` pattern (not `Context.Tag`)
- Errors are `Data.TaggedError` classes, not strings
- No `try-catch` inside `Effect.gen` — use `Effect.catchAll` / `Effect.catchTag`
- No type assertions (`as never`, `as any`, `as unknown`)
- `Option<T>` internally, `T | null` at JSON/API boundaries
- `import type` for type-only imports (`verbatimModuleSyntax`)

## Build & Test

- `vp check` — Format, lint, type check
- `vp test` — Vitest (future)
- `vp run build` — `tsc && vp build`

<!--VITE PLUS END-->
```

#### Step 4: Install Effect dependencies

```bash
bun add effect@^3.21.2 @effect/platform@^0.96.0 @effect/platform-node@^0.96.0
```

**IMPORTANT:** Use `bun add`, never `npm install`. Verify with:

```bash
ls node_modules/effect/package.json
ls node_modules/@effect/platform/package.json
ls node_modules/@effect/platform-node/package.json
```

#### Step 5: Create `src/logger.ts`

Create file `/Users/pc/Developer/projects/pi-soul-agent/src/logger.ts`:

```typescript
import { Effect, Logger, LogLevel } from "effect";

const DEBUG_ENABLED = typeof process !== "undefined" && process.env?.PI_EXTENSIONS_DEBUG === "1";

/**
 * Layer that sets minimum log level based on PI_EXTENSIONS_DEBUG env var.
 * When enabled, debug-level messages are emitted. Otherwise, info+ only.
 */
export const LoggerLayer: Layer.Layer<never, never, never> = DEBUG_ENABLED
  ? Logger.minimumLogLevel(LogLevel.Debug)
  : Logger.minimumLogLevel(LogLevel.Info);

/**
 * Shorthand: log a debug message from a named module.
 * Use as: `yield* logDebug("loader", "Loading soul", soulPath)`
 */
export const logDebug = (module: string, message: string, ...args: unknown[]) =>
  Effect.logDebug(`[${module}] ${message}`).pipe(
    ...(args.length > 0 ? [Effect.annotateLogs({ args: JSON.stringify(args) })] : []),
  );
```

**Key decisions:**

- `LoggerLayer` is a `Layer` that can be merged into the app layer stack
- `logDebug` is a convenience that wraps `Effect.logDebug` with module prefix
- Uses `typeof process !== "undefined"` guard for edge cases

#### Step 6: Create `src/services/soul-fs.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/services/soul-fs.ts`:

```typescript
import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { FileSystemError, ManifestParseError } from "../types"; // Error classes defined in TP-002 Step 8

/**
 * Expand ~ to the user's home directory.
 * This is a sync boundary function — NOT an Effect.
 * Must be called before passing paths to @effect/platform FileSystem methods.
 */
export function expandHome(p: string): string {
  const home = process.env.HOME || process.env.USERPROFILE || "/home/user";
  if (p === "~") return home;
  if (p.startsWith("~/")) return `${home}/${p.slice(2)}`;
  return p;
}

/**
 * Find subdirectories under `basePath` that contain a `soul.json` file.
 * Returns directory names (not full paths).
 */
export function findDirectories(
  fs: FileSystem,
  basePath: string,
): Effect.Effect<string[], FileSystemError> {
  return Effect.gen(function* () {
    const resolvedPath = expandHome(basePath);
    const exists = yield* fs.exists(resolvedPath);
    if (!exists) return [];

    const entries = yield* fs.readDirectory(resolvedPath);
    const dirs: string[] = [];

    for (const entry of entries) {
      // For each entry, check if it's a directory containing soul.json
      const soulJsonPath = `${resolvedPath}/${entry}/soul.json`;
      const hasSoulJson = yield* fs.exists(soulJsonPath);
      if (hasSoulJson) {
        dirs.push(entry);
      }
    }

    return dirs;
  }).pipe(Effect.catchAll((cause) => Effect.fail(new FileSystemError({ path: basePath, cause }))));
}

/**
 * Read and parse a JSON file, returning the typed result.
 */
export function readJsonFile<T>(
  fs: FileSystem,
  path: string,
): Effect.Effect<T, ManifestParseError | FileSystemError> {
  return Effect.gen(function* () {
    const content = yield* fs.readFileString(path);
    try {
      return JSON.parse(content) as T;
    } catch (cause) {
      return yield* Effect.fail(new ManifestParseError({ path, cause }));
    }
  }).pipe(
    Effect.catchAll((cause) => {
      if (cause instanceof ManifestParseError) return Effect.fail(cause);
      return Effect.fail(new FileSystemError({ path, cause }));
    }),
  );
}

/**
 * Read a text file, returning its content as a string.
 */
export function readTextFile(fs: FileSystem, path: string): Effect.Effect<string, FileSystemError> {
  return Effect.gen(function* () {
    return yield* fs.readFileString(path);
  }).pipe(Effect.catchAll((cause) => Effect.fail(new FileSystemError({ path, cause }))));
}
```

**IMPORTANT:** This file imports `FileSystemError` and `ManifestParseError` from `../types` — those will be created in TP-002 Step 8. For TP-001, the file should exist but these imports will fail type checking until TP-002 creates them. **Either comment out the type-specific error classes and use generic strings temporarily, or create stub error classes in a separate temporary location.** The cleaner approach: create the error classes here inline temporarily, then move them to `src/types.ts` in TP-002.

**Recommended approach for TP-001:** Define error classes inline at the bottom of this file:

```typescript
import { Data } from "effect";

export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}

// ... rest exported inline
```

Then in TP-002 Step 8, re-export from `src/types.ts` and update imports.

#### Step 7: Create `.pi/extensions/soul.ts` stub

Create `/Users/pc/Developer/projects/pi-soul-agent/.pi/extensions/soul.ts`:

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Effect, ManagedRuntime, Layer } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
import { LoggerLayer } from "../../src/logger";

/**
 * Application layer stack for the SoulSpec extension.
 * Merges logging and platform file system layers.
 */
const AppLayer = Layer.mergeAll(LoggerLayer, NodeFileSystem.layer);

/**
 * Managed runtime — created once, reused across all tool/command/event handlers.
 * This bridges Effect programs into Pi's imperative extension API.
 */
const runtime = ManagedRuntime.make(AppLayer);

/**
 * Pi Soul Agent Extension Entry Point
 *
 * Registers tools, commands, and event handlers for SoulSpec persona management.
 *
 * @param pi - The Pi Coding Agent Extension API
 */
export default function (pi: ExtensionAPI) {
  // Ping tool — placeholder to verify the runtime works
  pi.registerTool({
    name: "ping",
    label: "Ping",
    description: "Verify the SoulSpec extension runtime is operational",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, _ctx) {
      try {
        const result = await runtime.runPromise(
          Effect.logDebug("soul", "Ping received — runtime OK"),
          Effect.succeed("pong"),
        );
        return {
          content: [{ type: "text", text: result }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `Runtime error: ${error}` }],
          isError: true,
        };
      }
    },
  });
}
```

**Note:** Requires `import { Type } from "typebox"` — Type is already a dependency via `@earendil-works/pi-ai`.

**Important fixes:**

- `runtime.runPromise` takes a single `Effect` argument, not variadic. Fix: `const result = await runtime.runPromise(Effect.succeed("pong"));` — the `Effect.logDebug` should be a separate effect or piped:
  ```typescript
  const result = await runtime.runPromise(
    Effect.logDebug("soul", "Ping received — runtime OK").pipe(
      Effect.andThen(Effect.succeed("pong")),
    ),
  );
  ```

---

### TP-002: Full Migration

#### Step 8: Create `src/types.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/types.ts`:

```typescript
import { Data } from "effect";

// ── Enums as const objects (erasableSyntaxOnly: true forbids `enum`) ──

export const Environment = {
  VIRTUAL: "virtual",
  EMBODIED: "embodied",
  HYBRID: "hybrid",
} as const;
export type Environment = (typeof Environment)[keyof typeof Environment];

export const InteractionMode = {
  TEXT: "text",
  VOICE: "voice",
  MULTIMODAL: "multimodal",
  GESTURE: "gesture",
} as const;
export type InteractionMode = (typeof InteractionMode)[keyof typeof InteractionMode];

export const ContactPolicy = {
  NO_CONTACT: "no-contact",
  GENTLE_CONTACT: "gentle-contact",
  FULL_CONTACT: "full-contact",
} as const;
export type ContactPolicy = (typeof ContactPolicy)[keyof typeof ContactPolicy];

export const Mobility = {
  STATIONARY: "stationary",
  MOBILE: "mobile",
  LIMITED: "limited",
} as const;
export type Mobility = (typeof Mobility)[keyof typeof Mobility];

// ── Interfaces ──

export interface Author {
  readonly name: string;
  readonly github?: string;
  readonly email?: string;
}

export interface RecommendedSkill {
  readonly name: string;
  readonly version?: string;
  readonly required: boolean;
}

export interface Compatibility {
  readonly openclaw?: string;
  readonly models: string[];
  readonly frameworks: string[];
  readonly min_token_context?: number;
}

export interface SoulFiles {
  readonly soul: string;
  readonly identity?: string;
  readonly agents?: string;
  readonly heartbeat?: string;
  readonly style?: string;
  readonly user_template?: string;
}

export interface SoulExamples {
  readonly good?: string;
  readonly bad?: string;
}

export interface Disclosure {
  readonly requires_disclosure: boolean;
  readonly disclosure_text?: string;
}

export interface HardwareConstraints {
  readonly has_display?: boolean;
  readonly has_speaker?: boolean;
  readonly has_microphone?: boolean;
  readonly has_camera?: boolean;
}

export interface PhysicalSafety {
  readonly contact_policy: ContactPolicy;
  readonly emergency_protocol: string;
  readonly operating_zone: string;
  readonly max_speed?: string;
}

export interface Safety {
  readonly physical?: PhysicalSafety;
}

export interface Sensor {
  readonly name: string;
  readonly type?: string;
  readonly range?: string;
  readonly fov?: number;
  readonly resolution?: string;
  readonly fps?: number;
  readonly channels?: number;
}

export interface Actuator {
  readonly name: string;
  readonly type?: string;
  readonly max_speed?: string;
  readonly payload?: string;
  readonly reach?: string;
  readonly force?: string;
  readonly dof?: number;
  readonly resolution?: string;
}

/** Main SoulSpec manifest — 30+ fields aggregating all interfaces above */
export interface SoulManifest {
  readonly name: string;
  readonly display_name: string;
  readonly version: string;
  readonly description: string;
  readonly author: Author;
  readonly environment: Environment;
  readonly interaction_mode?: InteractionMode;
  readonly mobility?: Mobility;
  readonly compatibility: Compatibility;
  readonly recommended_skills?: RecommendedSkill[];
  readonly hardware_constraints?: HardwareConstraints;
  readonly safety?: Safety;
  readonly sensors?: Sensor[];
  readonly actuators?: Actuator[];
  readonly files?: SoulFiles;
  readonly disclosure?: Disclosure;
  readonly examples?: SoulExamples;

  // These are file paths resolved at load time — not in the manifest JSON
  readonly soul_path?: string;
  readonly identity_content?: string;
  readonly style_content?: string;
  readonly heartbeat_content?: string;
  readonly agents_content?: string;
  readonly user_template_content?: string;
  readonly examples_good_content?: string;
  readonly examples_bad_content?: string;
}

/** Persisted active soul entry */
export interface ActiveSoul {
  readonly soul: string;
  readonly level: number;
  readonly updatedAt: number;
}

// ── Error Types ──

export class SoulNotFoundError extends Data.TaggedError("SoulNotFoundError")<{
  readonly soulPath: string;
}> {}

export class ManifestParseError extends Data.TaggedError("ManifestParseError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}

export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly path: string;
  readonly cause: unknown;
}> {}

/** Union of all errors that can occur during soul loading */
export type SoulLoadError = SoulNotFoundError | ManifestParseError | FileSystemError;
```

**After this file is created, update `src/services/soul-fs.ts` to import `FileSystemError` and `ManifestParseError` from `../types` instead of local definitions.**

#### Step 9: Create `src/loader.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/loader.ts`:

```typescript
import { Effect, Ref, Option } from "effect";
import { FileSystem } from "@effect/platform";
import type { SoulManifest, SoulLoadError } from "./types";
import { SoulNotFoundError, ManifestParseError } from "./types";
import { expandHome, readJsonFile, readTextFile } from "./services/soul-fs";

/** Soul search paths (with tilde — expanded at runtime) */
const SOUL_SEARCH_PATHS = [
  "~/.pi/agent/souls",
  "~/.openclaw/souls/clawsouls",
  ".pi/souls",
  "./souls",
] as const;

export class SoulSpecLoader extends Effect.Service<SoulSpecLoader>()("app/SoulSpecLoader", {
  effect: Effect.gen(function* () {
    const fs = yield* FileSystem;
    const cache = yield* Ref.make<Map<string, SoulManifest>>(new Map());

    /**
     * Resolve a soul name to its manifest directory path.
     * Supports partial matching: "dev" matches "developer" if unique.
     */
    const resolveSoulPath = (soulName: string): Effect.Effect<string, SoulNotFoundError> => {
      return Effect.gen(function* () {
        // Check exact match first
        for (const base of SOUL_SEARCH_PATHS) {
          const resolvedBase = expandHome(base);
          const exactPath = `${resolvedBase}/${soulName}/soul.json`;
          const exists = yield* fs.exists(exactPath);
          if (exists) {
            return `${resolvedBase}/${soulName}`;
          }
        }

        // Partial matching — scan all souls dirs
        const allSouls = yield* getAllSouls();
        const pattern = new RegExp(soulName, "i");
        const matches = allSouls.filter((s) => pattern.test(s));

        if (matches.length === 0) {
          return yield* Effect.fail(new SoulNotFoundError({ soulPath: soulName }));
        }

        // Return first match (caller can use findMatching for disambiguation)
        return matches[0];
      });
    };

    /**
     * Load a soul manifest with progressive disclosure.
     * Level 1: metadata only (soul.json)
     * Level 2: include identity, style, heartbeat content
     * Level 3: include all content (agents, user_template, examples)
     */
    const load = (
      soulPath: string,
      level: number = 2,
    ): Effect.Effect<SoulManifest, SoulLoadError> => {
      return Effect.gen(function* () {
        // Check cache
        const currentCache = yield* Ref.get(cache);
        const cached = currentCache.get(soulPath);
        if (cached && level <= 2) {
          return cached;
        }

        // Resolve path
        const resolvedDir = yield* resolveSoulPath(soulPath);

        // Read manifest
        const manifestPath = `${resolvedDir}/soul.json`;
        const manifest = yield* readJsonFile<SoulManifest>(fs, manifestPath);

        // Set resolved path
        manifest.soul_path = resolvedDir;

        // Progressive disclosure — load optional files
        if (level >= 2 && manifest.files) {
          const files = manifest.files;
          if (files.identity) {
            manifest.identity_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${files.identity}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
          if (files.style) {
            manifest.style_content = yield* readTextFile(fs, `${resolvedDir}/${files.style}`).pipe(
              Effect.catchAll(() => Effect.succeed(undefined)),
            );
          }
          if (files.heartbeat) {
            manifest.heartbeat_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${files.heartbeat}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
        }

        if (level >= 3 && manifest.files) {
          const files = manifest.files;
          if (files.agents) {
            manifest.agents_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${files.agents}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
          if (files.user_template) {
            manifest.user_template_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${files.user_template}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
          if (manifest.examples?.good) {
            manifest.examples_good_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${manifest.examples.good}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
          if (manifest.examples?.bad) {
            manifest.examples_bad_content = yield* readTextFile(
              fs,
              `${resolvedDir}/${manifest.examples.bad}`,
            ).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
          }
        }

        // Update cache
        yield* Ref.update(cache, (m) => new Map(m).set(soulPath, manifest));

        return manifest;
      });
    };

    /**
     * List all available souls (directory names that contain soul.json).
     */
    const getAllSouls = (): Effect.Effect<string[], never> => {
      return Effect.gen(function* () {
        const seen = new Set<string>();
        const souls: string[] = [];

        for (const base of SOUL_SEARCH_PATHS) {
          try {
            // Use findDirectories from soul-fs
            const { findDirectories } = yield* Effect.sync(() => import("./services/soul-fs"));
            // This is a simpler inline version:
            const resolvedBase = expandHome(base);
            const exists = yield* fs.exists(resolvedBase);
            if (!exists) continue;

            const entries = yield* fs.readDirectory(resolvedBase);
            for (const entry of entries) {
              if (seen.has(entry)) continue;
              const soulJsonPath = `${resolvedBase}/${entry}/soul.json`;
              const hasSoul = yield* fs.exists(soulJsonPath);
              if (hasSoul) {
                seen.add(entry);
                souls.push(entry);
              }
            }
          } catch {
            // Skip inaccessible directories silently (matching ref impl)
            continue;
          }
        }

        return souls;
      });
    };

    /**
     * Find souls matching a regex pattern.
     */
    const findMatchingSouls = (pattern: RegExp): Effect.Effect<string[], never> => {
      return Effect.gen(function* () {
        const all = yield* getAllSouls();
        return all.filter((s) => pattern.test(s));
      });
    };

    return {
      load,
      getAllSouls,
      findMatchingSouls,
      resolveSoulPath,
    } as const;
  }),
  dependencies: [], // FileSystem provided externally via NodeFileSystem.layer
}) {}
```

**Important notes for this file:**

- `Effect.Service` returns the Tag automatically; access via `SoulSpecLoader.Default` for the layer
- The `cache` is a `Ref<Map<string, SoulManifest>>` — mutable state managed via immutable Map updates
- `resolveSoulPath` searches all 4 paths in order, supports partial matching with regex
- File reads use `.pipe(Effect.catchAll(() => Effect.succeed(undefined)))` — optional files failing to load returns `undefined` instead of error
- Avoid circular imports: don't import from `./system-prompt.ts` or `./persistence.ts` here

#### Step 10: Create `src/system-prompt.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/system-prompt.ts`:

```typescript
import type { SoulManifest } from "./types";
import { Environment, InteractionMode } from "./types";

/**
 * Build a system prompt string from a SoulSpec manifest.
 * Pure function — no Effect needed.
 *
 * @param manifest - The loaded soul manifest with optional content fields
 * @param level - Progressive disclosure level (1-3)
 * @param includeIdentity - Whether to include identity content (default: true)
 * @returns Formatted system prompt string
 */
export function buildSystemPrompt(
  manifest: SoulManifest,
  level: number,
  includeIdentity = true,
): string {
  const parts: string[] = [];

  // Title and description
  if (level >= 1) {
    parts.push(`# ${manifest.display_name}\n`);
    if (manifest.description) {
      parts.push(`${manifest.description}\n`);
    }
  }

  // Identity
  if (level >= 2 && includeIdentity && manifest.identity_content) {
    parts.push(`\n\n## Identity\n\n${manifest.identity_content}`);
  }

  // Style
  if (level >= 2 && manifest.style_content) {
    parts.push(`\n\n## Style & Voice\n\n${manifest.style_content}`);
  }

  // Heartbeat
  if (level >= 2 && manifest.heartbeat_content) {
    parts.push(`\n\n## Heartbeat\n\n${manifest.heartbeat_content}`);
  }

  // Agents (level 3)
  if (level >= 3 && manifest.agents_content) {
    parts.push(`\n\n## Available Agents\n\n${manifest.agents_content}`);
  }

  // User template (level 3)
  if (level >= 3 && manifest.user_template_content) {
    parts.push(`\n\n## User Message Template\n\n${manifest.user_template_content}`);
  }

  // Examples (level 3)
  if (level >= 3) {
    if (manifest.examples_good_content) {
      parts.push(`\n\n## Calibration Examples`);
      parts.push(`\n\n### Good Outputs\n\n${manifest.examples_good_content}`);
    }
    if (manifest.examples_bad_content) {
      parts.push(`\n\n### Outputs to Avoid\n\n${manifest.examples_bad_content}`);
    }
  }

  // Environment constraints for non-virtual souls
  if (manifest.environment !== Environment.VIRTUAL) {
    parts.push(`\n\n## Environment`);
    parts.push(`\nYou are an **${manifest.environment}** agent.`);

    if (manifest.interaction_mode && manifest.interaction_mode !== InteractionMode.TEXT) {
      parts.push(`\nPrimary interaction mode: ${manifest.interaction_mode}`);
    }

    if (manifest.hardware_constraints) {
      const hc = manifest.hardware_constraints;
      const caps: string[] = [];
      if (hc.has_display) caps.push("display");
      if (hc.has_speaker) caps.push("speaker");
      if (hc.has_microphone) caps.push("microphone");
      if (hc.has_camera) caps.push("camera");
      if (caps.length > 0) {
        parts.push(`\nHardware: ${caps.join(", ")}`);
      }
    }

    if (manifest.safety?.physical) {
      parts.push(`\nSafety: ${manifest.safety.physical.contact_policy} contact policy`);
    }
  }

  return parts.join("");
}
```

#### Step 11: Create `src/persistence.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/persistence.ts`:

```typescript
import { Effect, Option } from "effect";
import { FileSystem } from "@effect/platform";
import type { ActiveSoul } from "./types";
import { FileSystemError } from "./types";
import { expandHome } from "./services/soul-fs";

/** Persistence file path */
const ACTIVE_SOUL_PATH = "~/.pi/agent/.active-soul.json";

export class ActiveSoulPersistence extends Effect.Service<ActiveSoulPersistence>()(
  "app/ActiveSoulPersistence",
  {
    effect: Effect.gen(function* () {
      const fs = yield* FileSystem;

      /**
       * Save the active soul to disk.
       * Creates the parent directory if it doesn't exist.
       */
      const save = (soulName: string, level: number): Effect.Effect<void, FileSystemError> => {
        return Effect.gen(function* () {
          const filePath = expandHome(ACTIVE_SOUL_PATH);
          const dirPath = filePath.substring(0, filePath.lastIndexOf("/"));

          yield* fs.makeDirectory(dirPath, { recursive: true }).pipe(
            Effect.catchAll(() => Effect.void), // mkdir failure not fatal
          );

          const data: ActiveSoul = {
            soul: soulName,
            level,
            updatedAt: Date.now(),
          };

          yield* fs.writeFileString(filePath, JSON.stringify(data, null, 2));
        }).pipe(
          Effect.catchAll((cause) =>
            Effect.fail(new FileSystemError({ path: ACTIVE_SOUL_PATH, cause })),
          ),
        );
      };

      /**
       * Load the active soul from disk.
       * Returns Option.none() if file doesn't exist or is corrupt.
       */
      const load = (): Effect.Effect<Option.Option<ActiveSoul>, never> => {
        return Effect.gen(function* () {
          const filePath = expandHome(ACTIVE_SOUL_PATH);
          const exists = yield* fs.exists(filePath);
          if (!exists) return Option.none();

          const content = yield* fs.readFileString(filePath);
          try {
            const parsed = JSON.parse(content) as ActiveSoul;
            if (typeof parsed.soul === "string" && typeof parsed.level === "number") {
              return Option.some(parsed);
            }
            return Option.none();
          } catch {
            return Option.none();
          }
        }).pipe(Effect.catchAll(() => Effect.succeed(Option.none<ActiveSoul>())));
      };

      /**
       * Clear (delete) the active soul file.
       */
      const clear = (): Effect.Effect<void, FileSystemError> => {
        return Effect.gen(function* () {
          const filePath = expandHome(ACTIVE_SOUL_PATH);
          yield* fs.remove(filePath).pipe(
            Effect.catchAll(() => Effect.void), // removal failure not fatal
          );
        }).pipe(
          Effect.catchAll((cause) =>
            Effect.fail(new FileSystemError({ path: ACTIVE_SOUL_PATH, cause })),
          ),
        );
      };

      return { save, load, clear } as const;
    }),
    dependencies: [],
  },
) {}
```

**Key decisions:**

- `load()` returns `Effect<Option<ActiveSoul>, never>` — errors are swallowed, missing/corrupt → `Option.none()`
- `save()` creates directory if needed (matching `mkdir -p` behavior in reference impl)
- `clear()` silently ignores missing file (matching reference impl behavior)

#### Step 12: Create `src/tools.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/tools.ts`:

```typescript
import { Effect, ManagedRuntime } from "effect";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SoulSpecLoader } from "./loader";
import { buildSystemPrompt } from "./system-prompt";

/** Application runtime type — created in .pi/extensions/soul.ts */
type AppRuntime = ManagedRuntime.ManagedRuntime<typeof SoulSpecLoader.Default | never>;

/**
 * Register the `load_soul` tool.
 * Loads a SoulSpec persona and builds its system prompt.
 */
export function registerLoadSoulTool(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.registerTool({
    name: "load_soul",
    label: "Load Soul",
    description: "Load a SoulSpec persona and build system prompt. Supports partial matching.",
    parameters: Type.Object({
      soul_name: Type.String({
        description:
          "Name of the soul to load (directory name or path). Supports partial matching: 'dev' matches 'developer'",
      }),
      level: Type.Optional(
        Type.Number({
          description: "Progressive disclosure level (1-3, default 2)",
          default: 2,
        }),
      ),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      try {
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            const soul = yield* loader.load(params.soul_name, params.level ?? 2);
            const systemPrompt = buildSystemPrompt(soul, params.level ?? 2);
            return { soul, systemPrompt };
          }),
        );

        return {
          content: [
            {
              type: "text",
              text: `Soul "${result.soul.display_name}" loaded successfully.\n\nSystem Prompt:\n${result.systemPrompt}`,
            },
          ],
          details: {
            soul: result.soul.name,
            prompt: result.systemPrompt,
            level: params.level ?? 2,
          },
        };
      } catch (error) {
        // Check for soul-not-found with suggestions
        const soulName = params.soul_name;
        if (error instanceof Error && error.message.includes("SoulNotFoundError")) {
          // Try partial matching for suggestions
          try {
            const suggestions = await runtime.runPromise(
              Effect.gen(function* () {
                const loader = yield* SoulSpecLoader;
                const matches = yield* loader.findMatchingSouls(new RegExp(soulName, "i"));
                const all = yield* loader.getAllSouls();
                return { matches, all };
              }),
            );

            if (suggestions.matches.length > 0) {
              const matchList = suggestions.matches.slice(0, 5).join(", ");
              return {
                content: [
                  {
                    type: "text",
                    text: `No exact match found for "${soulName}". Did you mean one of these?\n\n${matchList}\n\nTry one of these exact names, or use a more specific pattern.`,
                  },
                ],
                isError: true,
              };
            }

            if (suggestions.all.length > 0) {
              const soulList = suggestions.all.slice(0, 10).join(", ");
              return {
                content: [
                  {
                    type: "text",
                    text: `No soul found matching "${soulName}".\n\nAvailable souls:\n\n${soulList}\n\nUse /souls to see all available souls, or try a partial match like 'dev' or 'assist'.`,
                  },
                ],
                isError: true,
              };
            }
          } catch {
            // Fall through to generic error
          }
        }

        return {
          content: [{ type: "text", text: `Error loading soul: ${error}` }],
          isError: true,
        };
      }
    },
  });
}

/**
 * Register the `list_souls` tool.
 * Lists all available SoulSpec personas.
 */
export function registerListSoulsTool(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.registerTool({
    name: "list_souls",
    label: "List Souls",
    description: "List all available SoulSpec personas",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, _ctx) {
      try {
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            return yield* loader.getAllSouls();
          }),
        );

        if (result.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "No souls found. Create a souls/ directory with soul.json files.",
              },
            ],
          };
        }

        // Build a response with soul names
        let response = "Available souls:\n\n";
        for (const soulName of result) {
          response += `- ${soulName}\n`;
        }

        return {
          content: [{ type: "text", text: response }],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error listing souls: ${error}` }],
          isError: true,
        };
      }
    },
  });
}

/**
 * Register the `soul_info` tool.
 * Gets detailed info about a specific soul.
 */
export function registerSoulInfoTool(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.registerTool({
    name: "soul_info",
    label: "Soul Info",
    description: "Get detailed information about a loaded soul",
    parameters: Type.Object({
      soul_name: Type.String({
        description: "Name of the soul to get info for",
      }),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      try {
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            const soul = yield* loader.load(params.soul_name, 1);
            return soul;
          }),
        );

        return {
          content: [
            {
              type: "text",
              text: [
                `**${result.display_name}** (${result.name})`,
                `Version: ${result.version}`,
                `Author: ${result.author.name}`,
                `Description: ${result.description}`,
                `Environment: ${result.environment}`,
                result.interaction_mode ? `Interaction: ${result.interaction_mode}` : null,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error getting soul info: ${error}` }],
          isError: true,
        };
      }
    },
  });
}
```

**Important patterns:**

- Each tool is registered via a separate function that takes `pi` and `runtime`
- The `AppRuntime` type is `ManagedRuntime<Effect.Effect.Context<ReturnType<typeof SoulSpecLoader.load>>>` — use `typeof SoulSpecLoader.Default` simplified type
- Outer try-catch catches `Effect.fail` converted to thrown exceptions by `runtime.runPromise`
- The `soul_info` tool loads at level 1 (metadata only) for performance

#### Step 13: Create `src/commands.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/commands.ts`:

```typescript
import { Effect, ManagedRuntime } from "effect";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { SoulSpecLoader } from "./loader";
import { ActiveSoulPersistence } from "./persistence";
import { buildSystemPrompt } from "./system-prompt";

/** Application runtime type */
type AppRuntime = ManagedRuntime.ManagedRuntime<
  typeof SoulSpecLoader.Default | typeof ActiveSoulPersistence.Default
>;

/**
 * Register the `/souls` command.
 * Lists all available souls.
 */
export function registerSoulsCommand(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.registerCommand("souls", {
    description: "List all available SoulSpec personas",
    handler: async (_args: string, _ctx: ExtensionCommandContext) => {
      try {
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            return yield* loader.getAllSouls();
          }),
        );

        if (result.length === 0) {
          console.log("No souls found. Create a souls/ directory with soul.json files.");
          return;
        }

        console.log("Available souls:");
        for (const soul of result) {
          console.log(`  - ${soul}`);
        }
      } catch (error) {
        console.error(`Error listing souls: ${error}`);
      }
    },
  });
}

/**
 * Parse /soul command arguments.
 * Supports: soulname, soulname --level N, --help, off|clear|none|default
 */
function parseSoulCommandArgs(args: string): {
  action: "activate" | "deactivate" | "help";
  soulName?: string;
  level: number;
} {
  const trimmed = args.trim();

  // Help
  if (trimmed === "--help" || trimmed === "-h") {
    return { action: "help", level: 2 };
  }

  // Deactivate
  if (["off", "clear", "none", "default"].includes(trimmed)) {
    return { action: "deactivate", level: 2 };
  }

  // Parse soulname [--level N]
  const levelMatch = trimmed.match(/^(.+?)\s+--level\s+(\d+)$/);
  if (levelMatch) {
    return {
      action: "activate",
      soulName: levelMatch[1].trim(),
      level: parseInt(levelMatch[2], 10),
    };
  }

  // Soul name only
  return {
    action: "activate",
    soulName: trimmed,
    level: 2,
  };
}

/**
 * Register the `/soul` command.
 * Activate, deactivate, or get info about a soul.
 */
export function registerSoulCommand(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.registerCommand("soul", {
    description:
      "Activate a soul (/soul <name> [--level N]) or deactivate (/soul off|clear|none|default). Use /soul --help for details.",
    getArgumentCompletions: async (prefix: string) => {
      try {
        const souls = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            return yield* loader.getAllSouls();
          }),
        );

        return souls
          .filter((s) => s.startsWith(prefix))
          .map((s) => ({
            text: s,
            description: `Load soul: ${s}`,
            type: "parameter" as const,
          }));
      } catch {
        return null;
      }
    },
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const parsed = parseSoulCommandArgs(args);

      if (parsed.action === "help") {
        console.log(
          [
            "Usage: /soul <name> [--level N]",
            "       /soul off|clear|none|default",
            "",
            "Load and activate a SoulSpec persona.",
            "  --level N    Progressive disclosure level (1-3, default 2)",
            "",
            "Examples:",
            "  /soul developer",
            "  /soul developer --level 3  (full disclosure)",
            "  /soul off                   (deactivate current soul)",
          ].join("\n"),
        );
        return;
      }

      if (parsed.action === "deactivate") {
        try {
          await runtime.runPromise(
            Effect.gen(function* () {
              const persistence = yield* ActiveSoulPersistence;
              yield* persistence.clear();
            }),
          );
          console.log("Soul deactivated.");
        } catch (error) {
          console.error(`Error deactivating soul: ${error}`);
        }
        return;
      }

      // Activate
      if (!parsed.soulName) {
        console.log("Please specify a soul name. Use /soul --help for details.");
        return;
      }

      try {
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            const persistence = yield* ActiveSoulPersistence;
            const manifest = yield* loader.load(parsed.soulName!, parsed.level);
            const systemPrompt = buildSystemPrompt(manifest, parsed.level);
            yield* persistence.save(manifest.name, parsed.level);
            return { manifest, systemPrompt };
          }),
        );

        console.log(`Soul "${result.manifest.display_name}" activated (level ${parsed.level}).`);

        // Inject system message — use pi.sendMessage imperatively
        pi.sendMessage(
          {
            customType: "soul_activated",
            content: `**Soul Activated: ${result.manifest.display_name}**\n\n${result.systemPrompt}`,
            display: {
              title: `Soul Activated: ${result.manifest.display_name}`,
              summary: `Level ${parsed.level}`,
            },
            details: {
              soul: result.manifest.name,
              prompt: result.systemPrompt,
              level: parsed.level,
            },
          },
          { triggerTurn: false },
        );
      } catch (error) {
        console.error(`Error activating soul: ${error}`);
      }
    },
  });
}
```

**Important:** `pi.sendMessage` is called imperatively outside Effect.gen — this is correct (mixed-environment bridging).

#### Step 14: Create `src/events.ts`

Create `/Users/pc/Developer/projects/pi-soul-agent/src/events.ts`:

```typescript
import { Effect, ManagedRuntime, Option } from "effect";
import type {
  ExtensionAPI,
  ExtensionContext,
  ResourcesDiscoverResult,
} from "@earendil-works/pi-coding-agent";
import { SoulSpecLoader } from "./loader";
import { ActiveSoulPersistence } from "./persistence";
import { expandHome } from "./services/soul-fs";

/** Application runtime type */
type AppRuntime = ManagedRuntime.ManagedRuntime<
  typeof SoulSpecLoader.Default | typeof ActiveSoulPersistence.Default
>;

/**
 * Register the `session_start` event handler.
 * Checks for a persisted active soul and preloads it.
 */
export function registerSessionStartHandler(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.on("session_start", async (_event) => {
    try {
      const activeSoul = await runtime.runPromise(
        Effect.gen(function* () {
          const persistence = yield* ActiveSoulPersistence;
          return yield* persistence.load();
        }),
      );

      if (Option.isSome(activeSoul)) {
        const { soul: soulName, level } = activeSoul.value;

        // Preload the persisted active soul
        await runtime.runPromise(
          Effect.gen(function* () {
            const loader = yield* SoulSpecLoader;
            yield* loader.load(soulName, level);
          }),
        );

        Effect.logDebug("events", `Preloaded active soul: ${soulName} (level ${level})`);
      }
    } catch (error) {
      Effect.logDebug("events", `Error in session_start: ${error}`);
    }
  });
}

/**
 * Register the `resources_discover` event handler.
 * Returns soul directories as prompt paths for resource discovery.
 */
export function registerResourcesDiscoverHandler(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.on("resources_discover", async (_event, _ctx) => {
    try {
      const result: ResourcesDiscoverResult = {
        promptPaths: [
          expandHome("~/.pi/agent/souls"),
          expandHome("~/.openclaw/souls/clawsouls"),
          ".pi/souls",
          "./souls",
        ],
      };
      return result;
    } catch (error) {
      Effect.logDebug("events", `Error in resources_discover: ${error}`);
      return { promptPaths: [] };
    }
  });
}

/**
 * Register the `before_agent_start` event handler.
 * Injects active soul prompt into the system prompt.
 */
export function registerBeforeAgentStartHandler(pi: ExtensionAPI, runtime: AppRuntime): void {
  pi.on("before_agent_start", async (_event, _ctx) => {
    try {
      const activeSoul = await runtime.runPromise(
        Effect.gen(function* () {
          const persistence = yield* ActiveSoulPersistence;
          return yield* persistence.load();
        }),
      );

      if (!Option.isSome(activeSoul)) return;

      const { soul: soulName, level } = activeSoul.value;

      const result = await runtime.runPromise(
        Effect.gen(function* () {
          const loader = yield* SoulSpecLoader;
          const manifest = yield* loader.load(soulName, level);
          const { buildSystemPrompt } = yield* Effect.sync(() => import("./system-prompt"));
          const systemPrompt = buildSystemPrompt(manifest, level);
          return { systemPrompt };
        }),
      );

      return {
        systemPrompt: result.systemPrompt,
      };
    } catch (error) {
      Effect.logDebug("events", `Error in before_agent_start: ${error}`);
      return;
    }
  });
}
```

**Important notes:**

- `before_agent_start` must return `{ systemPrompt: string }` or `void`
- `resources_discover` must return `{ promptPaths: string[] }` (with `skillPaths` and `themePaths` as optional entries)
- The `pi.on` handlers are imperative async functions — `runtime.runPromise` bridges Effect inside them

#### Step 15: Wire everything in `.pi/extensions/soul.ts`

Replace the stub from Step 7 with the full wiring:

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Effect, ManagedRuntime, Layer } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
import { LoggerLayer } from "../../src/logger";
import { SoulSpecLoader } from "../../src/loader";
import { ActiveSoulPersistence } from "../../src/persistence";
import { registerLoadSoulTool, registerListSoulsTool, registerSoulInfoTool } from "../../src/tools";
import { registerSoulsCommand, registerSoulCommand } from "../../src/commands";
import {
  registerSessionStartHandler,
  registerResourcesDiscoverHandler,
  registerBeforeAgentStartHandler,
} from "../../src/events";

/**
 * Application layer stack.
 * Order matters: LoggerLayer first, then services, then platform.
 */
const AppLayer = Layer.mergeAll(
  LoggerLayer,
  SoulSpecLoader.Default,
  ActiveSoulPersistence.Default,
  NodeFileSystem.layer,
);

/**
 * Managed runtime — created once, reused across all handlers.
 */
const runtime = ManagedRuntime.make(AppLayer);

/**
 * Pi Soul Agent Extension Entry Point
 *
 * @param pi - The Pi Coding Agent Extension API
 */
export default function (pi: ExtensionAPI) {
  Effect.logDebug("soul", "SoulSpec extension loading...");

  // Register tools
  registerLoadSoulTool(pi, runtime);
  registerListSoulsTool(pi, runtime);
  registerSoulInfoTool(pi, runtime);

  // Register commands
  registerSoulsCommand(pi, runtime);
  registerSoulCommand(pi, runtime);

  // Register event handlers
  registerSessionStartHandler(pi, runtime);
  registerResourcesDiscoverHandler(pi, runtime);
  registerBeforeAgentStartHandler(pi, runtime);

  Effect.logDebug("soul", "SoulSpec extension loaded successfully.");
}
```

---

## Key Design Decisions and Patterns

### Pattern: Effect → Imperative Bridge

All tool `execute()` handlers, command `handler()` callbacks, and event handlers are **imperative async functions**. Effects are run via `runtime.runPromise(effect)` which converts Effect failures to thrown exceptions. The outer `try-catch` in each handler converts Effect.fail → `{ isError: true }` result.

### Pattern: Service Layer Stack

```
LoggerLayer
├── SoulSpecLoader.Default
│   └── Ref<Map<string, SoulManifest>> (cache)
├── ActiveSoulPersistence.Default
│   └── ActiveSoul persistence at ~/.pi/agent/.active-soul.json
└── NodeFileSystem.layer
    └── @effect/platform FileSystem
```

### Pattern: Error Handling

- `Data.TaggedError` classes for domain errors (SoulNotFoundError, ManifestParseError, FileSystemError)
- `Effect.catchAll` / `Effect.catchTag` for recovery inside Effect.gen
- Outer `try-catch` only at the imperative boundary (tool/command/event handlers)
- Errors from optional file reads are silently swallowed (`.pipe(Effect.catchAll(() => Effect.succeed(undefined)))`)

### Pattern: Cache Strategy

- `Ref<Map<string, SoulManifest>>` for the manifest cache
- Cache populated on `load()` — re-reads for level >= 3 (full disclosure)
- `Ref.update()` for immutable Map mutations

### Pattern: Path Handling

- Tilde expansion (`expandHome()`) is a sync boundary function using `process.env.HOME`
- All paths expanded before passing to `@effect/platform` FileSystem methods
- Path concatenation uses string interpolation (`${base}/${name}/soul.json`)
- No `path.join` — avoid `node:path` import entirely

---

## Forbidden Patterns and Must-Follow Rules

### MUST

- [ ] Use `Effect.Service` for all services — never `Context.Tag` for new code
- [ ] Use `Effect.gen(function* () { ... })` for Effect composition
- [ ] Use `yield*` (never `yield`) inside Effect.gen
- [ ] Use `return yield* Effect.fail(...)` for explicit error termination
- [ ] Use `import type { ... }` for type-only imports
- [ ] Use `const` objects with `type` aliases instead of `enum`
- [ ] Prefer `"` over `'` for strings (match existing code style)
- [ ] Use `as const` for string literal const objects
- [ ] Use `readonly` on all interface/class properties where possible
- [ ] Use `bun add` for all dependency installation

### MUST NOT

- [ ] No `try-catch` inside `Effect.gen` blocks
- [ ] No `as any`, `as never`, `as unknown` type assertions
- [ ] No `yield` (without `*`) inside `Effect.gen`
- [ ] No `enum` keyword
- [ ] No `node:fs`, `node:path`, `node:os` imports
- [ ] No edits to `src/.source/soul.ts` (read-only reference)
- [ ] No `npm install` — must use `bun add`
- [ ] No speculative features or abstractions beyond the reference impl
- [ ] No changes to external API contracts (tool names, param shapes, return shapes, event shapes, persistence file format)

---

## Validation Commands

### After TP-001

```bash
# Verify scaffold files are deleted
ls src/                              # No main.ts, counter.ts, style.css, assets/
ls src/shared/ 2>/dev/null || true   # Should not exist or be empty
cat src/logger.ts                    # Logger module exists
cat src/services/soul-fs.ts          # FS helpers exist
cat .pi/extensions/soul.ts           # Stub entry point exists

# Verify deps installed
ls node_modules/effect/package.json
ls node_modules/@effect/platform/package.json
ls node_modules/@effect/platform-node/package.json

# Verify type checking passes
vp check                             # Zero errors
```

### After TP-002

```bash
# Verify all files exist
ls src/types.ts src/loader.ts src/system-prompt.ts src/persistence.ts
ls src/tools.ts src/commands.ts src/events.ts
cat .pi/extensions/soul.ts           # Full wiring

# Full validation
vp check --fix                       # Lint + type check + auto-fix
vp test                              # Must not error (no tests yet)

# Manual smoke test — verify extension loads
bun node -e "
  const mock = {
    registerTool: (t) => console.log('Registered tool:', t.name),
    registerCommand: (n, o) => console.log('Registered command:', n),
    on: (e) => console.log('Registered event:', e),
    sendMessage: () => {},
  };
  import('./.pi/extensions/soul.ts').then(m => {
    m.default(mock);
    console.log('SUCCESS: Extension loaded without errors');
  }).catch(e => {
    console.error('FAILED:', e);
    process.exit(1);
  });
"
```

---

## Critical Edge Cases and Gotchas

### 1. Tilde Expansion

`@effect/platform` FileSystem does NOT handle `~` in paths. **Always call `expandHome()`** on soul search paths, persistence paths, and any user-provided paths before passing to FileSystem methods.

### 2. Optional File Reads

The reference impl uses `try-catch` around optional file reads (identity, style, heartbeat, agents, user_template, examples). In Effect TS, use:

```typescript
const content =
  yield * readTextFile(fs, path).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
```

### 3. `runtime.runPromise` Throws on Effect.fail

`ManagedRuntime.runPromise(effect)` converts `Effect.fail` into a thrown JavaScript exception. The outer `try-catch` in tool/command/event handlers is the correct place to catch these and convert to `{ isError: true }`. Do NOT catch inside Effect.gen.

### 4. Circular Import Risk

Do not import `system-prompt.ts` or `tools.ts` from `loader.ts`. The dependency graph should be:

```
types.ts ← soul-fs.ts ← loader.ts ← tools.ts ← .pi/extensions/soul.ts
                          loader.ts ← system-prompt.ts ← tools.ts
                          persistence.ts ← .pi/extensions/soul.ts
```

### 5. `Effect.Service` Default Layer Naming

The `Effect.Service` pattern auto-generates `.Default` as the layer. The `dependencies` array in options is for service-to-service deps. Platform deps (like `NodeFileSystem.layer`) are provided at top-level layer merge — NOT in `dependencies`.

### 6. `verbatimModuleSyntax` with Effect

- `import { FileSystem } from "@effect/platform"` — FileSystem is a `Context.Tag` type; can use regular `import` or `import type`
- `import { Effect } from "effect"` — Effect class, must use regular `import`
- `import type { SoulManifest } from "./types"` — interfaces only, use `import type`
- Rule: Use `import type` when the imported symbols are only used as types (interfaces, type aliases). Use regular `import` for runtime values (classes, functions, objects).

### 7. `Effect.gen` Return Type Inference

`Effect.gen(function* () { ... })` infers return type from the last expression. If the last expression is `yield* something`, the return type is the `A` type of that effect. Use explicit `return` for clarity:

```typescript
const program = Effect.gen(function* () {
  const result = yield* someEffect;
  return result; // explicit
});
```

### 8. `ManagerRuntime` Type Signature

`ManagedRuntime<R>` where `R` is the effect requirement type (the service tags). Simplified:

```typescript
type AppRuntime = ManagedRuntime.ManagedRuntime<
  SoulSpecLoader | ActiveSoulPersistence | FileSystem
>;
```

Use the concrete layer type from `typeof SoulSpecLoader.Default` for precision, or just `ManagedRuntime.ManagedRuntime<any>` for simplicity in the handoff files.

### 9. `Type.Optional` in TypeBox

The reference impl uses `Type.Optional(Type.Number({ default: 2 }))`. TypeBox's `Optional` creates an optional property. The `default` is metadata only — the caller must provide the default. In tool execute handlers, use `params.level ?? 2`.

### 10. Event Handler Return Types

- `session_start`: return `void` (or `Promise<void>`)
- `resources_discover`: return `{ skillPaths?: string[], promptPaths?: string[], themePaths?: string[] } | void`
- `before_agent_start`: return `{ systemPrompt?: string; message?: Pick<CustomMessage, ...> } | void`

---

## Import Path Reference Summary

| Module           | Import Path                          | Example                                                                     |
| ---------------- | ------------------------------------ | --------------------------------------------------------------------------- |
| Effect           | `"effect"`                           | `import { Effect, Layer, Ref, Option, Data, ManagedRuntime } from "effect"` |
| FileSystem       | `"@effect/platform"`                 | `import type { FileSystem } from "@effect/platform"`                        |
| NodeFileSystem   | `"@effect/platform-node"`            | `import { NodeFileSystem } from "@effect/platform-node"`                    |
| ExtensionAPI     | `"@earendil-works/pi-coding-agent"`  | `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"`       |
| TypeBox          | `"typebox"`                          | `import { Type } from "typebox"`                                            |
| Effect/Logger    | `"effect"`                           | `import { Logger, LogLevel } from "effect"`                                 |
| Soul types       | `"./types"` or `"../types"`          | `import type { SoulManifest } from "../types"`                              |
| Soul loader      | `"./loader"` or `"../../src/loader"` | `import { SoulSpecLoader } from "../../src/loader"`                         |
| Soul persistence | `"./persistence"`                    | `import { ActiveSoulPersistence } from "./persistence"`                     |
| FS helpers       | `"./services/soul-fs"`               | `import { expandHome, readJsonFile } from "./services/soul-fs"`             |
| Logger layer     | `"./logger"` or `"../../src/logger"` | `import { LoggerLayer } from "../../src/logger"`                            |
| System prompt    | `"./system-prompt"`                  | `import { buildSystemPrompt } from "./system-prompt"`                       |

---

**End of handoff plan. The above is self-contained — a competent developer needs no other documents to execute both tasks.**
