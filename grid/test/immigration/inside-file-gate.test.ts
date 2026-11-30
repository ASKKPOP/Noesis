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

    it('the apex gates every <grid>.inside.json behind auth_request, and nothing else under /grids/', () => {
        const gate = block('location ~ ^/grids/data/[^/]+\\.inside\\.json$ {');
        expect(gate).toMatch(/auth_request \/_immigration\/pass-check;/);
        expect(gate).toMatch(/proxy_pass http:\/\/noesis_guide;/);
        expect(apex).toMatch(/location \/grids\/\s+\{ proxy_pass http:\/\/noesis_guide; \}/);
        const re = /^\/grids\/data\/[^/]+\.inside\.json$/;
        for (const u of ['/grids/data/genesis.inside.json', '/grids/data/moon.inside.json']) expect(re.test(u), u).toBe(true);
        for (const u of ['/grids/data/genesis.json', '/grids/data/grids.json', '/grids/', '/grids/index.html']) expect(re.test(u), u).toBe(false);
    });

    it('the check is internal, asks pass/check with the client cookie and no body', () => {
        const chk = block('location = /_immigration/pass-check {');
        expect(chk).toMatch(/\binternal;/);
        expect(chk).toMatch(/proxy_pass http:\/\/noesis_grid\/api\/v1\/immigration\/pass\/check;/);
        expect(chk).toMatch(/proxy_pass_request_body off;/);
        expect(chk).toMatch(/proxy_set_header Content-Length "";/);
        expect(chk).toMatch(/proxy_set_header Cookie\s+\$http_cookie;/);
    });

    it('no location adds its own add_header (it would drop the security headers)', () => {
        expect(conf.split('\n').filter((l) => /^\s{8,}add_header/.test(l))).toEqual([]);
    });
});
