/**
 * Is a parsed bill body a law the engine can hold? (P-LAWSHAPE-01.) A passed bill is Nous-written
 * JSON: some are laws, some are acts the Grid applies itself (police, decks, procurement). Only a
 * law goes into the LogosEngine, so that evaluating and listing laws never meets anything else.
 */
import type { Law } from './types.js';

export const MAX_CONDITION_DEPTH = 32;

export class InvalidLawError extends Error {
    constructor(message = 'Invalid law shape') {
        super(message);
        this.name = 'InvalidLawError';
    }
}

const VALID_CONDITION_OPS = new Set(['==', '!=', '>', '<', '>=', '<=', 'contains', 'starts_with']);
const VALID_ACTIONS = new Set(['allow', 'deny', 'warn', 'require_vote']);
const VALID_SANCTIONS = new Set(['warning', 'rate_limit', 'suspend', 'exile', 'none']);
const VALID_SEVERITIES = new Set(['info', 'warning', 'minor', 'major', 'critical']);
const VALID_STATUSES = new Set(['proposed', 'active', 'repealed']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isCondition(v: unknown, depth = 0): boolean {
    if (depth > MAX_CONDITION_DEPTH || !isRecord(v)) return false;
    switch (v['type']) {
        case 'compare': {
            const val = v['value'];
            const validValue =
                typeof val === 'string' ||
                (typeof val === 'number' && Number.isFinite(val)) ||
                typeof val === 'boolean';
            return (
                typeof v['field'] === 'string' &&
                typeof v['op'] === 'string' &&
                VALID_CONDITION_OPS.has(v['op']) &&
                validValue
            );
        }
        case 'and':
        case 'or':
            return Array.isArray(v['conditions']) && v['conditions'].every((c) => isCondition(c, depth + 1));
        case 'not':
            return isCondition(v['condition'], depth + 1);
        case 'has_role':
            return typeof v['role'] === 'string';
        case 'in_region':
            return typeof v['region'] === 'string';
        case 'reputation_above':
            return typeof v['tier'] === 'string';
        case 'lifecycle_phase':
            return typeof v['phase'] === 'string';
        case 'true':
            return true;
        default:
            return false;
    }
}

/** What the grid_laws table takes: no half of a surrogate pair, and not nested past MySQL's JSON limit. */
function storable(v: unknown, depth = 0): boolean {
    if (depth > 64) return false;
    if (typeof v === 'string') return !/\p{Surrogate}/u.test(v);
    if (typeof v !== 'object' || v === null) return true;
    return Object.entries(v).every(([k, x]) => storable(k, depth + 1) && storable(x, depth + 1));
}

export function isLaw(v: unknown): v is Law {
    if (!isRecord(v) || !storable(v)) return false;
    const rule = v['ruleLogic'];
    return typeof v['id'] === 'string' && v['id'] !== '' && v['id'].length <= 255
        && typeof v['title'] === 'string'
        && typeof v['description'] === 'string'
        && typeof v['severity'] === 'string' && VALID_SEVERITIES.has(v['severity'])
        && typeof v['status'] === 'string' && VALID_STATUSES.has(v['status'])
        && (v['proposedBy'] === undefined || typeof v['proposedBy'] === 'string')
        && isRecord(rule)
        && typeof rule['action'] === 'string' && VALID_ACTIONS.has(rule['action'])
        && typeof rule['sanction_on_violation'] === 'string' && VALID_SANCTIONS.has(rule['sanction_on_violation'])
        && isCondition(rule['condition']);
}
