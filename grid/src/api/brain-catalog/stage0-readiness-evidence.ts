/** Offline release evidence. Only reviewed source manifests are supplied by the release CLI. */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { requiredReadinessCases, type ExecutorRegistration, type HandlerIdentity,
    type ReadinessCase, type ReadinessReceipt } from './stage0-readiness-contract.js';

const execute = promisify(execFile);
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');

export type RuntimeFixtureManifest = HandlerIdentity & {
    /** Case-specific exact libtest names or pytest nodeids. Incomplete manifests remain held. */
    readonly cases: Readonly<Partial<Record<ReadinessCase, string>>>;
} & ({ readonly runtime: 'rust'; readonly target: 'lib' | {readonly integration: string} }
    | { readonly runtime: 'python' });

/** JSON and other callbacks cannot mint evidence. Only the actual execution path below can mark a receipt. */
const verifiedReceipts = new WeakSet<object>();
function markRuntimeReceipt<T extends ReadinessReceipt>(receipt: T): T {
    const frozen = Object.freeze({ ...receipt, deadline: Object.freeze({ ...receipt.deadline }) });
    verifiedReceipts.add(frozen);
    return frozen;
}

export function isVerifiedRuntimeReceipt(receipt: ReadinessReceipt): boolean {
    return verifiedReceipts.has(receipt);
}

export interface RuntimeEvidenceReceipt extends ReadinessReceipt {
    readonly sourceDigest: string;
    readonly artifactDigest: string;
    readonly fixtureRunId: string;
    readonly outputDigest: string;
}

/** Explicitly reviewed runtime handlers only. Never derive registrations from the action catalog. */
/** Exact case selectors in the runtime's reviewed readiness test module. */
function fixtureCases(prefix: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    return Object.freeze({ eligible: `${prefix}eligible`, 'wrong-role': `${prefix}wrong_role`, unavailable: `${prefix}unavailable`,
        pause: `${prefix}pause`, restart: `${prefix}restart`, retry: `${prefix}retry`, rollback: `${prefix}rollback`,
        'alert-delivery': `${prefix}alert`, expiry: `${prefix}expiry`, reconciliation: `${prefix}reconciliation`,
        [deadline]: `${prefix}deadline` });
}

function pythonFixtureCases(action: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    const cases = ['eligible', 'wrong-role', 'unavailable', 'pause', 'restart', 'retry', 'rollback',
        'alert-delivery', 'expiry', 'reconciliation', deadline] as const;
    return Object.freeze(Object.fromEntries(cases.map(testCase =>
        [testCase, `test/test_configured_civic_duties.py::test_stage0_${action}[${testCase}]`])));
}

function procurementRustCases(action: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    const prefix = `configured_procurement::readiness::${action}_`;
    return Object.freeze({ ...fixtureCases(prefix, deadline), 'alert-delivery': `${prefix}alert_delivery` });
}
function procurementPythonCases(action: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    const cases = ['eligible', 'wrong-role', 'unavailable', 'pause', 'restart', 'retry', 'rollback',
        'alert-delivery', 'expiry', 'reconciliation', deadline] as const;
    return Object.freeze(Object.fromEntries(cases.map(testCase =>
        [testCase, `test/test_configured_procurement.py::test_stage0_procurement[${testCase}-${action}]`])));
}

function workRustCases(action: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    const prefix = `configured_work::readiness::${action}_`;
    return Object.freeze({ ...fixtureCases(prefix, deadline), 'alert-delivery': `${prefix}alert_delivery` });
}
function workPythonCases(action: string, deadline: 'near-deadline' | 'no-applicable-deadline'): RuntimeFixtureManifest['cases'] {
    const cases = ['eligible', 'wrong-role', 'unavailable', 'pause', 'restart', 'retry', 'rollback',
        'alert-delivery', 'expiry', 'reconciliation', deadline] as const;
    return Object.freeze(Object.fromEntries(cases.map(testCase =>
        [testCase, `test/test_configured_work.py::test_stage0_work[${testCase}-${action}]`])));
}

