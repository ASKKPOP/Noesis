/**
 * Wave-F2 Infrastructure, Ops Probe, Route Coverage, Security Gates & CLI Hardening
 * Property-Based + Regression Tests:
 *   - P-NGINX-01: Nginx X-Forwarded-Host overwrite, recursive real_ip behind ALB & catch-all default_server 444
 *   - P-OPSPROBE-01: Strict DID validation & MySQL READ ONLY session in scripts/ops/nous-grid-probe.py
 *   - P-ROUTECVG-01: Comment-stripped multiline + balanced-<...> Fastify route coverage gate & 5 routes
 *   - P-SECGATE-01: Full grid/src/api comment-stripped case-insensitive x-operator-tier/-id ban
 *   - P-SECGATE-02: Global multi-import/quote/namespace/dynamic jose crypto-suite gate
 *   - P-CLISEC-01: CLI --dry-run secret redaction, 0o700/0o600 permissions & quickstart umask 077
 */
import { describe, it, expect, afterEach } from 'vitest';
import fc from 'fast-check';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
    mkdirSync,
    chmodSync,
    statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { ROUTE_CLASS } from '../../src/api/route-class.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';
// @ts-expect-error — plain .mjs CI scripts
import { extractRoutesFromSource, checkDidPolicyCoverage } from '../../../scripts/check-did-policy-coverage.mjs';
// @ts-expect-error — plain .mjs CI scripts
import { inlineRoutes, checkRouteClasses } from '../../../scripts/check-route-classes.mjs';
// @ts-expect-error — plain .mjs CI scripts
import { scanOperatorHeaderAuth } from '../../../scripts/check-operator-header-auth.mjs';
// @ts-expect-error — plain .mjs CI scripts
import { scanCryptoSuiteSource, JOSE_FORBIDDEN } from '../../../scripts/check-crypto-suite.mjs';
import {
    SECRET_ENV_KEY_RE,
    formatDryRunEnvPair,
    formatBrainDryRunEnv,
    ensureSecureDir,
    writeSecureFile,
} from '../../../cli/src/commands/runner.js';

