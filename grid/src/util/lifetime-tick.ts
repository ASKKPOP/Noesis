/**
 * The Grid's lifetime tick (P-LIFETICK-01 / P-LIFETICK-02, Wave-J2).
 *
 * The clock restarts from 0 on every boot, so `launcher.clock.currentTick` (the boot tick) is
 * only meaningful inside one run. A tick that is stored and compared again later — a deadline,
 * an expiry, an acceptance time — must be a lifetime tick: the ticks of every earlier boot
 * (`ticksRecorded` of the restored chain) plus the clock tick. The court, governance, upkeep
 * and the civic duty already count this way (main.ts); procurement and the marketplace now do.
 */

/** Lifetime tick = ticks of every earlier boot + this boot's clock tick. */
export function lifetimeTick(ticksBeforeStart: number, clockTick: number): number {
    return ticksBeforeStart + clockTick;
}

/**
 * The lifetime-tick accessor routes use. Production (main.ts) wires `services.lifetimeTick`;
 * a test harness that wires only `currentTick` runs with no earlier boots (ticksBeforeStart 0),
 * where the two are the same tick. Returns undefined when neither is wired.
 */
export function lifetimeTickFn(services: {
    readonly lifetimeTick?: () => number;
    readonly currentTick?: () => number;
}): (() => number) | undefined {
    return services.lifetimeTick ?? services.currentTick;
}
