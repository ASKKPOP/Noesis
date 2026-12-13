/**
 * Regression tests for P-CLIPATH-01 — CLI agent name validation and safe config path resolution.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolve, sep } from 'path';
import { isValidAgentName, resolveAgentConfigPath, run } from '../src/commands/runner.js';

describe('CLI agent name path-traversal guard (P-CLIPATH-01)', () => {
    afterEach(() => {
        process.exitCode = undefined;
        vi.restoreAllMocks();
    });

    it.each([
        'sophia',
        'nous-1',
        'agent_01',
        'a.b',
        'A1',
        'x'.repeat(64),
    ])('accepts valid agent name "%s" and resolves strictly inside baseDir', (name) => {
        expect(isValidAgentName(name)).toBe(true);
        const baseDir = resolve('/tmp/noesis-test-base/nous');
        const resolved = resolveAgentConfigPath(baseDir, name);
        expect(resolved.startsWith(baseDir + sep)).toBe(true);
        expect(resolved).toBe(resolve(baseDir, `${name}.yaml`));
    });

    it.each([
        '../../etc/passwd',
        '../escape',
        'a/b',
        'a\\b',
        '',
        '..',
        '.',
        '.hidden',
        '-leading-dash',
        'foo..bar',
        'agent\0evil',
        'space name',
        'x'.repeat(65),
    ])('rejects unsafe agent name "%s"', (badName) => {
        expect(isValidAgentName(badName)).toBe(false);
        expect(() => resolveAgentConfigPath('/tmp/noesis-test-base/nous', badName)).toThrow(/Invalid agent name/);
    });

    it('run(["brain", "../../etc/passwd"]) sets exitCode=1 without reading outside base dir', () => {
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        run(['brain', '../../etc/passwd']);
        expect(process.exitCode).toBe(1);
        expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid agent name'));
    });
});
