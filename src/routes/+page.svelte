<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { Brew, Bag } from '$lib/db/types';
	import { listBrews, listBags } from '$lib/db/repository';
	import { weekStats, formatTimeAgo } from '$lib/brews/compute';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Eyebrow from '$lib/components/Eyebrow.svelte';
	import BrewCard from '$lib/components/BrewCard.svelte';
	import Button from '$lib/components/Button.svelte';
	import ListGroup from '$lib/components/ListGroup.svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import SectionIcon from '$lib/components/SectionIcon.svelte';
	import { statusRail } from '$lib/statusRail.svelte';

	let allBrews = $state<Brew[]>([]);
	let allBags = $state<Bag[]>([]);
	let loading = $state(true);
	let loadError = $state(false);

	async function load() {
		try {
			loadError = false;
			[allBrews, allBags] = await Promise.all([listBrews(), listBags()]);
		} catch (e) {
			console.error('Home load failed:', e);
			loadError = true;
		} finally {
			loading = false;
		}
	}

	// "Now" for the greeting, the date and the week. A phone resumes the app the
	// next morning without reloading it, so it is refreshed (with the data) every
	// time the app comes back to the front, or it kept yesterday's greeting.
	let now = $state(new Date());

	onMount(() => {
		load();
		const onSynced = () => load();
		const onVisible = () => {
			if (document.visibilityState !== 'visible') return;
			now = new Date();
			void load();
		};
		window.addEventListener('brewlog:synced', onSynced);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener('brewlog:synced', onSynced);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	const stats = $derived(weekStats(allBrews, now));
	const activeBagCount = $derived(allBags.filter((b) => !b.archived).length);
	const lastBrew = $derived(allBrews[0]);
	const lastBrewBag = $derived(
		lastBrew?.bagId ? allBags.find((b) => b.id === lastBrew.bagId) : undefined
	);

	const todayEyebrow = $derived.by(() => {
		const d = now;
		const day = d.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
		const md = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }).toUpperCase();
		return `${day} · ${md}`;
	});

	const greeting = $derived.by(() => {
		const h = now.getHours();
		if (h < 12) return 'Good morning.';
		if (h < 18) return 'Good afternoon.';
		return 'Good evening.';
	});
</script>

<svelte:head>
	<title>Coffee Brew Log</title>
</svelte:head>

<div class="mx-auto max-w-2xl pb-10">
	{#if loading}
		<div class="px-5 pt-16 text-center">
			<p class="text-sm text-muted">Loading…</p>
		</div>
	{:else if loadError}
		<div class="px-5 pt-16 text-center">
			<p class="font-display text-[calc(var(--dt-base)*20/17)] font-medium text-ink">
				Couldn't load your brews.
			</p>
			<p class="mt-2 text-[calc(var(--dt-base)*14/17)] text-muted">
				Something went wrong reading your data on this device.
			</p>
			<Button size="medium" variant="prominent" onclick={load} class="mt-5">Try again</Button>
		</div>
	{:else}
		<AppHeader eyebrow={todayEyebrow}>
			{greeting}<br />
			<span class="text-muted italic">
				{#if allBrews.length === 0}Your first brew.{:else}Brew #{allBrews.length + 1}.{/if}
			</span>
		</AppHeader>

		{#if lastBrew}
			<div class="px-5">
				<Eyebrow class="mb-2">Last brew · {formatTimeAgo(lastBrew.brewedAt)}</Eyebrow>
				<BrewCard brew={lastBrew} bag={lastBrewBag} hero />
			</div>
		{/if}

		<div class="px-5 pt-4">
			<Button size="large" variant="prominent" href={resolve('/brews/new')} full>
				<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
					<path
						d="M9 3v12M3 9h12"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
					/>
				</svg>
				New brew
			</Button>
		</div>

		{#if allBrews.length > 0}
			<div class="px-5 pt-4">
				<Eyebrow class="mb-2">This week</Eyebrow>
				<!-- Three across at the default text size; two across once Larger Text
				     makes the labels too wide (rem follows Dynamic Type here), where
				     FAVORITES ran past its card. -->
				<div class="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-3">
					<div class="rounded-card border border-hairline bg-surface px-4 pt-4 pb-4">
						<div class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase">
							BREWS
						</div>
						<div class="mt-1 font-display text-2xl font-medium tracking-[-0.01em] text-ink">
							{stats.count}
						</div>
					</div>
					<div class="rounded-card border border-hairline bg-surface px-4 pt-4 pb-4">
						<div class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase">
							AVG RATIO
						</div>
						<div class="mt-1 font-display text-2xl font-medium tracking-[-0.01em] text-ink">
							{stats.avgRatio ?? '—'}
						</div>
					</div>
					<div class="rounded-card border border-hairline bg-surface px-4 pt-4 pb-4">
						<div class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase">
							FAVORITES
						</div>
						<div class="mt-1 font-display text-2xl font-medium tracking-[-0.01em] text-ink">
							{stats.favoritesCount}
						</div>
					</div>
				</div>
			</div>
		{/if}

		<!-- Primary navigation. This was four 11px mono links on one line; as a
		     grouped inset list every destination gets a real 52px touch target and
		     room for the counts, which is what the row was missing. On the iPhone
		     Duo all four live in the status column instead (StatusRail). -->
		{#if !statusRail.on}
			<div class="px-5 pt-6">
				<ListGroup>
					<ListRow
						href={resolve('/brews')}
						title="All brews"
						value={allBrews.length || undefined}
						icon={brewsIcon}
					/>
					<ListRow
						href={resolve('/bags')}
						title="Bags"
						value={activeBagCount || undefined}
						icon={bagsIcon}
					/>
					<ListRow href={resolve('/stats')} title="Stats" icon={statsIcon} />
					<ListRow href={resolve('/settings')} title="Settings" icon={settingsIcon} />
				</ListGroup>
			</div>
		{/if}
	{/if}
</div>

<!-- Row glyphs: the same SectionIcon the Duo's status-column rail draws. -->
{#snippet brewsIcon()}<SectionIcon name="brews" />{/snippet}
{#snippet bagsIcon()}<SectionIcon name="bags" />{/snippet}
{#snippet statsIcon()}<SectionIcon name="stats" />{/snippet}
{#snippet settingsIcon()}<SectionIcon name="settings" />{/snippet}
