import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const frontend = ['frontend/src/**/*.{ts,tsx}'];
const unused = ['error', { args: 'none', caughtErrors: 'none' }];

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  {
    ...js.configs.recommended,
    files: [
      'src/**/*.js',
      'scripts/**/*.js',
      'tests/**/*.js',
      'frontend/scripts/**/*.mjs',
      'eslint.config.js'
    ],
    languageOptions: { globals: globals.node },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': unused }
  },
  {
    files: ['frontend/scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } }
  },
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: frontend })),
  {
    files: frontend,
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { '@typescript-eslint/no-unused-vars': unused }
  }
];
