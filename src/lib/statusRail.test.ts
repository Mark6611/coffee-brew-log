import { describe, expect, it } from 'vitest';
import { RAIL_MIN_INSET, railFits, railSection, railShownOn } from './statusRail';

describe('railFits', () => {
	const duo = { native: true, foldable: false, left: 0, right: 84 };

	it('fits the Duo status column down the right edge, before the hinge reports', () => {
		expect(railFits(duo)).toBe(true);
	});

	it('fits where the shell is faked (verify:duo marks the hinge instead)', () => {
		expect(railFits({ ...duo, native: false, foldable: true })).toBe(true);
	});

	it('does not fit when the status area is at the top (no right inset)', () => {
		expect(railFits({ ...duo, right: 0 })).toBe(false);
	});

	it('does not fit an inset narrower than a status column', () => {
		expect(railFits({ ...duo, right: RAIL_MIN_INSET - 1 })).toBe(false);
		expect(railFits({ ...duo, right: RAIL_MIN_INSET })).toBe(true);
	});

	it('does not fit landscape insets, which come in pairs', () => {
		expect(railFits({ ...duo, left: 62, right: 62 })).toBe(false);
	});

	it('never shows on the web, whatever the insets', () => {
		expect(railFits({ ...duo, native: false, foldable: false })).toBe(false);
	});
});

describe('railShownOn', () => {
	it('shows on the lists, details and settings', () => {
		for (const p of [
			'/',
			'/brews',
			'/brews/abc',
			'/bags',
			'/bags/abc',
			'/stats',
			'/settings',
			'/privacy'
		])
			expect(railShownOn(p), p).toBe(true);
	});

	it('steps aside for the forms, which have their own way out', () => {
		for (const p of ['/brews/new', '/bags/new', '/brews/abc/edit', '/bags/abc/edit', '/bags/new/'])
			expect(railShownOn(p), p).toBe(false);
	});

	it('stays off the dev pages', () => {
		expect(railShownOn('/dev/buttons')).toBe(false);
	});
});

describe('railSection', () => {
	it('names the section a screen belongs to', () => {
		expect(railSection('/brews')).toBe('brews');
		expect(railSection('/brews/abc')).toBe('brews');
		expect(railSection('/bags')).toBe('bags');
		expect(railSection('/bags/abc')).toBe('bags');
		expect(railSection('/bags/')).toBe('bags');
		expect(railSection('/stats')).toBe('stats');
		expect(railSection('/settings')).toBe('settings');
	});

	it('counts Privacy as part of Settings, where it is opened from', () => {
		expect(railSection('/privacy')).toBe('settings');
	});

	it('has no section for Home, or for a path that only starts like one', () => {
		expect(railSection('/')).toBeNull();
		expect(railSection('/bagsy')).toBeNull();
		expect(railSection('/brewsheet')).toBeNull();
	});
});
