import { describe, expect, it } from 'vitest';
import { backupFilename } from './backup';

describe('backupFilename', () => {
	// Dates built from LOCAL parts, so these hold in any time zone. On a machine
	// ahead of UTC (Thailand, Malaysia) the old UTC-day name fails the first one.
	it('is named for the local day just after midnight', () => {
		expect(backupFilename(new Date(2026, 11, 8, 0, 12))).toBe('coffee-brew-log-2026-12-08.json');
	});

	it('is named for the local day just before midnight', () => {
		expect(backupFilename(new Date(2026, 11, 7, 23, 59))).toBe('coffee-brew-log-2026-12-07.json');
	});

	it('pads the month and the day', () => {
		expect(backupFilename(new Date(2027, 0, 5, 9, 0))).toBe('coffee-brew-log-2027-01-05.json');
	});

	it('sorts by name in the order the backups were made', () => {
		const names = [
			new Date(2026, 8, 30, 8),
			new Date(2026, 9, 1, 8),
			new Date(2026, 10, 12, 8),
			new Date(2027, 0, 2, 8)
		].map(backupFilename);
		expect([...names].sort()).toEqual(names);
	});
});
