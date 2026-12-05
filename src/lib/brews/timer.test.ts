import { describe, expect, it } from 'vitest';
import {
	elapsedMs,
	readout,
	restoredStart,
	splitMinutes,
	TIMER_MAX_MS,
	wholeSeconds
} from './timer';

describe('elapsedMs', () => {
	it('is the time since the start', () => {
		expect(elapsedMs(1_000, 28_400)).toBe(27_400);
	});
	it('reads 0 if the clock went backwards', () => {
		expect(elapsedMs(5_000, 4_000)).toBe(0);
	});
});

describe('wholeSeconds', () => {
	it('floors, as a stopwatch does', () => {
		expect(wholeSeconds(27_999)).toBe(27);
		expect(wholeSeconds(28_000)).toBe(28);
		expect(wholeSeconds(999)).toBe(0);
		expect(wholeSeconds(-5)).toBe(0);
	});
});

describe('readout', () => {
	it('shows espresso in seconds and tenths, never rounding up', () => {
		expect(readout(0, 'seconds')).toBe('0.0');
		expect(readout(27_460, 'seconds')).toBe('27.4');
		expect(readout(27_999, 'seconds')).toBe('27.9');
		expect(readout(125_000, 'seconds')).toBe('125.0');
	});
	it('shows pour-over as m:ss', () => {
		expect(readout(0, 'minutes')).toBe('0:00');
		expect(readout(9_900, 'minutes')).toBe('0:09');
		expect(readout(167_999, 'minutes')).toBe('2:47');
		expect(readout(600_000, 'minutes')).toBe('10:00');
	});
	it('agrees with the whole seconds that go into the field', () => {
		for (const ms of [0, 999, 1_000, 59_999, 60_000, 167_400]) {
			const [m, s] = readout(ms, 'minutes').split(':').map(Number);
			expect(m * 60 + s).toBe(wholeSeconds(ms));
			expect(Math.floor(Number(readout(ms, 'seconds')))).toBe(wholeSeconds(ms));
		}
	});
});

describe('splitMinutes', () => {
	it('splits seconds into the two pour-over fields', () => {
		expect(splitMinutes(167)).toEqual({ minutes: 2, seconds: 47 });
		expect(splitMinutes(45)).toEqual({ minutes: 0, seconds: 45 });
		expect(splitMinutes(180)).toEqual({ minutes: 3, seconds: 0 });
	});
});

describe('restoredStart', () => {
	const now = 10_000_000;
	it('keeps a recent start', () => {
		expect(restoredStart(now - 40_000, now)).toBe(now - 40_000);
	});
	it('drops anything that is not a sane start', () => {
		expect(restoredStart(undefined, now)).toBeNull();
		expect(restoredStart(null, now)).toBeNull();
		expect(restoredStart('123', now)).toBeNull();
		expect(restoredStart(Number.NaN, now)).toBeNull();
		expect(restoredStart(now + 60_000, now)).toBeNull();
		expect(restoredStart(now - TIMER_MAX_MS - 1, now)).toBeNull();
	});
});
