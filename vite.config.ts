import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  test: {
    exclude: ["src/.**/**/*", "node_modules/**/*"],
  },
  fmt: {},
  lint: {
    categories: { correctness: "error" },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        files: ["tests/**"],
        rules: {
          "no-restricted-properties": [
            "error",
            ...["skip", "skipIf", "runIf", "todo", "only"].map((property) => ({ property })),
          ],
        },
      },
      {
        files: ["src/**", ".pi/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["@oh-my-pi/**"],
                  allowTypeImports: true,
                  message: "Use `import type`. The code must not depend on OMP supplying it.",
                },
              ],
            },
          ],
        },
      },
    ],
  },
});