const reviewedRuntimeFixtures: RuntimeFixtureManifest[] = [
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'dues_pay', action: 'dues_pay',
        route: 'POST /api/v1/civic/dues/:dueId/pay', schemaHash: 'a21d3b4b2c4af6ffcdb9777d3480c6ed0ee863d0c9a407af55db4e52a7012c59',
        handler: 'Brain::start_configured_obligations', role: 'authenticated civic member with own assessed dues',
        trigger: 'economic_due, 50-tick cadence and in-flight reservation',
        deadline: { kind: 'bounded', source: 'authoritative scoped civic dues lifetime and due_tick' },
        receiptCheck: 'exact identity, amount, rail and fresh scoped state reconciliation', target: 'lib', cases: fixtureCases('configured_obligations::readiness::dues_', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'iou_pay', action: 'iou_pay',
        route: 'POST /api/v1/civic/ious/:id/pay', schemaHash: 'de02fdde09826db78d9956872bf1e5039c7a3e712b6a470026b656ee1d0b2607',
        handler: 'Brain::start_configured_obligations', role: 'authenticated civic member with own outstanding IOU',
        trigger: 'economic_due, 50-tick cadence and in-flight reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated own i_owe list has no applicable deadline' },
        receiptCheck: 'exact POST acknowledgement or authenticated immutable GET receipt binding debtor, creditor, amount, status, version and tick', target: 'lib', cases: fixtureCases('configured_obligations::readiness::iou_', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'governance_ballot_reveal', action: 'governance_ballot_reveal',
        route: 'POST /api/v1/governance/proposals/:id/ballots/reveal', schemaHash: '0bf152eb8392ce4b216d44e4d51e75ccec42e9ce53419e9e7bf72a43b610fa29',
        handler: 'Brain::reveal_due / reveal_cycle', role: 'authenticated eligible Nous holding own exact commitment',
        trigger: '10-tick reveal_due and per-ballot receipt reservation',
        deadline: { kind: 'bounded', source: 'authenticated scoped reveal_deadline_tick' },
        receiptCheck: 'exact stored commitment, held choice and nonce, HTTP 2xx or exact already_revealed receipt', target: 'lib',
        cases: fixtureCases('reveal::readiness::', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'governance_ballot_commit', action: 'governance_ballot_commit',
        route: 'POST /api/v1/governance/proposals/:id/ballots/commit', schemaHash: '73ae07528b73020e491ca5000a1256fdf05206750f04bebb412dfdb367eb1433',
        handler: 'Brain::poll_informed_ballot', role: 'authenticated eligible Nous with scoped open proposal',
        trigger: 'configured idle turn, 1-tick poll and durable per-ballot reservation',
        deadline: { kind: 'bounded', source: 'authenticated scoped proposal current tick and deadline_tick' },
        receiptCheck: 'exact authenticated own receipt, persisted nonce hash and fresh own commitment reconciliation', target: 'lib',
        cases: fixtureCases('ballot_commit::readiness::', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'dues_pay', action: 'dues_pay',
        route: 'POST /api/v1/civic/dues/:dueId/pay', schemaHash: 'a21d3b4b2c4af6ffcdb9777d3480c6ed0ee863d0c9a407af55db4e52a7012c59',
        handler: 'BrainHandler._configured_payment', role: 'authenticated civic member with own assessed dues',
        trigger: '_start_configured_civic, 50-tick cadence and in-flight reservation',
        deadline: { kind: 'bounded', source: 'authoritative scoped civic dues lifetime and due_tick' },
        receiptCheck: 'exact CAS payment acknowledgement and own paid dues row reconciliation',
        cases: pythonFixtureCases('dues_pay', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'iou_pay', action: 'iou_pay',
        route: 'POST /api/v1/civic/ious/:id/pay', schemaHash: 'de02fdde09826db78d9956872bf1e5039c7a3e712b6a470026b656ee1d0b2607',
        handler: 'BrainHandler._configured_payment', role: 'authenticated civic member with own outstanding IOU',
        trigger: '_start_configured_civic, 50-tick cadence and in-flight reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated own i_owe list has no applicable deadline' },
        receiptCheck: 'exact CAS payment acknowledgement or authenticated immutable GET receipt binding debtor, creditor and amount',
        cases: pythonFixtureCases('iou_pay', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'governance_ballot_commit', action: 'governance_ballot_commit',
        route: 'POST /api/v1/governance/proposals/:id/ballots/commit', schemaHash: '73ae07528b73020e491ca5000a1256fdf05206750f04bebb412dfdb367eb1433',
        handler: 'BrainHandler._configured_vote', role: 'authenticated eligible Nous with scoped open proposal',
        trigger: '_start_configured_civic, each eligible tick and durable ballot reservation',
        deadline: { kind: 'bounded', source: 'authenticated scoped proposal current tick and deadline_tick' },
        receiptCheck: 'exact v1 commitment receipt, nonce hash and fresh own hash reconciliation',
        cases: pythonFixtureCases('governance_ballot_commit', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'governance_ballot_reveal', action: 'governance_ballot_reveal',
        route: 'POST /api/v1/governance/proposals/:id/ballots/reveal', schemaHash: '0bf152eb8392ce4b216d44e4d51e75ccec42e9ce53419e9e7bf72a43b610fa29',
        handler: 'BrainHandler._run_reveal_cycle', role: 'authenticated eligible Nous holding own exact commitment',
        trigger: '_start_configured_civic, 10-tick reveal cadence and exact held ballot reservation',
        deadline: { kind: 'bounded', source: 'authenticated scoped reveal_deadline_tick' },
        receiptCheck: 'exact reserved choice and nonce, HTTP 2xx or exact already_revealed receipt',
        cases: pythonFixtureCases('governance_ballot_reveal', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'procurement_bid', action: 'procurement_bid',
        route: 'POST /api/v1/procurement/notices/:noticeId/bids', schemaHash: '3f8cecc6f51d166cf8914365e98cf25d46d547a740a26b234fa575fe0583ee07',
        handler: 'Brain::start_configured_procurement', role: 'authenticated eligible Nous with exact current owner-approved artifact and price', trigger: 'configured procurement duty scheduler, durable exact owner grant or receipt-derived pending work',
        deadline: { kind: 'bounded', source: 'authenticated versioned notice lifetime_tick and deadline_tick' },
        receiptCheck: 'exact immutable own operation UUID, notice fingerprint, price and artifact hash', target: 'lib', cases: procurementRustCases('bid', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'procurement_take', action: 'procurement_take',
        route: 'POST /api/v1/procurement/notices/:noticeId/take', schemaHash: 'c48c85a4d4e40c03ad53a82197d7e372e73146b43309c0316904e5bcfd7b6acf',
        handler: 'Brain::start_configured_procurement', role: 'authenticated eligible Nous with reviewed notice, exact wage, approved delivery payload and capacity', trigger: 'configured procurement duty scheduler, durable exact owner grant or receipt-derived pending work',
        deadline: { kind: 'bounded', source: 'authenticated versioned notice lifetime_tick and deadline_tick' },
        receiptCheck: 'exact immutable own operation UUID, notice fingerprint, wage and contract ID', target: 'lib', cases: procurementRustCases('take', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'procurement_design', action: 'procurement_design',
        route: 'POST /api/v1/procurement/contracts/:contractId/design', schemaHash: '062cd564e026ce403891ea6bd964fdad8ea9e333ae6e0fde9ba264b4c974214b',
        handler: 'Brain::start_configured_procurement', role: 'authenticated own active parcel contract with exact approved public design or accepted take receipt', trigger: 'configured procurement duty scheduler, durable exact owner grant or receipt-derived pending work',
        deadline: { kind: 'not-applicable', source: 'assigned parcel contract has no applicable design deadline' },
        receiptCheck: 'exact immutable own operation UUID, contract, accepted canonical design hash and returned count', target: 'lib', cases: procurementRustCases('design', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'procurement_built', action: 'procurement_built',
        route: 'POST /api/v1/procurement/contracts/:contractId/built', schemaHash: '9fa36eeaf9445827601f3268d1b0f0745300fc432c6dcb563f87fceb0a665aa7',
        handler: 'Brain::start_configured_procurement', role: 'authenticated own active parcel contract with acknowledged exact design receipt', trigger: 'configured procurement duty scheduler, durable exact owner grant or receipt-derived pending work',
        deadline: { kind: 'not-applicable', source: 'assigned parcel contract has no applicable submission deadline' },
        receiptCheck: 'exact immutable own operation UUID, current contract design hash and returned count', target: 'lib', cases: procurementRustCases('built', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'procurement_bid', action: 'procurement_bid',
        route: 'POST /api/v1/procurement/notices/:noticeId/bids', schemaHash: '3f8cecc6f51d166cf8914365e98cf25d46d547a740a26b234fa575fe0583ee07',
        handler: 'BrainHandler._configured_procurement', role: 'authenticated eligible Nous with exact current owner-approved artifact and price', trigger: '_start_configured_civic, single durable procurement journal and independent scheduler',
        deadline: { kind: 'bounded', source: 'authenticated versioned notice lifetime_tick and deadline_tick' },
        receiptCheck: 'exact immutable own operation UUID, notice fingerprint, price and artifact hash', cases: procurementPythonCases('bid', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'procurement_take', action: 'procurement_take',
        route: 'POST /api/v1/procurement/notices/:noticeId/take', schemaHash: 'c48c85a4d4e40c03ad53a82197d7e372e73146b43309c0316904e5bcfd7b6acf',
        handler: 'BrainHandler._configured_procurement', role: 'authenticated eligible Nous with reviewed notice, exact wage, approved delivery payload and capacity', trigger: '_start_configured_civic, single durable procurement journal and independent scheduler',
        deadline: { kind: 'bounded', source: 'authenticated versioned notice lifetime_tick and deadline_tick' },
        receiptCheck: 'exact immutable own operation UUID, notice fingerprint, wage and contract ID', cases: procurementPythonCases('take', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'procurement_design', action: 'procurement_design',
        route: 'POST /api/v1/procurement/contracts/:contractId/design', schemaHash: '062cd564e026ce403891ea6bd964fdad8ea9e333ae6e0fde9ba264b4c974214b',
        handler: 'BrainHandler._configured_procurement', role: 'authenticated own active parcel contract with exact approved public design or accepted take receipt', trigger: '_start_configured_civic, single durable procurement journal and independent scheduler',
        deadline: { kind: 'not-applicable', source: 'assigned parcel contract has no applicable design deadline' },
        receiptCheck: 'exact immutable own operation UUID, contract, accepted canonical design hash and returned count', cases: procurementPythonCases('design', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'procurement_built', action: 'procurement_built',
        route: 'POST /api/v1/procurement/contracts/:contractId/built', schemaHash: '9fa36eeaf9445827601f3268d1b0f0745300fc432c6dcb563f87fceb0a665aa7',
        handler: 'BrainHandler._configured_procurement', role: 'authenticated own active parcel contract with acknowledged exact design receipt', trigger: '_start_configured_civic, single durable procurement journal and independent scheduler',
        deadline: { kind: 'not-applicable', source: 'assigned parcel contract has no applicable submission deadline' },
        receiptCheck: 'exact immutable own operation UUID, current contract design hash and returned count', cases: procurementPythonCases('built', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_create', action: 'work_create',
        route: 'POST /api/v1/works', schemaHash: 'fb36dcf566028d0609b122c41cb861e7043a181f7526a6e4b22f8c41e2c9dfa0',
        handler: 'Brain::configured_work_protocol', role: 'authenticated Civic Nous owner with explicit current reviewed public assignment',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('create', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_create', action: 'work_create',
        route: 'POST /api/v1/works', schemaHash: 'fb36dcf566028d0609b122c41cb861e7043a181f7526a6e4b22f8c41e2c9dfa0',
        handler: 'BrainHandler._configured_work', role: 'authenticated Civic Nous owner with explicit current reviewed public assignment',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('create', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_answer', action: 'work_answer',
        route: 'POST /api/v1/works/:workId/answer', schemaHash: '2302ecc1df39279d922680b0095c0d0869d8545755a1ca19f47f52211d28e7fa',
        handler: 'Brain::configured_work_protocol', role: 'authenticated invited builder with explicit reviewed accept or decline',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('answer', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_answer', action: 'work_answer',
        route: 'POST /api/v1/works/:workId/answer', schemaHash: '2302ecc1df39279d922680b0095c0d0869d8545755a1ca19f47f52211d28e7fa',
        handler: 'BrainHandler._configured_work', role: 'authenticated invited builder with explicit reviewed accept or decline',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('answer', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_define', action: 'work_define',
        route: 'POST /api/v1/works/:workId/define', schemaHash: '2e74bf1f64542119f3fcee75437114427d069a37e4635a31befc6392aa321628',
        handler: 'Brain::configured_work_protocol', role: 'authenticated owner or accepted builder with exact explicit public scope',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('define', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_define', action: 'work_define',
        route: 'POST /api/v1/works/:workId/define', schemaHash: '2e74bf1f64542119f3fcee75437114427d069a37e4635a31befc6392aa321628',
        handler: 'BrainHandler._configured_work', role: 'authenticated owner or accepted builder with exact explicit public scope',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('define', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_plan', action: 'work_plan',
        route: 'POST /api/v1/works/:workId/plan', schemaHash: '557bdbef746a37e11d1b0e7ee448c5cc22b5944b59df79b39c6a683e7c82133a',
        handler: 'Brain::configured_work_protocol', role: 'authenticated assigned builder with explicit public steps and current card version',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('plan', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_plan', action: 'work_plan',
        route: 'POST /api/v1/works/:workId/plan', schemaHash: '557bdbef746a37e11d1b0e7ee448c5cc22b5944b59df79b39c6a683e7c82133a',
        handler: 'BrainHandler._configured_work', role: 'authenticated assigned builder with explicit public steps and current card version',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('plan', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_plan_approve', action: 'work_plan_approve',
        route: 'POST /api/v1/works/:workId/plan/approve', schemaHash: '146cf29946a5cbb51022a24676254d57217795e0c7dc9d0d940d7672d3485dec',
        handler: 'Brain::configured_work_protocol', role: 'authenticated owner with explicit reviewed exact current plan',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('plan_approve', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_plan_approve', action: 'work_plan_approve',
        route: 'POST /api/v1/works/:workId/plan/approve', schemaHash: '146cf29946a5cbb51022a24676254d57217795e0c7dc9d0d940d7672d3485dec',
        handler: 'BrainHandler._configured_work', role: 'authenticated owner with explicit reviewed exact current plan',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('plan_approve', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_build', action: 'work_build',
        route: 'POST /api/v1/works/:workId/build', schemaHash: 'c8cd771c65501491fc83907a4c48f4266f3aab30152e17a73cb07d21ce08f59d',
        handler: 'Brain::configured_work_protocol', role: 'authenticated assigned builder with accepted plan and supported verified public Clock Battery or Space evidence',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'bounded', source: 'authoritative scoped original Clock boot and Build deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('build', 'near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_build', action: 'work_build',
        route: 'POST /api/v1/works/:workId/build', schemaHash: 'c8cd771c65501491fc83907a4c48f4266f3aab30152e17a73cb07d21ce08f59d',
        handler: 'BrainHandler._configured_work', role: 'authenticated assigned builder with accepted plan and supported verified public Clock Battery or Space evidence',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'bounded', source: 'authoritative scoped original Clock boot and Build deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('build', 'near-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_test', action: 'work_test',
        route: 'POST /api/v1/works/:workId/test', schemaHash: '526c2935f8dedb3068dfe6baf9639d07a2d2a5b48e0e9cf695229616118e3674',
        handler: 'Brain::configured_work_protocol', role: 'authenticated assigned builder with actual supported public evidence and recorded Build checks',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('test', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_test', action: 'work_test',
        route: 'POST /api/v1/works/:workId/test', schemaHash: '526c2935f8dedb3068dfe6baf9639d07a2d2a5b48e0e9cf695229616118e3674',
        handler: 'BrainHandler._configured_work', role: 'authenticated assigned builder with actual supported public evidence and recorded Build checks',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('test', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_verify', action: 'work_verify',
        route: 'POST /api/v1/works/:workId/verify', schemaHash: 'adeab2825382aeabf78d2ac438546ca6ec4b924285ebd9290d1b16a3b5c52f2b',
        handler: 'Brain::configured_work_protocol', role: 'authenticated independent verifier with exact supported public result evidence',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('verify', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_verify', action: 'work_verify',
        route: 'POST /api/v1/works/:workId/verify', schemaHash: 'adeab2825382aeabf78d2ac438546ca6ec4b924285ebd9290d1b16a3b5c52f2b',
        handler: 'BrainHandler._configured_work', role: 'authenticated independent verifier with exact supported public result evidence',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('verify', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_deploy', action: 'work_deploy',
        route: 'POST /api/v1/works/:workId/deploy', schemaHash: '2edcfd26ae12aefd65fed3d42cd2a537d97be5085849fd350d2aadbe74875bda',
        handler: 'Brain::configured_work_protocol', role: 'authenticated permitted actor with independently verified exact public result',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('deploy', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_deploy', action: 'work_deploy',
        route: 'POST /api/v1/works/:workId/deploy', schemaHash: '2edcfd26ae12aefd65fed3d42cd2a537d97be5085849fd350d2aadbe74875bda',
        handler: 'BrainHandler._configured_work', role: 'authenticated permitted actor with independently verified exact public result',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('deploy', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'work_notice', action: 'work_notice',
        route: 'POST /api/v1/works/:workId/notice', schemaHash: '1b7bdd923578054ac802e71f1c6decef1119b94f5a0f368a5b9cc22a9897f468',
        handler: 'Brain::configured_work_protocol', role: 'authenticated owner or assigned builder with reviewed exact public announcement',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', target: 'lib', cases: workRustCases('notice', 'no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'work_notice', action: 'work_notice',
        route: 'POST /api/v1/works/:workId/notice', schemaHash: '1b7bdd923578054ac802e71f1c6decef1119b94f5a0f368a5b9cc22a9897f468',
        handler: 'BrainHandler._configured_work', role: 'authenticated owner or assigned builder with reviewed exact public announcement',
        trigger: 'configured Work scheduler, durable current grant or assigned public evidence',
        deadline: { kind: 'not-applicable', source: 'scoped fixture has no applicable enforced action deadline' },
        receiptCheck: 'exact immutable own operation UUID, action, card version/target, public payload fingerprint and verified resulting transition', cases: workPythonCases('notice', 'no-applicable-deadline') },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'registry_type_b_bond_refund', action: 'registry_type_b_bond_refund',
        route: 'POST /api/v1/registry/type-b/:requestId/bond-refund', schemaHash: '53e1384c89a6c9e4dd3c65c4137344a219c0a9ccbca0c943e7a26a5a393a5de1',
        handler: 'Brain::start_configured_bond_refund', role: 'authenticated current eligible Type B sponsor with exact own mature bond',
        trigger: 'independent ten-tick poll and per-request durable cooldown',
        deadline: { kind: 'not-applicable', source: 'authoritative lifetime maturity is a lower bound with no expiration deadline' },
        receiptCheck: 'exact authenticated own request and Type B DID, prospective refund amount and lifetime tick', target: 'lib',
        cases: Object.freeze({ ...fixtureCases('configured_bond_refund::readiness::', 'no-applicable-deadline'), pause:'configured_bond_refund::readiness::pause_case' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'registry_type_b_bond_refund', action: 'registry_type_b_bond_refund',
        route: 'POST /api/v1/registry/type-b/:requestId/bond-refund', schemaHash: '53e1384c89a6c9e4dd3c65c4137344a219c0a9ccbca0c943e7a26a5a393a5de1',
        handler: 'BrainHandler._configured_bond_refund', role: 'authenticated current eligible Type B sponsor with exact own mature bond',
        trigger: '_start_configured_civic independent ten-tick poll and per-request durable cooldown',
        deadline: { kind: 'not-applicable', source: 'authoritative lifetime maturity is a lower bound with no expiration deadline' },
        receiptCheck: 'exact authenticated own request and Type B DID, prospective refund amount and lifetime tick',
        cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_bond_refund.py::test_stage0_bond_refund[${testCase}]`]))) },

    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'library_curate', action: 'library_curate',
        route: 'POST /api/v1/library/curate/:entryId', schemaHash: '86a25b03a65f07f87fd9da1593501785c2a297a0ad6406c9fdce26feebf60433',
        handler: 'Brain::start_configured_curation', role: 'authenticated active elected Nous curator with exact current reviewed public editorial action',
        trigger: 'independent ten-tick configured curation scheduler and durable exact grant',
        deadline: { kind: 'bounded', source: 'authoritative prospective lifetime term exclusive end tick' },
        receiptCheck: 'exact immutable own operation UUID, elected term, current entry fingerprint, action, related projection and resulting entry', target: 'lib',
        cases: Object.freeze({ ...fixtureCases('configured_curation::readiness::', 'near-deadline'), eligible:'configured_curation::readiness::eligible_case', pause:'configured_curation::readiness::pause_case' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'library_curate', action: 'library_curate',
        route: 'POST /api/v1/library/curate/:entryId', schemaHash: '86a25b03a65f07f87fd9da1593501785c2a297a0ad6406c9fdce26feebf60433',
        handler: 'BrainHandler._configured_curation', role: 'authenticated active elected Nous curator with exact current reviewed public editorial action',
        trigger: '_start_configured_civic ten-tick independent curation scheduler and durable exact grant',
        deadline: { kind: 'bounded', source: 'authoritative prospective lifetime term exclusive end tick' },
        receiptCheck: 'exact immutable own operation UUID, elected term, current entry fingerprint, action, related projection and resulting entry',
        cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','near-deadline'].map(testCase =>
            [testCase, `test/test_configured_curation.py::test_stage0_library_curate[${testCase}]`]))) },

    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'bill_cosponsor', action: 'bill_cosponsor',
        route: 'POST /api/v1/gov/bill/:id/cosponsor', schemaHash: 'c120d5f379c95709c75384c37b49839ecbf6a4e35d0f296b024fe5c199da102e',
        handler: 'Brain::start_configured_polis', role: 'authenticated active Nous with own independent local informed support of exact open bill',
        trigger: 'independent configured Polis poll with strict local-only decision and persistent per-bill reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated scoped open bill has no applicable deadline' },
        receiptCheck: 'exact immutable own operation UUID, current bill fingerprint and independently selected support', target: 'lib',
        cases: Object.freeze({ ...fixtureCases('configured_polis::readiness::', 'no-applicable-deadline'),
            pause:'configured_polis::readiness::pause_case', 'alert-delivery':'configured_polis::readiness::alert_delivery',
            'no-applicable-deadline':'configured_polis::readiness::no_applicable_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'bill_cosponsor', action: 'bill_cosponsor',
        route: 'POST /api/v1/gov/bill/:id/cosponsor', schemaHash: 'c120d5f379c95709c75384c37b49839ecbf6a4e35d0f296b024fe5c199da102e',
        handler: 'governance.configured_polis.cycle', role: 'authenticated active Nous with own independent local informed support of exact open bill',
        trigger: '_start_configured_civic independent Polis poll with strict local-only decision and durable per-bill reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated scoped open bill has no applicable deadline' },
        receiptCheck: 'exact immutable own operation UUID, current bill fingerprint and independently selected support',
        cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_polis.py::test_stage0_bill_cosponsor[${testCase}]`]))) },

    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'police_investigate_complaint', action: 'police_investigate_complaint',
        route: 'POST /api/v1/police/complaint/:complaintId/investigate', schemaHash: '09a62aa9b186f85e61169a87a99eaa65d614d92390a6fb65ba538060e0bb3866',
        handler: 'Brain::start_configured_police', role: 'authenticated active Polis-appointed Nous Police officer with current exact actual filed complaint',
        trigger: 'independent configured ten-tick Police intake with durable per-target reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated actual filed complaint has no applicable intake deadline' },
        receiptCheck: 'exact immutable own operation UUID, appointment and target fingerprint, resulting investigation', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_police::readiness::complaint::', 'no-applicable-deadline'),
            'alert-delivery':'configured_police::readiness::complaint::alert_delivery',
            'no-applicable-deadline':'configured_police::readiness::complaint::no_applicable_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'police_investigate_complaint', action: 'police_investigate_complaint',
        route: 'POST /api/v1/police/complaint/:complaintId/investigate', schemaHash: '09a62aa9b186f85e61169a87a99eaa65d614d92390a6fb65ba538060e0bb3866',
        handler: 'BrainHandler._configured_police', role: 'authenticated active Polis-appointed Nous Police officer with current exact actual filed complaint',
        trigger: 'independent configured ten-tick Police intake with durable per-target reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated actual filed complaint has no applicable intake deadline' },
        receiptCheck: 'exact immutable own operation UUID, appointment and target fingerprint, resulting investigation', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_police.py::test_stage0_police[${testCase}-police_investigate_complaint]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'police_investigate_dispute', action: 'police_investigate_dispute',
        route: 'POST /api/v1/police/investigate', schemaHash: '6f7d5300c5efc4cdc2915c5b63da7bd081069f299b3009e945a3e47ec628097b',
        handler: 'Brain::start_configured_police', role: 'authenticated active Polis-appointed Nous Police officer with current exact actual pending Marketplace dispute',
        trigger: 'independent configured ten-tick Police intake with durable per-target reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated actual pending Marketplace dispute has no applicable intake deadline' },
        receiptCheck: 'exact immutable own operation UUID, appointment and target fingerprint, resulting investigation', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_police::readiness::dispute::', 'no-applicable-deadline'),
            'alert-delivery':'configured_police::readiness::dispute::alert_delivery',
            'no-applicable-deadline':'configured_police::readiness::dispute::no_applicable_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'police_investigate_dispute', action: 'police_investigate_dispute',
        route: 'POST /api/v1/police/investigate', schemaHash: '6f7d5300c5efc4cdc2915c5b63da7bd081069f299b3009e945a3e47ec628097b',
        handler: 'BrainHandler._configured_police', role: 'authenticated active Polis-appointed Nous Police officer with current exact actual pending Marketplace dispute',
        trigger: 'independent configured ten-tick Police intake with durable per-target reservation',
        deadline: { kind: 'not-applicable', source: 'authenticated actual pending Marketplace dispute has no applicable intake deadline' },
        receiptCheck: 'exact immutable own operation UUID, appointment and target fingerprint, resulting investigation', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_police.py::test_stage0_police[${testCase}-police_investigate_dispute]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'bill_draft', action: 'bill_draft',
        route: 'POST /api/v1/gov/bill/draft', schemaHash: '3954307e763cb73f58eadbecd7ad4c7ac3c45aeba0102fe5d8bd15aadd250e61',
        handler: 'Brain::job_deck_draft', role: 'active Nous independently choosing exact lawful missing crew-built deck',
        trigger: 'independent scoped proposal review followed by explicit owner disclosure approval',
        deadline: { kind: 'not-applicable', source: 'current candidate has no statutory drafting deadline' },
        receiptCheck: 'exact own operation UUID, candidate, title and content hashes and bill ID', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_polis::draft::readiness::', 'no-applicable-deadline'),
            pause:'configured_polis::draft::readiness::pause_case', 'alert-delivery':'configured_polis::draft::readiness::alert_delivery',
            'no-applicable-deadline':'configured_polis::draft::readiness::no_applicable_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'bill_draft', action: 'bill_draft',
        route: 'POST /api/v1/gov/bill/draft', schemaHash: '3954307e763cb73f58eadbecd7ad4c7ac3c45aeba0102fe5d8bd15aadd250e61',
        handler: 'governance.configured_deck_draft.cycle', role: 'active Nous independently choosing exact lawful missing crew-built deck',
        trigger: 'independent scoped proposal review followed by explicit owner disclosure approval',
        deadline: { kind: 'not-applicable', source: 'current candidate has no statutory drafting deadline' },
        receiptCheck: 'exact own operation UUID, candidate, title and content hashes and bill ID', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_deck_draft.py::test_stage0_bill_draft[${testCase}]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'session_argument', action: 'session_argument',
        route: 'POST /api/v1/gov/session/:id/argument', schemaHash: '8b88d1710cbf23f92aa985513e2daac574f3b8ea5b2c72db2bb63ece27b16b2f',
        role: 'active Nous with exact current lawful public hearing and independent reviewed testimony',
        trigger: 'independent current public source and exact owner disclosure approval, with durable operation reservation',
        deadline: { kind: 'bounded', source: 'lawful automatic hearing inclusive lifetime deadline' },
        receiptCheck: 'exact operation, caller, hearing hash, public payload digest and resulting immutable receipt', handler: 'Brain::job_hearing', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_polis::hearing::readiness::argument::', 'near-deadline'), pause:'configured_polis::hearing::readiness::argument::pause_case', 'alert-delivery':'configured_polis::hearing::readiness::argument::alert_delivery' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'session_argument', action: 'session_argument',
        route: 'POST /api/v1/gov/session/:id/argument', schemaHash: '8b88d1710cbf23f92aa985513e2daac574f3b8ea5b2c72db2bb63ece27b16b2f',
        role: 'active Nous with exact current lawful public hearing and independent reviewed testimony',
        trigger: 'independent current public source and exact owner disclosure approval, with durable operation reservation',
        deadline: { kind: 'bounded', source: 'lawful automatic hearing inclusive lifetime deadline' },
        receiptCheck: 'exact operation, caller, hearing hash, public payload digest and resulting immutable receipt', handler: 'governance.configured_hearings.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','near-deadline'].map(testCase =>
            [testCase, `test/test_configured_hearings.py::test_stage0_hearing[${testCase}-argument]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'governance_propose', action: 'governance_propose',
        route: 'POST /api/v1/governance/proposals', schemaHash: '12c37446a73279639762a67a56e9fe14aba78048695db6441c7fbab3d632ce31',
        role: 'eligible original Nous author and exact unchanged duly completed hearing',
        trigger: 'independent current public source and exact owner disclosure approval, with durable operation reservation',
        deadline: { kind: 'not-applicable', source: 'completed hearing has no applicable proposal filing deadline; vote window starts on accepted proposal' },
        receiptCheck: 'exact operation, caller, hearing hash, public payload digest and resulting immutable receipt', handler: 'Brain::job_hearing', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_polis::hearing::readiness::proposal_case::', 'no-applicable-deadline'), pause:'configured_polis::hearing::readiness::proposal_case::pause_case', 'alert-delivery':'configured_polis::hearing::readiness::proposal_case::alert_delivery' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'governance_propose', action: 'governance_propose',
        route: 'POST /api/v1/governance/proposals', schemaHash: '12c37446a73279639762a67a56e9fe14aba78048695db6441c7fbab3d632ce31',
        role: 'eligible original Nous author and exact unchanged duly completed hearing',
        trigger: 'independent current public source and exact owner disclosure approval, with durable operation reservation',
        deadline: { kind: 'not-applicable', source: 'completed hearing has no applicable proposal filing deadline; vote window starts on accepted proposal' },
        receiptCheck: 'exact operation, caller, hearing hash, public payload digest and resulting immutable receipt', handler: 'governance.configured_hearings.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_hearings.py::test_stage0_hearing[${testCase}-proposal]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'appeal_sanction', action: 'appeal_sanction',
        route: 'POST /api/v1/gov/appeal', schemaHash: '7de4c18253c53e1f40887045f5ce427b6af129465d9ed07e17c8c201d147beda',
        handler: 'Brain::start_configured_appeal', role: 'current own executed sanction and exact private reviewed grounds of registered Nous',
        trigger: 'explicit owner-approved exact own statutory appeal and durable per-operation reservation',
        deadline: { kind: 'not-applicable', source: 'own appeal eligibility has no statutory deadline in current law' },
        receiptCheck: 'exact own immutable sanction and grounds receipt and pending jury case', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_appeal::readiness::', 'no-applicable-deadline'),
            pause:'configured_appeal::readiness::pause_case', 'alert-delivery':'configured_appeal::readiness::alert_delivery',
            'no-applicable-deadline':'configured_appeal::readiness::no_applicable_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'appeal_sanction', action: 'appeal_sanction',
        route: 'POST /api/v1/gov/appeal', schemaHash: '7de4c18253c53e1f40887045f5ce427b6af129465d9ed07e17c8c201d147beda',
        handler: 'BrainHandler._configured_appeal', role: 'current own executed sanction and exact private reviewed grounds of registered Nous',
        trigger: 'explicit owner-approved exact own statutory appeal and durable per-operation reservation',
        deadline: { kind: 'not-applicable', source: 'own appeal eligibility has no statutory deadline in current law' },
        receiptCheck: 'exact own immutable sanction and grounds receipt and pending jury case', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase =>
            [testCase, `test/test_configured_appeal.py::test_stage0_appeal_sanction[${testCase}]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'market_confirm_settlement', action: 'market_confirm_settlement',
        route: 'POST /api/v1/market/listing/:id/confirm-settlement', schemaHash: 'e4076f066bf3ce4fc1742304b0e7488459e47de4b19b1ecbce4cb093f617c5fd',
        handler: 'Brain::start_configured_market', role: 'authenticated active exact held own escrow party',
        trigger: 'explicit local reviewed exact seller or buyer declaration and immutable scoped reservation',
        deadline: { kind: 'bounded', source: 'accepted lifetime tick plus current market settlement timeout' },
        receiptCheck: 'exact sale fingerprint, party, declaration, operation key and money or investigation receipt', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_market::readiness::confirm_', 'near-deadline'), pause:'configured_market::readiness::confirm_pause_case', 'alert-delivery':'configured_market::readiness::confirm_alert_delivery', 'near-deadline':'configured_market::readiness::confirm_near_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'market_confirm_settlement', action: 'market_confirm_settlement',
        route: 'POST /api/v1/market/listing/:id/confirm-settlement', schemaHash: 'e4076f066bf3ce4fc1742304b0e7488459e47de4b19b1ecbce4cb093f617c5fd',
        handler: 'BrainHandler._configured_market', role: 'authenticated active exact held own escrow party',
        trigger: 'explicit local reviewed exact seller or buyer declaration and immutable scoped reservation',
        deadline: { kind: 'bounded', source: 'accepted lifetime tick plus current market settlement timeout' },
        receiptCheck: 'exact sale fingerprint, party, declaration, operation key and money or investigation receipt', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','near-deadline'].map(testCase => [testCase, `test/test_configured_market.py::test_stage0_market[delivery_confirmed-${testCase}]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'market_dispute', action: 'market_dispute',
        route: 'POST /api/v1/market/listing/:id/dispute', schemaHash: '5e404b03836e84ac57777f4c4cbe010e486778d80d18e5fbef36c1e59066ad6a',
        handler: 'Brain::start_configured_market', role: 'authenticated active exact held own escrow party',
        trigger: 'explicit local reviewed exact seller or buyer declaration and immutable scoped reservation',
        deadline: { kind: 'bounded', source: 'accepted lifetime tick plus current market settlement timeout' },
        receiptCheck: 'exact sale fingerprint, party, declaration, operation key and money or investigation receipt', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_market::readiness::dispute_', 'near-deadline'), pause:'configured_market::readiness::dispute_pause_case', 'alert-delivery':'configured_market::readiness::dispute_alert_delivery', 'near-deadline':'configured_market::readiness::dispute_near_deadline' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'market_dispute', action: 'market_dispute',
        route: 'POST /api/v1/market/listing/:id/dispute', schemaHash: '5e404b03836e84ac57777f4c4cbe010e486778d80d18e5fbef36c1e59066ad6a',
        handler: 'BrainHandler._configured_market', role: 'authenticated active exact held own escrow party',
        trigger: 'explicit local reviewed exact seller or buyer declaration and immutable scoped reservation',
        deadline: { kind: 'bounded', source: 'accepted lifetime tick plus current market settlement timeout' },
        receiptCheck: 'exact sale fingerprint, party, declaration, operation key and money or investigation receipt', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','near-deadline'].map(testCase => [testCase, `test/test_configured_market.py::test_stage0_market[sale_disputed-${testCase}]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'registry_type_b_finalize', action: 'registry_type_b_finalize',
        route: 'POST /api/v1/registry/type-b/sponsor/:requestId/finalize', schemaHash: '53e1384c89a6c9e4dd3c65c4137344a219c0a9ccbca0c943e7a26a5a393a5de1',
        handler: 'Brain::start_configured_type_b_finalize', role: 'authenticated active own prospective Type B sponsorship and explicit exact target-Polis approval',
        trigger: 'mature sponsor ceremony with exact Portal pre-screen and charter approval, durable independent receipt reconciliation',
        deadline: { kind: 'not-applicable', source: 'comment-window end is a lower bound; approved sponsorship has no expiry in current law' },
        receiptCheck: 'exact sponsorship, target Portal approval fingerprint, operation key, civic sponsor and finalized tick', target: 'lib', cases: Object.freeze({ ...fixtureCases('configured_type_b_finalize::readiness::', 'no-applicable-deadline'), pause:'configured_type_b_finalize::readiness::pause_case' }) },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'registry_type_b_finalize', action: 'registry_type_b_finalize',
        route: 'POST /api/v1/registry/type-b/sponsor/:requestId/finalize', schemaHash: '53e1384c89a6c9e4dd3c65c4137344a219c0a9ccbca0c943e7a26a5a393a5de1',
        handler: 'BrainHandler._configured_type_b_finalize', role: 'authenticated active own prospective Type B sponsorship and explicit exact target-Polis approval',
        trigger: 'mature sponsor ceremony with exact Portal pre-screen and charter approval, durable independent receipt reconciliation',
        deadline: { kind: 'not-applicable', source: 'comment-window end is a lower bound; approved sponsorship has no expiry in current law' },
        receiptCheck: 'exact sponsorship, target Portal approval fingerprint, operation key, civic sponsor and finalized tick', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase => [testCase, `test/test_configured_type_b_finalize.py::test_stage0_type_b_finalize[${testCase}]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'police_complaint', action: 'police_complaint',
        route: 'POST /api/v1/police/complaint', schemaHash: '9d14446e0add9c13f03ca051c65d339044b44c2984222a47a7a0016f888b2951', role: 'authenticated active Nous complainant with exact law and own visible counterpart evidence', trigger: 'private local owner review of an exact allegation projection',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'Brain::civic_evidence_cycle', target:'lib', cases: fixtureCases('configured_civic_evidence::readiness::complaint_','no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'police_complaint', action: 'police_complaint',
        route: 'POST /api/v1/police/complaint', schemaHash: '9d14446e0add9c13f03ca051c65d339044b44c2984222a47a7a0016f888b2951', role: 'authenticated active Nous complainant with exact law and own visible counterpart evidence', trigger: 'private local owner review of an exact allegation projection',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'configured_civic_evidence.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase => [testCase, `test/test_configured_civic_evidence.py::test_stage0_civic_evidence[${testCase}-police_complaint]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'police_charge', action: 'police_charge',
        route: 'POST /api/v1/police/charge', schemaHash: 'e0e45c79f4ae6de35293ea09f367354f03f07c563c4e369a62044f4e10255b9a', role: 'active appointed officer assigned through own exact intake receipt', trigger: 'independent local Nous review of exact private evidence and enacted sentence',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'Brain::civic_evidence_cycle', target:'lib', cases: fixtureCases('configured_civic_evidence::readiness::charge_','no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'police_charge', action: 'police_charge',
        route: 'POST /api/v1/police/charge', schemaHash: 'e0e45c79f4ae6de35293ea09f367354f03f07c563c4e369a62044f4e10255b9a', role: 'active appointed officer assigned through own exact intake receipt', trigger: 'independent local Nous review of exact private evidence and enacted sentence',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'configured_civic_evidence.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase => [testCase, `test/test_configured_civic_evidence.py::test_stage0_civic_evidence[${testCase}-police_charge]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'court_vote', action: 'court_vote',
        route: 'POST /api/v1/court/:caseId/vote', schemaHash: '6f1b06f609a6821c32840dd2751d7c9b57aeaa732945cfca27d8647a33c7ac36', role: 'selected active eligible Nous juror with exact private case file', trigger: 'independent local Nous sealed vote before the authoritative case deadline',
        deadline: { kind: 'bounded', source: 'authenticated lifetime jury voting deadline' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'Brain::civic_evidence_cycle', target:'lib', cases: fixtureCases('configured_civic_evidence::readiness::court_','near-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'court_vote', action: 'court_vote',
        route: 'POST /api/v1/court/:caseId/vote', schemaHash: '6f1b06f609a6821c32840dd2751d7c9b57aeaa732945cfca27d8647a33c7ac36', role: 'selected active eligible Nous juror with exact private case file', trigger: 'independent local Nous sealed vote before the authoritative case deadline',
        deadline: { kind: 'bounded', source: 'authenticated lifetime jury voting deadline' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'configured_civic_evidence.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','near-deadline'].map(testCase => [testCase, `test/test_configured_civic_evidence.py::test_stage0_civic_evidence[${testCase}-court_vote]`]))) },
    { runtime: 'rust', mode: 'configured-autonomy', executorId: 'police_execute_sanction', action: 'police_execute_sanction',
        route: 'POST /api/v1/police/charge/:chargeId/execute-sanction', schemaHash: 'b9705426cbe49b4b377d26026a0ef1ecf89d3b130d6a6d1e5c1db6ec5b5cbd49', role: 'active appointed officer with exact conviction and enacted bound sentence', trigger: 'model-free prospective exact sentence execution, durable own operation',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'Brain::civic_evidence_cycle', target:'lib', cases: fixtureCases('configured_civic_evidence::readiness::sanction_','no-applicable-deadline') },
    { runtime: 'python', mode: 'configured-autonomy', executorId: 'police_execute_sanction', action: 'police_execute_sanction',
        route: 'POST /api/v1/police/charge/:chargeId/execute-sanction', schemaHash: 'b9705426cbe49b4b377d26026a0ef1ecf89d3b130d6a6d1e5c1db6ec5b5cbd49', role: 'active appointed officer with exact conviction and enacted bound sentence', trigger: 'model-free prospective exact sentence execution, durable own operation',
        deadline: { kind: 'not-applicable', source: 'no statutory deadline on this action; source must remain current' }, receiptCheck: 'exact immutable actor, Grid, operation, source and result with lifetime tick', handler: 'configured_civic_evidence.cycle', cases: Object.freeze(Object.fromEntries(['eligible','wrong-role','unavailable','pause','restart','retry','rollback','alert-delivery','expiry','reconciliation','no-applicable-deadline'].map(testCase => [testCase, `test/test_configured_civic_evidence.py::test_stage0_civic_evidence[${testCase}-police_execute_sanction]`]))) },
];

/** Runtime tests can be inspected independently, but only these immutable reviewed bindings can mint certification. */
export const STAGE0_RUNTIME_FIXTURES: readonly RuntimeFixtureManifest[] = Object.freeze(reviewedRuntimeFixtures.map(manifest =>
    Object.freeze({ ...manifest, deadline: Object.freeze({ ...manifest.deadline }), cases: Object.freeze({ ...manifest.cases }) })));
const trustedManifestIdentities = new Set(STAGE0_RUNTIME_FIXTURES);


/** P-GOALRUNTIME-03: no endpoint, token, wallet, DB or model credentials are inherited. */
export function fixtureEnvironment(home: string, path: string): NodeJS.ProcessEnv {
    return { HOME: home, TMPDIR: home, PATH: path, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
        NOESIS_STAGE0_FIXTURE_ONLY: '1', PYTHONDONTWRITEBYTECODE: '1', PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1' };
}

/** Test outputs alone are insufficient: exactly one selection must complete, without skip or failure. */
export function fixturePassed(runtime: 'rust' | 'python', selector: string, stdout: string, marker: string): boolean {
    const lines = stdout.split(/\r?\n/).map(line => line.trim());
    const prefix = `test ${selector} ... `;
    const completion = lines.filter(line => line.includes('NOESIS_STAGE0_FIXTURE_PASS '));
    if (completion.length !== 1 || ![marker, ...(runtime === 'rust' ? [`${prefix}${marker}`] : [])].includes(completion[0]!)) return false;
    if (runtime === 'rust') {
        const results = lines.filter(line => /^test .* \.\.\. (?:ok|FAILED|ignored)$/.test(line));
        // With --nocapture libtest may print the fixture marker first, followed by a line containing only `ok`.
        // A named start line and a single successful summary are mandatory in either formatting.
        const named = lines.some(line => line === `test ${selector} ... ok` || line === `test ${selector} ...` ||
            line === `test ${selector} ... ${marker}`);
        const summaries = lines.filter(line => line.startsWith('test result: '));
        return named && results.every(line => line === `test ${selector} ... ok`) && summaries.length === 1 &&
            /^test result: ok\. 1 passed; 0 failed; 0 ignored;/.test(summaries[0]!);
    }
    const summaries = lines.filter(line => /^\d+ (?:passed|failed|skipped|error|xfailed|xpassed|deselected)\b/.test(line));
    return summaries.length === 1 && /^1 passed(?:, \d+ warnings?)? in \d+(?:\.\d+)?s$/.test(summaries[0]!);
}

/** Source digest covers current handlers, test sources, build configuration and locks. */
async function sourceDigest(root: string, paths: readonly string[]): Promise<string> {
    const digest = createHash('sha256');
    async function visit(path: string): Promise<void> {
        const canonical = await realpath(path);
        const key = relative(root, canonical);
        if (key === '..' || key.startsWith(`..${sep}`) || isAbsolute(key)) throw new Error('fixture source escaped checkout');
        const info = await stat(canonical);
        if (info.isDirectory()) {
            for (const entry of (await readdir(canonical, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
                if (entry.isSymbolicLink()) throw new Error('fixture source contains a symlink');
                if (['__pycache__', '.pytest_cache'].includes(entry.name)) continue;
                await visit(resolve(canonical, entry.name));
            }
        } else if (info.isFile()) {
            digest.update(JSON.stringify([key, sha(await readFile(canonical))]));
        } else throw new Error('unsupported fixture source');
    }
    for (const path of [...paths].sort()) await visit(resolve(root, path));
    return digest.digest('hex');
}

function runtimeSources(manifest: RuntimeFixtureManifest): readonly string[] {
    return manifest.runtime === 'rust'
        ? ['brain-rs/Cargo.toml', 'brain-rs/Cargo.lock', 'brain-rs/src', 'brain-rs/server/Cargo.toml', 'brain-rs/server/src', 'brain-rs/server/tests', 'brain-rs/tests']
        : ['brain/pyproject.toml', 'brain/uv.lock', 'brain/src', 'brain/test', 'brain/.venv/pyvenv.cfg'];
}

function exactSelector(runtime: 'rust' | 'python', selector: string): boolean {
    if (runtime === 'rust') return /^[A-Za-z0-9_]+(?:::[A-Za-z0-9_]+)*$/.test(selector);
    const [file, ...test] = selector.split('::');
    return !!file && file.startsWith('test/') && file.endsWith('.py') &&
        file.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '..' && part !== '.') &&
        test.length > 0 && test.every(part => /^[A-Za-z0-9_]+(?:\[[A-Za-z0-9_-]+\])?$/.test(part));
}

interface PreparedFixture {
    readonly executable: string;
    readonly cwd: string;
    readonly digest: string;
}

/** Rust is compiled from this checkout into a fresh artifact, rather than accepting a prebuilt path. */
async function prepareFixture(root: string, manifest: RuntimeFixtureManifest, home: string, path: string): Promise<PreparedFixture> {
    if (manifest.runtime === 'python') {
        const executable = resolve(root, 'brain/.venv/bin/python');
        return { executable, cwd: resolve(root, 'brain'), digest: sha(await readFile(executable)) };
    }
    const target = manifest.target === 'lib' ? ['--lib'] : ['--test', manifest.target.integration];
    const cwd = resolve(root, 'brain-rs');
    const built = await execute('cargo', ['test', '--locked', '--offline', '--no-run', '--message-format=json',
        '-p', 'noesis-brain-server', ...target], { cwd, timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024,
        env: { ...fixtureEnvironment(home, path), CARGO_HOME: resolve(homedir(), '.cargo'),
            RUSTUP_HOME: resolve(homedir(), '.rustup'), CARGO_TARGET_DIR: resolve(home, 'target') } });
    const artifacts = built.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(value =>
        value.reason === 'compiler-artifact' && value.profile?.test === true && typeof value.executable === 'string');
    if (artifacts.length !== 1) throw new Error('fixture build did not identify exactly one test artifact');
    const executable = await realpath(artifacts[0].executable);
    if (!executable.startsWith(`${resolve(home, 'target')}${sep}`)) throw new Error('fixture artifact escaped isolated build');
    return { executable, cwd, digest: sha(await readFile(executable)) };
}

/** The adapter runs one exact build per runtime target and one fresh home per case.
 * Every row in that target group is discarded if its source or executable changes during the run. */
async function runFixtureGroup(root: string, manifests: readonly RuntimeFixtureManifest[]): Promise<readonly (readonly RuntimeEvidenceReceipt[])[]> {
    const first = manifests[0]!;
    const canonicalRoot = await realpath(root);
    const path = process.env.PATH ?? '';
    const home = await realpath(await mkdtemp(resolve(tmpdir(), 'noesis-stage0-fixture-')));
    const empty = () => manifests.map(() => []);
    try {
        const sourcePaths = runtimeSources(first);
        const originalDigest = await sourceDigest(canonicalRoot, sourcePaths);
        const prepared = await prepareFixture(canonicalRoot, first, home, path);
        const unchanged = async () => await sourceDigest(canonicalRoot, sourcePaths) === originalDigest &&
            sha(await readFile(prepared.executable)) === prepared.digest;
        if (!await unchanged()) return empty();
        const receiptGroups: RuntimeEvidenceReceipt[][] = [];
        for (const manifest of manifests) {
            const receipts: RuntimeEvidenceReceipt[] = [];
            receiptGroups.push(receipts);
            const { cases, ...identity } = manifest;
            const required = requiredReadinessCases(manifest.deadline);
            if (Object.keys(cases).some(testCase => !required.includes(testCase as ReadinessCase))) continue;
            for (const testCase of required) {
                const selector = cases[testCase];
                if (!selector || !exactSelector(manifest.runtime, selector) || Object.values(cases).filter(name => name === selector).length !== 1) continue;
                const marker = `NOESIS_STAGE0_FIXTURE_PASS ${manifest.executorId} ${testCase}`;
                const args = manifest.runtime === 'rust' ? ['--exact', selector, '--nocapture', '--test-threads=1']
                    : ['-m', 'pytest', '-s', '-q', '-p', 'pytest_asyncio.plugin', selector];
                // Python resolves its checked-out source, not a possibly stale global installation.
                if (!await unchanged()) return empty();
                const caseHome = await mkdtemp(resolve(home, 'case-'));
                const env = fixtureEnvironment(caseHome, path);
                if (manifest.runtime === 'python') env.PYTHONPATH = resolve(canonicalRoot, 'brain/src');
                try {
                    const output = await execute(prepared.executable, args, { cwd: prepared.cwd, env,
                        timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
                    if (fixturePassed(manifest.runtime, selector, output.stdout, marker)) {
                        const receipt: RuntimeEvidenceReceipt = { ...identity, case: testCase, plannerDisabled: true,
                            fixture: selector, passed: true, sourceDigest: originalDigest, artifactDigest: prepared.digest,
                            fixtureRunId: randomUUID(), outputDigest: sha(JSON.stringify([output.stdout, output.stderr])) };
                        // Unreviewed manifests are diagnostic only, even when their test runs really pass.
                        receipts.push(trustedManifestIdentities.has(manifest) ? markRuntimeReceipt(receipt) : receipt);
                    }
                } catch { /* Missing, failed, interrupted, or timed-out fixtures produce no receipt. */ }
                finally { await rm(caseHome, { recursive: true, force: true }); }
                if (!await unchanged()) return empty();
            }
        }
        return receiptGroups;
    } finally { await rm(home, { recursive: true, force: true }); }
}

export async function runRuntimeFixtures(root: string, manifest: RuntimeFixtureManifest): Promise<readonly RuntimeEvidenceReceipt[]> {
    return (await runFixtureGroup(root, [manifest]))[0]!;
}

export function runtimeFixtureRegistrations(root: string, manifests: readonly RuntimeFixtureManifest[]): readonly ExecutorRegistration[] {
    const groups = new Map<string, RuntimeFixtureManifest[]>();
    const target = (manifest: RuntimeFixtureManifest) => manifest.runtime === 'python' ? 'python' :
        manifest.target === 'lib' ? 'rust:lib' : `rust:test:${manifest.target.integration}`;
    for (const manifest of manifests) {
        const key = target(manifest);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(manifest);
    }
    const runs = new Map<string, { result: ReturnType<typeof runFixtureGroup>; delivered: Set<RuntimeFixtureManifest> }>();
    return manifests.map(manifest => ({ ...manifest, async runFixtures() {
        const key = target(manifest);
        const group = groups.get(key)!;
        let run = runs.get(key);
        if (!run || run.delivered.has(manifest)) {
            run = { result: runFixtureGroup(root, group), delivered: new Set() };
            runs.set(key, run);
        }
        run.delivered.add(manifest);
        try {
            const receipts = (await run.result)[group.indexOf(manifest)]!;
            // Cached group receipts are single-delivery and remain tied to the current checkout.
            if (receipts.length && await sourceDigest(await realpath(root), runtimeSources(manifest)) !== receipts[0]!.sourceDigest) return [];
            return receipts;
        } finally {
            if (run.delivered.size === group.length && runs.get(key) === run) runs.delete(key);
        }
    } }));
}
