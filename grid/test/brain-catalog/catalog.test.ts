/**
 * D-MIND-16 — the Nous API catalog on the real tables. P-CHATCTL-02: the catalog holds exactly the
 * routes the policy lets a Nous call (the generated-input property test is catalog.property.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { ROUTE_CLASS } from '../../src/api/route-class.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { CATALOG, NOT_FOR_NOUS, REFUSALS, catalogResponse, catalogViolations } from '../../src/api/brain-catalog/index.js';

describe('P-CHATCTL-02 the Nous API catalog', () => {
    it('holds exactly the routes a Nous may call, each described', () => {
        expect(catalogViolations(Object.keys(ROUTE_CLASS), ROUTE_DID_POLICY, CATALOG, NOT_FOR_NOUS)).toEqual([]);
    });

    it('never offers a route only the Polis, an operator, the police or a Portal session may call', () => {
        for (const e of CATALOG) {
            expect(['government_only', 'operator_only', 'police_only', 'portal_session_required']).not.toContain(ROUTE_DID_POLICY[e.route]);
        }
    });

    it('answers the tools, their HTTP calls and the refusal table', () => {
        const body = catalogResponse() as { tools: Array<Record<string, unknown>>; refusals: unknown };
        expect(body.tools.length).toBe(CATALOG.length - 37); // the blocked actions are not offered (P-STAGE0GATE-04)
        for (const t of body.tools) {
            expect(typeof t['name']).toBe('string');
            expect(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).toContain(t['method']);
            expect(String(t['path'])).toMatch(/^\//);
        }
        expect(body.refusals).toBe(REFUSALS);
        expect(REFUSALS['civic_duty_unmet']?.rule).toBe('D-MONEY-10');
    });
});
