import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const read = (file: string) => readFileSync(resolve(__dirname, '../../docs/grids', file), 'utf8');
const entry = read('immigration.html');
const access = read('navigation-access.js');
const ui = read('navigation-ui.js');

afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.classList.remove('cleared');
    document.documentElement.removeAttribute('inert');
    vi.restoreAllMocks();
});

function checkpoint(query = '?grid=genesis', language = 'en') {
    document.body.innerHTML = entry.split('<body>')[1].split('<script>')[0];
    const replace = vi.fn();
    const fetch = vi.fn();
    const script = entry.split('<script>')[1].split('</script>')[0];
    const show = new Function('fetch', 'location', 'navigator', script + '\nreturn show;')(
        fetch, { replace, hostname: 'noesiis.com', search: query }, { language, userAgent: 'NousMac' },
    );
    return { replace, fetch, show };
}

it('waits for Show passport and checks the same Grid again before opening navigation', async () => {
    const { replace, fetch, show } = checkpoint('?grid=genesis&from=hub');
    expect(show.textContent).toBe('Show passport');
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce({ status: 200, json: async () => ({ status: 'visitor', expires_at: Date.now() + 60000 }) })
        .mockResolvedValueOnce({ status: 204 });
    await show.onclick();
    expect(fetch.mock.calls[0][0]).toBe('https://api.noesiis.com/api/v1/immigration/admit');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ proof: { kind: 'portal_session' } });
    expect(fetch.mock.calls[1][0]).toBe('/grids/pass-check?grid=genesis');
    expect(replace).toHaveBeenCalledWith('/grids/map?grid=genesis');
});

it('uses 여권 and leaves the checkpoint closed on foreign or repeated Grid requests', () => {
    for (const query of ['?grid=elsewhere', '?grid=genesis&grid=elsewhere']) {
        const { show, fetch } = checkpoint(query, 'ko-KR');
        expect(show.textContent).toBe('여권 제시');
        expect(show.disabled).toBe(true);
        expect(fetch).not.toHaveBeenCalled();
    }
});

it.each([
    [401, {}, 204], [403, {}, 204], [503, {}, 204], [200, { status: 'visitor', expires_at: 1 }, 204],
    [200, {}, 204], [200, { status: 'citizen' }, 200], [200, { status: 'citizen' }, 401],
] as const)('refuses unconfirmed admission %s %j %s', async (status, body, reply) => {
    const { replace, fetch, show } = checkpoint();
    fetch.mockResolvedValueOnce({ status, json: async () => body }).mockResolvedValueOnce({ status: reply });
    await show.onclick();
    expect(replace).not.toHaveBeenCalled();
    expect(show.disabled).toBe(false);
});

it('discards an unfinished passport check on departure and refuses a later denial', async () => {
    const events = new EventTarget();
    const fetch = vi.fn();
    const replace = vi.fn();
    const load = vi.fn();
    const pause = vi.fn();
    const check = new Function('fetch', 'window', 'document', 'location', access + '\n' + ui + '\nreturn guardStation;')(
        fetch, events, { documentElement: document.documentElement, hidden: false, addEventListener: vi.fn() }, { replace },
    );
    let finish!: (reply: { status: number }) => void;
    fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ status: 401 });
    const guard = check('genesis', load, pause);
    events.dispatchEvent(new Event('pagehide'));
    finish({ status: 204 });
    await Promise.resolve();
    expect(guard.open()).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(await guard.check()).toBe(false);
    expect(replace).toHaveBeenCalledWith('/grids/immigration?grid=genesis');
    expect(document.documentElement.classList.contains('cleared')).toBe(false);
});

it('maps every published interior kind to the cutaway and keeps wall labels as text', () => {
    const kinds = JSON.parse(read('index.html').match(/window\.GRID_KINDS = (.*);/)![1]).drawW;
    const { roomCatalog, roomFixtures } = new Function(read('room-view.js') + '\nreturn {roomCatalog,roomFixtures}')();
    expect(Object.keys(roomCatalog).sort()).toEqual(Object.keys(kinds).sort());
    const item = { pos: [0, 1, 0], size: [2, 1, 2], label: '<b>Reception</b>', rotY: Math.PI / 2 };
    const items = [...Object.keys(kinds), 'tree', 'grass'].map(kind => ({ ...item, kind }));
    const fixtures = roomFixtures([...items, null, { ...item, kind: 'door', rotY: Infinity }]);
    expect(fixtures).toHaveLength(Object.keys(kinds).length);
    for (const fixture of fixtures) {
        expect(fixture.name).toBe(item.label);
        expect(fixture.s).toBeCloseTo(1);
        expect(fixture.c).toBeCloseTo(0);
        expect(fixture.color).toMatch(/^#[0-9a-f]{6}$/);
    }
});
