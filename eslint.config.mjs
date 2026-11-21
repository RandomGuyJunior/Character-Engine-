/**
 * Repository-wide semantic safety rules.
 *
 * TypeScript's strict compiler checks types; Prettier checks layout.
 * ESLint catches structurally risky or confusing constructs that formatting
 * alone cannot fix. Rules apply equally to source, browser code and tests.
 */
import typescriptParser from '@typescript-eslint/parser';

const qualityRules = {
  curly: ['error', 'all'],
  'no-debugger': 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-unsafe-finally': 'error',
  'no-duplicate-case': 'error',
  'no-dupe-args': 'error',
  'no-unreachable': 'error',
  'no-self-assign': 'error',
  'no-constant-binary-expression': 'error',
  'no-fallthrough': 'error'
};

export default [
  {
    ignores: ['node_modules/**', 'dist/**', 'coverage/**']
  },
  {
    files: ['**/*.{js,mjs,ts}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: qualityRules
  },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: typescriptParser }
  }
];
