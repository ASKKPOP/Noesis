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
            'no-debugger': 'error',
            'no-duplicate-case': 'error',
            'no-unsafe-negation': 'error',
        },
    },
];
