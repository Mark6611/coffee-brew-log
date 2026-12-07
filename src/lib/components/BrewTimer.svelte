<script lang="ts">
	import { untrack } from 'svelte';
	import { allowSleep, keepAwake, reacquireWakeLock } from '$lib/native';
	import { elapsedMs, readout, wholeSeconds, TIMER_MAX_MS, type TimerUnit } from '$lib/brews/timer';
	import Button from './Button.svelte';

	// The brew form's stopwatch: Start where the time is entered, Stop when the
	// cup is done, and the time lands in the form's own field(s). Works the same on
	// the web and in the app, in every pose.
	//
	// The form owns the timer's one piece of state, `startedAt` (bindable), so it
	// can carry a running timer through the new-bag round trip in its draft and
	// settle it on Save. Everything shown is derived from that and the clock —
	// see $lib/brews/timer for why.
	//
	// While it runs, the field fills each whole second (`onfill`), the way the
	// scale assist fills it live; the form makes those fields read-only meanwhile.
	// Stop writes the final whole second. A start-stop under a second writes
	// nothing: that was a slip, not a brew.
	//
	// Start and Stop sit in the same place, so the thumb that started the timer
	// stops it without looking. Both carry `data-haptic` (one light tick, from the
	// root layout's delegated listener).
	let {
		startedAt = $bindable(null),
		unit,
		label,
		onfill
	}: {
		startedAt: number | null;
		unit: TimerUnit;
		/** What the timer is called while idle: "Shot timer", "Brew timer". */
		label: string;
		onfill: (seconds: number) => void;
	} = $props();

	let now = $state(Date.now());
	const running = $derived(startedAt != null);
	const ms = $derived(startedAt == null ? 0 : elapsedMs(startedAt, now));
	const seconds = $derived(wholeSeconds(ms));

	$effect(() => {
		if (startedAt == null) return;
		now = Date.now();
		const started = startedAt;
		// The screen stays on while a brew could still be going — not for ever:
		// an hour on (the same limit the Live Activity goes stale at) a timer was
		// forgotten, and a phone left on the counter must be allowed to sleep.
		const awake = () => elapsedMs(started, Date.now()) < TIMER_MAX_MS;
		if (awake()) void keepAwake();
		const sleepAt = setTimeout(
			() => void allowSleep(),
			Math.max(0, TIMER_MAX_MS - elapsedMs(started, Date.now()))
		);
		const tick = setInterval(() => (now = Date.now()), 100);
		// Timers stop in the background; the reading is right again on return, and
		// the OS dropped the wake lock when the page was hidden.
		const onVisible = () => {
			if (document.visibilityState !== 'visible') return;
			now = Date.now();
			if (awake()) void reacquireWakeLock();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(sleepAt);
			clearInterval(tick);
			document.removeEventListener('visibilitychange', onVisible);
			void allowSleep();
		};
	});

	// Fill the field each time the whole second changes.
	$effect(() => {
		const s = seconds;
		if (startedAt == null || s < 1) return;
		untrack(() => onfill(s));
	});

	function start() {
		now = Date.now();
		startedAt = now;
	}

	function stop() {
		if (startedAt == null) return;
		const s = wholeSeconds(elapsedMs(startedAt, Date.now()));
		startedAt = null;
		if (s >= 1) onfill(s);
	}
</script>

<div
	data-brew-timer={running ? 'running' : 'idle'}
	class="flex min-h-14 items-center justify-between gap-3 rounded-input border px-4 py-2 transition {running
		? 'border-copper bg-surface ring-2 ring-copper/25'
		: 'border-hairline bg-paper'}"
>
	{#if running}
		<div class="flex min-w-0 items-baseline gap-2 font-mono">
			<span
				role="timer"
				aria-label="{seconds} seconds"
				class="text-2xl font-medium tracking-[-0.02em] text-ink tabular-nums"
				>{readout(ms, unit)}</span
			>
			{#if unit === 'seconds'}
				<span class="text-[calc(var(--dt-base)*13/17)] text-muted" aria-hidden="true">sec</span>
			{/if}
		</div>
	{:else}
		<div class="flex min-w-0 items-center gap-2 text-muted">
			<svg
				width="18"
				height="18"
				viewBox="0 0 20 20"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
				class="shrink-0"
			>
				<circle cx="10" cy="11" r="6.5" />
				<path d="M10 11V7.5M8 2.5h4M15.2 5.3l1.1-1.1" />
			</svg>
			<span class="truncate font-mono text-eyebrow font-medium tracking-[0.14em] uppercase"
				>{label}</span
			>
		</div>
	{/if}
	<!-- One button that changes, not two that swap: a keyboard user's focus
	     stays on it, so a second Space stops the timer instead of scrolling. -->
	<Button
		size="regular"
		variant={running ? 'prominent' : 'bordered'}
		label={running ? 'Stop timer' : `Start ${label.toLowerCase()}`}
		data-haptic
		onclick={running ? stop : start}>{running ? 'Stop' : 'Start'}</Button
	>
</div>
