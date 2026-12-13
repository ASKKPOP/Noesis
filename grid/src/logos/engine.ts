/**
 * Logos Engine — evaluates Grid laws against actions.
 *
 * Processes a DSL of conditions (compare, and/or/not, context checks)
 * and determines whether an action is allowed, denied, or warned.
 */

import type { LawChange, KeptLaws } from './law-store.js';
import { InvalidLawError, MAX_CONDITION_DEPTH, isLaw } from './law-shape.js';
import type {
    Law, ActionContext, EvaluationResult, RuleCondition,
    CompareCondition, LogicalCondition, NotCondition, ContextCondition,
} from './types.js';

function withinConditionDepth(c: unknown, depth = 0): boolean {
    if (depth > MAX_CONDITION_DEPTH || !c || typeof c !== 'object') return false;
    const rec = c as Record<string, unknown>;
    if (rec['type'] === 'not') {
        return withinConditionDepth(rec['condition'], depth + 1);
    }
    if (rec['type'] === 'and' || rec['type'] === 'or') {
        return Array.isArray(rec['conditions']) && rec['conditions'].every((sub) => withinConditionDepth(sub, depth + 1));
    }
    return true;
}

export class LogosEngine {
    private readonly laws: Map<string, Law> = new Map();
    private save: ((change: LawChange) => Promise<void>) | undefined;
    private queue: Promise<unknown> = Promise.resolve();

    /**
     * Store every later `enact`, `amend` and `repeal` with `save` (D-LAW-02). A change is made only
     * once `save` has resolved; if it rejects, the change is not made and the call rejects.
     */
    subscribe(save: (change: LawChange) => Promise<void>): void {
        this.save = save;
    }

    /** Boot only: set what was stored (it wins over the founding law) and drop what was removed. */
    restore(kept: KeptLaws): void {
        for (const id of kept.removed) this.laws.delete(id);
        for (const law of kept.laws) this.laws.set(law.id, law);
    }

    /** One stored change at a time, so the table gets them in the order they are made. */
    private serial<T>(change: () => Promise<T>): Promise<T> {
        const run = this.queue.then(change);
        this.queue = run.catch(() => undefined);
        return run;
    }

    /** Add or replace a law, validated and stored first. */
    enact(law: Law): Promise<void> {
        return this.serial(async () => {
            if (!isLaw(law)) throw new InvalidLawError('Invalid law shape');
            await this.save?.({ kind: 'set', law });
            this.laws.set(law.id, law);
        });
    }

