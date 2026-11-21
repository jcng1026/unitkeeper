/**
 * Every "now" in business logic comes from a Clock, so tests can move time (test plan §4: controllable clock)
 * instead of waiting 72 hours for an invitation to expire.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export const hours = (n: number) => n * 3_600_000;
