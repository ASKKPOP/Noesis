/**
 * protocol/eslint.config.cjs
 *
 * ESLint 9 flat config for @noesis/protocol (Potato Method audit Recommended Order #3).
 * Enforces zero @ts-ignore / @ts-expect-error comments, zero `any` type escapes,
 * and core correctness rules across protocol/src TypeScript modules.
 */
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');

module.exports = [
    {
        ignores: ['dist/**', 'node_modules/**', 'test/**'],
    },
    {
        files: ['src/**/*.ts'],
        languageOptions: {
            parser: tsParser,
            ecmaVersion: 2022,
            sourceType: 'module',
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