    /** Amend a law, validated and stored first. Undefined if the id is unknown. */
    amend(id: string, updates: Partial<Omit<Law, 'id'>>): Promise<Law | undefined> {
        return this.serial(async () => {
            if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
                throw new InvalidLawError('Invalid law updates');
            }
            const existing = this.laws.get(id);
            if (!existing) return undefined;
            const amended: Law = { ...existing, ...updates, id };
            if (!isLaw(amended)) throw new InvalidLawError('Invalid amended law shape');
            await this.save?.({ kind: 'set', law: amended });
            this.laws.set(id, amended);
            return amended;
        });
    }

    /** Remove a law, stored first. False if the id is unknown. */
    repeal(id: string): Promise<boolean> {
        return this.serial(async () => {
            if (!this.laws.has(id)) return false;
            await this.save?.({ kind: 'remove', id });
            return this.laws.delete(id);
        });
    }

    /** In memory only (founding laws at boot, tests). A change to a running Grid uses `enact`. */
    addLaw(law: Law): void {
        this.laws.set(law.id, law);
    }

    removeLaw(id: string): boolean {
        return this.laws.delete(id);
    }

    /**
     * Phase 6 / D-18: replace-in-place amendment. Returns the amended law
     * or undefined if the id is unknown. Identity (`id`) is preserved — the
     * type `Partial<Omit<Law, 'id'>>` guarantees this at compile time, and
     * the spread re-sets `id: id` at runtime to defend against casts.
     * In memory only; a running Grid uses `amend`.
     */
    amendLaw(id: string, updates: Partial<Omit<Law, 'id'>>): Law | undefined {
        const existing = this.laws.get(id);
        if (!existing) return undefined;
        const amended: Law = { ...existing, ...updates, id };
        this.laws.set(id, amended);
        return amended;
    }

    getLaw(id: string): Law | undefined {
        return this.laws.get(id);
    }

    activeLaws(): Law[] {
        return [...this.laws.values()].filter(l => l.status === 'active');
    }

    /** Evaluate all active laws against an action context. */
    evaluate(context: ActionContext): EvaluationResult {
        const result: EvaluationResult = {
            allowed: true,
            violations: [],
            warnings: [],
        };

        for (const law of this.activeLaws()) {
            const matches = this.evaluateCondition(law.ruleLogic.condition, context);
            if (!matches) continue;

            const action = law.ruleLogic.action;

            if (action === 'deny') {
                result.allowed = false;
                result.violations.push({
                    law,
                    action: 'deny',
                    sanction: law.ruleLogic.sanction_on_violation,
                });
            } else if (action === 'warn') {
                result.warnings.push({
                    law,
                    message: `Warning: ${law.title}`,
                });
            } else if (action === 'require_vote') {
                result.allowed = false;
                result.violations.push({
                    law,
                    action: 'require_vote',
                    sanction: law.ruleLogic.sanction_on_violation,
                });
            }
            // 'allow' is a no-op (default behavior)
        }

        return result;
    }

    /** Recursively evaluate a rule condition tree with bounded depth. */
    evaluateCondition(condition: RuleCondition, context: ActionContext, depth = 0): boolean {
        if (depth === 0 && !withinConditionDepth(condition)) {
            return false;
        }
        if (depth > MAX_CONDITION_DEPTH || !condition || typeof condition !== 'object') {
            return false;
        }
        switch (condition.type) {
            case 'compare':
                return this.evalCompare(condition, context);
            case 'and': {
                const sub = (condition as LogicalCondition).conditions;
                return Array.isArray(sub) && sub.every(
                    c => this.evaluateCondition(c, context, depth + 1),
                );
            }
            case 'or': {
                const sub = (condition as LogicalCondition).conditions;
                return Array.isArray(sub) && sub.some(
                    c => this.evaluateCondition(c, context, depth + 1),
                );
            }
            case 'not':
                return !this.evaluateCondition((condition as NotCondition).condition, context, depth + 1);
            case 'has_role':
                return context.actor_role === (condition as ContextCondition).role;
            case 'in_region':
                return context.actor_region === (condition as ContextCondition).region;
            case 'reputation_above': {
                const tiers = ['unverified', 'bronze', 'silver', 'gold', 'platinum'];
                const actorIdx = tiers.indexOf(context.actor_reputation_tier || 'unverified');
                const reqIdx = tiers.indexOf((condition as ContextCondition).tier || 'unverified');
                if (reqIdx === -1 || actorIdx === -1) return false;
                return actorIdx >= reqIdx;
            }
            case 'lifecycle_phase':
                return context.actor_lifecycle_phase === (condition as ContextCondition).phase;
            case 'true':
                return true;
            default:
                return false;
        }
    }

    private evalCompare(cond: CompareCondition, context: ActionContext): boolean {
        const fieldValue = context[cond.field];
        const target = cond.value;

        switch (cond.op) {
            case '==': return fieldValue === target;
            case '!=': return fieldValue !== target;
            case '>': return (fieldValue as number) > (target as number);
            case '<': return (fieldValue as number) < (target as number);
            case '>=': return (fieldValue as number) >= (target as number);
            case '<=': return (fieldValue as number) <= (target as number);
            case 'contains':
                return typeof fieldValue === 'string' && fieldValue.includes(target as string);
            case 'starts_with':
                return typeof fieldValue === 'string' && fieldValue.startsWith(target as string);
            default:
                return false;
        }
    }
}
