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
				undo: Partial<LabelFields>;
				named?: string;
		  };

	let scan = $state<Scan | null>(null);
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
			scan = { status: 'nothing' };
			return;
		}
		const before = current();
		const patch = fillFrom(before, read);
		const filled = Object.keys(patch) as (keyof LabelFields)[];
		const undo: Partial<LabelFields> = {};
		for (const key of filled) Object.assign(undo, { [key]: before[key] });
		apply(patch);
		scan = { status: 'read', read, filled, undo };
	}

	/** The photo was removed: the reading belonged to it. What it filled stays. */
	export function clear(): void {
		run++;
		scan = null;
	}

	function useName(text: string) {
		if (scan?.status !== 'read') return;
		setName(text);
		scan = { ...scan, named: text };
	}

	function undoScan() {
		if (scan?.status !== 'read') return;
		apply(scan.undo);
		// Only take the name back if it is still the one this card put there.
		if (scan.named !== undefined) {
			if (name === scan.named) setName('');
		}
		scan = { status: 'read', read: scan.read, filled: [], undo: {} };
	}

	const filledNames = $derived(
		scan?.status === 'read' ? scan.filled.map((k) => LABEL_FIELD_NAMES[k]) : []
	);
	const canUndo = $derived(
		scan?.status === 'read' ? scan.filled.length > 0 || scan.named !== undefined : false
	);
	const offerNames = $derived(
		scan?.status === 'read' && name.trim() === '' ? scan.read.nameCandidates : []
	);
</script>

{#if scan}
	<div
		data-label-scan={scan.status}
		class="mt-3 rounded-card border border-copper/30 bg-copper-lt px-4 py-3"
		role="status"
		aria-live="polite"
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
			{:else if offerNames.length === 0}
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
