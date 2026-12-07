<script lang="ts">
	import { isNative, recognizeLabel } from '$lib/native';
	import { fileToPhoto } from '$lib/photo/resize';
	import { listBags } from '$lib/db/repository';
	import {
		LABEL_FIELD_NAMES,
		fillFrom,
		isEmptyRead,
		readLabel,
		type LabelFields,
		type LabelRead
	} from '$lib/bags/labelRead';
	import Button from './Button.svelte';
	import Chip from './Chip.svelte';
	import Eyebrow from './Eyebrow.svelte';
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import { motion, rm } from '$lib/motion.svelte';

	// Reads a bag's label photo and fills the form from it — native only, where
	// LabelScanPlugin.swift supplies the text. On the web this renders nothing and
	// scan() does nothing: there is no recogniser to ask.
	//
	// The rules, the same as sibling Chawan's tin scan:
	//   - only EMPTY fields are filled; what was typed is never overwritten;
	//   - the card says which fields it filled, and one Undo takes them back;
	//   - the coffee's name is never guessed: the lines that could be it are
	//     offered, and a tap chooses;
	//   - the photo is kept whatever the reading gives.
	// The form owns its fields; this component reaches them through `current`
	// and `apply`. What a label MEANS is $lib/bags/labelRead.ts.
	let {
		name,
		setName,
		current,
		apply
	}: {
		name: string;
		setName: (name: string) => void;
		current: () => LabelFields;
		apply: (patch: Partial<LabelFields>) => void;
	} = $props();

	// The stored photo is a reference image (1280px). Small print — the roast
	// date, the net weight — reads better from a larger copy, which is thrown away.
	const READING_EDGE = 2048;

	type Scan =
		| { status: 'reading' }
		| { status: 'nothing' }
		| {
				status: 'read';
				read: LabelRead;
				filled: (keyof LabelFields)[];
				/** What the scan wrote into each filled field. */
				put: Partial<LabelFields>;
				/** What each filled field held before (all empty, by the rules). */
				undo: Partial<LabelFields>;
				named?: string;
				/** The scan found nothing for an empty field: the form had it all. */
				nothingNew: boolean;
				/** Undo was used: say so, not "nothing to add". */
				undone?: boolean;
				/** …and it left fields the person had corrected. */
				keptEdits?: boolean;
		  };

	let scan = $state<Scan | null>(null);
	let cardEl = $state<HTMLElement | null>(null);

	// The card arrives and leaves with a slide. In between its content changes
	// size — one line of "Reading the label…" becomes the full card, a picked
	// name takes its row of chips away — and the fields below moved by that much
	// at once. Every change between two shown states goes through here, which
	// animates the card's height from what it was to what it is (overflow is
	// hidden on the card). Reduce Motion: no animation.
	async function morph(next: Scan) {
		const el = cardEl;
		const from = el?.isConnected ? el.offsetHeight : null;
		scan = next;
		if (!el || from == null || rm()) return;
		await tick();
		if (!el.isConnected) return;
		const to = el.offsetHeight;
		if (Math.abs(to - from) < 1) return;
		el.animate([{ height: `${from}px` }, { height: `${to}px` }], {
			duration: 200,
			easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)'
		});
	}
	// Bumped by every new scan and by removing the photo, so a slow reading of a
	// photo that is no longer the bag's cannot land on the form.
	let run = 0;

	async function knownRoasters(): Promise<string[]> {
		try {
			const bags = await listBags();
			return [...new Set(bags.map((b) => b.roaster ?? '').filter((r) => r !== ''))];
		} catch {
			return [];
		}
	}

	export async function scanFile(file: File): Promise<void> {
		if (!isNative) return;
		const mine = ++run;
		scan = { status: 'reading' };
		const [image, roasters] = await Promise.all([
			fileToPhoto(file, READING_EDGE, 0.85).catch(() => null),
			knownRoasters()
		]);
		const lines = image ? await recognizeLabel(image) : [];
		if (mine !== run) return;
		if (lines === null) {
			scan = null;
			return;
		}
		const read = readLabel(lines, {
			knownRoasters: roasters,
			monthFirst: /-US$/i.test(navigator.language)
		});
		if (isEmptyRead(read)) {
			void morph({ status: 'nothing' });
			return;
		}
		const before = current();
		const patch = fillFrom(before, read);
		const filled = Object.keys(patch) as (keyof LabelFields)[];
		const undo: Partial<LabelFields> = {};
		for (const key of filled) Object.assign(undo, { [key]: before[key] });
		apply(patch);
		void morph({ status: 'read', read, filled, put: patch, undo, nothingNew: filled.length === 0 });
	}

	/** The photo was removed: the reading belonged to it. What it filled stays. */
	export function clear(): void {
		run++;
		scan = null;
	}

	// Picking a name removes the row of names, which moves Undo up to where the
	// finger is. A second tap that lands there within this long is the same
	// gesture, not a request to undo everything.
	const TAP_GUARD_MS = 300;
	let namedAt = 0;

	function useName(text: string) {
		if (scan?.status !== 'read') return;
		setName(text);
		namedAt = Date.now();
		void morph({ ...scan, named: text, undone: false });
	}

	function undoScan() {
		if (scan?.status !== 'read') return;
		if (Date.now() - namedAt < TAP_GUARD_MS) return;
		// Take back only what still holds what the scan put there: a field the
		// person corrected since ("Sey" → "Sey Coffee") is theirs now.
		const now = current();
		const back: Partial<LabelFields> = {};
		for (const key of scan.filled) {
			if (now[key] === scan.put[key]) Object.assign(back, { [key]: scan.undo[key] });
		}
		apply(back);
		// The same rule for the name: only while it is still the one picked here.
		const keptName = scan.named !== undefined && name !== scan.named;
		if (scan.named !== undefined && !keptName) setName('');
		const keptEdits = Object.keys(back).length < scan.filled.length || keptName;
		void morph({
			status: 'read',
			read: scan.read,
			filled: [],
			put: {},
			undo: {},
			nothingNew: false,
			undone: true,
			keptEdits
		});
	}

	const filledNames = $derived.by(() => {
		if (scan?.status !== 'read') return [];
		const names: string[] = scan.filled.map((k) => LABEL_FIELD_NAMES[k]);
		// A name picked from the card is filled from the label too.
		if (scan.named !== undefined && name === scan.named) names.unshift('Name');
		return names;
	});
	const canUndo = $derived(
		scan?.status === 'read' ? scan.filled.length > 0 || scan.named !== undefined : false
	);
	const offerNames = $derived(
		scan?.status === 'read' && name.trim() === '' ? scan.read.nameCandidates : []
	);
