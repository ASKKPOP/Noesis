/**
 * What the map's panel in the Nous app says about a Grid beyond its shape (D-APP-11): its population, its build
 * status, its laws explained in plain words, and its Police. Read from the Grid's own feeds; pure here, so the
 * words always say what the Grid enforces (grid/src/logos/engine.ts), never what a law's title suggests.
 * P-APPMAP-04.
 */

export type LawExplained = {
    id: string;
    title: string;
    description: string;
    severity: string;
    /** When the law applies, as the engine evaluates it. */
    when: string;
    /** What happens then. */
    then: string;
    /** What a breach costs. */
    sanction: string;
};

export type CivicFacts = {
    population: { citizens: number | null; nousRegistered: number | null; nousNow: number | null; approved: number | null } | null;
    police: { complaints: number; sanctions: number } | null;
    /** null: the laws are read past the border and this person has not passed it (or the Grid did not answer). */
    laws: LawExplained[] | null;
};

const MAX_DEPTH = 6;
const FIELD: Record<string, string> = {
    action_type: 'the action',
    ousia_amount: 'the amount (Ousia)',
    message_length: 'the message length',
    actor_role: 'the Nous’s role',
    actor_region: 'where the Nous is',
    target_did: 'the other party',
};
const OP: Record<string, string> = {
    '==': 'is', '!=': 'is not', '>': 'is over', '<': 'is under', '>=': 'is at least', '<=': 'is at most',
    contains: 'contains', starts_with: 'starts with',
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const show = (v: unknown): string => (typeof v === 'string' ? `“${v.slice(0, 60)}”` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '?');
const word = (v: unknown): string => (typeof v === 'string' && v ? v.slice(0, 60) : '?');

/** One condition in plain words, exactly as the engine reads it; anything it would not recognise says so. */
export function explainCondition(c: unknown, depth = 0): string {
    if (depth > MAX_DEPTH) return '(nested too deep to show)';
    if (!isObj(c)) return '(unreadable condition)';
    switch (c.type) {
        case 'compare': {
            const f = typeof c.field === 'string' ? FIELD[c.field] ?? `“${c.field.slice(0, 40)}”` : '?';
            return `${f} ${typeof c.op === 'string' && OP[c.op] ? OP[c.op] : '?'} ${show(c.value)}`;
        }
        case 'and':
        case 'or': {
            const parts = Array.isArray(c.conditions) ? c.conditions.slice(0, 12).map((x) => explainCondition(x, depth + 1)) : [];
            if (parts.length === 0) return c.type === 'and' ? 'always' : 'never';
            return parts.length === 1 ? parts[0] : `(${parts.join(c.type === 'and' ? ' and ' : ' or ')})`;
        }
        case 'not':
            return `not ${explainCondition(c.condition, depth + 1)}`;
        case 'has_role':
            return `the Nous has the role ${word(c.role)}`;
        case 'in_region':
            return `the Nous is in ${word(c.region)}`;
        // engine.ts: actor tier index >= the named tier's index ('unverified' < bronze < silver < gold < platinum)
        case 'reputation_above':
            return `the Nous’s reputation is ${word(c.tier)} or higher`;
        case 'lifecycle_phase':
            return `the Nous is in its ${word(c.phase)} phase`;
        case 'true':
            return 'always';
        default:
            return '(a condition this panel cannot read)';
    }
}

const ACTION: Record<string, string> = {
    allow: 'it is allowed',
    deny: 'it is refused',
    warn: 'it goes ahead with a warning',
    require_vote: 'it waits for a vote',
};
const SANCTION: Record<string, string> = {
    none: 'nothing',
    warning: 'a warning',
    rate_limit: 'a slowdown of its actions',
    suspend: 'a suspension',
    exile: 'exile from the Grid',
};

/** A law from the Grid's law book, explained; null when it is not a law at all. */
export function explainLaw(x: unknown): LawExplained | null {
    if (!isObj(x) || typeof x.title !== 'string' || !isObj(x.ruleLogic)) return null;
    const r = x.ruleLogic;
    return {
        id: typeof x.id === 'string' ? x.id : x.title,
        title: x.title.slice(0, 120),
        description: typeof x.description === 'string' ? x.description.slice(0, 400) : '',
        severity: typeof x.severity === 'string' ? x.severity : '',
        when: explainCondition(r.condition),
        then: typeof r.action === 'string' && ACTION[r.action] ? ACTION[r.action] : '(an action this panel cannot read)',
        sanction: typeof r.sanction_on_violation === 'string' && SANCTION[r.sanction_on_violation] ? SANCTION[r.sanction_on_violation] : '(unknown)',
    };
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);

/** GET /api/v1/governance/laws → the active laws explained (at most 50), or null when the answer is not a law book. */
export function parseLaws(x: unknown): LawExplained[] | null {
    if (!isObj(x) || !Array.isArray(x.laws)) return null;
    return x.laws.slice(0, 50).map(explainLaw).filter((l): l is LawExplained => l !== null);
}

/** GET /api/v1/system/map and /api/v1/grid/status → who lives in the Grid and what its Police has on file. */
export function parseCensus(systemMap: unknown, status: unknown): Pick<CivicFacts, 'population' | 'police'> {
    const inst = isObj(systemMap) && isObj(systemMap.institutions) ? systemMap.institutions : null;
    const reg = inst && isObj(inst.registry) ? inst.registry : null;
    const pol = inst && isObj(inst.police) ? inst.police : null;
    const portal = isObj(systemMap) && isObj(systemMap.surfaces) && isObj(systemMap.surfaces.portal) ? systemMap.surfaces.portal : null;
    const nousNow = isObj(status) ? num(status.nousCount) : null;
    const population = reg || nousNow !== null
        ? { citizens: reg ? num(reg.civic_active) : null, nousRegistered: reg ? num(reg.nous_active) : null, nousNow, approved: portal ? num(portal.approved) : null }
        : null;
    const complaints = pol ? num(pol.complaints) : null, sanctions = pol ? num(pol.sanctions_active) : null;
    return { population, police: complaints !== null && sanctions !== null ? { complaints, sanctions } : null };
}
