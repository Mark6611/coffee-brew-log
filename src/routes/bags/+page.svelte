<script lang="ts">
	import { onMount } from 'svelte';
	import { motion } from '$lib/motion.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Bag, Brew } from '$lib/db/types';
	import { listBags, listBrews, deleteBag } from '$lib/db/repository';
	import { confirmSheet } from '$lib/confirm.svelte';
	import { bagConsumption, formatRoastedAt } from '$lib/bags/compute';
	import { fly, slide } from 'svelte/transition';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import Button from '$lib/components/Button.svelte';
	import OriginFlags from '$lib/components/OriginFlags.svelte';
	import DialedBadge from '$lib/components/DialedBadge.svelte';
	import LoadFailed from '$lib/components/LoadFailed.svelte';

	let bags = $state<Bag[]>([]);
	let brews = $state<Brew[]>([]);
	let loading = $state(true);
	let loadError = $state(false);

	const showArchived = $derived(page.url.searchParams.get('show') === 'archived');
	const visibleBags = $derived(bags.filter((b) => !!b.archived === showArchived));
	const archivedCount = $derived(bags.filter((b) => b.archived).length);
	const activeCount = $derived(bags.length - archivedCount);

	async function refresh() {
		try {
			loadError = false;
			[bags, brews] = await Promise.all([listBags(), listBrews()]);
		} catch (e) {
			console.error('bags load failed:', e);
			loadError = true;
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		refresh();
		const onSynced = () => refresh();
		window.addEventListener('brewlog:synced', onSynced);
		return () => window.removeEventListener('brewlog:synced', onSynced);
	});

	async function handleDelete(bag: Bag) {
		const c = bagConsumption(bag, brews);
		const ok = await confirmSheet({
			title: 'Delete this bag?',
			body:
				c.brewCount > 0
					? `This bag has ${c.brewCount} linked brew${c.brewCount === 1 ? '' : 's'}. Deleting unlinks them — the brews are kept.`
					: 'This permanently removes the bag.',
			verb: 'Delete Bag'
		});
		if (!ok) return;
		await deleteBag(bag.id);
		await refresh();
	}
</script>

<svelte:head>
	<title>Bags</title>
</svelte:head>

