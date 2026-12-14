/**
 * D-V3-48 Task E1 — the crew's inside model (`/grids/data/<grid>.inside.json`) is served by nginx only
 * past the border: `auth_request` → `GET /api/v1/immigration/pass/check`, which must answer 204 only
 * for a live pass (or a citizen) and 401 for everyone else, from exactly what nginx forwards (the
 * browser's Cookie header, no body). The pass cookie is set for the apex domain when
 * GRID_PASS_COOKIE_DOMAIN is set, so it reaches ${DOMAIN}/grids/ as well as api.${DOMAIN}.
 * The config itself is read here too: the gate must exist, point at pass/check, and stay internal.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { passCookieDomain } from '../../src/api/routes/immigration.js';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';

const HUMAN = 'did:noesis:human:alice';
const CHECK = '/api/v1/immigration/pass/check';

let h: Harness | undefined;
afterEach(async () => {
    delete process.env['GRID_PASS_COOKIE_DOMAIN'];
    await h?.app.close();
    h = undefined;
});

async function admitPerson(harness: Harness, did = HUMAN): Promise<{ setCookie: string; pass: string }> {
    harness.standing.set(did, {});
    const cookie = { [COOKIE_NAME]: await sessionCookie(did) };
    const a = await harness.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: cookie });
    expect(a.statusCode).toBe(200);
    const setCookie = String(a.headers['set-cookie']);
    return { setCookie, pass: /noesis_pass=([^;]+)/.exec(setCookie)![1] };
}

/** What nginx's auth_request subrequest sends: GET, the client's Cookie header verbatim, no body. */
const probe = (harness: Harness, cookieHeader?: string) =>
    harness.app.inject({ method: 'GET', url: CHECK, headers: cookieHeader ? { cookie: cookieHeader } : {} });

describe('pass/check as nginx calls it (the inside file gate)', () => {
    it('401 with no cookie, a junk cookie, or only a Portal session of a non-citizen; 204 with the pass', async () => {
        h = makeHarness();
        expect((await probe(h)).statusCode).toBe(401);
        expect((await probe(h, 'noesis_pass=not-a-jwt')).statusCode).toBe(401);
        expect((await probe(h, `${COOKIE_NAME}=${await sessionCookie(HUMAN)}`)).statusCode).toBe(401);
        const { pass } = await admitPerson(h);
        expect((await probe(h, `other=1; noesis_pass=${pass}; theme=dark`)).statusCode).toBe(204);
        // a body is never needed (proxy_pass_request_body off)
        expect((await probe(h, `noesis_pass=${pass}`)).body).toBe('');
    });

    it('the same pass is refused once it has expired (24 h) — the file closes with it', async () => {
        h = makeHarness();
        const { pass } = await admitPerson(h);
        expect((await probe(h, `noesis_pass=${pass}`)).statusCode).toBe(204);
        h.advance(24 * 60 * 60 * 1000 + 1);
        expect((await probe(h, `noesis_pass=${pass}`)).statusCode).toBe(401);
    });

    it('a pass of this Grid tampered by one character is refused', async () => {
        h = makeHarness();
        const { pass } = await admitPerson(h);
        const flipped = pass.slice(0, -2) + (pass.at(-2) === 'A' ? 'B' : 'A') + pass.at(-1);
        expect((await probe(h, `noesis_pass=${flipped}`)).statusCode).toBe(401);
    });

    it('a Genesis freeze after admission closes the file at once', async () => {
        h = makeHarness();
        const { pass } = await admitPerson(h);
        h.standing.set(HUMAN, { frozenIn: ['Genesis'] });
        expect((await probe(h, `noesis_pass=${pass}`)).statusCode).toBe(401);
    });
});

