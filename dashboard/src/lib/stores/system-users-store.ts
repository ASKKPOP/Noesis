/**
 * The System users list (D-SITE-02) as an external store: the page reads it with
 * useSyncExternalStore. The first subscriber loads the list; an add or a remove reloads it.
 */
import { listSystemOperators, refusalText, type SystemOperator } from '@/lib/api/system-operators';

export type SystemUsersListing = { state: 'loading' } | { state: 'refused'; text: string } | { state: 'ready'; rows: SystemOperator[] };

export function createSystemUsersStore(list: typeof listSystemOperators = listSystemOperators) {
    let state: SystemUsersListing = { state: 'loading' };
    let started = false;
    const listeners = new Set<() => void>();

    async function reload(): Promise<void> {
        const r = await list();
        state = r.ok ? { state: 'ready', rows: r.data } : { state: 'refused', text: refusalText(r.code) };
        for (const l of listeners) l();
    }

    return {
        subscribe(l: () => void) {
            listeners.add(l);
            if (!started) { started = true; void reload(); }
            return () => { listeners.delete(l); };
        },
        getSnapshot: () => state,
        reload,
    };
}
