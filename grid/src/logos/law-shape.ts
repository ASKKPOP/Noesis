/**
 * Is a parsed bill body a law the engine can hold? (P-LAWSHAPE-01.) A passed bill is Nous-written
 * JSON: some are laws, some are acts the Grid applies itself (police, decks, procurement). Only a
 * law goes into the LogosEngine, so that evaluating and listing laws never meets anything else.
 */
import type { Law } from './types.js';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isCondition(v: unknown): boolean {
    if (!isRecord(v)) return false;
    switch (v['type']) {
        case 'compare':
            return typeof v['field'] === 'string' && typeof v['op'] === 'string';
        case 'and':
        case 'or':
            return Array.isArray(v['conditions']) && v['conditions'].every(isCondition);
        case 'not':
            return isCondition(v['condition']);
        case 'has_role':
        case 'in_region':
        case 'reputation_above':
        case 'lifecycle_phase':
        case 'true':
            return true;
        default:
            return false;
    }
}

export function isLaw(v: unknown): v is Law {
    if (!isRecord(v)) return false;
    const rule = v['ruleLogic'];
    return typeof v['id'] === 'string' && v['id'] !== ''
        && ['title', 'description', 'severity', 'status'].every((k) => typeof v[k] === 'string')
        && isRecord(rule)
        && typeof rule['action'] === 'string'
        && typeof rule['sanction_on_violation'] === 'string'
        && isCondition(rule['condition']);
}
