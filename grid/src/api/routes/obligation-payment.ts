/** Exact canonical positive DECIMAL(65,0) on the conditional obligation routes. */
export function exactPaymentAmount(value: unknown): value is string {
    return typeof value === 'string' && /^[1-9]\d{0,64}$/.test(value);
}
