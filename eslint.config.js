import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'spike-kit/**', 'coverage/**', 'app/.forge/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        Buffer: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  {
    // packages/rules must stay pure: no Forge, DB drivers or network code.
    files: ['packages/rules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@forge/*',
            'better-sqlite3',
            'pg',
            '@duckdb/*',
            'duckdb',
            'node:http',
            'node:https',
            'node:net',
            'express',
            'undici',
          ],
        },
      ],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'packages/rules must not do network I/O.' }],
    },
  },
);
