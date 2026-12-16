<script lang="ts">
	// The glyphs for the app's sections, shared by Home's list rows and the
	// iPhone Duo's status-column rail (StatusRail) so the two never drift apart.
	// 1.5 stroke on an 18-unit box, matching the icons in BagPicker/PhotoInput, so
	// the app has one icon voice; `size` scales the box (the stroke scales too).
	let { name, size = 18 }: { name: 'brews' | 'bags' | 'stats' | 'settings'; size?: number } =
		$props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 18 18"
	fill="none"
	stroke="currentColor"
	stroke-width="1.5"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#if name === 'brews'}
		<path d="M3.5 5.5h9v5a4.5 4.5 0 0 1-9 0v-5z" />
		<path d="M12.5 6.5h1.2a1.8 1.8 0 0 1 0 3.6h-1.2" />
		<path d="M5.5 2.2v1.4M8.5 2v1.6M11.5 2.4v1.2" />
	{:else if name === 'bags'}
		<path d="M3.2 5L4.7 3h8.6L14.8 5" />
		<path d="M3.2 5h11.6v9.2c0 1.2-1 2.1-2.1 2.1H5.3c-1.2 0-2.1-1-2.1-2.1V5z" />
		<rect x="6.7" y="9" width="4.6" height="3.4" rx="0.4" />
	{:else if name === 'stats'}
		<path d="M2.5 15.5h13" />
		<path d="M4.8 15.5V9.2M9 15.5V4.5M13.2 15.5v-4" />
	{:else}
		<!-- Sliders, not a gear: a short-spoked gear at 18px reads as a sun, which
		     is exactly the glyph the theme toggle uses. -->
		<path d="M2.5 5h4M9.5 5h6M2.5 13h6M11.5 13h4" />
		<circle cx="8" cy="5" r="1.9" />
		<circle cx="10" cy="13" r="1.9" />
	{/if}
</svg>
