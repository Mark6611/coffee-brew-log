<script lang="ts">
	// Every bag in use as a list to pick from — what the unfolded Duo's pane
	// shows until a coffee is chosen (and again from "‹ Coffees"). The rows and
	// their order are the bag picker's: BagRow, and bagsInUse() at the caller.
	// One column has no room for it, and there the picker's own list does the
	// job. Picking is all it does; the caller owns the form's bag.
	import type { Bag, Brew } from '$lib/db/types';
	import { bagConsumption } from '$lib/bags/compute';
	import BagRow from './BagRow.svelte';
	import { FOCUS_RING_INSET } from './focus';

	let {
		bags,
		brews,
		currentId,
		onpick
	}: {
		/** Already in the order to show them. */
		bags: Bag[];
		brews: Brew[];
		/** The bag the form holds, marked in the list. */
		currentId?: string;
		onpick: (bag: Bag) => void;
	} = $props();
</script>

<!-- The grouped-list card (ListGroup), as a real list: VoiceOver says how many
     coffees there are. overflow-hidden clips a pressed row to the corners, so
     the focus ring is the inset one. -->
<ul
	class="overflow-hidden rounded-card border border-hairline bg-surface [&>*+*]:border-t [&>*+*]:border-hairline"
>
	{#each bags as bag (bag.id)}
		{@const c = bagConsumption(bag, brews)}
		{@const current = bag.id === currentId}
		<li>
			<button
				type="button"
				onclick={() => onpick(bag)}
				aria-current={current ? 'true' : undefined}
				class="block w-full px-4 py-3 text-left transition-colors duration-100 hover:bg-paper/60 active:bg-paper active:duration-0 dark:active:bg-card {FOCUS_RING_INSET} {c.remaining !=
					null && c.remaining <= 0
					? 'opacity-50'
					: ''}"
			>
				<BagRow {bag} remaining={c.remaining} {current} />
			</button>
		</li>
	{/each}
</ul>
