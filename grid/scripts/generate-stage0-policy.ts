import { CATALOG } from '../src/api/brain-catalog/index.js';
import { STAGE0_ACTION_POLICY, stage0PolicyViolations } from '../src/api/brain-catalog/stage0-policy.js';

const errors = stage0PolicyViolations(CATALOG);
if (errors.length) throw new Error(errors.join('\n'));

const snapshot = STAGE0_ACTION_POLICY.map((policy) => ({
    ...policy,
    inputSchema: CATALOG.find((entry) => entry.kind === 'act' && entry.name === policy.name)!.input,
}));
process.stdout.write(JSON.stringify(snapshot, null, 2) + '\n');
