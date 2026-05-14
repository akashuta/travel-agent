import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import functional from 'eslint-plugin-functional';

const restrictedSyntax = [
  {
    selector: 'ClassDeclaration',
    message: 'No classes — use module-level functions and types.',
  },
  {
    selector: 'ClassExpression',
    message: 'No classes — use module-level functions and types.',
  },
  {
    selector: 'ThisExpression',
    message: 'No `this` — functional style only.',
  },
  {
    selector: 'Decorator',
    message: 'No decorators.',
  },
  {
    selector: 'TSEnumDeclaration',
    message: 'Use string-literal unions, not enums.',
  },
];

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      '*.config.js',
      '*.config.ts',
      '.claude/**',
      'docs/**',
    ],
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      functional,
    },
    rules: {
      'no-restricted-syntax': ['error', ...restrictedSyntax],
      'no-param-reassign': ['error', { props: true }],
      'prefer-const': 'error',
      'no-var': 'error',
      'no-inline-comments': 'error',
      'max-lines': ['error', { max: 200, skipBlankLines: true, skipComments: true }],
      'functional/no-classes': 'error',
      'functional/no-this-expressions': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      'no-restricted-syntax': ['error', ...restrictedSyntax],
      'prefer-const': 'error',
      'no-var': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
];
