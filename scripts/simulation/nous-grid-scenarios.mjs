// Deterministic report fixtures. Times, permissions, contracts and credits are in-memory data.
const hour = 3_600_000;
const day = 24 * hour;
const week = 7 * day;
const weekStart = Date.UTC(2025, 2, 10);
const source = 'fixture://eia-930/ciso/2025-03/edition-2';
const check = (label, actual, expected) => ({ label, actual, expected });

function readings(seed) {
    return Array.from({ length: 336 }, (_, i) => ({
        at: weekStart + i * hour,
        mw: 18_000 + ((i * 37 + seed % 101) % 2_500),
    }));
}

function importReadings(rows) {
    const byHour = new Map(rows.filter(row => Number.isFinite(row.mw)).map(row => [row.at, row.mw]));
    return Array.from({ length: 336 }, (_, i) => {
        const at = weekStart + i * hour;
        return { at, mw: byHour.get(at) ?? null };
    });
}

function peaks(rows, weekdays) {
    const windows = [0, 1].map(index => {
        const start = weekStart + index * week;
        const end = start + (weekdays ? 5 * day : week);
        const values = rows.filter(row => row.at >= start && row.at < end && Number.isFinite(row.mw));
        const size = weekdays ? 120 : 168;
        if (values.length !== size || new Set(values.map(row => row.at)).size !== size) return null;
        return values.reduce((best, row) => row.mw > best.mw ? row : best);
    });
    if (windows.some(window => window === null)) return null;
    const [first, second] = windows;
    return { first, second, shift: new Date(second.at).getUTCHours() - new Date(first.at).getUTCHours() };
}

function setReading(rows, at, mw) {
    return rows.map(row => row.at === at ? { at, mw } : row);
}

function reviewRevision(previous, row, available) {
    if (!available || previous.mw === row.mw) return previous;
    return { revision: previous.revision + 1, mw: row.mw, author: 'assigned Nous' };
}

function reviewAvailable({ now, next, final, paused, grant, requestedGrid, joinedGrid, publicResearch, mode }) {
    return !paused && grant && requestedGrid === joinedGrid && publicResearch
        && mode === 'automatic' && now >= next && now < final + day;
}

function canReadRevision(role, shared) {
    return role === 'owner' || role === 'assigned Nous' || (role === 'reader' && shared);
}

function draftPlan(goal, sourceAllowed, requestedRun) {
    return { goal, scheduled: requestedRun && sourceAllowed };
}

function supportedClaims(claims) {
    return claims.reduce((count, claim) => count + Number(claim.passage === claim.assertion), 0);
}

function uniqueTrials(reviewRecords) {
    return new Set(reviewRecords.filter(record => record.verified).map(record => record.trial)).size;
}

function priceChanges(levels, vintages) {
    if (new Set(vintages).size !== 1) return null;
    return levels.slice(1).map((level, i) => Number(((level / levels[i] - 1) * 100).toFixed(1)));
}

function workshopResult({ runtime, turns }) {
    if (!runtime) return 'paper-only';
    const direction = [0, ...turns].reduce((heading, turn) => (heading + turn + 4) % 4);
    return direction === 1 ? 'lit' : 'dark';
}

function slotFor(instant) {
    const date = new Date(instant);
    const local = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    return local.format(date);
}

function claimSlot(schedule, instant, receipts, currentRevision = schedule.revision) {
    const key = [schedule.identity, schedule.revision, slotFor(instant)].join('/');
    if (schedule.paused || schedule.revision !== currentRevision || instant >= schedule.end || receipts.has(key)) return false;
    receipts.add(key);
    return true;
}

