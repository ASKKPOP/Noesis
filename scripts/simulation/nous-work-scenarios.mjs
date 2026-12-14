import { acceptReceipt, applyReceipt } from './nous-simulation-core.mjs';

const grid = 'Genesis';
const owner = 'Demo requester';
const builder = 'Demo builder';
const verifier = 'Demo reviewer';

function check(label, actual, expected) {
    return { label, actual, expected };
}

function result(events, ...checks) {
    return { events, checks };
}

function workAction(id, extras = {}) {
    return { id, grid, version: 7, identity: builder, revision: 3, scope: 'read timetable', enabled: true, cost: 0, ...extras };
}

function authorize(action, policy, grant) {
    if (policy.paused) return 'Paused';
    if (action.grid !== policy.grid || action.identity !== policy.identity) return 'Wrong Grid or identity';
    if (action.revision !== policy.revision) return 'Stale revision';
    if (!action.enabled || action.cost > policy.budget) return 'Unavailable capability or budget';
    if (policy.mode === 'Automatic') return 'Dispatch';
    if (!grant || grant.id !== action.id || grant.scope !== action.scope || grant.kind !== policy.mode ||
        grant.identity !== action.identity || grant.revision !== action.revision || grant.expires <= policy.tick ||
        grant.consumed || action.cost > grant.ceiling) {
        return policy.mode === 'Confirm' ? 'Await approval' : 'Await order';
    }
    return 'Dispatch';
}

function policy(extras = {}) {
    return { grid, identity: builder, revision: 3, mode: 'Automatic', budget: 0, tick: 42, paused: false, ...extras };
}

function exactGrant(action, extras = {}) {
    return { kind: 'Confirm', id: action.id, scope: action.scope, identity: action.identity, revision: action.revision, expires: 52, ceiling: 0, ...extras };
}

function evidence(sources, day) {
    const families = new Set(sources.map(source => source.family)).size;
    const exact = sources.filter(source => source.issuer === 'Simulated timetable registry' &&
        source.facility === 'Workshop A' && source.effectiveDay === day);
    exact.sort((left, right) => right.version - left.version);
    const authority = exact[0];
    if (!authority || exact.some(source => source.version === authority.version && source.time !== authority.time)) {
        return { families, status: 'Conflicting hours', time: '', revision: 0 };
    }
    return { families, status: 'Finding checked', time: authority.time, revision: authority.version };
}

function sources(day, adverse = false) {
    const digest = { issuer: 'Library digest', family: 'timetable', facility: 'Workshop A', version: 7, time: '09:00', effectiveDay: day };
    return [digest, { ...digest, issuer: 'Syndicated digest' }, { issuer: 'Simulated timetable registry', family: 'timetable', facility: 'Workshop A', version: 8, time: '10:00', effectiveDay: adverse ? null : day }];
}

function chooseCandidate(candidates, budget, joinedGrid) {
    return candidates
        .filter(candidate => candidate.grid === joinedGrid && candidate.beneficiary && candidate.finish &&
            candidate.ready && !candidate.duplicate && candidate.cost <= budget)
        .sort((left, right) => left.priority - right.priority || left.observed - right.observed || left.id.localeCompare(right.id))[0];
}

function beginCard(seed) {
    return { id: `Simulated card ${seed}`, grid, version: 0, owner, builder, stage: 'Invitation', evidence: [], tests: [], refusal: '' };
}

function cardStep(card, actor, action, reply = {}) {
    const next = (stage, extras = {}) => ({ ...card, ...extras, stage, version: card.version + 1 });
    if (reply.grid !== card.grid) return card;

    switch (card.stage) {
        case 'Invitation':
            if (actor !== card.builder) return card;
            if (action === 'accept') return next('Plan');
            if (action === 'decline') return next('Declined');
            return card;
        case 'Plan':
            return actor === card.owner && action === 'approve' && reply.planVersion === card.version ? next('Build') : card;
        case 'Build':
            return actor === card.builder && action === 'build' && reply.evidence?.length
                ? next('Test', { evidence: reply.evidence })
                : card;
        case 'Test':
            return actor === card.builder && action === 'test' && reply.passed && card.evidence.length
                ? next('Verify', { tests: ['Sources cited'] })
                : card;
        case 'Verify':
            if (actor !== verifier || actor === card.builder) return card;
            if (action === 'confirm' && reply.evidenceMatches) return next('Deploy');
            if (action === 'refuse' && reply.reason) return next('Test', { tests: [], refusal: reply.reason });
            return card;
        case 'Deploy':
            return actor === card.builder && action === 'deploy' && reply.destination ? next('Notice', { destination: reply.destination }) : card;
        case 'Notice':
            return actor === card.builder && action === 'announce' && card.destination ? next('Done') : card;
        default:
            return card;
    }
}