describe('pass/check per Grid (?grid=, from nginx): one pass opens only its own Grid', () => {
    it('this Grid (any case, or absent) → 204; another Grid, empty, repeated or junk → 401', async () => {
        h = makeHarness();
        const { pass } = await admitPerson(h);
        const ask = (q: string) => h!.app.inject({ method: 'GET', url: `${CHECK}${q}`, headers: { cookie: `noesis_pass=${pass}` } });
        for (const q of ['', '?grid=genesis', '?grid=Genesis']) expect((await ask(q)).statusCode, q).toBe(204);
        for (const q of ['?grid=moon', '?grid=', '?grid=genesis&grid=genesis', '?grid=genesis-x', '?grid=%20genesis']) expect((await ask(q)).statusCode, q).toBe(401);
        // and without a pass, this Grid named is still a no
        expect((await probe(h, undefined)).statusCode).toBe(401);
        expect((await h.app.inject({ method: 'GET', url: `${CHECK}?grid=genesis` })).statusCode).toBe(401);
    });

    it("a citizen person's noesis_pass (B's citizen pass) opens this Grid's inside file, and only this Grid's", async () => {
        h = makeHarness();
        const carol = 'did:noesis:human:carol';
        h.standing.set(carol, { citizenOf: ['Genesis'] });
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(carol) } });
        expect(a.statusCode).toBe(200);
        expect(a.json()).toMatchObject({ status: 'citizen' });
        const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
        // nginx sends only the browser's cookies: the Portal session cookie is host-only on api.${DOMAIN}
        const ask = (q: string) => h!.app.inject({ method: 'GET', url: `${CHECK}${q}`, headers: { cookie: `noesis_pass=${pass}` } });
        expect((await ask('?grid=genesis')).statusCode).toBe(204);
        expect((await ask('?grid=moon')).statusCode).toBe(401);
    });
});

