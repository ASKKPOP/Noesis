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
    delete document.documentElement.dataset.theme;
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
    const style = document.createElement('style');
    style.textContent = read('room-view.css');
    const panel = document.createElement('dialog');
    panel.id = 'plan';
    document.body.append(style, panel);
    const finishes = (theme: string) => {
        document.documentElement.dataset.theme = theme;
        const css = getComputedStyle(panel);
        const finish = (name: string) => css.getPropertyValue('--' + name).trim();
        const fixtures = roomFixtures([...items, null, { ...item, kind: 'door', rotY: Infinity }], finish);
        expect(fixtures).toHaveLength(Object.keys(kinds).length);
        for (const fixture of fixtures) {
            expect(fixture.name).toBe(item.label);
            expect(fixture.s).toBeCloseTo(1);
            expect(fixture.c).toBeCloseTo(0);
            expect(fixture.color).toMatch(/^#[0-9a-f]{6}$/);
            expect(fixture.color).toBe(finish(roomCatalog[fixture.kind][1]));
        }
        return { deck: finish('deck'), colors: fixtures.map((fixture: { color: string }) => fixture.color) };
    };
    const dark = finishes('dark'), light = finishes('light');
    expect(dark.deck).toBe('#303138');
    expect(dark.deck).not.toBe(light.deck);
    expect(dark.colors).not.toEqual(light.colors);
    expect(roomCatalog.battery_bank[1]).toBe('iron');
    expect(roomCatalog.power_core[1]).toBe('bronze');
});

it('reports only the open, cleared and loaded parcel to the Desktop bridge', async () => {
    const restriction = new Function(access + '\nreturn stationRoomRestriction;')();
    const create = new Function('roomView', 'stationRoom', 'stationRoomRestriction', 'document', 'fetch',
        ui + '\nreturn stationPlans;');
    const seed = Number(process.env.GUIDE_ROOM_SEED ?? 601);
    let state = seed;
    const choose = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 16) & 1;
    console.log('P-STATION-07 and P-PULSE-05 guide inputs', { seed, cases: 1000 });
    for (let test = 0; test < 1000; test++) {
        const admitted = Boolean(choose()), planAvailable = Boolean(choose());
        const hall = Boolean(choose()), home = Boolean(choose()), earlyClose = Boolean(choose());
        const closed = Boolean(choose()), stale = Boolean(choose()), denied = Boolean(choose());
        const nodes = { plan: { open: false, showModal() { this.open = true; }, close() { this.open = false; } },
            planContent: { textContent: '', replaceChildren() {} }, closePlan: {}, planName: { textContent: '' } };
        const parcels: Array<string | null> = [];
        const load = vi.fn();
        let version = 1;
        const refuse = vi.fn();
        const fetchPlan = vi.fn(async () => {
            if (stale) version++;
            return { status: denied ? 401 : 200, json: async () => ({}) };
        });
        const open = create(() => ({ load, dispose() {} }), () => planAvailable ? [{ kind: 'seat' }] : null,
            restriction, { hidden: false }, fetchPlan);
        const plans = open({
            $: (id: keyof typeof nodes) => nodes[id], publication: { grid: 'genesis' },
            guard: { check: async () => admitted, open: () => admitted, snapshot: () => ({ version }), refuse },
            pause() {}, reportRoom: (room: string | null) => parcels.push(room),
        });
        const id = hall ? 'civic-center' : `B-${test}-d1`;
        const pending = plans.show({ id, kind: hall ? 'hall' : 'parcel', home, closed, size: { length: 1, width: 1 } });
        if (earlyClose) plans.close();
        await pending;
        const active = admitted && !earlyClose;
        const restricted = home || closed;
        const requested = active && !restricted;
        expect(fetchPlan).toHaveBeenCalledTimes(Number(requested));
        expect(refuse).toHaveBeenCalledTimes(Number(requested && !stale && denied));
        const fitted = requested && !stale && !denied && planAvailable;
        if (fitted) expect(load).toHaveBeenCalledWith([{ kind: 'seat' }]);
        else if (active && (restricted || (!stale && !denied))) {
            expect(load).toHaveBeenCalledWith([], expect.stringMatching(/footprint only/i));
        } else expect(load).not.toHaveBeenCalled();
        if (fitted && !hall) expect(parcels.at(-1)).toBe(id);
        else expect(parcels.filter(Boolean)).toEqual([]);
        plans.close();
        expect(parcels.at(-1)).toBeNull();
    }
});