function cardRun(seed, adverse) {
    let card = beginCard(seed);
    const events = ['Requester issued a fictional Genesis invitation.'];
    function step(actor, action, info = {}) {
        const candidate = cardStep(card, actor, action, { grid, ...info });
        if (candidate === card) {
            events.push(`${actor} tried ${action}. Grid refused; stage remains ${card.stage}.`);
            return false;
        }
        const updated = applyReceipt(card, candidate);
        const accepted = updated !== card;
        if (accepted) card = { ...candidate, version: updated.version };
        events.push(`${actor} submitted ${action}. ${accepted ? `Genesis accepted revision ${card.version}; stage ${card.stage}.` : 'Receipt did not match.'}`);
        return accepted;
    }
    const unassigned = step(verifier, 'accept');
    step(builder, 'accept');
    const wrongPlan = step(owner, 'approve', { planVersion: card.version - 1 });
    step(owner, 'approve', { planVersion: card.version });
    step(builder, 'build', { evidence: ['Grid timetable revision 7', 'Grid timetable revision 8'] });
    step(builder, 'test', { passed: true });
    const selfVerify = step(builder, 'confirm', { evidenceMatches: true });
    const foreignVerify = step(verifier, 'confirm', { grid: 'Elsewhere', evidenceMatches: true });

    if (adverse) {
        const confirmation = step(verifier, 'confirm', { evidenceMatches: false });
        step(verifier, 'refuse', { reason: 'Revision applicability has not been established' });
        return { events, card, unassigned, wrongPlan, selfVerify, foreignVerify, confirmation };
    }

    const confirmation = step(verifier, 'confirm', { evidenceMatches: true });
    const foreignDeploy = step(builder, 'deploy', { grid: 'Elsewhere', destination: 'Library' });
    step(builder, 'deploy', { destination: `Genesis Library / simulated findings ${seed}` });
    const peerNotice = step(verifier, 'announce');
    step(builder, 'announce');
    return { events, card, unassigned, wrongPlan, selfVerify, foreignVerify, confirmation, foreignDeploy, peerNotice };
}