describe('the pass cookie reaches the apex (GRID_PASS_COOKIE_DOMAIN)', () => {
    it('unset → host-only cookie, as before', async () => {
        h = makeHarness();
        const { setCookie } = await admitPerson(h);
        expect(setCookie).not.toMatch(/Domain=/i);
        expect(setCookie).toMatch(/HttpOnly/i);
    });

    it('set → Domain=<apex>, still httpOnly, SameSite=Strict, path /', async () => {
        process.env['GRID_PASS_COOKIE_DOMAIN'] = 'noesiis.com';
        h = makeHarness();
        const { setCookie } = await admitPerson(h);
        expect(setCookie).toMatch(/Domain=noesiis\.com/i);
        expect(setCookie).toMatch(/HttpOnly/i);
        expect(setCookie).toMatch(/SameSite=Strict/i);
        expect(setCookie).toMatch(/Path=\//);
    });

    it('only a plain host name is taken', () => {
        expect(passCookieDomain('noesiis.com')).toBe('noesiis.com');
        expect(passCookieDomain(' NoesIIs.com ')).toBe('noesiis.com');
        for (const bad of [undefined, '', 'localhost', '.noesiis.com', 'noesiis.com;', 'a b.com', 'noesiis.com/x', '-x.com', 'x..com']) {
            expect(passCookieDomain(bad), String(bad)).toBeUndefined();
        }
    });
});

describe('the nginx config (docker/nginx.noesiis.conf.template)', () => {
    const conf = readFileSync(resolve(__dirname, '../../../docker/nginx.noesiis.conf.template'), 'utf8');
    const apex = conf.slice(conf.indexOf('server_name ${DOMAIN};'), conf.indexOf('server_name api.${DOMAIN};'));
    const block = (head: string): string => {
        const i = apex.indexOf(head);
        expect(i, head).toBeGreaterThan(-1);
        return apex.slice(i, apex.indexOf('\n    }', i));
    };

    /** The /grids/data/ block: its nested locations in order (regex, body), and what is left when none matches. */
    const dataBlock = (): { nested: { re: RegExp; body: string }[]; rest: string } => {
        const start = apex.indexOf('location ^~ /grids/data/ {');
        expect(start, 'location ^~ /grids/data/').toBeGreaterThan(-1);
        const body = apex.slice(start, apex.indexOf('\n    }', start));
        const nested: { re: RegExp; body: string }[] = [];
        const rx = /\n {8}location ~ (\S+) \{([\s\S]*?)\n {8}\}/g;
        for (let m = rx.exec(body); m; m = rx.exec(body)) nested.push({ re: new RegExp(m[1]), body: m[2] });
        return { nested, rest: body.replace(rx, '') };
    };
    /** nginx's choice for a (normalised) URI under /grids/data/: the first nested regex that matches, else the block itself. */
    const serve = (uri: string): { kind: 'gated' | 'open' | 'refused'; grid?: string } => {
        const { nested, rest } = dataBlock();
        for (const n of nested) {
            const m = n.re.exec(uri);
            if (!m) continue;
            if (/auth_request \/_immigration\/pass-check;/.test(n.body)) {
                expect(n.body).toMatch(/set \$inside_grid \$1;/);
                expect(n.body).toMatch(/proxy_pass http:\/\/noesis_guide;/);
                return { kind: 'gated', grid: m[1] };
            }
            expect(n.body).toMatch(/proxy_pass http:\/\/noesis_guide;/);
            return { kind: 'open' };
        }
        expect(rest).toMatch(/\n {8}return 404;/);
        expect(rest).not.toMatch(/proxy_pass/);
        return { kind: 'refused' };
    };

    it('/grids/data/ is an allowlist: <grid>.json open, <grid>.inside.json gated per Grid, everything else 404', () => {
        expect(serve('/grids/data/genesis.inside.json')).toEqual({ kind: 'gated', grid: 'genesis' });
        expect(serve('/grids/data/moon.inside.json')).toEqual({ kind: 'gated', grid: 'moon' });
        for (const u of ['/grids/data/genesis.json', '/grids/data/grids.json', '/grids/data/mars-2.json']) expect(serve(u), u).toEqual({ kind: 'open' });
        for (const u of [
            '/grids/data/', '/grids/data/genesis.inside.json.tmp', '/grids/data/.genesis.inside.123.tmp', '/grids/data/.genesis.123.tmp',
            '/grids/data/genesis.inside.json.gz', '/grids/data/genesis.json.gz', '/grids/data/genesis.inside.json.bak', '/grids/data/genesis.json~',
            '/grids/data/old/genesis.inside.json', '/grids/data/sub/genesis.json', '/grids/data/GENESIS.inside.json', '/grids/data/Genesis.json',
            '/grids/data/genesis.inside.json/', '/grids/data/genesis.inside.JSON', '/grids/data/genesis.inside.json.br', '/grids/data/.grids.lock',
        ]) expect(serve(u), u).toEqual({ kind: 'refused' });
        // the block is `^~` and longer than /grids/, so neither the open /grids/ prefix nor any other regex location gets these
        expect(apex).toMatch(/location \/grids\/\s+\{ proxy_pass http:\/\/noesis_guide; \}/);
        const serverLevel = apex.split('\n').filter((l) => /^ {4}location ~/.test(l));
        expect(serverLevel).toEqual([]);
    });

    it('routes all 2D guide aliases through Immigration and preserves the global headers', () => {
        for (const alias of ['/docs/grids/map', '/docs/grids/map.html', '/grids/map.html']) {
            const line = apex.split('\n').find(l => l.trim().startsWith('location = ' + alias + ' '));
            expect(line).toContain('{ rewrite ^ /grids/map last; }');
        }
        const guide = block('location = /grids/map {');
        expect(guide).toContain('set $inside_grid $navigation_grid;');
        expect(guide).toContain('auth_request /_immigration/pass-check;');
        expect(guide).toContain('error_page 401 403 500 502 503 504 = /grids/immigration;');
        expect(block('location = /grids/pass-check {')).toContain('rewrite ^ /_immigration/pass-check last;');
        expect(conf).toContain('\nadd_header Cache-Control $guide_cache_control always;');
        for (const uri of ['/grids/map', '/grids/immigration', '/_immigration/pass-check']) {
            expect(conf).toContain(uri + ' "private, no-store";');
        }
    });

    it('the check is internal, names the Grid asked for, sends the client cookie and no body', () => {
        const chk = block('location = /_immigration/pass-check {');
        expect(chk).toMatch(/\binternal;/);
        expect(chk).toMatch(/proxy_pass http:\/\/noesis_grid\/api\/v1\/immigration\/pass\/check\?grid=\$inside_grid;/);
        expect(chk).toMatch(/proxy_pass_request_body off;/);
        expect(chk).toMatch(/proxy_set_header Content-Length "";/);
        expect(chk).toMatch(/proxy_set_header Cookie\s+\$http_cookie;/);
    });

    it('no location adds its own add_header (it would drop the security headers)', () => {
        expect(conf.split('\n').filter((l) => /^\s{8,}add_header/.test(l))).toEqual([]);
    });
});
