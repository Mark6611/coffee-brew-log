import { describe, it, expect, vi, beforeEach } from 'vitest';

// One sync pass, end to end against a mocked native side: the index decides,
// only records iCloud has newer come down in full, and a failed fetch pushes
// nothing.

const t = (d: number) => `2026-07-0${d}T00:00:00.000Z`;
const state = {
	index: [] as { id: string; updatedAt: string; json: string }[],
	full: new Map<string, string>(),
	fetched: [] as string[][],
	pushed: [] as string[],
	applied: [] as string[],
	failFetch: false
};

vi.mock('$lib/native', () => ({
	isNative: true,
	cloudSyncIsAvailable: async () => true,
	cloudSyncPull: async () => [],
	cloudSyncPullIndex: async (type: string) => (type === 'Brew' ? state.index : []),
	cloudSyncFetch: async (_type: string, ids: string[]) => {
		state.fetched.push(ids);
		if (state.failFetch) throw new Error('network');
		return ids.map((id) => ({ id, updatedAt: '', json: state.full.get(id)! }));
	},
	cloudSyncPush: async (_type: string, records: { id: string }[]) => {
		state.pushed.push(...records.map((r) => r.id));
	}
}));

vi.mock('$lib/db/repository', () => ({
	listBagsForSync: async () => [],
	listBrewsForSync: async () => [
		{ id: 'same', updatedAt: t(1) },
		{ id: 'stale', updatedAt: t(1) },
		{ id: 'mine', updatedAt: t(5) }
	],
	applySyncedBag: async () => {},
	applySyncedBrew: async (r: { id: string }) => {
		state.applied.push(r.id);
	}
}));

beforeEach(() => {
	state.index = [
		{ id: 'same', updatedAt: t(1), json: '' },
		{ id: 'stale', updatedAt: t(3), json: '' },
		{ id: 'mine', updatedAt: t(2), json: '' },
		{ id: 'theirs', updatedAt: t(2), json: '' }
	];
	state.full = new Map([
		['stale', JSON.stringify({ id: 'stale', updatedAt: t(3) })],
		['theirs', JSON.stringify({ id: 'theirs', updatedAt: t(2) })]
	]);
	state.fetched = [];
	state.pushed = [];
	state.applied = [];
	state.failFetch = false;
});

describe('a sync pass', () => {
	it('fetches only what iCloud has newer, applies it, and pushes what is newer here', async () => {
		const { runCloudSync } = await import('./cloudSync');
		const r = await runCloudSync();
		expect(r.ok).toBe(true);
		// (the Bag pass asks for nothing: the real bridge sends no call for [])
		expect(state.fetched.filter((ids) => ids.length)).toEqual([['stale', 'theirs']]);
		expect(state.applied.sort()).toEqual(['stale', 'theirs']);
		expect(state.pushed).toEqual(['mine']);
		expect(r.pulled).toBe(2);
	});

	it('a failed fetch fails the pass and pushes nothing', async () => {
		state.failFetch = true;
		const { runCloudSync } = await import('./cloudSync');
		const r = await runCloudSync();
		expect(r.ok).toBe(false);
		expect(state.applied).toEqual([]);
		expect(state.pushed).toEqual([]);
	});
});
