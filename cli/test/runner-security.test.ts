/**
 * CLI Secret Redaction & Owner-Only Permission Tests (P-CLISEC-01).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    mkdtempSync,
    rmSync,
    writeFileSync,
    mkdirSync,
    chmodSync,
    statSync,
    existsSync,
} from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import {
    SECRET_ENV_KEY_RE,
    formatDryRunEnvPair,
    formatBrainDryRunEnv,
    ensureSecureDir,
    writeSecureFile,
    migrationDir,
    fsMigrationIO,
    run,
} from '../src/commands/runner.js';

describe('P-CLISEC-01: CLI secret redaction & 0o700 / 0o600 permissions', () => {
    const tempDirs: string[] = [];
    const savedEnv = { ...process.env };

    function makeTmpDir(): string {
        const d = mkdtempSync(join(tmpdir(), 'noesis-cli-sec-'));
        tempDirs.push(d);
        return d;
    }

    afterEach(() => {
        process.exitCode = undefined;
        vi.restoreAllMocks();
        for (const k of Object.keys(process.env)) {
            if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
        for (const d of tempDirs.splice(0, tempDirs.length)) {
            rmSync(d, { recursive: true, force: true });
        }
    });

    it('redacts KEY, SECRET, TOKEN, PASSWORD, and AUTH env keys case-insensitively in formatDryRunEnvPair / formatBrainDryRunEnv', () => {
        for (const secretKey of [
            'HERMES_API_KEY',
            'LLM_API_KEY',
            'NOUS_BRAIN_SECRET',
            'OLLAMA_AUTH_TOKEN',
            'NOUS_DB_PASSWORD',
            'hermes_oauth_client',
        ]) {
            expect(SECRET_ENV_KEY_RE.test(secretKey)).toBe(true);
            expect(formatDryRunEnvPair(secretKey, 'super-secret-val')).toBe(`${secretKey}=***REDACTED***`);
        }

        const formatted = formatBrainDryRunEnv({
            NOUS_NAME: 'sophia',
            NOUS_REGION: 'Agora Central',
            LLM_PROVIDER: 'hermes',
            HERMES_MODEL: 'claude-opus-4-5',
            HERMES_API_KEY: 'sk-ant-live-secret-12345',
            LLM_SECRET_VALUE: 'top-secret-67890',
            OLLAMA_AUTH_TOKEN: 'tok-abcdef',
            NOUS_PASSWORD: 'pw-xyz',
            OLLAMA_HOST: 'http://127.0.0.1:11434',
            UNRELATED_SECRET: 'ignored-prefix',
        });

        expect(formatted).toContain('NOUS_NAME=sophia');
        expect(formatted).toContain('HERMES_MODEL=claude-opus-4-5');
        expect(formatted).toContain('OLLAMA_HOST=http://127.0.0.1:11434');
        expect(formatted).toContain('HERMES_API_KEY=***REDACTED***');
        expect(formatted).toContain('LLM_SECRET_VALUE=***REDACTED***');
        expect(formatted).toContain('OLLAMA_AUTH_TOKEN=***REDACTED***');
        expect(formatted).toContain('NOUS_PASSWORD=***REDACTED***');
        expect(formatted).not.toContain('sk-ant-live-secret-12345');
        expect(formatted).not.toContain('top-secret-67890');
        expect(formatted).not.toContain('tok-abcdef');
        expect(formatted).not.toContain('pw-xyz');
        expect(formatted).not.toContain('UNRELATED_SECRET');
    });

    it('run(["brain", "sophia", "--adapter", "hermes", "--dry-run"]) never leaks HERMES_API_KEY or NOUS_SECRET to stdout', () => {
        const tmp = makeTmpDir();
        const cfgPath = join(tmp, 'sophia.yaml');
        writeFileSync(cfgPath, 'name: sophia\n', 'utf8');

        process.env.HERMES_API_KEY = 'sk-ant-real-secret-do-not-print';
        process.env.NOUS_BRAIN_SECRET = 'brain-local-secret-value';
        process.env.OLLAMA_TOKEN = 'ollama-bearer-secret';

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        run(['brain', 'sophia', '--adapter', 'hermes', '--config', cfgPath, '--dry-run']);

        expect(process.exitCode).toBeUndefined();
        expect(logSpy).toHaveBeenCalledTimes(1);
        const out = String(logSpy.mock.calls[0]?.[0] ?? '');
        expect(out).toContain('[dry-run]');
        expect(out).toContain('HERMES_API_KEY=***REDACTED***');
        expect(out).toContain('NOUS_BRAIN_SECRET=***REDACTED***');
        expect(out).toContain('OLLAMA_TOKEN=***REDACTED***');
        expect(out).not.toContain('sk-ant-real-secret-do-not-print');
        expect(out).not.toContain('brain-local-secret-value');
        expect(out).not.toContain('ollama-bearer-secret');
    });

    it('enforces 0o700 on .noesis & migration dirs and 0o600 on .noesis-migration.json & v3-init-bundle.json (including tightening pre-existing 0o755/0o644)', () => {
        const tmp = makeTmpDir();
        const dotNoesis = join(tmp, '.noesis');
        const migDir = join(dotNoesis, 'migration');

        // Pre-create with permissive 0o755 and 0o644 modes to verify tightening
        mkdirSync(migDir, { recursive: true, mode: 0o755 });
        chmodSync(dotNoesis, 0o755);
        chmodSync(migDir, 0o755);

        const stateFile = join(migDir, '.noesis-migration.json');
        const bundleFile = join(migDir, 'v3-init-bundle.json');
        writeFileSync(stateFile, '{}', { mode: 0o644 });
        chmodSync(stateFile, 0o644);
        writeFileSync(bundleFile, '[]', { mode: 0o644 });
        chmodSync(bundleFile, 0o644);

        const manifestPath = join(tmp, 'v26-manifest.json');
        writeFileSync(
            manifestPath,
            JSON.stringify([{ nousName: 'sophia', rowCount: 12, memoryHash: 'a'.repeat(64) }]),
            'utf8',
        );

        process.env.NOESIS_V3_DIR = migDir;
        process.env.NOESIS_V26_MANIFEST = manifestPath;

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        run(['migrate', '--from-v2.6', '--to-v3.0']);
        expect(process.exitCode).toBeUndefined();
        expect(logSpy).toHaveBeenCalled();

        expect(existsSync(stateFile)).toBe(true);
        expect(existsSync(bundleFile)).toBe(true);
        expect(statSync(dotNoesis).mode & 0o777).toBe(0o700);
        expect(statSync(migDir).mode & 0o777).toBe(0o700);
        expect(statSync(stateFile).mode & 0o777).toBe(0o600);
        expect(statSync(bundleFile).mode & 0o777).toBe(0o600);

        // Also test fresh creation via ensureSecureDir / writeSecureFile / fsMigrationIO / migrationDir
        const freshRoot = join(tmp, 'fresh', '.noesis', 'migration');
        process.env.NOESIS_V3_DIR = freshRoot;
        const resolvedDir = migrationDir();
        expect(resolvedDir).toBe(freshRoot);
        expect(statSync(join(tmp, 'fresh', '.noesis')).mode & 0o777).toBe(0o700);
        expect(statSync(freshRoot).mode & 0o777).toBe(0o700);

        const io = fsMigrationIO(freshRoot);
        io.exportV26Memory();
        expect(statSync(join(freshRoot, 'v3-init-bundle.json')).mode & 0o777).toBe(0o600);

        ensureSecureDir(join(tmp, 'standalone-dir'));
        writeSecureFile(join(tmp, 'standalone-dir', 'secret.json'), '{"ok":true}');
        expect(statSync(join(tmp, 'standalone-dir')).mode & 0o777).toBe(0o700);
        expect(statSync(join(tmp, 'standalone-dir', 'secret.json')).mode & 0o777).toBe(0o600);
    });
});
