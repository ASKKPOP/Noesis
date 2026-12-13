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
            eqeqeq: ['error', 'smart'],
            'no-constant-condition': 'error',
            'no-debugger': 'error',
            'no-dupe-else-if': 'error',
            'no-duplicate-case': 'error',
            'no-loss-of-precision': 'error',
            'no-promise-executor-return': 'error',
            'no-self-compare': 'error',
            'no-sparse-arrays': 'error',
            'no-template-curly-in-string': 'error',
            'no-throw-literal': 'error',
            'no-unreachable-loop': 'error',
            'no-unsafe-finally': 'error',
            'no-unsafe-negation': 'error',
            'no-var': 'error',
            'prefer-const': 'error',
            'use-isnan': 'error',
            'valid-typeof': 'error',
        },
    },
];