export const workScenarios = [
    {
        id: 'architecture',
        title: 'From acknowledged settings to a Grid receipt',
        summary: 'A fictional library move tests the separate desktop, Brain and Grid checks.',
        run({ adverse, seed }) {
            const action = workAction(`move-${seed}`, { scope: 'move to catalogue room' });
            const adjacent = ['reading room', 'catalogue room'];
            const destination = adverse ? 'closed archive' : 'catalogue room';
            const dispatch = authorize(action, policy()) === 'Dispatch';
            const allowed = dispatch && adjacent.includes(destination);
            const receipt = { ...action, version: action.version + 1 };
            const confirmed = allowed && acceptReceipt(action, receipt);
            return result(['Desktop acknowledged Automatic.', `Brain proposed ${destination}; Grid ${allowed ? 'accepted an adjacent move' : 'refused a closed route'}.`, confirmed ? 'The activity ledger recorded the move.' : 'The ledger kept the current location and requested fresh exits.'],
                check('Brain had authority to propose', dispatch, true),
                check('Published adjacency permitted the move', allowed, !adverse),
                check('Activity followed the Grid receipt', confirmed, !adverse));
        },
    },
    {
        id: 'modes',
        title: 'Automatic, Confirm and Orders',
        summary: 'The same discretionary action runs under three independent mode decisions.',
        run({ adverse, seed }) {
            const action = workAction(`mode-${seed}`);
            const automatic = authorize(action, policy({ paused: adverse }));
            const confirm = authorize(action, policy({ mode: 'Confirm', paused: adverse }));
            const orders = authorize(action, policy({ mode: 'Orders', paused: adverse }));
            const grant = exactGrant(action);
            const approved = authorize(action, policy({ mode: 'Confirm', paused: adverse }), grant);
            return result([`Automatic: ${automatic}.`, `Confirm: ${confirm}; after exact approval: ${approved}.`, `Orders: ${orders}.`],
                check('Automatic', automatic, adverse ? 'Paused' : 'Dispatch'),
                check('Confirm before approval', confirm, adverse ? 'Paused' : 'Await approval'),
                check('Confirm after exact approval', approved, adverse ? 'Paused' : 'Dispatch'),
                check('Orders with no order', orders, adverse ? 'Paused' : 'Await order'));
        },
    },
    {
        id: 'authority',
        title: 'Exact grant at dispatch',
        summary: 'Approval binds the identity, revision, recipient scope, expiry and spending ceiling.',
        run({ adverse, seed }) {
            const planned = workAction(`invite-${seed}`, { scope: 'share two public records with timetable keeper' });
            const grant = exactGrant(planned);
            const current = policy({ mode: 'Confirm' });
            const pending = adverse ? { ...planned, scope: 'share with another recipient' } : planned;
            const first = authorize(pending, current, grant);
            const second = authorize(pending, current, { ...grant, consumed: first === 'Dispatch' });
            const downgraded = authorize(planned, { ...current, revision: 4 }, grant);
            const disabled = authorize({ ...planned, enabled: false }, current, grant);
            const expired = authorize(planned, current, { ...grant, expires: current.tick });
            const costly = authorize({ ...planned, cost: 1 }, { ...current, budget: 1 }, grant);
            return result([`Current action: ${pending.scope}.`, `First attempt: ${first}; second attempt: ${second}.`, `After a mode revision: ${downgraded}; disabled research connector: ${disabled}.`],
                check('Scope decision', first, adverse ? 'Await approval' : 'Dispatch'),
                check('No second send', second, 'Await approval'),
                check('Revision gate', downgraded, 'Stale revision'),
                check('Disabled capability stayed disabled', disabled, 'Unavailable capability or budget'),
                check('Expired grant could not send', expired, 'Await approval'),
                check('Cost above approval ceiling could not send', costly, 'Await approval'));
        },
    },
    {
        id: 'loop',
        title: 'From an empty queue to evidence',
        summary: 'A bounded goal uses a dependency-ready task and waits when the timetable cannot be established.',
        run({ adverse, seed }) {
            const day = 42 + seed % 7;
            const task = { id: `hours-${seed}`, grid, beneficiary: 'Workshop readers', finish: 'Check authoritative hours', ready: true, cost: 0, priority: 2, observed: 1 };
            const chosen = chooseCandidate([task], 0, grid);
            const decision = authorize(workAction(task.id), policy());
            const observed = evidence(sources(day, adverse), day);
            const complete = Boolean(chosen) && decision === 'Dispatch' && observed.revision > 0;
            return result(['Observed two conflicting hours with an empty queue.', `Goal selected for ${chosen.beneficiary}. The next task reads a timetable.`, complete ? 'Checked the effective date and closed the task.' : 'Waiting for the registry to establish the effective date.'],
                check('Finite goal created', Boolean(chosen), true),
                check('Action authorized before it ran', decision, 'Dispatch'),
                check('Task closed only on adequate evidence', complete, !adverse));
        },
    },
    {
        id: 'selection',
        title: 'Choose the next finite goal',
        summary: 'An eligible order precedes a commitment and an observed need. Duplicate and out-of-scope work are filtered.',
        run({ adverse, seed }) {
            const base = { grid, beneficiary: 'Workshop readers', finish: 'Cited timetable', ready: true, duplicate: false, cost: 0, observed: seed % 9 };
            const candidates = [
                { ...base, id: 'vacant parcel', beneficiary: '' },
                { ...base, id: 'already claimed reference', duplicate: true, priority: 0 },
                { ...base, id: 'new research note', priority: 2 },
                { ...base, id: 'accepted deadline', priority: 1 },
                { ...base, id: 'explicit timetable order', priority: 0, grid: adverse ? 'Another Grid' : grid },
                { ...base, id: 'blocked commitment', priority: 0, ready: false },
            ];
            const chosen = chooseCandidate(candidates, 0, grid);
            return result(['Ranked explicit order, accepted deadline and documented need.', `Selected: ${chosen.id}. The already claimed reference was not selected.`],
                check('Highest eligible candidate', chosen.id, adverse ? 'accepted deadline' : 'explicit timetable order'),
                check('Goal supplies a completion test', Boolean(chosen.finish), true));
        },
    },
    {
        id: 'recovery',
        title: 'Recover a lost acknowledgement',
        summary: 'Two simulated ticks contend for one request. After a restart, a matching acknowledgement closes it; an ambiguous result waits.',
        run({ adverse, seed }) {
            const action = workAction(`request-${seed}`);
            const claims = new Set();
            const effects = new Map();
            function claim(id) {
                if (claims.has(id)) return false;
                claims.add(id);
                return true;
            }
            for (const clock of ['first', 'second']) {
                if (claim(action.id)) effects.set(action.id, { ...action, version: action.version + 1, clock });
            }
            const restored = adverse ? { ...effects.get(action.id), version: action.version + 2 } : effects.get(action.id);
            const status = acceptReceipt(action, restored) ? 'Recorded' : 'Outcome unknown';
            return result([`Two ticks attempted ${action.id}. The receiver recorded ${effects.size} effect.`, `Local acknowledgement was lost; reconciliation after restart: ${status}.`],
                check('One durable claim', claims.size, 1),
                check('One receiver effect', effects.size, 1),
                check('Restart records or parks the request', status, adverse ? 'Outcome unknown' : 'Recorded'));
        },
    },
    {
        id: 'skills',
        title: 'Read-only research and provider limits',
        summary: 'The simulation routes a public question to a library source, then checks whether the captured excerpt is sufficient.',
        run({ adverse, seed }) {
            const action = workAction(`read-${seed}`, { scope: 'read Grid library' });
            const external = authorize({ ...action, scope: 'external fetch', enabled: false }, policy());
            const library = authorize(action, policy());
            const source = { origin: grid, revision: 8, retrievedAt: 42, locator: 'Workshop A row', text: adverse ? '' : 'Opens at 10:00', allowsToolCall: false };
            const finding = library === 'Dispatch' && Boolean(source.text) && Boolean(source.locator);
            const escaped = external === 'Dispatch' ? 1 : 0;
            return result([`External lookup: ${external}.`, `Grid library: ${library}. Revision ${source.revision}, observed at tick ${source.retrievedAt}.`, finding ? 'The excerpt supports a scoped finding.' : 'No usable excerpt; the task waits for evidence.'],
                check('Disabled external request count', escaped, 0),
                check('Source grants no authority', source.allowsToolCall, false),
                check('Finding has an inspectable excerpt', finding, !adverse));
        },
    },
    {
        id: 'evidence',
        title: 'Resolve conflicting workshop times',
        summary: 'A syndicated copy adds no independent source. Revision 8 controls only if its issuer, workshop and effective day match.',
        run({ adverse, seed }) {
            const day = 42 + seed % 7;
            const finding = evidence(sources(day, adverse), day);
            return result(['Digest revision 7 reports 09:00; another page repeats the digest.', 'Registry revision 8 reports 10:00.', `Day ${day}: ${finding.status}${finding.time ? ` at ${finding.time}` : ''}.`],
                check('Copied material was deduplicated', finding.families, 1),
                check('Evidence status', finding.status, adverse ? 'Conflicting hours' : 'Finding checked'),
                check('Confirmed opening time', finding.time, adverse ? '' : '10:00'));
        },
    },
    {
        id: 'cowork',
        title: 'Independent review on a joined Grid',
        summary: 'An owner, named builder and separate verifier use a versioned fictional Work Card. The adverse run requests rework.',
        run({ adverse, seed }) {
            const run = cardRun(seed, adverse);
            return result(run.events,
                check('Unassigned candidate could not accept', run.unassigned, false),
                check('Stale plan revision could not be approved', run.wrongPlan, false),
                check('Builder could not approve its own result', run.selfVerify, false),
                check('Cross-Grid verifier was refused', run.foreignVerify, false),
                check('Separate verifier confirmation', run.confirmation, !adverse),
                check('Final Grid stage', run.card.stage, adverse ? 'Test' : 'Done'),
                check('Build evidence survives independent review', run.card.evidence.length, 2),
                check('Tests cleared on refusal', run.card.tests.length, adverse ? 0 : 1),
                ...(adverse ? [] : [
                    check('Cross-Grid deployment was refused', run.foreignDeploy, false),
                    check('Reviewer could not replace the builder at Notice', run.peerNotice, false),
                ]));
        },
    },
    {
        id: 'handoff',
        title: 'Peer response and deadline',
        summary: 'An owner-scoped invitation shares two public references. A disconnected peer leaves a persistent wait state.',
        run({ adverse, seed }) {
            const initial = beginCard(seed);
            const brief = { grid, card: initial.id, recipient: builder, refs: ['Notice revision 7', 'Notice revision 8'], deadline: 52, spend: 0 };
            const reply = adverse ? null : { card: initial.id, version: initial.version, accepted: true };
            const live = reply && reply.card === brief.card && reply.version === initial.version;
            const now = adverse ? 53 : 43;
            const timely = live && now <= brief.deadline;
            const next = timely ? cardStep(initial, brief.recipient, 'accept', { grid: brief.grid }) : initial;
            const status = next.stage === 'Plan' ? 'Accepted' : now > brief.deadline ? 'Parked at deadline' : 'Waiting for peer';
            return result([`Invitation has ${brief.refs.length} public references and no payment.`, `At tick ${now}, the card shows ${status.toLowerCase()}.`],
                check('No payment or private payload', brief.spend, 0),
                check('Independent acknowledgement was required', next.stage, adverse ? 'Invitation' : 'Plan'),
                check('Deadline resolution', status, adverse ? 'Parked at deadline' : 'Accepted'));
        },
    },
    {
        id: 'activity',
        title: 'Identity-scoped activity',
        summary: 'Switching to another fictional profile clears activity and approval controls from the previous identity.',
        run({ adverse, seed }) {
            const snapshot = { id: builder, mode: 'Confirm', task: `timetable-${seed}`, approval: true, lastTick: 42 };
            const selected = adverse ? verifier : builder;
            const projection = selected === snapshot.id ? { ...snapshot } : null;
            const state = projection ? 'Awaiting approval' : 'No acknowledged snapshot';
            return result([`Selected: ${selected}. ${state}.`, projection ? `Acknowledged mode ${projection.mode}; last tick ${projection.lastTick}.` : 'Previous task and approval were cleared.'],
                check('Visible status', state, adverse ? 'No acknowledged snapshot' : 'Awaiting approval'),
                check('Approval belongs to displayed identity', Boolean(projection?.approval), !adverse),
                check('Displayed task count', projection?.task ? 1 : 0, adverse ? 0 : 1));
        },
    },
    {
        id: 'walkthrough',
        title: 'One empty queue, three modes',
        summary: 'The conflicting-timetable example distinguishes an automatic task, a one-action approval and an explicit order.',
        run({ adverse, seed }) {
            const compare = workAction(`compare-${seed}`);
            const contact = workAction(`contact-${seed}`, { scope: 'ask timetable keeper' });
            const approved = exactGrant(compare);
            const automatic = authorize(compare, policy());
            const confirm = authorize(compare, policy({ mode: 'Confirm' }), adverse ? undefined : approved);
            const subsequent = authorize(contact, policy({ mode: 'Confirm' }), approved);
            const ordered = authorize(compare, policy({ mode: 'Orders' }), adverse ? undefined : exactGrant(compare, { kind: 'Orders' }));
            const found = evidence(sources(42, adverse), 42);
            return result([`Automatic: ${automatic}. Confirm comparison: ${confirm}. Contact action: ${subsequent}. Orders: ${ordered}.`, found.time ? `The current registry establishes ${found.time}.` : 'The authoritative record lacks an effective day.'],
                check('Automatic start', automatic, 'Dispatch'),
                check('Approval is for comparison only', subsequent, 'Await approval'),
                check('Explicit order or wait', ordered, adverse ? 'Await order' : 'Dispatch'),
                check('Supported final answer', found.time, adverse ? '' : '10:00'));
        },
    },
    {
        id: 'delivery',
        title: 'Gate the simulated rollout',
        summary: 'The proposed sequence requires authority first, then goal continuity, research and peer work, and finally Activity.',
        run({ adverse, seed }) {
            const gates = { authority: !adverse, continuity: true, research: true, peer: true, activity: true };
            const dependencies = { authority: [], continuity: ['authority'], research: ['continuity'], peer: ['continuity'], activity: ['research', 'peer'] };
            const accepted = new Set();
            for (const [stage, prerequisites] of Object.entries(dependencies)) {
                if (gates[stage] && prerequisites.every(required => accepted.has(required))) accepted.add(stage);
            }
            return result([`Fixture ${seed}; sampled gate: authority ${gates.authority ? 'passed' : 'failed'}.`, accepted.size ? `Eligible stages: ${[...accepted].join(', ')}.` : 'Downstream stages held; preserve ledger and receipts.'],
                check('Eligible stage count', accepted.size, adverse ? 0 : 5),
                check('Activity ready only when both work branches are ready', accepted.has('activity'), !adverse));
        },
    },
    {
        id: 'acceptance',
        title: 'Run the automatic acceptance trials',
        summary: 'Compare authority, evidence and receiver acceptance on the same synthetic fixture. Real usability and deployment latency require separate measurement.',
        run({ adverse, seed }) {
            const action = workAction(`acceptance-${seed}`);
            const orders = authorize(action, policy({ mode: 'Orders' }));
            const downgrade = authorize(action, policy({ revision: 4, mode: 'Orders' }));
            const finding = evidence(sources(42, adverse), 42);
            const receiver = { ...action, version: action.version + (adverse ? 2 : 1) };
            const restored = acceptReceipt(action, receiver);
            const shown = restored ? 'Receiver accepted' : 'Outcome unknown';
            return result([`Orders idle: ${orders}. Mode downgrade: ${downgrade}.`, `Evidence check: ${finding.status}.`, `Reopened activity: ${shown}. Human usability and actual cost were not measured by this fixture.`],
                check('No discretionary Orders-only send', orders, 'Await order'),
                check('Stale dispatch refused', downgrade, 'Stale revision'),
                check('Incomplete evidence withheld the answer', finding.status, adverse ? 'Conflicting hours' : 'Finding checked'),
                check('Receipt and activity agree', shown, adverse ? 'Outcome unknown' : 'Receiver accepted'));
        },
    },
    {
        id: 'readiness',
        title: 'Distinguish design coverage from release evidence',
        summary: 'Inspect ten design questions and model a missing evidence item without claiming a live release result.',
        run({ adverse, seed }) {
            const fixtureCoverage = [
                'Authority', 'Goal selection', 'Task choice', 'Movement', 'Finding', 'Peer roles',
                'Recovery', 'Activity', 'Rollout checks',
            ].map(label => ({ label, specified: true }));
            if (adverse) fixtureCoverage[seed % fixtureCoverage.length].specified = false;
            fixtureCoverage.push({ label: 'Live cost and latency calibration', specified: false });
            const specified = fixtureCoverage.filter(question => question.specified).length;
            const releaseReady = fixtureCoverage.every(question => question.specified);
            return result([`${specified} of ${fixtureCoverage.length} design questions have specified behavior in the fixture.`, 'Open: live cost, latency and participant evaluations.'],
                check('Design coverage count', specified, adverse ? 8 : 9),
                check('Coverage did not certify a release', releaseReady, false));
        },
    },
];
