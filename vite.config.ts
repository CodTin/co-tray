import { defineConfig } from "vite-plus"

const ignorePatterns = [
  ".agents/**",
  ".claude/**",
  ".codex/**",
  ".gemini/**",
  "AGENTS.md",
  "GEMINI.md",
  "skills-lock.json",
  "opencode.jsonc",
  ".mcp.json",
  "**/.hutch/**",
  "**/.sdk-types/**",
  "**/.cottontail-tmp/**",
  "**/build/**",
  "**/dist/**",
  "pnpm-lock.yaml",
]
export default defineConfig({
  fmt: {
    singleQuote: false,
    semi: false,
    sortImports: {},
    sortTailwindcss: { stylesheet: "./packages/ui/src/theme.css", functions: ["cn"] },
    ignorePatterns,
  },
  lint: {
    ignorePatterns,
    plugins: ["typescript", "unicorn", "oxc", "react", "jsx-a11y", "import"],
    options: { typeAware: true },
    rules: {
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "error",
      "react/jsx-key": "error",
      "jsx-a11y/alt-text": "error",
      "jsx-a11y/anchor-is-valid": "error",
      "jsx-a11y/label-has-associated-control": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "import/newline-after-import": "error",
    },
  },
  run: { cache: true },
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["packages/*/src/**/*.{ts,tsx}", "apps/*/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}"],
    },
    projects: [
      {
        test: {
          name: "workspace",
          include: [
            "packages/*/tests/unit/**/*.test.ts",
            "apps/web/tests/unit/**/*.test.ts",
            "tests/unit/**/*.test.ts",
          ],
        },
      },
      {
        test: {
          name: "components",
          environment: "jsdom",
          include: ["packages/*/tests/unit/**/*.test.tsx", "apps/web/tests/unit/**/*.test.tsx"],
        },
      },
      "./apps/desktop/vite.config.ts",
    ],
  },
})
