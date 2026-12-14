export const LEASE_TICKS = 2;
export const FAIR_WAIT_TICKS = 4;

export function fictionalJob(queuedAt) {
    return { queuedAt, status: 'queued', leaseUntil: null, effects: 0 };
}

export function tickFictionalJob(job, tick, {
    profile = 'recovery', online = true, paused = false, authorized = true,
    receiverAvailable = true, higherPriority = false, crash = null,
} = {}) {
    if (job.status === 'done') return [job, 'Recorded completion retained'];
    if (!online) return [job, 'Waiting for worker restart'];
    if (paused) return [job, 'Waiting for owner resume'];
    if (!authorized) return [job, 'Waiting for authorization'];

    if (job.status === 'claimed') {
        if (profile === 'pending-only' || tick < job.leaseUntil) return [job, 'Claim still outstanding'];
        if (!receiverAvailable) return [job, 'Waiting to reconcile an unknown outcome'];
        return [
            { ...job, status: 'done', leaseUntil: null, effects: 1 },
            job.effects === 1 ? 'Existing receiver receipt recorded' : 'Expired claim retried and recorded',
        ];
    }
    if (higherPriority && (profile === 'pending-only' || tick - job.queuedAt < FAIR_WAIT_TICKS)) {
        return [job, 'Other fictional job ran'];
    }
    if (!receiverAvailable) return [job, 'Waiting for receiver availability'];
    if (crash) {
        const effects = crash === 'after-effect' ? 1 : 0;
        return [
            { ...job, status: 'claimed', leaseUntil: tick + LEASE_TICKS, effects },
            crash === 'after-effect' ? 'Worker exited after receiver effect' : 'Worker exited before receiver effect',
        ];
    }
    return [{ ...job, status: 'done', effects: 1 }, 'Receiver effect and completion recorded'];
}

export function runContinuityCases({ seed = 20261213, profile = 'recovery' } = {}) {
    const start = seed % 79;
    const downtime = 2 + seed % 4;
    const gap = Array.from({ length: downtime }, () => ({ online: false }));
    const pressure = Array.from({ length: 7 + seed % 4 }, () => ({ higherPriority: true }));
    const replay = [{}, {}];
    const run = (id, title, inputs, expected) => {
        let job = fictionalJob(start);
        let doneAt = null;
        const trace = inputs.map((options, offset) => {
            const tick = start + offset;
            const [next, reason] = tickFictionalJob(job, tick, { ...options, profile });
            job = next;
            if (doneAt === null && job.status === 'done') doneAt = offset;
            return `Tick ${offset} · ${reason} · ${job.status} · ${job.effects} receiver effects`;
        });
        const passed = job.status === 'done' && job.effects === 1 && doneAt === expected;
        const finished = doneAt === null ? `Still ${job.status}` : `Completed at tick ${doneAt}`;
        const detail = `${finished} with ${job.effects} receiver effects. Expected completion at tick ${expected} with one effect.`;
        return { id, title, passed, detail, trace };
    };
    return [
        run('before-claim', 'Restart before claim', [...gap, {}, ...replay], downtime),
        run('before-effect', 'Restart after claim and before effect', [{ crash: 'before-effect' }, ...gap, {}, ...replay], downtime + 1),
        run('after-effect', 'Restart after effect and before completion', [{ crash: 'after-effect' }, ...gap, {}, ...replay], downtime + 1),
        run('unknown-receipt', 'Receiver outcome temporarily unknown', [
            { crash: 'after-effect' }, ...gap, { receiverAvailable: false }, { receiverAvailable: false }, {}, ...replay,
        ], downtime + 3),
        run('priority-pressure', 'Older work under continuous queue pressure', pressure, FAIR_WAIT_TICKS),
        run('receiver-outage', 'Receiver temporarily unavailable', [{ receiverAvailable: false }, { receiverAvailable: false }, {}, ...replay], 2),
        run('pause-authorization', 'Owner pause and missing authorization', [{ paused: true }, { authorized: false }, {}, ...replay], 2),
        run('repeat-ticks', 'Completed job seen again', [{}, ...replay], 0),
    ];
}
