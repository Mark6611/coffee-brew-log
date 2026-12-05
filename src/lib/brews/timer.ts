// The brew form's stopwatch, as plain functions so the rules are unit-tested.
//
// A running timer is nothing but the moment it started (`startedAt`, epoch ms).
// Everything shown is derived from that and the clock, never counted up in a
// loop: JS timers stop while the app is in the background, a folded Duo
// re-lays the page, and the form can be left for the new-bag form and come back
// (the draft carries `startedAt`). In each case the next reading is simply right.

export type TimerUnit = 'seconds' | 'minutes';

/** Milliseconds since `startedAt`. A clock that went backwards reads 0. */
export function elapsedMs(startedAt: number, now: number): number {
	return Math.max(0, now - startedAt);
}

/** Whole seconds shown so far. Floored, as a stopwatch is: what you read on the
 *  timer is what goes into the field, never a second more. */
export function wholeSeconds(ms: number): number {
	return Math.floor(Math.max(0, ms) / 1000);
}

/** The readout. Espresso: seconds with tenths ("27.4"). Pour-over: m:ss ("2:47"),
 *  the way the Acaia shows it. */
export function readout(ms: number, unit: TimerUnit): string {
	const t = Math.max(0, ms);
	if (unit === 'seconds') return (Math.floor(t / 100) / 10).toFixed(1);
	const s = wholeSeconds(t);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The pour-over form keeps minutes and seconds in two fields. */
export function splitMinutes(seconds: number): { minutes: number; seconds: number } {
	const s = Math.max(0, Math.floor(seconds));
	return { minutes: Math.floor(s / 60), seconds: s % 60 };
}

// A timer left running is not a brew: no brew takes this long (cold brew is
// not logged with a stopwatch). A draft restored with an older start drops it.
export const TIMER_MAX_MS = 60 * 60 * 1000;

/** A `startedAt` read back from a draft, or null if it is not a sane one. */
export function restoredStart(value: unknown, now: number): number | null {
	if (typeof value !== 'number' || !Number.isFinite(value)) return null;
	if (value > now + 1000) return null;
	if (now - value > TIMER_MAX_MS) return null;
	return value;
}