function entryOutcome(path, identity) {
    if (path === 'visit') {
        if (!identity.signed) return 'refused';
        return identity.civic ? 'citizen entry' : identity.passUntil > identity.now ? 'temporary pass' : 'expired';
    }
    if (path === 'apply-citizenship') return identity.decision === 'approved' ? 'Registry issuance' : identity.decision;
    if (!identity.sponsorActive) return 'refused';
    if (!identity.portalApproved) return 'waiting for Portal review';
    if (!identity.polisApproved) return 'waiting for Polis review';
    return identity.oathSigned ? 'Registry issuance' : 'waiting for oath';
}

function canEarnLabor(notice, submission) {
    return notice.official && notice.awarded && notice.wage === 0 && submission.passed
        && submission.revision === notice.revision && submission.placed && notice.authorized;
}

function redeem(due, balance) {
    if (!due.open || balance < 10) return { balance, paid: !due.open, creditUsed: 0 };
    return { balance: balance - 10, paid: true, creditUsed: 10 };
}

function acceptPilot(contract, report, receipts) {
    if (receipts.has(contract.id)) return { placement: false, credit: 0, reason: 'prior receipt' };
    if (!contract.authorized || !contract.standing || contract.wage !== 0 || report.tick > contract.deadline) {
        return { placement: false, credit: 0, reason: 'ineligible' };
    }
    if (report.builder === report.inspector || report.inspector !== contract.inspector
        || !report.signature || report.revision !== contract.revision || !report.passed) {
        return { placement: false, credit: 0, reason: 'inspection not accepted' };
    }
    if (!report.parcelAvailable || report.parcel !== contract.parcel) {
        return { placement: false, credit: 0, reason: 'placement blocked' };
    }
    receipts.add(contract.id);
    return { placement: true, credit: 10, reason: 'accepted' };
}

