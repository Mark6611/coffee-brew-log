<script lang="ts">
	// One bag as a row to pick from: name, roast age, roaster · origin · process,
	// grams left. The bag picker's dropdown and the unfolded Duo's pane both list
	// bags with this, so a bag reads the same wherever it is chosen. Display
	// only — whatever wraps it is the control.
	import type { Bag } from '$lib/db/types';
	import { daysSinceRoast, freshnessTone } from '$lib/bags/compute';
	import { resolveOrigins, originLabel } from '$lib/origin/resolve';
	import ProcessBadge from './ProcessBadge.svelte';
	import OriginFlags from './OriginFlags.svelte';

	// `remaining` comes from bagConsumption(): the caller already has it, to dim
	// a bag that is used up. `current` marks the bag the form holds — a tick in
	// a filled box, so it is not said by colour alone.
	let {
		bag,
		remaining,
		current = false
	}: { bag: Bag; remaining: number | null; current?: boolean } = $props();

	const days = $derived(daysSinceRoast(bag.roastedAt));
	const tone = $derived(freshnessTone(bag.roastedAt));
	const oFlags = $derived(resolveOrigins(bag.origin));
</script>

<div class="flex items-center gap-3">
	<div
		class="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-control {current
			? 'bg-copper text-paper'
			: 'border border-hairline bg-paper text-muted'}"
	>
		{#if current}
			<svg
				width="14"
				height="14"
				viewBox="0 0 14 14"
				fill="none"
				stroke="currentColor"
				stroke-width="1.8"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M3 7.4l2.6 2.6L11 4.4" />
			</svg>
		{:else}
			<svg
				width="14"
				height="14"
				viewBox="0 0 18 18"
				fill="none"
				stroke="currentColor"
				stroke-width="1.4"
				stroke-linejoin="round"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<path d="M3.2 5L4.7 3h8.6L14.8 5" />
				<path d="M3.2 5h11.6v9.2c0 1.2-1 2.1-2.1 2.1H5.3c-1.2 0-2.1-1-2.1-2.1V5z" />
				<rect x="6.7" y="9" width="4.6" height="3.4" rx="0.4" />
			</svg>
		{/if}
	</div>
	<div class="min-w-0 flex-1">
		<div class="flex items-center justify-between gap-2">
			<div
				class="truncate font-display text-[calc(var(--dt-base)*16/17)] leading-[1.2] font-medium text-ink"
			>
				{bag.name}
			</div>
			{#if days != null}
				<span
					class="shrink-0 font-mono text-[calc(var(--dt-base)*12/17)] font-medium"
					style="color: {tone}">{days}d</span
				>
			{/if}
		</div>
		<div class="mt-0.5 flex items-center justify-between gap-2">
			<!-- overflow-hidden: only the roaster gives way when the line is too long,
			     and once it is gone the rest ran on over the weight (a two-country
			     blend with a process badge, in a narrow list). Cut it off instead. -->
			<div
				class="flex min-w-0 items-center gap-2 overflow-hidden text-[calc(var(--dt-base)*12.5/17)] text-muted"
			>
				{#if bag.roaster}
					<span class="truncate">{bag.roaster}</span>
				{/if}
				{#if bag.roaster && oFlags.length}
					<span>·</span>
				{/if}
				{#if oFlags.length}
					<span class="whitespace-nowrap">
						<OriginFlags origin={bag.origin} />{originLabel(bag.origin)}
					</span>
				{/if}
				{#if (bag.roaster || oFlags.length) && bag.process}
					<span>·</span>
				{/if}
				{#if bag.process}
					<ProcessBadge process={bag.process} />
				{/if}
			</div>
			{#if bag.weightGrams}
				<span class="shrink-0 font-mono text-[calc(var(--dt-base)*12/17)] text-muted">
					{remaining != null ? `${Math.max(0, remaining).toFixed(0)}g` : `${bag.weightGrams}g`}
				</span>
			{/if}
		</div>
	</div>
</div>
