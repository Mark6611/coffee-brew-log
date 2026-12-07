<script lang="ts">
	import { untrack } from 'svelte';
	import { fade, slide } from 'svelte/transition';
	import { motion } from '$lib/motion.svelte';
	import {
		resolveOrigins,
		isBlend,
		toggleOriginChip,
		POPULAR_ORIGINS,
		type ResolvedOrigin
	} from '$lib/origin/resolve';
	import OriginFlag from './OriginFlag.svelte';

	let { value = $bindable('') }: { value?: string } = $props();

	// Flags in the input adornment are debounced so they don't flicker "no match"
	// mid-word while typing. Chip active-state is derived straight from `value`
	// (instant) — a tap should light up immediately.
	// Seeded at once, not after the first effect: an origin that is already set
	// (the bag edit form) must not slide its flags in as the page opens.
	let resolved = $state<ResolvedOrigin[]>(untrack(() => (value ? resolveOrigins(value) : [])));
	let firstRun = true;

	$effect(() => {
		const current = value;
		if (!current) {
			resolved = [];
			firstRun = false;
			return;
		}
		if (firstRun) {
			firstRun = false;
			resolved = resolveOrigins(current);
			return;
		}
		const timer = setTimeout(() => {
			resolved = resolveOrigins(current);
		}, 300);
		return () => clearTimeout(timer);
	});

	const blend = $derived(isBlend(value));
	const activeCodes = $derived(new Set(resolveOrigins(value).map((r) => r.code)));

	// Tapping a chip adds/removes that country in the free-text value. All the
	// logic lives in the pure toggleOriginChip helper (unit-tested); here we just
	// apply it and refresh the flag adornment instantly.
	function toggle(o: ResolvedOrigin) {
		value = toggleOriginChip(value, o);
		resolved = resolveOrigins(value);
	}
</script>

<div
	class="field-wrapper flex min-h-12 w-full items-center rounded-input border bg-paper transition-all duration-200 {resolved.length
		? 'border-copper ring-2 ring-copper/25'
		: 'border-hairline focus-within:border-copper focus-within:ring-2 focus-within:ring-copper/25'}"
>
	{#if resolved.length}
		<!-- Slides open sideways: the block takes ~45px of the row, so a fade
		     (opacity only) left the typed text and caret to jump after it. -->
		<div
			class="flex h-full shrink-0 items-center gap-0.5 overflow-hidden border-r border-hairline px-3 whitespace-nowrap"
			transition:slide={{ ...motion({ duration: 180 }), axis: 'x' }}
		>
			{#each resolved as f (f.code)}<OriginFlag code={f.code} country={f.country} />{/each}
		</div>
	{/if}
	<input
		type="text"
		aria-label="Origin"
		bind:value
		placeholder="e.g. Ethiopia, or Brazil + Ethiopia"
		autocapitalize="words"
		autocorrect="off"
		spellcheck="false"
		class="min-h-12 min-w-0 flex-1 bg-transparent px-4 text-ink outline-none placeholder:text-muted"
	/>
	{#if blend}
		<span
			class="mr-2.5 rounded-full bg-copper-lt px-2 py-1 font-mono text-eyebrow font-medium tracking-[0.12em] text-copper-dk uppercase"
			in:fade={motion({ duration: 180 })}>Blend</span
		>
	{:else if resolved.length === 1}
		<span
			class="pr-4 font-mono text-[calc(var(--dt-base)*12/17)] font-medium tracking-[0.14em] text-copper"
			in:fade={motion({ duration: 180 })}>{resolved[0].code}</span
		>
	{/if}
</div>

<!-- Quick-pick popular origins. Multi-select: tap two for a blend. -->
<div class="mt-2 flex flex-wrap gap-2">
	{#each POPULAR_ORIGINS as o (o.code)}
		{@const active = activeCodes.has(o.code)}
		<button
			type="button"
			onclick={() => toggle(o)}
			aria-pressed={active}
			class="press-sm inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[calc(var(--dt-base)*12.5/17)] font-medium {active
				? 'border-copper bg-copper text-paper'
				: 'border-hairline bg-surface text-ink hover:border-copper/50'}"
		>
			<OriginFlag code={o.code} country={o.country} />
			{o.country}
		</button>
	{/each}
</div>

<p
	class="mt-2 text-[calc(var(--dt-base)*12/17)] {resolved.length ? 'text-copper-dk' : 'text-muted'}"
	aria-live="polite"
>
	{#if blend}
		Blend of <strong class="font-medium"
			>{resolved.length ? resolved.map((r) => r.country).join(', ') : 'multiple origins'}</strong
		>.
	{:else if resolved.length === 1}
		Matched <strong class="font-medium">{resolved[0].country}</strong> for the flag indicator.
	{:else if value}
		Free text — no flag if origin isn't recognized.
	{:else}
		Tap a country, or type — e.g. Ethiopia · Brazil Cerrado · Brazil + Ethiopia
	{/if}
</p>
