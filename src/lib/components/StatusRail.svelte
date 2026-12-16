<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { statusRail } from '$lib/statusRail.svelte';
	import { railSection, railShownOn, type RailSection } from '$lib/statusRail';
	import SectionIcon from './SectionIcon.svelte';
	import { FOCUS_RING_INSET } from './focus';

	// The app's sections in the iPhone Duo's status column, the way Teams uses it:
	// a glass pill of icon buttons under the clock and camera, low in the column
	// where the right thumb rests ($lib/statusRail has when and why). Fixed to the
	// viewport, OUTSIDE the page wrapper, so a screen change slides the page and
	// not the rail; it pays its own insets (the body padding never reaches a fixed
	// element): the column's full width, and the bottom inset plus 8.
	//
	// Under every sheet (z-40, like the + buttons; the sheets are z-100 and up).
	// Icon only, as in Teams — the label is the link's accessible name — and the
	// section you are in is tinted and carries aria-current. Dark theme steps up to
	// the lighter copper (copper-dk on the dark glass was the DIMMEST of the three
	// icons, 3.5:1, with a disc at 1.2:1), as Button's glass variants do.

	const ITEMS: { key: RailSection; label: string; href: ReturnType<typeof resolve> }[] = [
		{ key: 'brews', label: 'All brews', href: resolve('/brews') },
		{ key: 'bags', label: 'Bags', href: resolve('/bags') },
		{ key: 'stats', label: 'Stats', href: resolve('/stats') },
		{ key: 'settings', label: 'Settings', href: resolve('/settings') }
	];

	const shown = $derived(statusRail.on && railShownOn(page.url.pathname));
	const current = $derived(railSection(page.url.pathname));
</script>

{#if shown}
	<!-- The insets ride in an inline style, as the + buttons' and the sheets' do:
	     verify:duo rewrites env() in the JS it serves, and in a class name that
	     rewrite renames the class away from its CSS rule. -->
	<nav
		aria-label="Sections"
		data-status-rail
		class="fixed right-0 z-40 flex justify-center"
		style="width: env(safe-area-inset-right, 0px); bottom: calc(env(safe-area-inset-bottom, 0px) + 8px)"
	>
		<div class="glass glass-md flex flex-col gap-1 rounded-full p-1.5">
			{#each ITEMS as item (item.key)}
				{@const here = current === item.key}
				<a
					href={item.href}
					aria-label={item.label}
					aria-current={here ? 'page' : undefined}
					class="grid h-11 w-11 place-items-center rounded-full transition-colors duration-100 active:duration-0 {here
						? 'bg-copper-lt text-copper-dk dark:bg-copper/20 dark:text-copper'
						: 'text-ink-70 hover:bg-paper/60 active:bg-paper dark:active:bg-card'} {FOCUS_RING_INSET}"
				>
					<SectionIcon name={item.key} size={22} />
				</a>
			{/each}
		</div>
	</nav>
{/if}