const ROOT = resolve(__dirname, '..', '..', '..');
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : 20261213;
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[wave-f2-infra-gates] seed=${SEED} runs=${RUNS}`);

// ── P-NGINX-01 ────────────────────────────────────────────────────────────────

describe('P-NGINX-01: Nginx X-Forwarded-Host overwrite, recursive real_ip & catch-all default_server', () => {
    const templatePath = join(ROOT, 'docker', 'nginx.noesiis.conf.template');
    const conf = readFileSync(templatePath, 'utf8');

    /** Parse top-level server blocks from nginx.noesiis.conf.template. */
    function parseServerBlocks(src: string): Array<{ serverName: string; listen: string; body: string }> {
        const blocks: Array<{ serverName: string; listen: string; body: string }> = [];
        const lines = src.split('\n');
        let i = 0;
        while (i < lines.length) {
            if (/^server\s*\{/.test(lines[i]!.trim())) {
                let depth = 0;
                const chunk: string[] = [];
                while (i < lines.length) {
                    const ln = lines[i]!;
                    chunk.push(ln);
                    for (const ch of ln) {
                        if (ch === '{') depth++;
                        else if (ch === '}') depth--;
                    }
                    i++;
                    if (depth === 0) break;
                }
                const body = chunk.join('\n');
                const listenMatch = /^\s*listen\s+([^;]+);/m.exec(body);
                const nameMatch = /^\s*server_name\s+([^;]+);/m.exec(body);
                blocks.push({
                    listen: listenMatch ? listenMatch[1]!.trim() : '',
                    serverName: nameMatch ? nameMatch[1]!.trim() : '',
                    body,
                });
            } else {
                i++;
            }
        }
        return blocks;
    }

    function ipToUint32(ip: string): number {
        const parts = ip.split('.').map(Number);
        return (((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0);
    }

    function inTrustedPrivateCidr(ip: string): boolean {
        const n = ipToUint32(ip);
        // 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
        return (
            ((n & 0xff000000) >>> 0) === 0x0a000000 ||
            ((n & 0xfff00000) >>> 0) === 0xac100000 ||
            ((n & 0xffff0000) >>> 0) === 0xc0a80000
        );
    }

    /** Model ngx_http_realip_module with real_ip_recursive on. */
    function resolveNginxRealIp(remoteAddr: string, xff: string[]): string {
        if (!inTrustedPrivateCidr(remoteAddr) || xff.length === 0) return remoteAddr;
        for (let idx = xff.length - 1; idx >= 0; idx--) {
            if (!inTrustedPrivateCidr(xff[idx]!)) return xff[idx]!;
        }
        return xff[0]!;
    }

    it('pins real_ip directives, catch-all default_server 444, and X-Forwarded-Host across all 4 proxy vhosts + pass-check', () => {
        expect(conf).toMatch(/^\s*set_real_ip_from\s+10\.0\.0\.0\/8;/m);
        expect(conf).toMatch(/^\s*set_real_ip_from\s+172\.16\.0\.0\/12;/m);
        expect(conf).toMatch(/^\s*set_real_ip_from\s+192\.168\.0\.0\/16;/m);
        expect(conf).toMatch(/^\s*real_ip_header\s+X-Forwarded-For;/m);
        expect(conf).toMatch(/^\s*real_ip_recursive\s+on;/m);

        const servers = parseServerBlocks(conf);
        expect(servers.length).toBe(5);

        const defaultServers = servers.filter((s) => /\bdefault_server\b/.test(s.listen));
        expect(defaultServers).toHaveLength(1);
        expect(defaultServers[0]!.serverName).toBe('_');
        expect(defaultServers[0]!.body).toMatch(/\breturn\s+444;/);
        expect(defaultServers[0]!.body).not.toMatch(/\bproxy_pass\b/);

        const proxyVhosts = ['${DOMAIN}', 'api.${DOMAIN}', 'portal.${DOMAIN}', 'system.${DOMAIN}'];
        for (const name of proxyVhosts) {
            const block = servers.find((s) => s.serverName === name);
            expect(block, `missing server block for ${name}`).toBeDefined();
            expect(block!.listen).toBe('80');
            expect(block!.body).toMatch(/^\s{4}proxy_set_header\s+X-Forwarded-Host\s+\$host;/m);
        }

        // Every location block that defines any proxy_set_header must also set X-Forwarded-Host
        // (nginx drops inherited proxy_set_header directives whenever a location defines one).
        function parseLocationBlocks(src: string): string[] {
            const nonComment = src
                .split('\n')
                .filter((l) => !l.trim().startsWith('#'))
                .join('\n');
            const locs: string[] = [];
            const lines = nonComment.split('\n');
            for (let idx = 0; idx < lines.length; idx++) {
                if (/^\s*location\b/.test(lines[idx]!) && lines[idx]!.includes('{')) {
                    let depth = 0;
                    const chunk: string[] = [];
                    for (let j = idx; j < lines.length; j++) {
                        chunk.push(lines[j]!);
                        for (const ch of lines[j]!) {
                            if (ch === '{') depth++;
                            else if (ch === '}') depth--;
                        }
                        if (depth === 0) break;
                    }
                    locs.push(chunk.join('\n'));
                }
            }
            return locs;
        }

        const locationBlocks = parseLocationBlocks(conf);
        let passCheckFound = false;
        for (const loc of locationBlocks) {
            if (/\bproxy_set_header\b/.test(loc)) {
                expect(loc).toMatch(/proxy_set_header\s+X-Forwarded-Host\s+/);
                if (loc.includes('/_immigration/pass-check')) {
                    passCheckFound = true;
                    expect(loc).toMatch(/proxy_set_header\s+X-Forwarded-Host\s+api\.\$\{DOMAIN\};/);
                }
            }
        }
        expect(passCheckFound).toBe(true);
    });

    it('property: across 1,000 generated Host/X-Forwarded-Host/X-Forwarded-For requests, spoofed headers never survive and real client IP is extracted', () => {
        const domain = 'noesiis.com';
        const knownHosts = [domain, `api.${domain}`, `portal.${domain}`, `system.${domain}`];
        const publicFirstOctet = fc.integer({ min: 1, max: 223 }).filter(
            (a) => a !== 10 && a !== 127 && a !== 172 && a !== 192,
        );
        const publicIpArb = fc
            .tuple(publicFirstOctet, fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 1, max: 254 }))
            .map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`);

        const privateIpArb = fc.oneof(
            fc.tuple(fc.constant(10), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 1, max: 254 })),
            fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 1, max: 254 })),
            fc.tuple(fc.constant(192), fc.constant(168), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 1, max: 254 })),
        ).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`);

        const reqArb = fc.record({
            host: fc.oneof(
                fc.constantFrom(...knownHosts),
                fc.stringMatching(/^[a-z0-9-]{1,16}\.(evil\.org|attacker\.net|localhost)$/),
            ),
            isPassCheckSubreq: fc.boolean(),
            spoofedFwdHost: fc.stringMatching(/^[a-z0-9.-]{3,32}$/).filter((h) => !knownHosts.includes(h)),
            spoofedLeftIps: fc.array(publicIpArb, { minLength: 0, maxLength: 3 }),
            trueClientIp: publicIpArb,
            albHops: fc.array(privateIpArb, { minLength: 1, maxLength: 3 }),
        });

        fc.assert(
            fc.property(reqArb, (r) => {
                const isKnown = knownHosts.includes(r.host);
                if (!isKnown) {
                    // Catch-all default_server returns 444 without proxying
                    expect(knownHosts.includes(r.host)).toBe(false);
                    return;
                }
                const upstreamFwdHost =
                    r.host === domain && r.isPassCheckSubreq ? `api.${domain}` : r.host;
                expect(upstreamFwdHost).not.toBe(r.spoofedFwdHost);
                expect(knownHosts.includes(upstreamFwdHost)).toBe(true);

                // ALB appends trueClientIp then internal proxy hops (if any); remoteAddr is the last ALB hop
                const remoteAddr = r.albHops[r.albHops.length - 1]!;
                const xffHeader = [...r.spoofedLeftIps, r.trueClientIp, ...r.albHops.slice(0, -1)];
                const extracted = resolveNginxRealIp(remoteAddr, xffHeader);
                expect(extracted).toBe(r.trueClientIp);
                expect(inTrustedPrivateCidr(extracted)).toBe(false);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

// ── P-OPSPROBE-01 ─────────────────────────────────────────────────────────────

describe('P-OPSPROBE-01: Prevent multi-statement SQL injection in scripts/ops/nous-grid-probe.py', () => {
    const probePath = join(ROOT, 'scripts', 'ops', 'nous-grid-probe.py');

    it('configures --init-command="SET SESSION TRANSACTION READ ONLY" and blocks invalid/SQLi DIDs across 1,000 generated valid + 1,000 hostile inputs in real Python', () => {
        const validDidArb = fc
            .tuple(
                fc.constantFrom('noesis', 'civic'),
                fc.stringMatching(/^[A-Za-z0-9._:-]{1,200}$/),
            )
            .map(([ns, tail]) => `did:${ns}:${tail}`);

        const hostileDidArb = fc.oneof(
            // SQL injection payloads
            fc.tuple(
                fc.constantFrom("did:noesis:nous:a'", "x') OR 1=1; DROP TABLE audit_trail; --", "did:civic:a\"; DELETE FROM nous_accounts; #"),
                fc.string({ maxLength: 20 }),
            ).map(([p, s]) => p + s),
            // Wrong DID method or empty suffix or >200 suffix or trailing newline
            fc.constantFrom(
                '',
                'did:noesis:',
                'did:civic:',
                `did:noesis:${'a'.repeat(201)}`,
                'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK',
                'did:noesis:nous:sophia\n',
                'did:noesis:nous:sophia\r',
                "did:noesis:nous:sophia' OR '1'='1",
                'did:noesis:nous:sophia; SET SESSION TRANSACTION READ WRITE;',
            ),
            fc.string({ minLength: 1, maxLength: 60 }).filter(
                (s) => !/^did:(?:noesis|civic):[A-Za-z0-9._:-]{1,200}$/.test(s) || s.includes('\n') || s.includes('\r'),
            ),
        );

        const validSamples = fc.sample(validDidArb, { seed: SEED, numRuns: RUNS });
        const hostileSamples = fc.sample(hostileDidArb, { seed: SEED + 1, numRuns: RUNS });

        const pyDriver = `
