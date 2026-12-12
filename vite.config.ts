import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

const generatedIgnorePatterns = [
  "**/dist/**",
  "**/build/**",
  "**/artifacts/**",
  "**/.turbo/**",
  "**/.hutch/**",
  "**/.cottontail-tmp/**",
  "**/coverage/**",
  "**/playwright-report/**",
  "**/test-results/**",
];

export default defineConfig({
  test: {
    projects: ["apps/*/vite.config.ts", "packages/*/vite.config.ts"],
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    printWidth: 100,
    tabWidth: 2,
    semi: true,
    singleQuote: false,
    trailingComma: "all",
    endOfLine: "lf",
    sortImports: true,
    sortPackageJson: true,
    sortTailwindcss: {
      stylesheet: "./packages/tailwind-config/styles.css",
      functions: ["cn"],
    },
    ignorePatterns: [...generatedIgnorePatterns, "pnpm-lock.yaml"],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, ...generatedIgnorePatterns],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "no-console": ["error", { allow: ["warn", "error"] }],
      "typescript/no-non-null-assertion": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      {
        files: [
          "apps/web/src/**/*.{ts,tsx}",
          "apps/desktop/src/mainview/**/*.{ts,tsx}",
          "packages/ui/src/**/*.{ts,tsx}",
        ],
        rules: {
          "@typescript-eslint/no-misused-promises": [
            "error",
            { checksVoidReturn: { attributes: false } },
          ],
        },
      },
      {
        files: ["apps/desktop/src/bun/**/*.ts"],
        rules: {
          "no-console": "off",
        },
      },
    ],
  },
  run: {
    cache: true,
  },
});
