import { describe, it, expect, vi, beforeEach } from 'vitest';

// The erase holds iCloud sync off for its whole length. Once, a follow-up pass
// chained on the running one (queueCloudSync) started the moment that pass
// ended — beside the erase's tombstone push, which it could overwrite.

const calls: string[] = [];
let release: (() => void) | null = null;

vi.mock('$lib/native', () => ({
	isNative: true,
	cloudSyncIsAvailable: async () => true,
	cloudSyncPull: async () => [],
	cloudSyncPullIndex: async (type: string) => {
		calls.push(`pull ${type}`);
		// The first pull of a pass is held open until the test lets it go.
		if (type === 'Bag' && release == null) await new Promise<void>((ok) => (release = ok));
		return [];
	},
	cloudSyncFetch: async () => [],
	cloudSyncPush: async (type: string) => {
		calls.push(`push ${type}`);
	}
}));

vi.mock('$lib/db/repository', () => ({
	listBagsForSync: async () => [],
	listBrewsForSync: async () => [],
	applySyncedBag: async () => {},
	applySyncedBrew: async () => {}
}));

beforeEach(() => {
	calls.length = 0;
	release = null;
	vi.useRealTimers();
});

describe('suspendCloudSync', () => {
	it('waits out the running pass and lets no chained follow-up start', async () => {
		const sync = await import('./cloudSync');
		const first = sync.runCloudSync();
		await new Promise((ok) => setTimeout(ok, 0));
		// A write nudges sync while the pass runs: a follow-up is chained on it.
		sync.queueCloudSync(0);
		await new Promise((ok) => setTimeout(ok, 5));
		const suspending = sync.suspendCloudSync();
		release!();
		await first;
		const resume = await suspending;
		await new Promise((ok) => setTimeout(ok, 5));
		// Only the first pass pulled: the follow-up answered "paused".
		expect(calls.filter((c) => c.startsWith('pull'))).toEqual(['pull Bag', 'pull Brew']);
		expect(await sync.runCloudSync()).toMatchObject({ ok: false, reason: 'paused' });
		resume();
		resume(); // twice is harmless
		release = () => {};
		const after = await sync.runCloudSync();
		expect(after.ok).toBe(true);
	});
});
