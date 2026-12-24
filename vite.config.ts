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
        rules: { "no-restricted-properties": ["error", { property: "skip" }] },
      },
      {
        files: ["src/**", ".pi/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@oh-my-pi/pi-coding-agent",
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