<div class="mx-auto max-w-2xl pb-24">
	<AppHeader eyebrow={showArchived ? `ARCHIVED · ${archivedCount}` : `ACTIVE · ${activeCount}`}>
		Bags
		{#snippet back()}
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
		{/snippet}
	</AppHeader>

	{#if archivedCount > 0 || showArchived}
		<div class="px-5 pb-3">
			{#if showArchived}
				<a
					href={resolve('/bags')}
					class="font-mono text-[calc(var(--dt-base)*11/17)] font-medium tracking-[0.14em] text-muted uppercase transition-colors hover:text-ink"
					>← Active</a
				>
			{:else}
				<a
					href={resolve('/bags?show=archived')}
					class="font-mono text-[calc(var(--dt-base)*11/17)] font-medium tracking-[0.14em] text-muted uppercase transition-colors hover:text-ink"
					>Show archived ({archivedCount}) →</a
				>
			{/if}
		</div>
	{/if}

	<div class="px-5">
		{#if loading}
			<p class="py-8 text-center text-sm text-muted">Loading…</p>
		{:else if loadError}
			<LoadFailed noun="bags" onretry={refresh} />
		{:else if visibleBags.length === 0 && !bags.length}
			<div class="flex flex-col items-center px-6 pt-12 pb-20 text-center">
				<div class="mb-6 grid h-24 w-24 place-items-center rounded-full bg-copper-lt text-copper">
					<svg width="56" height="56" viewBox="0 0 56 56" fill="none">
						<g transform="translate(28 28) rotate(-18)">
							<ellipse
								cx="0"
								cy="0"
								rx="14"
								ry="19"
								fill="none"
								stroke="currentColor"
								stroke-width="2.4"
							/>
							<path
								d="M 0 -16.5 C 5.5 -10, -5.5 -1, 0 6.5 S 5.5 14, 0 16.5"
								fill="none"
								stroke="currentColor"
								stroke-width="2.4"
								stroke-linecap="round"
							/>
						</g>
					</svg>
				</div>
				<h2
					class="m-0 font-display text-[calc(var(--dt-base)*26/17)] leading-[1.15] font-medium tracking-[-0.01em] text-ink"
				>
					No bags yet.
				</h2>
				<p
					class="mt-2 mb-6 max-w-[280px] font-display text-[calc(var(--dt-base)*15/17)] leading-[1.5] text-muted italic"
				>
					Add a bag once and reach for it across all the brews you make from it.
				</p>
				<Button size="large" variant="prominent" href={resolve('/bags/new')}>
					<svg width="18" height="18" viewBox="0 0 18 18" fill="none">
						<path
							d="M9 3v12M3 9h12"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linecap="round"
						/>
					</svg>
					Add first bag
				</Button>
			</div>
		{:else if visibleBags.length === 0}
			<p class="py-12 text-center text-sm text-muted">
				{showArchived ? 'No archived bags.' : 'All bags are archived.'}
			</p>
		{:else}
			<!-- Active ⇄ Archived swaps the whole list at once (keyed: a block being
			     created runs no local transitions); without it, every active bag
			     slid shut while every archived one flew in beside them. A single
			     delete still slides. space-y, not gap: slide shrinks the card's own
			     margin, where a parent's gap would snap away at the end. -->
			{#key showArchived}
				<div class="space-y-3">
					{#each visibleBags as bag (bag.id)}
						{@const c = bagConsumption(bag, brews)}
						<div
							in:fly={motion({ y: 8, duration: 220 })}
							out:slide={motion({ duration: 220 })}
							class="rounded-card border border-hairline bg-surface p-4 transition-transform duration-[180ms] ease-out has-[a:active]:scale-[0.985]"
						>
							<a
								href={resolve('/bags/[id]', { id: bag.id })}
								class="-m-2 mb-2 flex items-start justify-between gap-3 rounded-control p-2 transition-colors hover:bg-paper/40"
							>
								{#if bag.photo}
									<img
										src={bag.photo}
										alt=""
										class="h-[46px] w-[46px] shrink-0 rounded-control border border-hairline object-cover"
									/>
								{/if}
								<div class="min-w-0 flex-1">
									<div
										class="flex flex-wrap items-center gap-2 font-display text-[calc(var(--dt-base)*22/17)] leading-[1.15] font-medium tracking-[-0.005em] text-ink"
									>
										{bag.name}
										{#if bag.dialedRecipe}<DialedBadge />{/if}
									</div>
									{#if bag.roaster}
										<div class="mt-0.5 text-[calc(var(--dt-base)*13/17)] text-muted">
											{bag.roaster}
										</div>
									{/if}
								</div>
								{#if bag.process}
									<Badge>{bag.process}</Badge>
								{/if}
							</a>

							<div
								class="flex flex-wrap gap-x-3 gap-y-1 text-[calc(var(--dt-base)*12/17)] text-muted"
							>
								{#if bag.origin}
									<span>
										<OriginFlags origin={bag.origin} />{bag.origin}
									</span>
								{/if}
								{#if bag.roastedAt}
									<span class="font-mono">{formatRoastedAt(bag.roastedAt)}</span>
								{/if}
							</div>

							{#if bag.weightGrams != null}
								<div class="mt-3 grid grid-cols-3 gap-2 border-t border-hairline pt-3">
									<div>
										<div
											class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
										>
											USED
										</div>
										<div
											class="mt-0.5 font-mono text-[calc(var(--dt-base)*15/17)] font-medium text-ink"
										>
											{c.used.toFixed(1)}g
										</div>
									</div>
									<div>
										<div
											class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
										>
											REMAINING
										</div>
										<div
											class="mt-0.5 font-mono text-[calc(var(--dt-base)*15/17)] font-medium text-copper"
										>
											{c.remaining != null ? Math.max(0, c.remaining).toFixed(1) + 'g' : '—'}
										</div>
									</div>
									<div>
										<div
											class="font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
										>
											BREWS
										</div>
										<div
											class="mt-0.5 font-mono text-[calc(var(--dt-base)*15/17)] font-medium text-ink"
										>
											{c.brewCount}
										</div>
									</div>
								</div>
								{#if c.percentUsed != null}
									<div class="mt-3 h-1 overflow-hidden rounded-full bg-track">
										<div
											class="h-full bg-copper transition-all"
											style="width: {Math.min(100, c.percentUsed)}%"
										></div>
									</div>
								{/if}
							{:else if c.brewCount > 0}
								<div class="mt-3 border-t border-hairline pt-3">
									<div class="text-[calc(var(--dt-base)*13/17)] text-muted">
										{c.brewCount} brew{c.brewCount === 1 ? '' : 's'}
										{#if c.used > 0}· {c.used.toFixed(1)}g used{/if}
									</div>
								</div>
							{/if}

							<div class="mt-3 flex items-center justify-end gap-4">
								<Button
									size="regular"
									variant="plain"
									href={resolve('/bags/[id]/edit', { id: bag.id })}>Edit</Button
								>
								<Button size="regular" variant="destructive" onclick={() => handleDelete(bag)}>
									Delete
								</Button>
							</div>
						</div>
					{/each}
				</div>
			{/key}
		{/if}
	</div>

	{#if bags.length > 0}
		<Button
			size="large"
			iconOnly
			variant="prominent"
			href={resolve('/bags/new')}
			label="New bag"
			class="fixed z-40 h-[60px] w-[60px]"
			style="right: calc(20px + env(safe-area-inset-right, 0px)); bottom: calc(24px + env(safe-area-inset-bottom, 0px))"
		>
			<svg width="20" height="20" viewBox="0 0 20 20" fill="none">
				<path
					d="M10 3.5v13M3.5 10h13"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
				/>
			</svg>
		</Button>
	{/if}
</div>
