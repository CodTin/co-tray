import { defineConfig } from 'vite-plus'

const ignorePatterns = [
  '.agents/**',
  '.claude/**',
  '.codex/**',
  '.gemini/**',
  'AGENTS.md',
  'GEMINI.md',
  'skills-lock.json',
  'opencode.jsonc',
  '.mcp.json',
  '**/.hutch/**',
  '**/.sdk-types/**',
  '**/.cottontail-tmp/**',
  '**/build/**',
  '**/dist/**',
  'pnpm-lock.yaml',
]
export default defineConfig({
  fmt: { singleQuote: true, semi: false, ignorePatterns },
  lint: {
    ignorePatterns,
    plugins: ['typescript', 'unicorn', 'oxc', 'react', 'jsx-a11y'],
    options: { typeAware: true },
    rules: {
      'react/rules-of-hooks': 'error',
      'react/exhaustive-deps': 'error',
      'react/jsx-key': 'error',
      'jsx-a11y/alt-text': 'error',
      'jsx-a11y/anchor-is-valid': 'error',
      'jsx-a11y/label-has-associated-control': 'error',
      'typescript/no-floating-promises': 'error',
      'typescript/no-misused-promises': 'error',
    },
  },
  run: { cache: true },
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.{ts,tsx}'],
    },
    projects: [
      {
        test: {
          name: 'workspace',
          include: ['packages/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'scripts/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'components',
          environment: 'jsdom',
          include: ['packages/**/*.test.tsx', 'apps/web/src/**/*.test.tsx'],
        },
      },
      './apps/desktop/vite.config.ts',
    ],
  },
})
