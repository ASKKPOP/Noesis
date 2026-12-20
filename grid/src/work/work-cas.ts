import type { WorkCard } from './work-logic.js';
import { createHash } from 'node:crypto';

export const WORK_OPERATION_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const WORK_HASH = /^[0-9a-f]{64}$/;
const PUBLIC_FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    work_create: ['goal','for_whom','builder'], work_answer: ['accept','reason'], work_define: ['for_what','how','which','checks'],
    work_plan: ['steps'], work_plan_approve: [], work_build: ['step','note'], work_test: ['check','passed','evidence'],
    work_verify: ['confirm','reason'], work_deploy: ['where','changed'], work_notice: ['goal_info','guide','presentation'],
});

const WORK_ACTION_OP: Readonly<Record<string,string>> = Object.freeze({ work_answer:'answer', work_define:'define', work_plan:'set_plan',
    work_plan_approve:'approve_plan', work_build:'complete_step', work_test:'record_check', work_verify:'verify', work_deploy:'deploy', work_notice:'announce' });
export function workOp(cas: WorkCas): Record<string,unknown> | null {
    const op = WORK_ACTION_OP[cas.action];
    return op ? { ...cas.request, op } : null;
}

export interface WorkCas {
    action: string;
    operationKey: string;
    baseHash: string | null;
    request: Record<string, unknown>;
}
export interface WorkActionReceipt {
    operation_key: string;
    action: string;
    work_id: string;
    civic_did: string;
    base_version: number | null;
    base_work_sha256: string | null;
    request: Record<string, unknown>;
    result_version: number;
    result_work_sha256: string;
    work: WorkCard;
}
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
export function workCas(action: string, raw: unknown): WorkCas | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const body = raw as Record<string, unknown>;
    const keys = PUBLIC_FIELDS[action];
    const create = action === 'work_create';
    if (!keys || !exactKeys(body, ['work_cas_version','operation_key',...(!create ? ['version','expected_work_sha256'] : []), ...keys]) ||
        body.work_cas_version !== 1 || typeof body.operation_key !== 'string' || !WORK_OPERATION_KEY.test(body.operation_key) ||
        (!create && (typeof body.expected_work_sha256 !== 'string' || !WORK_HASH.test(body.expected_work_sha256) || !Number.isSafeInteger(body.version) || Number(body.version) < 1))) return null;
    // Do not persist ignored nested fields through a public request receipt.
    if (action === 'work_plan' && (!Array.isArray(body.steps) || !body.steps.every(step => step && typeof step === 'object' && !Array.isArray(step) && exactKeys(step, ['do','by_tick'])))) return null;
    return { action, operationKey: body.operation_key, baseHash: create ? null : body.expected_work_sha256 as string,
        request: Object.fromEntries(keys.map(key => [key, body[key]])) };
}

export function isWorkCas(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    return ['work_cas_version','operation_key','expected_work_sha256'].some(key => Object.hasOwn(raw,key));
}


export interface WorkClockBinding { epoch: number; started_at: number; lifetime_origin: number }
export interface WorkClockState extends WorkClockBinding { tick: number }

export function clockInvitationEpoch(card: WorkCard): number | null {
    const match = /^Check the Grid clock \(epoch (0|[1-9][0-9]*), invitation ([0-9a-f]{24})\)$/.exec(card.goal);
    if (!match) return null;
    const epoch = Number(match[1]);
    const digest = createHash('sha256').update(`${card.grid}\0${card.owner}\0${match[1]}`).digest('hex').slice(0,24);
    return Number.isSafeInteger(epoch) && epoch >= 0 && digest === match[2] ? epoch : null;
}

export function validClockBinding(binding: WorkClockBinding | undefined, clock: WorkClockState | null): boolean {
    return !!binding && !!clock && clock.started_at > 0 && binding.started_at === clock.started_at &&
        binding.lifetime_origin === clock.lifetime_origin && binding.epoch === clock.epoch;
}


/** The bound clock assignment has one deterministic public evidence path. */
export function clockProjectionAllowed(action: string, card: WorkCard, request: Record<string, unknown>, tick: number): boolean {
    const check = 'Record the observed Grid tick';
    const endpoint = '/api/v1/grid/clock';
    const note = 'Read the Grid clock at its authenticated endpoint.';
    const confirmation = 'Independently read the Grid clock at or beyond the recorded tick.';
    const refusal = 'Recorded evidence does not match the approved clock observation.';
    if (!card.plan_approved || card.plan.length !== 1 || card.checks.length !== 1 || card.checks[0] !== check ||
        card.plan[0]!.do !== check || card.for_what !== 'Check that the simulated Grid clock is running.' ||
        card.how !== 'Read the Grid clock endpoint and record its observed tick.' || card.which.length !== 1 || card.which[0] !== endpoint) return false;
    const step = card.plan[0]!;
    if (action === 'work_build') return !step.done && tick <= step.by_tick && request.step === 1 && request.note === note;
    if (!step.done || step.note !== note || step.done_tick === null || step.done_tick > step.by_tick || tick < step.done_tick) return false;
    const evidence = `${endpoint} reached at least tick ${step.done_tick}.`;
    const result = card.results[0];
    if (action === 'work_test') return request.check === 1 && request.passed === true && request.evidence === evidence && !result?.passed;
    if (!result?.passed || tick < result.tick) return false;
    const verifiedEvidence = result.evidence === evidence && result.tick >= step.done_tick;
    if (action === 'work_verify') return verifiedEvidence ? request.confirm === true && request.reason === confirmation : request.confirm === false && request.reason === refusal;
    return action === 'work_deploy' && verifiedEvidence && card.verified !== null && card.verified.by !== card.builder && card.verified.reason === confirmation &&
        request.where === 'This Work Card, in its recorded build notes and test evidence.' && request.changed === 'The completed plan and passing checks are recorded here, with independent verification.';
}
