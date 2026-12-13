/** P-REPORTSIM-01: only the expected Grid, card, and successor version count. */
export function acceptReceipt(action, receipt) {
    return Boolean(action && receipt
        && typeof action.grid === 'string' && action.grid.length > 0
        && typeof action.id === 'string' && action.id.length > 0
        && Number.isSafeInteger(action.version) && action.version >= 0
        && Number.isSafeInteger(receipt.version)
        && receipt.grid === action.grid && receipt.id === action.id
        && receipt.version === action.version + 1);
}

/** P-REPORTSIM-02: refusal and replay leave the simulated card unchanged. */
export function applyReceipt(action, receipt) {
    return acceptReceipt(action, receipt) ? { ...action, version: receipt.version } : action;
}

export function compareChecks(result) {
    return result.checks.map(check => ({ ...check, passed: Object.is(check.actual, check.expected) }));
}