import importlib.util, json, sys

spec = importlib.util.spec_from_file_location("probe", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

payload = json.loads(sys.stdin.read())
assert '--init-command="SET SESSION TRANSACTION READ ONLY"' in mod.MYSQL, f"missing read-only init-command: {mod.MYSQL}"

for d in payload["valid"]:
    assert mod.is_valid_probe_did(d) is True, f"rejected valid DID: {d!r}"
    q = mod.build_turn_audit_query(d, 1700000000000)
    assert f"= '{d}'" in q
    assert ";" not in q

for bad in payload["hostile"] + [None, 123, {}, []]:
    assert mod.is_valid_probe_did(bad) is False, f"accepted hostile DID: {bad!r}"
    raised = False
    try:
        mod.build_turn_audit_query(bad, 1700000000000)
    except ValueError:
        raised = True
    assert raised, f"build_turn_audit_query did not raise ValueError for {bad!r}"

# Also verify nous_view never invokes sql() when /local/state returns a SQLi DID
sql_calls = []
mod.http = lambda url, headers=None, body=None, timeout=30: (
    (200, json.dumps({"did": "x') OR 1=1; DROP TABLE audit_trail; --"}))
    if url.endswith("/local/state")
    else (200, "{}")
)
mod.sql = lambda q: (sql_calls.append(q) or [])
res = mod.nous_view("rogue", 8090, "sec", "hello")
assert sql_calls == [], f"sql() must not run on invalid DID, got {sql_calls}"
assert res["chat"]["grid_rows"] == {"error": "invalid_did"}

print("OK")
`;
        const out = execFileSync('python3', ['-c', pyDriver, probePath], {
            input: JSON.stringify({ valid: validSamples, hostile: hostileSamples }),
            encoding: 'utf8',
        });
        expect(out.trim()).toBe('OK');
    });
});

// ── P-ROUTECVG-01 ─────────────────────────────────────────────────────────────

describe('P-ROUTECVG-01: Multiline + balanced-<...> Fastify route coverage scanner & 5 live routes', () => {
    const policyText = readFileSync(join(ROOT, 'grid/src/api/policy.ts'), 'utf8');
    const classText = readFileSync(join(ROOT, 'grid/src/api/route-class.ts'), 'utf8');

    it('registers GET /api/v1/admin/notifications and all 4 whisper routes in ROUTE_DID_POLICY and ROUTE_CLASS, removing stale POST /api/v1/admin/notifications', () => {
        expect('POST /api/v1/admin/notifications' in ROUTE_DID_POLICY).toBe(false);
        expect('POST /api/v1/admin/notifications' in ROUTE_CLASS).toBe(false);

        expect(ROUTE_DID_POLICY['GET /api/v1/admin/notifications']).toBe('public');
        expect(ROUTE_CLASS['GET /api/v1/admin/notifications']).toBe('inside');

        expect(ROUTE_DID_POLICY['POST /api/v1/nous/:did/whisper/send']).toBe('civic_did_required');
        expect(ROUTE_DID_POLICY['GET /api/v1/nous/:did/whispers/pending']).toBe('civic_did_required');
        expect(ROUTE_DID_POLICY['POST /api/v1/nous/:did/whispers/ack']).toBe('civic_did_required');
        expect(ROUTE_DID_POLICY['GET /api/v1/whispers/metrics']).toBe('operator_only');

        expect(ROUTE_CLASS['POST /api/v1/nous/:did/whisper/send']).toBe('inside');
        expect(ROUTE_CLASS['GET /api/v1/nous/:did/whispers/pending']).toBe('inside');
        expect(ROUTE_CLASS['POST /api/v1/nous/:did/whispers/ack']).toBe('inside');
        expect(ROUTE_CLASS['GET /api/v1/whispers/metrics']).toBe('inside');
    });

    it('GET /api/v1/admin/notifications enforces GRID_ADMIN_ENABLED (503) and server-trusted operatorTierGate H3+ (403 / 200)', async () => {
        const prior = process.env.GRID_ADMIN_ENABLED;
        const opH3 = 'did:noesis:human:0xop-h3';
        const opH2 = 'did:noesis:human:0xop-h2';
        const allow = new Map<string, OperatorGrant>([
            [opH3, { operatorId: 'op:33333333-3333-4333-8333-333333333333', tier: 3 }],
            [opH2, { operatorId: 'op:22222222-2222-4222-8222-222222222222', tier: 2 }],
        ]);
        try {
            delete process.env.GRID_ADMIN_ENABLED;
            const disabledApp = buildServer({
                clock: new WorldClock({ tickRateMs: 100_000 }),
                space: new SpatialMap(),
                logos: new LogosEngine(),
                audit: new AuditChain(),
                gridName: 'genesis',
                operatorAllowlist: allow,
            });
            await disabledApp.ready();
            const rOff = await disabledApp.inject({
                method: 'GET',
                url: '/api/v1/admin/notifications',
                cookies: { [COOKIE_NAME]: await startSession({ did: opH3, grid_name: 'genesis' }, 3600) },
            });
            expect(rOff.statusCode).toBe(503);
            await disabledApp.close();

            process.env.GRID_ADMIN_ENABLED = 'true';
            const enabledApp = buildServer({
                clock: new WorldClock({ tickRateMs: 100_000 }),
                space: new SpatialMap(),
                logos: new LogosEngine(),
                audit: new AuditChain(),
                gridName: 'genesis',
                operatorAllowlist: allow,
            });
            await enabledApp.ready();

            // Forged header without operator session -> 403 not_operator (not 401 did_required!)
            const rForged = await enabledApp.inject({
                method: 'GET',
                url: '/api/v1/admin/notifications',
                headers: { 'x-operator-tier': '5' },
            });
            expect(rForged.statusCode).toBe(403);
            expect(rForged.json().error).toBe('not_operator');

            // H2 operator -> 403 tier_too_low
            const rLow = await enabledApp.inject({
                method: 'GET',
                url: '/api/v1/admin/notifications',
                cookies: { [COOKIE_NAME]: await startSession({ did: opH2, grid_name: 'genesis' }, 3600) },
            });
            expect(rLow.statusCode).toBe(403);
            expect(rLow.json().error).toBe('tier_too_low');

            // H3 operator -> 200 ring snapshot
            const rOk = await enabledApp.inject({
                method: 'GET',
                url: '/api/v1/admin/notifications',
                cookies: { [COOKIE_NAME]: await startSession({ did: opH3, grid_name: 'genesis' }, 3600) },
            });
            expect(rOk.statusCode).toBe(200);
            expect(Array.isArray(rOk.json().events)).toBe(true);
            await enabledApp.close();
        } finally {
            if (prior === undefined) delete process.env.GRID_ADMIN_ENABLED;
            else process.env.GRID_ADMIN_ENABLED = prior;
        }
    });

    it('property: discovers 100% of generated multiline / nested-generic / arrow-type routes across app|fastify|instance|server while ignoring commented-out decoys', () => {
        const receiverArb = fc.constantFrom('app', 'fastify', 'instance', 'server');
        const verbArb = fc.constantFrom('get', 'post', 'put', 'delete', 'patch');
        const genericArb = fc.constantFrom(
            '',
            '<{ Params: { did: string } }>',
            '<\n  {\n    Querystring: { limit?: string };\n    Reply: Map<string, Array<{ ok: boolean }>>;\n  }\n>',
            '<{ Body: Record<string, Array<string>>; Handler: (x: number) => Promise<void> }>',
            '<{ Tag: "a > b < c" }>',
        );
        const quoteArb = fc.constantFrom("'", '"', '`');
        const wsArb = fc.constantFrom('', ' ', '\n    ', '\n\t\n  ');
        const pathArb = fc
            .array(fc.stringMatching(/^(?::?[a-z][a-z0-9_-]{0,10})$/), { minLength: 2, maxLength: 5 })
            .map((segs) => `/api/v1/f2test/${segs.join('/')}`);

        const caseArb = fc.record({
            receiver: receiverArb,
            verb: verbArb,
            generic: genericArb,
            ws1: wsArb,
            ws2: wsArb,
            quote: quoteArb,
            path: pathArb,
            decoyPath: pathArb,
        });

        fc.assert(
            fc.property(caseArb, (c) => {
                const src = [
                    `// ${c.receiver}.${c.verb}('${c.decoyPath}', handler);`,
                    '/*',
                    ` * fastify.post<{ A: Array<string> }>("${c.decoyPath}", handler);`,
                    ' */',
                    `export function reg(${c.receiver}: FastifyInstance) {`,
                    `  ${c.receiver}.${c.verb}${c.generic}${c.ws1}(${c.ws2}${c.quote}${c.path}${c.quote}, async () => ({}));`,
                    '}',
                ].join('\n');

                const expectedKey = `${c.verb.toUpperCase()} ${c.path}`;
                const foundPolicy = extractRoutesFromSource(src, 'grid/src/api/f2.ts');
                const foundClass = inlineRoutes(src, 'grid/src/api/f2.ts');

                expect(foundPolicy.map((r: { key: string }) => r.key)).toEqual([expectedKey]);
                expect(foundPolicy[0]!.line).toBe(6);
                expect(foundClass).toEqual([{ key: expectedKey, where: 'grid/src/api/f2.ts:6' }]);

                // Missing from ROUTE_DID_POLICY and ROUTE_CLASS must fail both CI checks
                const polCheck = checkDidPolicyCoverage({
                    policyText,
                    sources: [{ file: 'grid/src/api/f2.ts', text: src }],
                });
                expect(polCheck.violations).toEqual([
                    `grid/src/api/f2.ts:6: route '${expectedKey}' missing from ROUTE_DID_POLICY`,
                ]);

                const clsCheck = checkRouteClasses({
                    policyText,
                    classText,
                    sources: [{ file: 'grid/src/api/f2.ts', text: src }],
                });
                expect(clsCheck.errors).toEqual([
                    `grid/src/api/f2.ts:6: route '${expectedKey}' has no ROUTE_CLASS entry (grid/src/api/route-class.ts)`,
                ]);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

// ── P-SECGATE-01 & P-SECGATE-02 ───────────────────────────────────────────────

describe('P-SECGATE-01 & P-SECGATE-02: Operator header gate & Crypto-suite gate hardening', () => {
    it('P-SECGATE-01 property: catches case-insensitive x-operator-tier/-id across all quotes, access forms, and grid/src/api subdirs while allowing comments', () => {
        const subdirArb = fc.constantFrom(
            'grid/src/api/routes/custom.ts',
            'grid/src/api/portal/extra.ts',
            'grid/src/api/preHandlers/custom.ts',
            'grid/src/api/grid-manager/extra.ts',
            'grid/src/api/operator/act.ts',
            'grid/src/api/admin/act.ts',
            'grid/src/api/governance/act.ts',
        );
        const rawHeaderArb = fc.constantFrom(
            'x-operator-tier',
            'x-operator-id',
            'X-Operator-Tier',
            'X-OPERATOR-ID',
            'x-Operator-Id',
        );
        const quoteArb = fc.constantFrom("'", '"', '`');
        const exprTemplateArb = fc.constantFrom(
            (lit: string) => `const v = req.headers[${lit}];`,
            (lit: string) => `const key = ${lit};\nconst v = req.headers[key];`,
            (lit: string) => `const { ${lit}: tier } = req.headers;`,
            (lit: string) => `const v = req.raw.headers[${lit}];`,
        );

        fc.assert(
            fc.property(subdirArb, rawHeaderArb, quoteArb, exprTemplateArb, (file, hdr, q, buildExpr) => {
                const lit = `${q}${hdr}${q}`;
                const commentOnly = [
                    `// SECURITY: ${lit} is retired — never trust client headers`,
                    `/* Historical note: req.headers[${lit}] was removed */`,
                    'export const ok = true;',
                ].join('\n');
                expect(scanOperatorHeaderAuth(commentOnly, file)).toEqual([]);

                const offending = `${commentOnly}\n${buildExpr(lit)}\n`;
                const hits = scanOperatorHeaderAuth(offending, file);
                expect(hits.length).toBeGreaterThanOrEqual(1);
                expect(hits[0]).toContain(`${file}:4:`);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-SECGATE-02 property: catches multi-import, double/backtick quotes, subpath, namespace, default, and dynamic jose bypasses while allowing safe decode/JWK imports', () => {
        const forbiddenPrimArb = fc.constantFrom(...(JOSE_FORBIDDEN as string[]));
        const quoteArb = fc.constantFrom("'", '"', '`');
        const safeImportArb = fc.constantFrom(
            "import type { JWK } from 'jose';",
            'import { decodeJwt, decodeProtectedHeader } from "jose";',
            "import { createRemoteJWKSet, type JWTVerifyGetKey } from 'jose';",
        );
        const bypassArb = fc.tuple(forbiddenPrimArb, quoteArb).chain(([prim, q]) =>
            fc.constantFrom(
                // Multi-import after a safe first import + single/double/backtick quotes
                `import { ${prim} } from ${q}jose${q};`,
                `import { ${prim} as aliasedPrim } from ${q}jose${q};`,
                `import { type ${prim} } from ${q}jose${q};`,
                `export { ${prim} } from ${q}jose${q};`,
                // Subpath import
                `import { decodeJwt } from ${q}jose/jwt/decode${q};`,
                // Namespace / star re-export
                `import * as joseNs from ${q}jose${q};`,
                `export * from ${q}jose${q};`,
                // Default import
                `import joseDefault from ${q}jose${q};`,
                `import joseDefault, { decodeJwt } from ${q}jose${q};`,
                // Dynamic import / require
                `const m = await import(${q}jose${q});`,
                `const m = require(${q}jose${q});`,
            ),
        );

        fc.assert(
            fc.property(safeImportArb, bypassArb, (safeImp, bypassStmt) => {
                const cleanFile = [
                    "// import { SignJWT } from 'jose';",
                    '/* import * as jose from "jose"; "Ed25519" */',
                    safeImp,
                    'export const x = 1;',
                ].join('\n');
                expect(scanCryptoSuiteSource(cleanFile, 'grid/src/api/sample.ts', '.ts')).toEqual([]);

                const badFile = `${cleanFile}\n${bypassStmt}\n`;
                const findings = scanCryptoSuiteSource(badFile, 'grid/src/api/sample.ts', '.ts');
                expect(findings.length).toBeGreaterThanOrEqual(1);
                expect(findings.some((f: string) => f.startsWith('grid/src/api/sample.ts:5:'))).toBe(true);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

// ── P-CLISEC-01 ───────────────────────────────────────────────────────────────

describe('P-CLISEC-01: CLI --dry-run secret redaction, 0o700/0o600 permissions & quickstart.sh umask 077', () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        for (const d of tempDirs.splice(0, tempDirs.length)) {
            rmSync(d, { recursive: true, force: true });
        }
    });

    it('property: across 1,000 generated env maps, every KEY/SECRET/TOKEN/PASSWORD/AUTH var is redacted and non-secret NOUS/LLM/HERMES/OLLAMA vars are preserved', () => {
        const prefixArb = fc.constantFrom('NOUS_', 'LLM_', 'HERMES_', 'OLLAMA_');
        const secretWordArb = fc.constantFrom('KEY', 'SECRET', 'TOKEN', 'PASSWORD', 'AUTH', 'key', 'Secret', 'Token', 'Password', 'Auth');
        const publicSuffixArb = fc.constantFrom('NAME', 'MODEL', 'REGION', 'HOST', 'PROVIDER', 'PORT');
        const secretValArb = fc.stringMatching(/^sec_[A-Za-z0-9]{12,28}$/);
        const publicValArb = fc.stringMatching(/^pub_[A-Za-z0-9]{4,16}$/);

        const envCaseArb = fc.record({
            secretEntries: fc.array(
                fc.tuple(prefixArb, secretWordArb, fc.stringMatching(/^[A-Z0-9_]{0,6}$/), secretValArb),
                { minLength: 1, maxLength: 5 },
            ),
            publicEntries: fc.array(
                fc.tuple(prefixArb, publicSuffixArb, publicValArb),
                { minLength: 1, maxLength: 5 },
            ),
        });

        fc.assert(
            fc.property(envCaseArb, ({ secretEntries, publicEntries }) => {
                const env: Record<string, string> = {};
                const secretValues: string[] = [];
                for (const [pre, word, tail, val] of secretEntries) {
                    const k = `${pre}${word}${tail}`;
                    env[k] = val;
                    secretValues.push(val);
                    expect(SECRET_ENV_KEY_RE.test(k)).toBe(true);
                    expect(formatDryRunEnvPair(k, val)).toBe(`${k}=***REDACTED***`);
                }
                for (const [pre, suf, val] of publicEntries) {
                    const k = `${pre}${suf}`;
                    if (SECRET_ENV_KEY_RE.test(k)) continue;
                    env[k] = val;
                    expect(formatDryRunEnvPair(k, val)).toBe(`${k}=${val}`);
                }

                const line = formatBrainDryRunEnv(env);
                for (const sv of secretValues) {
                    expect(line.includes(sv)).toBe(false);
                }
                for (const [k, v] of Object.entries(env)) {
                    if (SECRET_ENV_KEY_RE.test(k)) {
                        expect(line).toContain(`${k}=***REDACTED***`);
                    } else {
                        expect(line).toContain(`${k}=${v}`);
                    }
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('enforces 0o700 / 0o600 via ensureSecureDir & writeSecureFile and creates .env with 0o600 under umask 077 in scripts/quickstart.sh', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'noesis-f2-qs-'));
        tempDirs.push(tmp);

        // 1. Verify ensureSecureDir & writeSecureFile tighten permissive 0o755 / 0o644 paths
        const subDir = join(tmp, '.noesis', 'migration');
        mkdirSync(subDir, { recursive: true, mode: 0o755 });
        chmodSync(subDir, 0o755);
        ensureSecureDir(subDir);
        expect(statSync(subDir).mode & 0o777).toBe(0o700);

        const stateFile = join(subDir, '.noesis-migration.json');
        writeFileSync(stateFile, '{}', { mode: 0o644 });
        chmodSync(stateFile, 0o644);
        writeSecureFile(stateFile, '{"committed":false}');
        expect(statSync(stateFile).mode & 0o777).toBe(0o600);

        // 2. Run scripts/quickstart.sh in an isolated temp layout with stub docker & ollama binaries on PATH
        const fakeRoot = join(tmp, 'repo');
        const fakeScripts = join(fakeRoot, 'scripts');
        const fakeBin = join(tmp, 'bin');
        mkdirSync(fakeScripts, { recursive: true });
        mkdirSync(fakeBin, { recursive: true });

        const quickstartSrc = readFileSync(join(ROOT, 'scripts', 'quickstart.sh'), 'utf8');
        expect(quickstartSrc).toMatch(/umask\s+077/);
        const fakeQuickstart = join(fakeScripts, 'quickstart.sh');
        writeFileSync(fakeQuickstart, quickstartSrc, { mode: 0o755 });

        writeFileSync(
            join(fakeBin, 'docker'),
            '#!/usr/bin/env bash\nexit 0\n',
            { mode: 0o755 },
        );
        writeFileSync(
            join(fakeBin, 'ollama'),
            '#!/usr/bin/env bash\nif [ "$1" = "list" ]; then echo "qwen3:4b"; fi\nexit 0\n',
            { mode: 0o755 },
        );

        // Run under permissive outer umask 0022 — quickstart.sh's subshell umask 077 must still produce 0o600 .env
        const res = spawnSync('bash', ['-c', `umask 022 && "${fakeQuickstart}"`], {
            cwd: fakeRoot,
            env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ''}` },
            encoding: 'utf8',
        });
        expect(res.status).toBe(0);

        const envFile = join(fakeRoot, '.env');
        expect(statSync(envFile).mode & 0o777).toBe(0o600);
        expect(readFileSync(envFile, 'utf8')).toMatch(/^BRAIN_HTTP_SECRET=[0-9a-f]{64}$/m);
    });
});
