/**
 * The Portal administrator's inspection queue (D-MONEY-12) as an external store: the page reads
 * it with useSyncExternalStore. The first subscriber loads the queue; deciding a job reloads it.
 */
import { decideInspection, fetchImportantJobs, inspectionRefusalText, type ImportantJob } from '@/lib/api/inspections';

export type InspectionsState = {
    load: { state: 'loading' } | { state: 'refused'; code: string; status?: number } | { state: 'ready'; jobs: ImportantJob[] };
    busy: string | null;
    notice: { tone: 'ok' | 'bad'; text: string } | null;
};

export function createInspectionsStore() {
    let state: InspectionsState = { load: { state: 'loading' }, busy: null, notice: null };
    let started = false;
    const listeners = new Set<() => void>();
    const set = (next: Partial<InspectionsState>) => { state = { ...state, ...next }; for (const l of listeners) l(); };

    async function refresh(): Promise<void> {
        const res = await fetchImportantJobs();
        set({ load: res.ok ? { state: 'ready', jobs: res.data.jobs } : { state: 'refused', code: res.code, status: res.status } });
    }

    async function decide(job: ImportantJob, verdict: 'pass' | 'fail', note: string): Promise<void> {
        set({ busy: job.contract_id, notice: null });
        const res = await decideInspection(job.contract_id, verdict, note);
        if (!res.ok) {
            set({ busy: null, notice: { tone: 'bad', text: inspectionRefusalText(res.code) } });
        } else if (res.data.verdict === 'pass') {
            set({ busy: null, notice: { tone: 'ok', text: `${job.structure_name ?? job.title} passed. Paid ${res.data.paid_wei} wei for the working time (${res.data.paid_to_debts_wei} to the worker's debts first)${res.data.hall_built ? '; the hall is built' : '; the land was taken meanwhile, so no hall'}.` } });
        } else {
            set({ busy: null, notice: { tone: 'ok', text: `${job.structure_name ?? job.title} failed. The working time was paid (${res.data.paid_wei} wei) and the Nous is fired from build jobs.` } });
        }
        await refresh();
    }

    return {
        subscribe(l: () => void) {
            listeners.add(l);
            if (!started) { started = true; void refresh(); }
            return () => { listeners.delete(l); };
        },
        getSnapshot: () => state,
        refresh,
        decide,
    };
}

export const inspectionsStore = createInspectionsStore();
