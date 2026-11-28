/**
 * Option C: the orbital map tries the Bevy/WASM scene first and falls back to three.js.
 * A fake WASM module stands in for viz-rs (jsdom has no WebGL2 and no /viz/ bundle).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __testing, mountBevyDistrict, mountCrewBevy, mountOrbitalBevy, READY_TIMEOUT_MS, rendererChoice, type VizModule } from '@/components/worldmap/orbital-bevy';

type Callbacks = { onReady(): void; onFatal(why: string): void; onPick(p: unknown): void; onCrewPick?(id: unknown): void };

function fakeModule() {
    const calls: string[] = [];
    const cbs: Callbacks[] = [];
    const mod: VizModule = {
        default: async () => undefined,
        start: (_sel, c) => { calls.push('start'); cbs.push(c as Callbacks); },
        set_parcels: (j) => calls.push(`parcels:${JSON.parse(j).length}`),
        set_zones: () => calls.push('zones'),
        set_objects: () => calls.push('objects'),
        focus_grid: (n) => calls.push(`focus:${n}`),
        pulse: (id) => calls.push(`pulse:${id ?? ''}`),
        set_earth: () => calls.push('earth'),
        set_paused: (p) => calls.push(`paused:${p}`),
        stats: () => '{}',
        district_open: (a) => calls.push(`d.open:${a}`),
        district_close: () => calls.push('d.close'),
        district_lots: (j) => calls.push(`d.lots:${JSON.parse(j).length}`),
        district_nous: (j) => calls.push(`d.nous:${JSON.parse(j).length}`),
        district_act: (d, sg) => calls.push(`d.act:${d}:${sg}`),
        district_pulse: (id) => calls.push(`d.pulse:${id ?? ''}`),
        district_stats: () => '{}',
        set_crew_model: (j) => calls.push(`crew:${JSON.parse(j).grid}`),
        crew_close: () => calls.push('crew.close'),
        crew_stats: () => '{}',
    };
    return { mod, calls, cbs, last: () => cbs[cbs.length - 1] };
}

function page() {
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    host.appendChild(canvas);
    document.body.appendChild(host);
    const bevyShown = (): boolean => !!document.getElementById('noesis-bevy-canvas') && host.contains(document.getElementById('noesis-bevy-canvas'));
    return { host, canvas, bevyShown };
}

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const opts = { onPick: () => {} };

afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('orbital renderer choice', () => {
    it('is Bevy by default and three.js only when asked', () => {
        expect(rendererChoice('')).toBe('bevy');
        expect(rendererChoice('?renderer=bevy')).toBe('bevy');
        expect(rendererChoice('?lang=ko&renderer=three')).toBe('three');
        expect(rendererChoice('?renderer=THREE')).toBe('bevy');
    });
});

describe('mountOrbitalBevy', () => {
    it('rejects without WebGL2 and leaves the page as it was', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: false });
        const { host, canvas } = page();
        await expect(mountOrbitalBevy(canvas, opts)).rejects.toThrow(/webgl2/);
        expect(host.children.length).toBe(1);
        expect(canvas.style.display).toBe('');
        expect(f.calls).toEqual([]);
    });

    it('rejects when the bundle does not load', async () => {
        __testing.use({ module: async () => { throw new Error('404'); }, webgl2: true });
        const { host, canvas } = page();
        await expect(mountOrbitalBevy(canvas, opts)).rejects.toThrow(/404/);
        expect(host.children.length).toBe(1);
    });

    it('shows Bevy once it draws, and forwards the handle calls', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const pending = mountOrbitalBevy(canvas, opts);
        await flush();
        f.last().onReady();
        const h = await pending;
        expect(bevyShown()).toBe(true);
        expect(canvas.style.display).toBe('none');
        h.setParcels([{ id: 'a' } as never, { id: 'b' } as never]);
        h.focusGrid('Moon');
        h.pulse();
        expect(f.calls).toEqual(['start', 'parcels:2', 'focus:Moon', 'pulse:']);
        h.dispose();
        expect(bevyShown()).toBe(false);
        expect(canvas.style.display).toBe('block');
        expect(f.calls.at(-1)).toBe('paused:true');
    });

    it('falls back when no frame comes in time, and pauses the app', async () => {
        vi.useFakeTimers();
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const pending = mountOrbitalBevy(canvas, opts);
        const seen = expect(pending).rejects.toThrow(/no frame/);
        await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 1);
        await seen;
        expect(bevyShown()).toBe(false);
        expect(f.calls).toContain('paused:true');
    });

    it('a double mount (React StrictMode) leaves the newer mount showing', async () => {
        vi.useFakeTimers();
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const first = mountOrbitalBevy(canvas, opts);
        const firstSeen = expect(first).rejects.toThrow(/superseded/);
        const second = mountOrbitalBevy(canvas, opts);
        await vi.advanceTimersByTimeAsync(0);
        f.last().onReady();
        const h = await second;
        await firstSeen;
        // The bug this guards: the older mount's timeout used to pause the app and remove the canvas.
        await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS * 2);
        expect(bevyShown()).toBe(true);
        expect(f.calls.filter((c) => c === 'paused:true')).toEqual([]);
        h.dispose();
        expect(bevyShown()).toBe(false);
    });

    it('a remount while the first mount waits for its frame leaves the newer one showing', async () => {
        vi.useFakeTimers();
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const first = mountOrbitalBevy(canvas, opts);
        const firstSeen = expect(first).rejects.toThrow(/superseded/);
        await vi.advanceTimersByTimeAsync(0);
        expect(f.calls).toEqual(['start']); // the first mount is waiting for a frame
        const second = mountOrbitalBevy(canvas, opts);
        await vi.advanceTimersByTimeAsync(0);
        f.last().onReady();
        await second;
        await firstSeen;
        await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS * 2);
        expect(bevyShown()).toBe(true);
        expect(canvas.style.display).toBe('none');
        expect(f.calls.filter((c) => c === 'paused:true')).toEqual([]);
    });

    it('a stale handle disposes nothing of the newer mount', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const p1 = mountOrbitalBevy(canvas, opts); await flush(); f.last().onReady();
        const h1 = await p1;
        h1.dispose();
        const p2 = mountOrbitalBevy(canvas, opts); await flush(); f.last().onReady();
        await p2;
        h1.dispose();
        expect(bevyShown()).toBe(true);
        expect(canvas.style.display).toBe('none');
    });

    it('a panic before the first frame rejects; after it, onFatal hands back to three.js', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const { canvas, bevyShown } = page();
        const p1 = mountOrbitalBevy(canvas, opts); await flush();
        f.last().onFatal('boom');
        await expect(p1).rejects.toThrow(/boom/);
        expect(bevyShown()).toBe(false);

        const onFatal = vi.fn();
        const p2 = mountOrbitalBevy(canvas, opts, onFatal); await flush(); f.last().onReady();
        await p2;
        f.last().onFatal('later');
        expect(onFatal).toHaveBeenCalledWith('later');
        expect(bevyShown()).toBe(false);
        expect(canvas.style.display).toBe('block');
    });
});

describe('mountBevyDistrict', () => {
    function overlay() {
        const box = document.createElement('div');
        const canvas = document.createElement('canvas');
        box.appendChild(canvas);
        document.body.appendChild(box);
        return { box, canvas };
    }
    const bevyIn = (el: HTMLElement): boolean => !!el.querySelector('#noesis-bevy-canvas');

    async function station(f: ReturnType<typeof fakeModule>) {
        const p = page();
        const pending = mountOrbitalBevy(p.canvas, opts);
        await flush(); f.last().onReady();
        return { ...p, handle: await pending };
    }

    it('is null while Bevy is not drawing the station (three.js district then)', () => {
        __testing.use({ module: async () => fakeModule().mod, webgl2: true });
        const o = overlay();
        expect(mountBevyDistrict(o.box, o.canvas, 0x3fa6bd, () => {})).toBeNull();
        expect(o.canvas.style.display).toBe('');
    });

    it('borrows the station canvas, forwards calls, and gives it back on close', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const st = await station(f);
        const o = overlay();
        const d = mountBevyDistrict(o.box, o.canvas, 0x3fa6bd, () => {})!;
        expect(bevyIn(o.box)).toBe(true);
        expect(bevyIn(st.host)).toBe(false);
        expect(o.canvas.style.display).toBe('none');
        d.setLots([{ id: 'a' } as never, { id: 'b' } as never, { id: 'c' } as never]);
        d.setNous([{ did: 'x', name: 'X', color: 1, asleep: false }]);
        d.act('x', '⇄');
        d.pulse('a');
        d.dispose();
        d.dispose(); // twice is harmless
        expect(f.calls.slice(1)).toEqual([`d.open:${0x3fa6bd}`, 'd.lots:3', 'd.nous:1', 'd.act:x:⇄', 'd.pulse:a', 'd.close']);
        expect(bevyIn(st.host)).toBe(true);
        expect(bevyIn(o.box)).toBe(false);
        expect(o.canvas.style.display).toBe('block');
        d.setLots([]); // after close: nothing reaches the scene
        expect(f.calls.at(-1)).toBe('d.close');
    });

    it('when Bevy stops while a district is open, the district goes back to three.js', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        await station(f);
        const o = overlay();
        const lost = vi.fn();
        const d = mountBevyDistrict(o.box, o.canvas, 1, lost)!;
        f.last().onFatal('boom');
        expect(lost).toHaveBeenCalledTimes(1);
        expect(o.canvas.style.display).toBe('block');
        expect(bevyIn(o.box)).toBe(false);
        d.dispose();
        expect(f.calls).not.toContain('d.close');
        // And a new district now gets three.js.
        expect(mountBevyDistrict(o.box, o.canvas, 1, () => {})).toBeNull();
    });

    it('if the station unmounts first, closing the district does not resurrect it', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const st = await station(f);
        const o = overlay();
        const d = mountBevyDistrict(o.box, o.canvas, 1, () => {})!;
        st.handle.dispose();
        d.dispose();
        expect(bevyIn(st.host)).toBe(false);
        expect(bevyIn(o.box)).toBe(false);
        expect(f.calls).toContain('d.close');
    });
});

describe('mountCrewBevy (the crew-built Grid, D-V3-46)', () => {
    const model = JSON.stringify({ grid: 'genesis' });
    const box = () => { const h = document.createElement('div'); document.body.appendChild(h); return h; };

    it('rejects without WebGL2 or a bundle and leaves the box empty', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: false });
        const h = box();
        await expect(mountCrewBevy(h, model, () => {})).rejects.toThrow(/webgl2/);
        __testing.use({ module: async () => { throw new Error('404'); }, webgl2: true });
        await expect(mountCrewBevy(h, model, () => {})).rejects.toThrow(/404/);
        expect(h.children.length).toBe(0);
        expect(f.calls).toEqual([]);
    });

    it('draws the model once Bevy has a frame, reports picks, hides and shows, and closes on dispose', async () => {
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const h = box();
        const picks: (string | null)[] = [];
        const pending = mountCrewBevy(h, model, (id) => picks.push(id));
        await flush();
        expect(f.calls).toEqual(['start']); // the model waits for the first frame
        f.last().onReady();
        const handle = await pending;
        expect(f.calls).toEqual(['start', 'crew:genesis']);
        expect(h.querySelector('#noesis-bevy-canvas')).not.toBeNull();
        f.last().onCrewPick?.('A-01-d1');
        f.last().onCrewPick?.(null);
        f.last().onCrewPick?.(42);
        expect(picks).toEqual(['A-01-d1', null, null]);
        handle.show(false);
        expect((h.firstChild as HTMLElement).hidden).toBe(true);
        expect(f.calls.at(-1)).toBe('paused:true');
        handle.show(true);
        expect((h.firstChild as HTMLElement).hidden).toBe(false);
        expect(f.calls.at(-1)).toBe('start'); // start() resumes and puts the callbacks back
        handle.dispose();
        expect(h.children.length).toBe(0);
        expect(f.calls.slice(-2)).toEqual(['crew.close', 'paused:true']);
        f.last().onCrewPick?.('A-02-d1');
        expect(picks).toHaveLength(3); // nothing after dispose
    });

    it('falls back when no frame comes in time; a panic after mounting calls onFatal', async () => {
        vi.useFakeTimers();
        const f = fakeModule();
        __testing.use({ module: async () => f.mod, webgl2: true });
        const h = box();
        const late = mountCrewBevy(h, model, () => {});
        const seen = expect(late).rejects.toThrow(/no frame/);
        await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 1);
        await seen;
        expect(h.children.length).toBe(0);
        const fatal: string[] = [];
        const next = mountCrewBevy(h, model, () => {}, (why) => fatal.push(why));
        await vi.advanceTimersByTimeAsync(0);
        f.last().onReady();
        await next;
        f.last().onFatal('panicked');
        expect(fatal).toEqual(['panicked']);
        expect(h.children.length).toBe(0);
    });
});
