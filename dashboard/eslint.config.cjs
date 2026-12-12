/**
 * dashboard/eslint.config.cjs
 *
 * ESLint 9 flat config for @noesis/dashboard (Potato Method audit Recommended Order #3).
 * Enforces zero @ts-ignore / @ts-expect-error comments, zero `any` type escapes,
 * and core correctness rules across dashboard/src product TypeScript & TSX modules.
 */
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');

module.exports = [
    {
        ignores: [
            '.next/**',
            'node_modules/**',
            'test/**',
            'tests/**',
            'src/test/**',
            'src/**/*.test.ts',
            'src/**/*.test.tsx',
            'src/**/*.spec.ts',
            'src/**/*.spec.tsx',
            'src/**/__tests__/**',
        ],
    },
    {
        files: ['src/**/*.ts', 'src/**/*.tsx'],
        languageOptions: {
            parser: tsParser,
            ecmaVersion: 2022,
            sourceType: 'module',
            parserOptions: {
                ecmaFeatures: {
                    jsx: true,
                },
            },
        },
        plugins: {
            '@typescript-eslint': tsPlugin,
        },
        rules: {
            '@typescript-eslint/ban-ts-comment': 'error',
            '@typescript-eslint/no-explicit-any': 'error',
            'no-debugger': 'error',
            'no-duplicate-case': 'error',
            'no-unsafe-negation': 'error',
        },
    },
];
