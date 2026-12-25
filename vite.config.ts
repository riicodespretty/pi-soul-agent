import ultraciteFmt from "ultracite/oxfmt";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import { jsPluginSettings, selectJsPlugins } from "ultracite/oxlint/js-plugins";
import landmines from "ultracite/oxlint/landmines";
import vitest from "ultracite/oxlint/vitest";
import { defineConfig } from "vite-plus";

const jsPlugins = selectJsPlugins(["github", "jsdoc-js", "sonarjs", "tsdoc"]);

const documentation = jsPlugins.overrides?.find(
  ({ rules }) => "tsdoc/syntax" in (rules ?? {})
);

const documentationRules = documentation?.rules ?? {};

const sharedPlugins = {
  ...jsPlugins,
  overrides: jsPlugins.overrides?.filter(
    (override) => override !== documentation
  ),
};

const coreRules = new Map(Object.entries(core.rules ?? {}));

const SOURCE_FILES = [".pi/**/*.ts", "src/**/*.ts"];

const TEST_FILES = ["**/*.test.ts", "**/*.test-utils.ts", "test/**/*.ts"];

const REAL_SIGNAL =
  "Await the real event, promise or process, and do not poll or sleep.";

const REAL_TIME = "A real OMP session runs in real time.";

export default defineConfig({
  fmt: {
    ...ultraciteFmt,
    ignorePatterns: [
      ...(ultraciteFmt.ignorePatterns ?? []),
      ".agents/**",
      "AGENTS.md",
      "docs/history-*/**",
      "docs/reviews/**",
      "src/.effect/**",
      "src/.source/**",
      "test/fixtures/**",
    ],
  },
  lint: {
    categories: { correctness: "warn", suspicious: "warn" },
    env: core.env,
    extends: [core, vitest, sharedPlugins, landmines, antiSlop],
    ignorePatterns: [
      ...(core.ignorePatterns ?? []),
      ".agents/**",
      "src/.effect/**",
      "src/.source/**",
    ],
    jsPlugins: [...(jsPlugins.jsPlugins ?? []), ...(landmines.jsPlugins ?? [])],
    options: { denyWarnings: true, typeAware: true, typeCheck: true },
    overrides: [
      {
        files: SOURCE_FILES,
        rules: {
          ...documentationRules,
          "jsdoc/require-param": "off",
          "jsdoc/require-returns": "off",
        },
      },
      {
        files: TEST_FILES,
        rules: Object.fromEntries(
          Object.keys(documentationRules).map((rule) => [
            rule,
            coreRules.get(rule) ?? "off",
          ])
        ),
      },
      {
        files: ["src/errors.ts"],
        rules: { "max-classes-per-file": ["error", 3] },
      },
      {
        files: SOURCE_FILES,
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  allowTypeImports: true,
                  group: ["@oh-my-pi/**"],
                  message:
                    "Use `import type`. The code must not depend on OMP supplying it.",
                },
              ],
            },
          ],
        },
      },
      {
        files: TEST_FILES,
        plugins: ["vitest"],
        rules: {
          "no-restricted-properties": [
            "error",
            ...["skip", "skipIf", "runIf", "todo", "only"].map((property) => ({
              property,
            })),
            { message: REAL_SIGNAL, object: "expect", property: "poll" },
            { message: REAL_SIGNAL, property: "clock" },
            { message: REAL_SIGNAL, property: "waitForTimeout" },
          ],
          "vitest/no-restricted-vi-methods": [
            "error",
            { waitFor: REAL_SIGNAL, waitUntil: REAL_SIGNAL },
          ],
          "vitest/no-standalone-expect": [
            "error",
            { additionalTestBlockFunctions: ["it.effect"] },
          ],
        },
      },
      {
        files: ["test/**/*.ts"],
        rules: {
          "vitest/no-restricted-vi-methods": [
            "error",
            {
              advanceTimersByTime: REAL_TIME,
              advanceTimersByTimeAsync: REAL_TIME,
              runAllTimers: REAL_TIME,
              runAllTimersAsync: REAL_TIME,
              setSystemTime: REAL_TIME,
              useFakeTimers: REAL_TIME,
              waitFor: REAL_SIGNAL,
              waitUntil: REAL_SIGNAL,
            },
          ],
        },
      },
    ],
    plugins: [...(core.plugins ?? []), "vitest"],
    rules: {
      complexity: ["error", 15],
      "max-lines": [
        "error",
        { max: 500, skipBlankLines: true, skipComments: true },
      ],
      "sonarjs/cognitive-complexity": ["error", 15],
      "typescript/no-unsafe-type-assertion": "off",
    },
    settings: jsPluginSettings,
  },
  staged: {
    "*": "vp check --fix",
  },
  test: {
    coverage: {
      exclude: ["**/*.test.ts", "**/*.test-utils.ts", "**/*.fixture.ts"],
      include: SOURCE_FILES,
      provider: "v8",
      reportOnFailure: true,
      reporter: ["text", "json-summary", "json"],
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
    exclude: [
      ".stryker-tmp/**",
      "src/.**/**/*",
      "node_modules/**/*",
      ...(process.env.STRYKER_MUTATOR_WORKER === undefined ? [] : ["test/**"]),
    ],
  },
});