</script>

{#if scan}
	<!-- The card slides in (as "Reading the label…") and slides away when
	     dismissed or its photo is removed, so the fields below glide instead of
	     jumping under the thumb. The change from "Reading…" to the result is the
	     same element and is not animated. Reduce Motion: no slide (motion()). -->
	<div
		bind:this={cardEl}
		data-label-scan={scan.status}
		class="mt-3 overflow-hidden rounded-card border border-copper/30 bg-copper-lt px-4 py-3"
		role="status"
		aria-live="polite"
		transition:slide={motion({ duration: 200 })}
	>
		{#if scan.status === 'reading'}
			<p class="font-mono text-[calc(var(--dt-base)*12/17)] tracking-[0.04em] text-ink-70">
				Reading the label…
			</p>
		{:else if scan.status === 'nothing'}
			<Eyebrow>From the label</Eyebrow>
			<p class="mt-1 text-[calc(var(--dt-base)*15/17)] text-ink">Nothing on it could be read.</p>
			<p class="mt-1 text-[calc(var(--dt-base)*13/17)] text-ink-70">
				Try the side with the printed details, square on and in even light. The photo is kept either
				way.
			</p>
			<div class="mt-2 -ml-3">
				<Button variant="plain" size="regular" onclick={clear}>Dismiss</Button>
			</div>
		{:else}
			<Eyebrow>{filledNames.length > 0 ? 'Filled from the label' : 'From the label'}</Eyebrow>
			{#if filledNames.length > 0}
				<p class="mt-1 text-[calc(var(--dt-base)*15/17)] text-ink">
					{filledNames.join(', ')}.
				</p>
				<p class="mt-1 text-[calc(var(--dt-base)*13/17)] text-ink-70">
					Check them below. A camera can misread small print.
				</p>
			{:else if scan.undone}
				<p class="mt-1 text-[calc(var(--dt-base)*15/17)] text-ink">
					{scan.keptEdits ? 'Undone. What you changed by hand is kept.' : 'Undone.'}
				</p>
			{:else if offerNames.length === 0 && scan.nothingNew}
				<p class="mt-1 text-[calc(var(--dt-base)*15/17)] text-ink">
					Nothing to add. The form already has what the label says.
				</p>
			{/if}
			{#if offerNames.length > 0}
				<p class="mt-2 text-[calc(var(--dt-base)*13/17)] text-ink-70">
					Which line is the coffee's name?
				</p>
				<div class="mt-2 flex flex-wrap gap-2">
					{#each offerNames as text (text)}
						<!-- A long line is cut short in the chip, not in the name it sets. The
						     cut is on the inner span: clipping the chip itself would clip its
						     44pt hit box too. -->
						<Chip class="max-w-full" onclick={() => useName(text)}
							><span class="block truncate">{text}</span></Chip
						>
					{/each}
				</div>
			{/if}
			<div class="mt-2 -ml-3 flex gap-1">
				{#if canUndo}
					<Button variant="plain" size="regular" onclick={undoScan}>Undo</Button>
				{/if}
				<Button variant="plain" size="regular" onclick={clear}>Dismiss</Button>
			</div>
		{/if}
	</div>
{/if}