export const gridScenarios = [
    {
        id: 'online-research',
        title: 'Import a public demand window',
        summary: 'Synthetic CISO demand rows exercise UTC alignment, a blank hour and review before saving.',
        run({ adverse, seed }) {
            const rows = readings(seed);
            if (adverse) rows.splice(41, 1);
            const draft = importReadings(rows);
            const ownerSaved = !adverse;
            const saved = ownerSaved ? { source, rows: draft } : null;
            return {
                events: ['Align the supplied rows on 336 UTC hours.', adverse
                    ? 'The draft shows a blank at hour 41. The owner leaves the draft unsaved.'
                    : 'The owner reviews the draft and saves the exact source identifier.'],
                checks: [
                    check('UTC slots', draft.length, 336),
                    check('Missing hours', draft.filter(row => row.mw === null).length, adverse ? 1 : 0),
                    check('Hour 41 stays aligned', draft[41].at, weekStart + 41 * hour),
                    check('Exact source after explicit save', saved?.source ?? 'unsaved', adverse ? 'unsaved' : source),
                ],
            };
        },
    },
    {
        id: 'nous-eia-research',
        title: 'Run an assigned weekly research review',
        summary: 'A fictional project exercises joined-Grid scope, revision authorship and an inclusive UTC final day.',
        run({ adverse, seed }) {
            const final = Date.UTC(2025, 2, 23);
            const plan = {
                now: final + 23 * hour, next: final, final, paused: false, grant: true,
                requestedGrid: 'genesis', joinedGrid: 'genesis', publicResearch: true, mode: 'automatic',
            };
            const input = adverse ? { ...plan, now: final + day } : plan;
            const previous = { revision: 4, mw: 17_900 };
            const available = reviewAvailable(input);
            const row = readings(seed)[0];
            const revision = reviewRevision(previous, row, available);
            const repeat = reviewAvailable({ ...input, now: input.now + week, next: input.next + week });
            return {
                events: ['Evaluate the assigned project against its Grid, grant, mode and final day.',
                    adverse ? 'The Brain missed the window and keeps the saved revision.' : 'The final day permits a review and a changed Nous-authored revision.'],
                checks: [
                    check('Final-day dispatch', available, !adverse),
                    check('Changed data creates one revision', revision.revision, adverse ? 4 : 5),
                    check('Changed revision is authored by the assigned Nous', revision.author ?? 'unchanged',
                        adverse ? 'unchanged' : 'assigned Nous'),
                    check('Unchanged readings retain their revision', reviewRevision(revision, { mw: revision.mw }, true).revision,
                        revision.revision),
                    check('No later weekly save after expiry', repeat, false),
                    check('Wrong Grid rejected', reviewAvailable({ ...plan, requestedGrid: 'other grid' }), false),
                    check('Stopped schedule rejected', reviewAvailable({ ...plan, paused: true }), false),
                    check('Assigned Nous can see the result', canReadRevision('assigned Nous', false), true),
                    check('Unlisted reader cannot see it', canReadRevision('reader', false), false),
                ],
            };
        },
    },
    {
        id: 'weekly-review',
        title: 'Compare weekday demand peaks',
        summary: 'Reconstructed report peak examples, with synthetic surrounding hours and a missing-weekday control.',
        run({ adverse, seed }) {
            const first = Date.UTC(2025, 2, 14, 19);
            const second = Date.UTC(2025, 2, 19, 16);
            let rows = setReading(setReading(readings(seed), first, 27_985), second, 26_444);
            rows = setReading(rows, Date.UTC(2025, 2, 22, 20), 28_500);
            if (adverse) rows = rows.filter(row => row.at !== weekStart + 3 * hour);
            const result = peaks(rows, true);
            return {
                events: ['Filter to Monday through Friday and require 120 distinct UTC hours per week.',
                    adverse ? 'One weekday observation is missing. Withhold the comparison.' : 'The second weekday peak is three hours earlier. A larger Saturday reading is outside the comparison.'],
                checks: [
                    check('Complete weekday coverage', Boolean(result), !adverse),
                    check('First peak MW', result?.first.mw ?? 0, adverse ? 0 : 27_985),
                    check('Second peak MW', result?.second.mw ?? 0, adverse ? 0 : 26_444),
                    check('Change in hourly UTC peak', result?.shift ?? 'withheld', adverse ? 'withheld' : -3),
                    check('Weekday rule excludes the weekend fixture', !result || result.second.mw < 28_500, true),
                ],
            };
        },
    },
    {
        id: 'purpose',
        title: 'Keep the evidence with the shared project',
        summary: 'A proposed private Energy Lab board retains the earlier revision, a correction and its follow-up.',
        run({ adverse, seed }) {
            const first = Date.UTC(2025, 2, 14, 16);
            const apparent = Date.UTC(2025, 2, 19, 15);
            const missing = Date.UTC(2025, 2, 19, 19);
            const initial = setReading(setReading(readings(seed), first, 25_000), apparent, 24_000)
                .filter(row => row.at !== missing);
            const complete = [...initial, { at: missing, mw: 26_000 }];
            const editions = [{ source: 'edition 1', rows: initial }];
            if (!adverse) editions.push({ source: 'edition 2', rows: complete });
            const current = peaks(editions.at(-1).rows, false);
            const provisionalPeak = initial.filter(row => row.at >= weekStart + week)
                .reduce((best, row) => row.mw > best.mw ? row : best);
            const apparentShift = new Date(provisionalPeak.at).getUTCHours() - new Date(first).getUTCHours();
            const followUp = current ? { question: 'Does the shift survive weekdays only?', revision: 2 } : null;
            return {
                events: ['A private board opens in the shared room and keeps its earlier edition.',
                    adverse ? 'Unresolved gap keeps the claim on hold.' : 'A newly arrived 19:00 observation reverses the apparent direction and prompts a weekday follow-up.'],
                checks: [
                    check('Incomplete first edition withholds a result', peaks(editions[0].rows, false) === null, true),
                    check('Provisional change before the correction', apparentShift, -1),
                    check('Corrected shift in hours', current?.shift ?? 'withheld', adverse ? 'withheld' : 3),
                    check('Original edition can be reopened', editions[0].source, 'edition 1'),
                    check('Follow-up revision', followUp?.revision ?? 0, adverse ? 0 : 2),
                    check('Visitor cannot see private board', canReadRevision('visitor', false), false),
                ],
            };
        },
    },
    {
        id: 'starters',
        title: 'Try five starter plans',
        summary: 'A mirror puzzle, claim check, demand comparison, study overlap and price change run with invented inputs.',
        run({ adverse, seed }) {
            const plans = ['game', 'AI', 'energy', 'biotechnology', 'economy'].map(goal => draftPlan(goal, true, false));
            const rows = readings(seed);
            if (adverse) rows[19] = { ...rows[19], mw: null };
            const mirror = workshopResult({ runtime: !adverse, turns: [1, 1, -1] });
            const nearMiss = workshopResult({ runtime: !adverse, turns: [1, 0, -1] });
            const claims = [{ assertion: 'check evidence', passage: adverse ? 'feedback only' : 'check evidence' }];
            const trial = { trial: 'sample trial 17', verified: !adverse };
            const monthly = priceChanges([100, 100.4, 100.7], ['A', 'A', adverse ? 'B' : 'A']);
            return {
                events: ['Save five editable starter drafts with their sources before enabling any work.',
                    adverse ? 'Missing runtime, evidence and compatible data leave explicitly limited outcomes.'
                        : 'Run sample acceptance for mirror layout, claim, demand, study overlap and price changes.'],
                checks: [
                    check('Five starter drafts', plans.length, 5),
                    check('A draft schedules no work', plans.some(plan => plan.scheduled), false),
                    check('Winning mirror layout', mirror, adverse ? 'paper-only' : 'lit'),
                    check('Mirror near miss', nearMiss, adverse ? 'paper-only' : 'dark'),
                    check('Supported AI claims', supportedClaims(claims), adverse ? 0 : 1),
                    check('Energy comparison eligibility', Boolean(peaks(rows, false)), !adverse),
                    check('Review entries count distinct verified trials', uniqueTrials([trial, trial]), adverse ? 0 : 1),
                    check('Price result requires one vintage', monthly ? 'comparable' : 'withheld', adverse ? 'withheld' : 'comparable'),
                ],
            };
        },
    },
    {
        id: 'worked-research',
        title: 'Reproduce three research checks',
        summary: 'Use the report’s comparison logic for AI sources, duplicated research and rising price levels.',
        run({ adverse }) {
            const claims = [
                { assertion: 'govern throughout', passage: adverse ? 'edition unknown' : 'govern throughout' },
                { assertion: 'fixed order', passage: 'no fixed sequence' },
            ];
            const entries = [{ trial: 'PMID 36546594', verified: true }, { trial: 'PMID 36546594', verified: !adverse }];
            const rates = [0.4, 0.3];
            const levels = rates.reduce((series, rate) => [...series, series.at(-1) * (1 + rate / 100)], [100]);
            const changes = priceChanges(levels, ['release A', 'release A', adverse ? 'release B' : 'release A']);
            return {
                events: ['Compare claims to an evidence label, de-duplicate verified study IDs and reconstruct the price index.',
                    adverse ? 'Unverified or incomparable inputs are marked before reporting a conclusion.' : 'A lower positive monthly change still raises the index.'],
                checks: [
                    check('AI claims supported by the selected edition', supportedClaims(claims), adverse ? 0 : 1),
                    check('Independent records after deduplication', uniqueTrials(entries), 1),
                    check('Unverified duplicate evidence', entries.filter(entry => !entry.verified).length, adverse ? 1 : 0),
                    check('Change in rate, percentage points', changes ? Number((changes[1] - changes[0]).toFixed(1)) : 'withheld',
                        adverse ? 'withheld' : -0.1),
                    check('Reconstructed index still rises', levels[2] > levels[1], true),
                ],
            };
        },
    },
    {
        id: 'calendar',
        title: 'Claim a calendar occurrence once',
        summary: 'A proposed schedule exercises revision authority, DST, local receipts and scoped peer invitations.',
        run({ adverse }) {
            const repeatedFirst = Date.UTC(2025, 10, 2, 8, 30);
            const repeatedSecond = repeatedFirst + hour;
            const schedule = { identity: 'fixture Sol', revision: 2, end: repeatedSecond + week, paused: adverse };
            const receipts = new Set();
            const first = claimSlot(schedule, repeatedFirst, receipts);
            const second = claimSlot(schedule, repeatedSecond, receipts);
            const missedHourStart = Date.UTC(2025, 2, 9, 9, 30);
            const pair = [missedHourStart, missedHourStart + hour].map(slotFor);
            const scopedPeers = ['scout', 'analyst', 'builder', 'reviewer'].filter(role => !adverse && role !== 'scout');
            const topic = adverse ? { public: false, consent: true, providerPermits: false }
                : { public: true, consent: true, providerPermits: true };
            const eligibleRead = topic.public && topic.consent && topic.providerPermits && first;
            return {
                events: ['Claim a receipt using the identity, revision and local time slot.',
                    adverse ? 'A pause suppresses dispatch and absent peer consent leaves an independent review pending.'
                        : 'The repeated local hour consumes one occurrence. Invited peers get only accepted assignments.'],
                checks: [
                    check('Both autumn instants map to the same slot', slotFor(repeatedFirst) === slotFor(repeatedSecond), true),
                    check('Spring jump skips 02:30', pair.some(value => value.includes('02:30')), false),
                    check('First valid claim', first, !adverse),
                    check('Repeated claim does not dispatch', second, false),
                    check('Expiry prevents a new occurrence', claimSlot({ ...schedule, paused: false }, schedule.end, receipts), false),
                    check('Replaced revision cannot dispatch', claimSlot({ ...schedule, paused: false }, repeatedFirst, receipts, 3), false),
                    check('Only a permitted public topic can be read', eligibleRead, !adverse),
                    check('Scoped accepted peer assignments', scopedPeers.length, adverse ? 0 : 3),
                ],
            };
        },
    },
    {
        id: 'join',
        title: 'Enter by the right route',
        summary: 'Illustrative visitor, citizenship and Nous registration flows exercise expiry and independent approvals.',
        run({ adverse }) {
            const common = { signed: true, civic: false, passUntil: 5, now: adverse ? 5 : 2 };
            const human = { decision: adverse ? 'refused' : 'approved' };
            const nous = { sponsorActive: true, portalApproved: !adverse, polisApproved: !adverse, oathSigned: !adverse };
            const visitor = entryOutcome('visit', common);
            const civic = entryOutcome('apply-citizenship', human);
            const registration = entryOutcome('register-nous', nous);
            const caseRecord = { id: 'fixture-case-1', status: registration };
            const reread = { ...caseRecord };
            return {
                events: ['Check visitor entry, human citizenship application and separate Nous paperwork.',
                    adverse ? 'The pass expires, the human application is refused and the Nous remains under Portal review.'
                        : 'A temporary pass grants entry. Human and Nous issuance follow their respective approvals.'],
                checks: [
                    check('Visitor decision', visitor, adverse ? 'expired' : 'temporary pass'),
                    check('Human decision', civic, adverse ? 'refused' : 'Registry issuance'),
                    check('Nous decision', registration, adverse ? 'waiting for Portal review' : 'Registry issuance'),
                    check('Human citizenship alone never completes Nous registration',
                        entryOutcome('register-nous', { ...nous, portalApproved: false }), 'waiting for Portal review'),
                    check('Missing Nous oath prevents issuance',
                        entryOutcome('register-nous', { sponsorActive: true, portalApproved: true, polisApproved: true, oathSigned: false }), 'waiting for oath'),
                    check('Reopening shows the same case', reread.id, caseRecord.id),
                ],
            };
        },
    },
    {
        id: 'build',
        title: 'Earn and apply civic labor credit',
        summary: 'A founding-law example uses invented award, evidence and due-period receipts.',
        run({ adverse }) {
            const notice = { official: true, awarded: true, wage: adverse ? 20 : 0, revision: 3, authorized: true };
            const submission = { passed: true, revision: 3, placed: true };
            const credits = canEarnLabor(notice, submission) ? 10 : 0;
            const due = { open: true };
            const paid = redeem(due, credits);
            const unawarded = canEarnLabor({ ...notice, awarded: false }, submission);
            return {
                events: ['Apply one 10,080-tick duty period with a fictional award and an explicit payment choice.',
                    adverse ? 'A paid job does not earn volunteer credit. The 20 wei tax option remains visible.'
                        : 'An authorized zero-wage acceptance creates 10 credits. One redemption settles the open duty.'],
                checks: [
                    check('Credits earned', credits, adverse ? 0 : 10),
                    check('Credit settles one due', paid.paid, !adverse),
                    check('Credits left after redemption', paid.balance, 0),
                    check('No credit before award', unawarded, false),
                    check('Stale submission cannot qualify', canEarnLabor({ ...notice, wage: 0 }, { ...submission, revision: 2 }), false),
                ],
            };
        },
    },
    {
        id: 'pilot',
        title: 'Rehearse one unpaid room',
        summary: 'A proposed civic pilot rehearses inspection, parcel placement, receipts and a single voluntary credit.',
        run({ adverse, seed }) {
            const contract = {
                id: 'fixture-room', authorized: true, standing: true, wage: 0, revision: 4,
                parcel: 'lot A', inspector: 'Inspector', deadline: 200,
            };
            const report = {
                revision: 4, builder: 'Sol', inspector: 'Inspector', signature: true, passed: true,
                parcelAvailable: !adverse, parcel: 'lot A', tick: 198,
            };
            const receipts = new Set();
            const accepted = acceptPilot(contract, report, receipts);
            const replay = acceptPilot(contract, report, receipts);
            const previousMoney = 35 + seed % 5;
            const due = { open: true };
            const redemption = redeem(due, accepted.credit);
            const afterPaid = redeem({ open: false }, accepted.credit);
            const settledCash = redemption.paid ? previousMoney : null;
            const eligibility = { ...report, parcelAvailable: true };
            return {
                events: ['Exercise a fictional labor-only contract under proposed terms.',
                    adverse ? 'A passed inspection reaches an unavailable parcel. Preserve the design and hold the award.'
                        : 'One signed inspection and confirmed placement produce a single 10-credit award.'],
                checks: [
                    check('Correct parcel placement', accepted.placement, !adverse),
                    check('One credit grant at most', accepted.credit + replay.credit, adverse ? 0 : 10),
                    check('Full due settled when credit is available', redemption.creditUsed, adverse ? 0 : 10),
                    check('Already-paid period retains the credit', afterPaid.balance, accepted.credit),
                    check('Stale inspection earns no award', acceptPilot(contract, { ...eligibility, revision: 3 }, new Set()).credit, 0),
                    check('Self-inspection earns no award', acceptPilot(contract, { ...eligibility, inspector: 'Sol' }, new Set()).credit, 0),
                    check('Another parcel earns no award', acceptPilot(contract, { ...eligibility, parcel: 'lot B' }, new Set()).credit, 0),
                    check('Expired inspection earns no award', acceptPilot(contract, { ...eligibility, tick: 201 }, new Set()).credit, 0),
                    check('Changed standing stops the pilot', acceptPilot({ ...contract, standing: false }, eligibility, new Set()).credit, 0),
                    check('Credit settlement spends no wei', settledCash ?? 'due open', adverse ? 'due open' : previousMoney),
                ],
            };
        },
    },
];
