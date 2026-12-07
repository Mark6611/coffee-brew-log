<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { Bag, Brew } from '$lib/db/types';
	import { BagSchema, BrewSchema } from '$lib/db/types';
	import { listBags, listBrews, bulkImport, wipeAllData } from '$lib/db/repository';
	import { isNative, saveBackupFile } from '$lib/native';
	import LoadFailed from '$lib/components/LoadFailed.svelte';
	import { cloudSyncIsAvailable } from '$lib/native';
	import { runCloudSync, LAST_CLOUD_SYNC_KEY } from '$lib/cloudSync';
	import Button from '$lib/components/Button.svelte';
	import Eyebrow from '$lib/components/Eyebrow.svelte';
	import ListGroup from '$lib/components/ListGroup.svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import { confirmSheet } from '$lib/confirm.svelte';
	import { theme, type ThemePref } from '$lib/theme.svelte';
	import { storage } from '$lib/storage.svelte';
	import { FOCUS_RING_INSET } from '$lib/components/focus';

	const THEME_PREFS: ThemePref[] = ['light', 'dark', 'system'];

	// ── iCloud sync state (native only) ────────────────────────────────
	let cloudAvailable = $state<boolean | null>(null); // null = still checking
	let cloudSyncing = $state(false);
	let cloudLastSyncAt = $state<string | null>(null);
	let cloudError = $state<string | null>(null);

	async function handleCloudSyncNow() {
		cloudSyncing = true;
		cloudError = null;
		const result = await runCloudSync();
		// 'paused' is an erase holding sync off, not a failure to show in red.
		if (!result.ok && result.reason !== 'paused') cloudError = result.reason ?? 'Sync failed.';
		cloudLastSyncAt = localStorage.getItem(LAST_CLOUD_SYNC_KEY);
		await loadCounts();
		cloudSyncing = false;
	}

	// Marketing version — mirror ios/App CFBundleShortVersionString (MARKETING_VERSION).
	const APP_VERSION = '1.10';

	let brewCount = $state(0);
	let bagCount = $state(0);
	let loading = $state(true);
	let importing = $state(false);
	let exporting = $state(false);
	let message = $state<string | null>(null);
	let error = $state<string | null>(null);
	let fileInput = $state<HTMLInputElement | undefined>();
	let wiping = $state(false);
	// Deliberately NOT $state: re-entrancy guards for the confirm-sheet window,
	// with no rendered consequence.
	let confirmingWipe = false;

	function timeAgo(iso: string | null): string {
		if (!iso) return 'never';
		const ago = Date.now() - new Date(iso).getTime();
		const s = Math.max(0, Math.floor(ago / 1000));
		if (s < 5) return 'just now';
		if (s < 60) return `${s}s ago`;
		const m = Math.floor(s / 60);
		if (m < 60) return `${m} min ago`;
		const h = Math.floor(m / 60);
		if (h < 24) return `${h} hr ago`;
		const d = Math.floor(h / 24);
		return `${d}d ago`;
	}

	let loadError = $state(false);
	// A failed read (IndexedDB lost after a long suspension) must not leave the
	// page blank with Backup and Erase out of reach: LoadFailed, with a retry.
	async function loadCounts() {
		try {
			const [brews, bags] = await Promise.all([listBrews(), listBags()]);
			brewCount = brews.length;
			bagCount = bags.length;
			loadError = false;
		} catch (e) {
			console.error('settings load failed:', e);
			loadError = true;
		} finally {
			loading = false;
		}
	}

	// Asked on arrival AND whenever the app comes back to the front or a sync
	// lands. This screen tells someone with iCloud off to sign in under iOS
	// Settings; they come straight back here, and a single read at mount left
	// "iCloud is off" on screen — and Sync now disabled — after they had.
	function refreshCloud() {
		if (!isNative) return;
		cloudLastSyncAt = localStorage.getItem(LAST_CLOUD_SYNC_KEY);
		void cloudSyncIsAvailable().then((a) => (cloudAvailable = a));
	}

	onMount(() => {
		loadCounts();
		refreshCloud();
		// iCloud is the only sync rail now; it dispatches the same event.
		const onSynced = () => {
			refreshCloud();
			loadCounts();
		};
		const onVisible = () => {
			if (document.visibilityState === 'visible') refreshCloud();
		};
		window.addEventListener('brewlog:synced', onSynced);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener('brewlog:synced', onSynced);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	async function handleExport() {
		if (exporting) return;
		error = null;
		message = null;
		exporting = true;
		try {
			const [brews, bags] = await Promise.all([listBrews(), listBags()]);
			const payload = {
				version: 1,
				exportedAt: new Date().toISOString(),
				counts: { brews: brews.length, bags: bags.length },
				bags,
				brews
			};
			const today = new Date().toISOString().slice(0, 10);
			const filename = `coffee-brew-log-${today}.json`;
			const how = await saveBackupFile(filename, JSON.stringify(payload, null, 2));
			const what = `${brews.length} brew${brews.length === 1 ? '' : 's'} and ${bags.length} bag${bags.length === 1 ? '' : 's'}`;
			// Say where the file is, not just that something happened: on the
			// phone it lives in the Files app whether or not it was also sent on.
			message =
				how === 'downloaded'
					? `Downloaded ${filename}: ${what}.`
					: `Backup saved in Files › Coffee Brew Log (${filename}): ${what}.`;
		} catch (err) {
			error = `Couldn't save the backup: ${err instanceof Error ? err.message : String(err)}`;
		} finally {
			exporting = false;
		}
	}

	async function handleWipe() {
		// The native wipe is network-bound now (it quiesces the in-flight CloudKit
		// pass, then pushes tombstones), so it can run for seconds with nothing on
		// screen changing. Without this guard a second tap re-enters against the
		// still-populated tables and races the first pass.
		if (wiping || confirmingWipe) return;
		const total = brewCount + bagCount;
		if (total === 0) return;
		const where = isNative ? 'this device and your iCloud' : 'this device';
		// Guard BEFORE the await — a second tap while the sheet is open must not
		// queue a second wipe. A plain (non-$state) flag: `wiping` also drives
		// the button's "Erasing…" label, which must not flip while merely asking.
		confirmingWipe = true;
		const ok = await confirmSheet({
			title: 'Erase all data?',
			body: `Deletes all ${brewCount} brew${brewCount === 1 ? '' : 's'} and ${bagCount} bag${bagCount === 1 ? '' : 's'} from ${where}. This permanently erases them and cannot be undone.`,
			verb: 'Erase Everything'
		});
		confirmingWipe = false;
		if (!ok) return;
		wiping = true;
		try {
			await wipeAllData();
			message = 'All data erased.';
			error = null;
		} catch (e) {
			// wipeAllData awaits the iCloud tombstones on native and throws if they
			// don't land — don't claim success for a wipe that didn't reach iCloud.
			error = e instanceof Error ? `Couldn’t erase — ${e.message}` : 'Erase failed.';
			message = null;
		} finally {
			wiping = false;
		}
		await loadCounts();
	}

	async function handleFileChange(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		input.value = '';

		error = null;
		message = null;
		importing = true;

		try {
			const text = await file.text();
			let parsed: unknown;
			try {
				parsed = JSON.parse(text);
			} catch {
				throw new Error('File is not valid JSON.');
			}

			if (!parsed || typeof parsed !== 'object' || !('brews' in parsed) || !('bags' in parsed)) {
				throw new Error('Not a valid Coffee Brew Log export.');
			}

			const data = parsed as { brews?: unknown[]; bags?: unknown[] };
			if (!Array.isArray(data.brews) || !Array.isArray(data.bags)) {
				throw new Error('Export is missing brews or bags arrays.');
			}

			const validBrews: Brew[] = [];
			const validBags: Bag[] = [];
			const errors: string[] = [];

			for (const item of data.bags) {
				const r = BagSchema.safeParse(item);
				if (r.success) validBags.push(r.data);
				else errors.push(`Bag: ${r.error.issues[0]?.message ?? 'invalid'}`);
			}

			for (const item of data.brews) {
				const r = BrewSchema.safeParse(item);
				if (r.success) validBrews.push(r.data);
				else errors.push(`Brew: ${r.error.issues[0]?.message ?? 'invalid'}`);
			}

			if (validBrews.length === 0 && validBags.length === 0) {
				throw new Error(
					`No valid items found.${errors.length ? ' First issue: ' + errors[0] : ''}`
				);
			}

			const skipped = errors.length;
			const msg = `Import ${validBags.length} bag${validBags.length === 1 ? '' : 's'} and ${validBrews.length} brew${validBrews.length === 1 ? '' : 's'}? Existing items with the same id will be replaced.${skipped > 0 ? `\n\n${skipped} item${skipped === 1 ? '' : 's'} skipped (invalid).` : ''}`;

			if (!confirm(msg)) {
				importing = false;
				return;
			}

			await bulkImport(validBrews, validBags);
			await loadCounts();
			message = `Imported ${validBags.length} bags + ${validBrews.length} brews${skipped > 0 ? ` (${skipped} skipped)` : ''}.`;
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			importing = false;
		}
	}
</script>

<svelte:head>
	<title>Settings</title>
</svelte:head>

<div class="mx-auto max-w-2xl pb-12">
	<div class="flex items-center justify-between gap-2 px-5 pt-2 pb-2">
		<a
			href={resolve('/')}
			class="flex h-9 items-center gap-1 text-[calc(var(--dt-base)*15/17)] text-copper-dk transition-colors hover:text-copper dark:text-copper dark:hover:text-ink"
		>
			<svg
				width="14"
				height="14"
				viewBox="0 0 16 16"
				fill="none"
				stroke="currentColor"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<path d="M10 3L4 8l6 5" />
			</svg>
			Home
		</a>
	</div>

	<div class="px-5">
		<Eyebrow class="min-w-0 truncate">SETTINGS</Eyebrow>
		<h1
			class="mt-1 font-display text-[calc(var(--dt-base)*30/17)] leading-[1.05] font-medium tracking-[-0.015em] text-ink"
		>
			Data
		</h1>
		<p class="mt-2 font-display text-[calc(var(--dt-base)*15/17)] text-muted italic">
			{#if isNative && cloudAvailable === false}
				<!-- Known off, not merely still asking: the sync line stays up for the
				     beat it takes iCloud to answer, so it never flickers for the many
				     who have it on. Same length as the line it replaces — no reflow. -->
				Your brews live on this device. iCloud is off, so they aren’t syncing. Back up regularly.
			{:else if isNative}
				Your brews live on this device, and sync through your own iCloud. Back up regularly.
			{:else}
				Your brews live in this browser. Back up regularly.
			{/if}
		</p>
	</div>

	{#if loadError}
		<LoadFailed noun="data" onretry={loadCounts} />
	{:else if !loading}
		<div class="mt-6 space-y-5 px-5">
			<!-- Appearance — replaces the floating theme-cycle button that used to
			     occupy the top-right of every screen (and cost each header a pe-16
			     clearance hack). Same segmented anatomy as BalanceScale. -->
			<div>
				<Eyebrow class="mb-2">APPEARANCE</Eyebrow>
				<div class="rounded-card border border-hairline bg-surface px-4 py-3">
					<!-- Toggle-button group (aria-pressed), NOT role=radiogroup: radio
					     semantics promise roving tabindex + arrow-key movement, which
					     three tab-stop buttons don't deliver. Same pattern as
					     BalanceScale's segments. -->
					<div
						class="grid min-h-11 grid-cols-3 gap-1 rounded-input border border-hairline bg-paper p-1"
						role="group"
						aria-label="Appearance"
					>
						{#each THEME_PREFS as p (p)}
							<button
								type="button"
								aria-pressed={theme.pref === p}
								onclick={() => theme.set(p)}
								class="hit-44 {FOCUS_RING_INSET} h-full rounded-control text-[calc(var(--dt-base)*13/17)] capitalize transition-all duration-200 {theme.pref ===
								p
									? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.04)]'
									: 'bg-transparent font-medium text-muted'}">{p}</button
							>
						{/each}
					</div>
					<p class="mt-2 text-[calc(var(--dt-base)*11/17)] leading-[1.4] text-muted">
						System follows your device's light and dark setting.
					</p>
				</div>
			</div>

			{#if isNative}
				<!-- iCloud sync (native): no account, no login — the device's own
				     iCloud moves the data between the user's devices. -->
				<div>
					<Eyebrow class="mb-2">ICLOUD SYNC</Eyebrow>
					<div class="rounded-card border border-hairline bg-surface px-4 py-3">
						<div class="flex items-center justify-between gap-3">
							<div class="min-w-0 flex-1">
								<div class="mt-0.5 text-[calc(var(--dt-base)*13/17)] text-ink">
									{#if cloudSyncing}
										<span class="text-copper">Syncing…</span>
									{:else if cloudAvailable === false}
										<span class="text-muted"
											>iCloud is off — sign into iCloud in iOS Settings to sync between your
											devices.</span
										>
									{:else if cloudError}
										<span class="text-danger">{cloudError}</span>
									{:else}
										{cloudLastSyncAt ? `Synced ${timeAgo(cloudLastSyncAt)}` : 'Not synced yet'}
									{/if}
								</div>
								<p class="mt-1 text-[calc(var(--dt-base)*11/17)] leading-[1.4] text-muted">
									Through your private iCloud only — no account, nothing shared with us.
								</p>
							</div>
							<Button
								size="regular"
								variant="bordered"
								onclick={handleCloudSyncNow}
								disabled={cloudSyncing || wiping || cloudAvailable === false}
							>
								<svg
									width="12"
									height="12"
									viewBox="0 0 16 16"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
									stroke-linejoin="round"
									class={cloudSyncing ? 'animate-spin' : ''}
								>
									<path d="M14 4v4h-4M2 12V8h4" />
									<path d="M2 8a6 6 0 0 1 10.5-4M14 8a6 6 0 0 1-10.5 4" />
								</svg>
								Sync now
							</Button>
						</div>
					</div>
				</div>
			{/if}

			<!-- Counts — grouped inset rows: label left, value right -->
			{#if storage.persisted === false}
				<!-- Only shown on a real denial (false), never on null/unknown: a
				     warning the user cannot act on is noise. -->
				<p
					class="rounded-card border border-hairline bg-surface px-4 py-3 text-[calc(var(--dt-base)*13/17)] leading-[1.5] text-muted"
				>
					<span class="text-danger"
						>{isNative
							? 'This app hasn’t been granted persistent storage.'
							: 'This browser hasn’t granted persistent storage.'}</span
					>
					{#if isNative && cloudAvailable}
						Your brews are also in your iCloud, but this device’s copy could be cleared if storage
						runs low.
					{:else if isNative && cloudAvailable === false}
						<!-- iCloud off: do NOT claim a second copy. Anything logged since the
						     last sync (or ever, on a device that never synced) is here only. -->
						With iCloud off, what you log is saved only on this device, and it could be cleared if storage
						runs low. Sign into iCloud in iOS Settings, or save a backup to be safe.
					{:else if isNative}
						<!-- Still asking iCloud — say only what is known. -->
						This device’s copy could be cleared if storage runs low.
					{:else}
						Your brews live only in this browser, and it may clear them if storage runs low or you
						don’t open the app for a while. Save a backup to be safe.
					{/if}
				</p>
			{/if}

			<ListGroup header="ON THIS DEVICE">
				<ListRow title="Brews" value={brewCount} />
				<ListRow title="Bags" value={bagCount} />
			</ListGroup>

			<!-- Backup — stacked bordered actions -->
			<div>
				<Eyebrow class="mb-2">BACKUP</Eyebrow>
				<input
					type="file"
					accept=".json,application/json"
					bind:this={fileInput}
					onchange={handleFileChange}
					class="hidden"
				/>
				<div class="flex flex-col gap-3">
					<Button
						size="medium"
						variant="bordered"
						full
						onclick={handleExport}
						disabled={exporting || (brewCount === 0 && bagCount === 0)}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="M8 2v8" />
							<path d="M4 6l4 4 4-4" />
							<path d="M2.5 11.5v1c0 .8.7 1.5 1.5 1.5h8c.8 0 1.5-.7 1.5-1.5v-1" />
						</svg>
						{exporting ? 'Saving…' : isNative ? 'Save backup' : 'Download backup'}
					</Button>
					<Button
						size="medium"
						variant="bordered"
						full
						onclick={() => fileInput?.click()}
						disabled={importing}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="M8 14V6" />
							<path d="M4 10l4-4 4 4" />
							<path d="M2.5 3.5v-1C2.5 1.7 3.2 1 4 1h8c.8 0 1.5.7 1.5 1.5v1" />
						</svg>
						{importing ? 'Importing…' : 'Restore from file'}
					</Button>
				</div>
				<p class="mt-2 px-4 text-[calc(var(--dt-base)*12.5/17)] leading-[1.5] text-muted">
					Backups are plain JSON with every brew and bag. Restoring replaces items with matching IDs
					and adds the rest.
				</p>
			</div>

			{#if message}
				<div
					role="status"
					class="rounded-input bg-success/10 px-3 py-3 text-[calc(var(--dt-base)*13/17)] text-success"
				>
					{message}
				</div>
			{/if}
			{#if error}
				<div
					role="alert"
					class="rounded-input border border-danger/20 bg-danger/8 p-3 text-[calc(var(--dt-base)*13/17)] text-danger"
				>
					{error}
				</div>
			{/if}

			<!-- Danger zone — lone destructive action -->
			<div class="mt-8">
				<Eyebrow class="mb-2 text-danger">DANGER ZONE</Eyebrow>
				<!-- Destructive actions stay on a grouped inset row, the way iOS keeps
				     "Erase All Content and Settings" carded rather than floating. -->
				<div class="overflow-hidden rounded-card border border-hairline bg-surface">
					<Button
						size="medium"
						variant="destructive"
						full
						onclick={handleWipe}
						disabled={wiping || (brewCount === 0 && bagCount === 0)}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="M3 4h10M6 4V2.5h4V4M5 4v9c0 .8.7 1.5 1.5 1.5h3c.8 0 1.5-.7 1.5-1.5V4" />
						</svg>
						{#if wiping}
							Erasing…
						{:else}
							Erase all data
						{/if}
					</Button>
				</div>
				<p class="mt-2 px-4 text-[calc(var(--dt-base)*12.5/17)] leading-[1.5] text-muted">
					{#if isNative}
						Deletes every brew and bag — from this device <strong class="text-ink-70"
							>and your iCloud</strong
						>, so they also disappear from your other devices. Cannot be undone — save a backup
						first.
					{:else}
						Deletes every brew and bag from this device. Cannot be undone — save a backup first.
					{/if}
				</p>
			</div>

			<!-- About -->
			<div class="mt-8 border-t border-hairline pt-6">
				<ListGroup header="ABOUT">
					<ListRow href={resolve('/privacy')} title="Privacy Policy" />
					<ListRow title="Version" value={APP_VERSION} />
				</ListGroup>
			</div>
		</div>
	{/if}
</div>
