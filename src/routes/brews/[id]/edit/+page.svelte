<script lang="ts">
	import { FOCUS_RING } from '$lib/components/focus';
	import { onMount, tick } from 'svelte';
	import { rm } from '$lib/motion.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { getBrewById, updateBrew, listBrews, listBags } from '$lib/db/repository';
	import { confirmSheet } from '$lib/confirm.svelte';
	import { BrewSchema, type Bag, type BagSnapshot, type Extraction } from '$lib/db/types';
	import MethodPicker from '$lib/components/MethodPicker.svelte';
	import BagPicker from '$lib/components/BagPicker.svelte';
	import Button from '$lib/components/Button.svelte';
	import Chip from '$lib/components/Chip.svelte';
	import Eyebrow from '$lib/components/Eyebrow.svelte';
	import BalanceScale from '$lib/components/BalanceScale.svelte';
	import ExtractionScale from '$lib/components/ExtractionScale.svelte';
	import StarRow from '$lib/components/StarRow.svelte';
	import PhotoInput from '$lib/components/PhotoInput.svelte';
	import PublishToBlogSection from '$lib/components/PublishToBlogSection.svelte';
	import { BLOG_ENABLED } from '$lib/blog/config';

	type Method = 'espresso' | 'pour-over';
	type Balance = '' | 'light' | 'balanced' | 'heavy';

	type Snapshot = {
		method: Method;
		bagId: string | undefined;
		doseGrams: number | null;
		yieldGrams: number | null;
		waterGrams: number | null;
		waterTempC: number | null;
		brewTimeSeconds: number | null;
		brewMinutes: number | null;
		brewSecondsPart: number | null;
		grindSetting: string;
		notes: string;
		photo: string | null | undefined;
		rating: number | null;
		balance: Balance;
		extraction: Extraction | '';
		brewedAtLocal: string;
		// Blog publishing — user-editable; publishedAt + bagSnapshot are derived
		// at the repository boundary and intentionally not in the snapshot.
		published: boolean;
		blogTitle: string;
		blogBody: string;
	};

	const DRAFT_KEY_PREFIX = 'brew-edit-draft-';
	const brewId = $derived(page.params.id as string);

	let method = $state<Method>('espresso');
	let bagId = $state<string | undefined>(undefined);
	let allBags = $state<Bag[]>([]);
	let doseGrams = $state<number | null>(null);
	let yieldGrams = $state<number | null>(null);
	let waterGrams = $state<number | null>(null);
	let waterTempC = $state<number | null>(null);
	// Espresso taste verdict (sour / balanced / bitter). Editable here: the
	// compass and the grind sweet spot read it, so a mis-tap must be fixable
	// without deleting and re-logging the shot.
	let extraction = $state<Extraction | ''>('');
	// What the brew was logged against, for a brew whose bag has since been
	// deleted (deleteBag unlinks its brews): it stays editable without a bag.
	let coffeeNameStash: string | undefined = undefined;
	let roasterStash: string | undefined = undefined;
	let brewTimeSeconds = $state<number | null>(null);
	let brewMinutes = $state<number | null>(null);
	let brewSecondsPart = $state<number | null>(null);
	let grindSetting = $state('');
	let notes = $state('');
	let photo = $state<string | null | undefined>(undefined);
	let rating = $state<number | null>(null);
	let balance = $state<Balance>('');
	let brewedAtLocal = $state('');
	let isFavorite = $state<boolean | undefined>(undefined);
	// Blog publishing state. publishedAt + bagSnapshot are loaded from the
	// stored brew but only the repository mutates them — never the form.
	let published = $state(false);
	let blogTitle = $state('');
	let blogBody = $state('');
	let publishedAt = $state<string | undefined>(undefined);
	let bagSnapshot = $state<BagSnapshot | undefined>(undefined);
	let originalSnapshot = $state<Snapshot | null>(null);
	let brewNumber = $state<number | null>(null);
	let error = $state<string | null>(null);
	let submitting = $state(false);
	let loading = $state(true);
	let notFound = $state(false);

	const selectedBag = $derived(allBags.find((b) => b.id === bagId) ?? null);

	function snap(): Snapshot {
		return {
			method,
			bagId,
			doseGrams,
			yieldGrams,
			waterGrams,
			waterTempC,
			brewTimeSeconds,
			brewMinutes,
			brewSecondsPart,
			grindSetting,
			notes,
			photo,
			rating,
			balance,
			extraction,
			brewedAtLocal,
			published,
			blogTitle,
			blogBody
		};
	}

	function isoToLocal(iso: string): string {
		const date = new Date(iso);
		const tz = date.getTimezoneOffset() * 60_000;
		return new Date(date.getTime() - tz).toISOString().slice(0, 16);
	}

	const FIELD_LABELS: Record<string, string> = {
		method: 'method',
		bagId: 'bag',
		doseGrams: 'dose',
		yieldGrams: 'yield',
		waterGrams: 'water',
		waterTempC: 'water temp',
		brewTimeSeconds: 'brew time',
		brewMinutes: 'brew time',
		brewSecondsPart: 'brew time',
		grindSetting: 'grind',
		notes: 'notes',
		photo: 'photo',
		rating: 'rating',
		balance: 'balance',
		extraction: 'taste',
		brewedAtLocal: 'brewed at',
		// All three publish fields collapse to a single "blog" dirty label.
		published: 'blog',
		blogTitle: 'blog',
		blogBody: 'blog'
	};

	const dirtyKeys = $derived.by<string[]>(() => {
		const orig = originalSnapshot;
		if (!orig) return [];
		const current = snap() as unknown as Record<string, unknown>;
		const original = orig as unknown as Record<string, unknown>;
		return Object.keys(current).filter((k) => current[k] !== original[k]);
	});

	// Distinct labels, in first-seen order — two keys can share one label. Deduped
	// with indexOf rather than a Set: this is a throwaway inside a $derived, so
	// there's no reactive state to model, and the field list is a dozen entries.
	const dirtyFields = $derived.by<string[]>(() =>
		dirtyKeys
			.map((key) => FIELD_LABELS[key] ?? key)
			.filter((label, i, all) => all.indexOf(label) === i)
	);

	const dirty = $derived(dirtyFields.length > 0);

	function isDirty(...keys: string[]): boolean {
		return keys.some((k) => dirtyKeys.includes(k));
	}

	onMount(async () => {
		const found = await getBrewById(brewId);
		if (!found) {
			notFound = true;
			loading = false;
			return;
		}

		method = found.method;
		bagId = found.bagId;
		doseGrams = found.doseGrams;
		if (found.method === 'espresso') {
			yieldGrams = found.yieldGrams;
			brewTimeSeconds = found.brewTimeSeconds;
			waterTempC = found.waterTempC ?? null;
			extraction = found.extraction ?? '';
		} else {
			waterGrams = found.waterGrams;
			waterTempC = found.waterTempC ?? null;
			brewMinutes = Math.floor(found.brewTimeSeconds / 60);
			brewSecondsPart = found.brewTimeSeconds % 60;
		}
		grindSetting = found.grindSetting;
		notes = found.notes ?? '';
		photo = found.photo ?? undefined;
		rating = found.rating ?? null;
		balance = (found.balance ?? '') as Balance;
		// Only a brew that has no bag now (its bag was deleted): clearing the
		// chip on a brew that has one must still ask for a bag, not unlink it.
		coffeeNameStash = found.bagId ? undefined : found.coffeeName;
		roasterStash = found.bagId ? undefined : found.roaster;
		brewedAtLocal = isoToLocal(found.brewedAt);
		isFavorite = found.isFavorite;
		published = found.published ?? false;
		blogTitle = found.blogTitle ?? '';
		blogBody = found.blogBody ?? '';
		publishedAt = found.publishedAt;
		bagSnapshot = found.bagSnapshot;

		originalSnapshot = snap();

		// Restore draft if present (e.g., returning from /bags/new)
		const raw = sessionStorage.getItem(DRAFT_KEY_PREFIX + brewId);
		if (raw) {
			try {
				const d = JSON.parse(raw) as Partial<Snapshot>;
				if (d.method !== undefined) method = d.method;
				if (d.bagId !== undefined) bagId = d.bagId;
				if (d.doseGrams !== undefined) doseGrams = d.doseGrams;
				if (d.yieldGrams !== undefined) yieldGrams = d.yieldGrams;
				if (d.waterGrams !== undefined) waterGrams = d.waterGrams;
				if (d.waterTempC !== undefined) waterTempC = d.waterTempC;
				if (d.brewTimeSeconds !== undefined) brewTimeSeconds = d.brewTimeSeconds;
				if (d.brewMinutes !== undefined) brewMinutes = d.brewMinutes;
				if (d.brewSecondsPart !== undefined) brewSecondsPart = d.brewSecondsPart;
				if (d.grindSetting !== undefined) grindSetting = d.grindSetting;
				if (d.notes !== undefined) notes = d.notes;
				if (d.photo !== undefined) photo = d.photo;
				if (d.rating !== undefined) rating = d.rating;
				if (d.balance !== undefined) balance = d.balance;
				if (d.extraction !== undefined) extraction = d.extraction;
				if (d.brewedAtLocal !== undefined) brewedAtLocal = d.brewedAtLocal;
				if (d.published !== undefined) published = d.published;
				if (d.blogTitle !== undefined) blogTitle = d.blogTitle;
				if (d.blogBody !== undefined) blogBody = d.blogBody;
			} catch {
				// A corrupt draft is not worth surfacing — the form keeps the values
				// loaded from the brew itself, and the draft is dropped just below.
			}
			sessionStorage.removeItem(DRAFT_KEY_PREFIX + brewId);
		}

		// URL ?bagId= overrides (after returning from /bags/new)
		const urlBagId = page.url.searchParams.get('bagId');
		if (urlBagId) bagId = urlBagId;

		allBags = await listBags();
		const all = await listBrews();
		const asc = [...all].sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
		brewNumber = asc.findIndex((b) => b.id === brewId) + 1;

		loading = false;

		// "Rate this brew" / "What did it taste like?" on the brew page land at
		// that field, not at the top of a long form.
		const focus = page.url.searchParams.get('focus');
		if (focus === 'rating' || focus === 'notes') {
			await tick();
			document
				.getElementById(`edit-${focus}`)
				?.scrollIntoView({ block: 'center', behavior: rm() ? 'auto' : 'smooth' });
		}
	});

	function applyRatio(target: number) {
		if (doseGrams && doseGrams > 0) waterGrams = Math.round(doseGrams * target);
	}

	function applyTimeSeconds(total: number) {
		brewMinutes = Math.floor(total / 60);
		brewSecondsPart = total % 60;
	}

	const actualRatio = $derived.by(() => {
		if (!doseGrams || doseGrams <= 0) return null;
		if (method === 'pour-over' && waterGrams) return waterGrams / doseGrams;
		if (method === 'espresso' && yieldGrams) return yieldGrams / doseGrams;
		return null;
	});

	async function reset() {
		const orig = originalSnapshot;
		if (!orig) return;
		const n = dirtyFields.length;
		const ok = await confirmSheet({
			title: 'Discard changes?',
			body: `Reverts ${n} edited field${n === 1 ? '' : 's'} back to the saved brew.`,
			verb: 'Discard Changes'
		});
		if (!ok) return;
		method = orig.method;
		bagId = orig.bagId;
		doseGrams = orig.doseGrams;
		yieldGrams = orig.yieldGrams;
		waterGrams = orig.waterGrams;
		waterTempC = orig.waterTempC;
		brewTimeSeconds = orig.brewTimeSeconds;
		brewMinutes = orig.brewMinutes;
		brewSecondsPart = orig.brewSecondsPart;
		grindSetting = orig.grindSetting;
		notes = orig.notes;
		photo = orig.photo;
		rating = orig.rating;
		balance = orig.balance;
		extraction = orig.extraction;
		brewedAtLocal = orig.brewedAtLocal;
		published = orig.published;
		blogTitle = orig.blogTitle;
		blogBody = orig.blogBody;
	}

	function saveDraft() {
		sessionStorage.setItem(DRAFT_KEY_PREFIX + brewId, JSON.stringify(snap()));
	}

	function handleCreateNewBag(name: string) {
		saveDraft();
		const returnTo = encodeURIComponent(`/brews/${brewId}/edit`);
		const nameParam = name ? `&name=${encodeURIComponent(name)}` : '';
		goto(resolve(`/bags/new?returnTo=${returnTo}${nameParam}`));
	}

	async function handleCancel(e: MouseEvent) {
		// Modified clicks (cmd/ctrl/shift/middle) keep native open-in-new-tab —
		// a background tab doesn't lose this tab's edits.
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
		// preventDefault FIRST, unconditionally. The sheet is awaited — with the
		// old pattern (prevent only on "no") the anchor would navigate the moment
		// this handler yields, losing the edits with no prompt at all.
		e.preventDefault();
		if (dirty) {
			const n = dirtyFields.length;
			const ok = await confirmSheet({
				title: 'Discard changes?',
				body: `Leaves this page and loses ${n} unsaved change${n === 1 ? '' : 's'}.`,
				verb: 'Discard Changes'
			});
			if (!ok) return;
		}
		await goto(resolve('/brews/[id]', { id: brewId }));
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (!dirty) return;
		error = null;
		submitting = true;

		try {
			// A brew whose bag was deleted keeps what it was logged against; one
			// that never had a coffee needs a bag.
			if (!selectedBag && !(coffeeNameStash && bagId === originalSnapshot?.bagId))
				throw new Error('Pick or create a bag for this brew.');

			const totalBrewSeconds =
				method === 'espresso'
					? (brewTimeSeconds ?? NaN)
					: (brewMinutes ?? 0) * 60 + (brewSecondsPart ?? 0);

			// Switching an espresso brew to pour-over leaves MIN/SEC null; guard the empty
			// time here so it doesn't surface as a raw ZodError dump.
			if (method === 'pour-over' && (!Number.isFinite(totalBrewSeconds) || totalBrewSeconds <= 0)) {
				throw new Error('Enter the brew time (minutes and/or seconds).');
			}

			const trimmedTitle = blogTitle.trim();
			const trimmedBody = blogBody.trim();
			// Repository.applyPublishTransition does the publishedAt / bagSnapshot
			// derivation; we just forward what the form holds and the persisted
			// values for fields the form can't edit.
			const base = {
				id: brewId,
				brewedAt: new Date(brewedAtLocal).toISOString(),
				bagId: selectedBag?.id,
				coffeeName: selectedBag ? selectedBag.name : coffeeNameStash,
				roaster: selectedBag ? selectedBag.roaster : roasterStash,
				doseGrams: doseGrams ?? NaN,
				brewTimeSeconds: totalBrewSeconds,
				grindSetting: grindSetting.trim(),
				notes: notes.trim() || undefined,
				photo,
				rating: rating ?? undefined,
				balance: balance || undefined,
				isFavorite,
				published,
				publishedAt,
				blogTitle: trimmedTitle || undefined,
				blogBody: trimmedBody || undefined,
				bagSnapshot
			};

			const candidate =
				method === 'espresso'
					? {
							...base,
							method: 'espresso' as const,
							yieldGrams: yieldGrams ?? NaN,
							extraction: extraction || undefined,
							waterTempC: waterTempC ?? undefined
						}
					: {
							...base,
							method: 'pour-over' as const,
							waterGrams: waterGrams ?? NaN,
							waterTempC: waterTempC ?? undefined
						};

			const brew = BrewSchema.parse(candidate);
			await updateBrew(brew);
			await goto(resolve('/brews/[id]', { id: brewId }));
		} catch (err) {
			// A ZodError's .message is a JSON dump of all issues — show the first issue's
			// human message instead. (ZodError is an Error, so check .issues first.)
			if (err && typeof err === 'object' && 'issues' in err) {
				const issues = (err as { issues?: Array<{ message?: string }> }).issues;
				error =
					Array.isArray(issues) && issues[0]?.message
						? issues[0].message
						: 'Please check the form and try again.';
			} else {
				error = err instanceof Error ? err.message : String(err);
			}
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Edit brew</title>
</svelte:head>

<!-- Mode chrome: 3px copper bar fixed at top -->
<div
	class="fixed inset-x-0 z-[100] h-[3px] bg-copper"
	style="top: env(safe-area-inset-top, 0px)"
	aria-hidden="true"
></div>

{#if loading}
	<p class="py-8 text-center text-sm text-muted">Loading…</p>
{:else if notFound}
	<div class="mx-auto max-w-2xl px-5 pt-12 text-center">
		<p class="text-muted">Brew not found.</p>
		<a href={resolve('/brews')} class="mt-3 inline-block text-copper underline">Back to brews</a>
	</div>
{:else}
	<form onsubmit={handleSubmit} class="mx-auto max-w-2xl pb-20">
		<!-- Header row -->
		<div class="flex items-center justify-between gap-2 px-5 pt-2 pb-2">
			<a
				href={resolve('/brews/[id]', { id: brewId })}
				onclick={handleCancel}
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
				Cancel
			</a>

			<div class="text-center">
				<div class="font-mono text-eyebrow font-semibold tracking-[0.18em] text-copper uppercase">
					EDITING
				</div>
				{#if brewNumber != null}
					<div
						class="mt-0.5 font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
					>
						BREW · #{brewNumber}
					</div>
				{/if}
			</div>

			<Button size="regular" variant="prominent" type="submit" disabled={!dirty || submitting}
				>{submitting ? 'Saving…' : 'Save changes'}</Button
			>
		</div>

		<!-- Changes bar. Always there, one line high: inserted on the first edit,
		     it pushed every field ~43px down, so the star or segment just tapped
		     moved out from under the finger. Clean, it says so quietly. -->
		<div
			class="mx-5 mb-2 flex h-9 items-center justify-between gap-3 rounded-control px-3 transition-colors {dirty
				? 'bg-copper-lt text-copper-dk'
				: 'bg-surface text-muted'}"
			aria-live="polite"
		>
			<div class="flex min-w-0 items-center gap-2 text-[calc(var(--dt-base)*12.5/17)]">
				{#if dirty}
					<span class="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-copper" aria-hidden="true"
					></span>
					<span class="truncate"
						><strong>{dirtyFields.length}</strong> unsaved change{dirtyFields.length === 1
							? ''
							: 's'} ·
						<span class="text-copper">{dirtyFields.join(', ')}</span></span
					>
				{:else}
					<span class="truncate">No changes yet</span>
				{/if}
			</div>
			<button
				type="button"
				onclick={reset}
				disabled={!dirty}
				class="hit-44 shrink-0 font-mono text-eyebrow font-medium tracking-[0.1em] text-copper uppercase transition-colors hover:text-copper-dk {FOCUS_RING} {dirty
					? ''
					: 'invisible'}">Reset</button
			>
		</div>

		<div class="space-y-5 px-5 pt-2">
			<!-- Method -->
			<div class="relative">
				{#if isDirty('method')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('method')}>METHOD</Eyebrow>
				<MethodPicker bind:value={method} />
			</div>

			<!-- Coffee (bag) -->
			<div class="relative">
				{#if isDirty('bagId')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('bagId')}>COFFEE</Eyebrow>
				<BagPicker bind:bagId oncreatenew={handleCreateNewBag} />
			</div>

			<!-- Dose + Yield/Water -->
			<div class="relative grid grid-cols-2 gap-3">
				{#if isDirty('doseGrams', 'yieldGrams', 'waterGrams')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<div>
					<Eyebrow class="mb-2" dirty={isDirty('doseGrams')}>DOSE</Eyebrow>
					<div
						class="field-wrapper flex min-h-14 items-center gap-2 rounded-input border border-hairline bg-surface px-4 py-2 transition focus-within:border-copper focus-within:ring-2 focus-within:ring-copper/25"
					>
						<input
							aria-label="Dose in grams"
							type="number"
							bind:value={doseGrams}
							step="0.1"
							min="0.1"
							required
							inputmode="decimal"
							placeholder="0.0"
							class="min-w-0 flex-1 font-mono text-2xl font-medium tracking-[-0.02em] text-ink placeholder:text-muted"
						/>
						<span class="font-mono text-[calc(var(--dt-base)*13/17)] text-muted">g</span>
					</div>
				</div>
				<div>
					<Eyebrow class="mb-2" dirty={isDirty('yieldGrams', 'waterGrams')}
						>{method === 'espresso' ? 'YIELD' : 'WATER'}</Eyebrow
					>
					<div
						class="field-wrapper flex min-h-14 items-center gap-2 rounded-input border border-hairline bg-surface px-4 py-2 transition focus-within:border-copper focus-within:ring-2 focus-within:ring-copper/25"
					>
						{#if method === 'espresso'}
							<input
								aria-label="Yield in grams"
								type="number"
								bind:value={yieldGrams}
								step="0.1"
								min="0.1"
								required
								inputmode="decimal"
								placeholder="0.0"
								class="min-w-0 flex-1 font-mono text-2xl font-medium tracking-[-0.02em] text-ink placeholder:text-muted"
							/>
						{:else}
							<input
								aria-label="Water in grams"
								type="number"
								bind:value={waterGrams}
								step="1"
								min="1"
								required
								inputmode="decimal"
								placeholder="0"
								class="min-w-0 flex-1 font-mono text-2xl font-medium tracking-[-0.02em] text-ink placeholder:text-muted"
							/>
						{/if}
						<span class="font-mono text-[calc(var(--dt-base)*13/17)] text-muted">g</span>
					</div>
				</div>
			</div>

			<!-- Ratio quick-pick (pour-over only) -->
			{#if method === 'pour-over'}
				<div>
					<Eyebrow class="mb-2">RATIO · QUICK</Eyebrow>
					<div class="flex flex-wrap items-center gap-2">
						{#each [15, 16, 17, 18] as r (r)}
							<Chip onclick={() => applyRatio(r)}>1:{r}</Chip>
						{/each}
						{#if actualRatio !== null}
							<span
								class="inline-flex h-9 items-center rounded-full bg-copper-lt px-3 font-mono text-[calc(var(--dt-base)*12/17)] tracking-[-0.01em] text-copper"
								>= 1:{actualRatio.toFixed(1)} actual</span
							>
						{/if}
					</div>
				</div>
			{/if}

			<!-- Grind -->
			<div class="relative">
				{#if isDirty('grindSetting')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('grindSetting')}>
					GRIND · {method === 'espresso' ? 'LAGOM CASA' : 'FELLOW ODE 2'}
				</Eyebrow>
				<input
					aria-label="Grind setting"
					type="text"
					bind:value={grindSetting}
					autocorrect="off"
					autocapitalize="none"
					spellcheck="false"
					required
					placeholder={method === 'espresso' ? 'e.g. 0.5.5' : 'e.g. 4.2'}
					class="min-h-12 w-full rounded-input border border-hairline bg-paper px-4 py-2 font-mono text-ink transition outline-none placeholder:text-muted focus:border-copper focus:ring-2 focus:ring-copper/25"
				/>
			</div>

			<!-- Temperature: the water for a pour-over, the machine's for a shot -->
			<div class="relative">
				{#if isDirty('waterTempC')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('waterTempC')}
					>{method === 'espresso' ? 'TEMP (OPTIONAL)' : 'WATER TEMP (OPTIONAL)'}</Eyebrow
				>
				<div
					class="field-wrapper flex min-h-12 items-center gap-2 rounded-input border border-hairline bg-paper px-4 py-2 transition focus-within:border-copper focus-within:ring-2 focus-within:ring-copper/25"
				>
					<input
						aria-label={method === 'espresso'
							? 'Brew temperature in °C'
							: 'Water temperature in °C'}
						type="number"
						bind:value={waterTempC}
						step={method === 'espresso' ? 0.5 : 1}
						min="1"
						max="100"
						inputmode={method === 'espresso' ? 'decimal' : 'numeric'}
						placeholder="0"
						class="min-w-0 flex-1 font-mono text-[max(16px,calc(var(--dt-base)*16/17))] tracking-[-0.01em] text-ink placeholder:text-muted"
					/>
					<span class="font-mono text-[calc(var(--dt-base)*12/17)] text-muted">°C</span>
				</div>
			</div>

			<!-- Brew time -->
			<div class="relative">
				{#if isDirty('brewTimeSeconds', 'brewMinutes', 'brewSecondsPart')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('brewTimeSeconds', 'brewMinutes', 'brewSecondsPart')}
					>{method === 'espresso' ? 'SHOT TIME' : 'BREW TIME'}</Eyebrow
				>
				{#if method === 'espresso'}
					<div
						class="field-wrapper flex min-h-14 items-center gap-2 rounded-input border border-hairline bg-surface px-4 py-2 transition focus-within:border-copper focus-within:ring-2 focus-within:ring-copper/25"
					>
						<input
							aria-label="Shot time in seconds"
							type="number"
							bind:value={brewTimeSeconds}
							step="1"
							min="1"
							required
							inputmode="numeric"
							placeholder="0"
							class="min-w-0 flex-1 font-mono text-2xl font-medium tracking-[-0.02em] text-ink placeholder:text-muted"
						/>
						<span class="font-mono text-[calc(var(--dt-base)*13/17)] text-muted">sec</span>
					</div>
				{:else}
					<div class="grid grid-cols-2 gap-3">
						<div>
							<div
								class="mb-2 font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
							>
								MIN
							</div>
							<input
								aria-label="Brew time, minutes"
								type="number"
								bind:value={brewMinutes}
								step="1"
								min="0"
								inputmode="numeric"
								placeholder="0"
								class="min-h-14 w-full rounded-input border border-hairline bg-surface px-4 py-2 font-mono text-2xl font-medium tracking-[-0.02em] text-ink transition outline-none placeholder:text-muted focus:border-copper focus:ring-2 focus:ring-copper/25"
							/>
						</div>
						<div>
							<div
								class="mb-2 font-mono text-eyebrow font-medium tracking-[0.14em] text-muted uppercase"
							>
								SEC
							</div>
							<input
								aria-label="Brew time, seconds"
								type="number"
								bind:value={brewSecondsPart}
								step="1"
								min="0"
								max="59"
								inputmode="numeric"
								placeholder="0"
								class="min-h-14 w-full rounded-input border border-hairline bg-surface px-4 py-2 font-mono text-2xl font-medium tracking-[-0.02em] text-ink transition outline-none placeholder:text-muted focus:border-copper focus:ring-2 focus:ring-copper/25"
							/>
						</div>
					</div>
					<div class="mt-2 flex flex-wrap gap-2">
						{#each [150, 165, 180, 195, 210, 240] as s (s)}
							<Chip onclick={() => applyTimeSeconds(s)}>
								{Math.floor(s / 60)}:{(s % 60).toString().padStart(2, '0')}
							</Chip>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Taste (espresso): the dial-in verdict the compass reads -->
			{#if method === 'espresso'}
				<div class="relative">
					{#if isDirty('extraction')}
						<div
							class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
							aria-hidden="true"
						></div>
					{/if}
					<Eyebrow class="mb-2" dirty={isDirty('extraction')}>TASTE</Eyebrow>
					<ExtractionScale
						value={extraction || undefined}
						oninput={(v) => (extraction = extraction === v ? '' : v)}
					/>
				</div>
			{/if}

			<!-- Balance -->
			<div class="relative">
				{#if isDirty('balance')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('balance')}>BALANCE (OPTIONAL)</Eyebrow>
				<BalanceScale value={balance || undefined} oninput={(v) => (balance = v)} />
				{#if balance}
					<button
						type="button"
						onclick={() => (balance = '')}
						class="hit-44-sq {FOCUS_RING} mt-1 text-[calc(var(--dt-base)*11/17)] text-muted transition-colors hover:text-ink"
						>Clear</button
					>
				{/if}
			</div>

			<!-- Rating -->
			<div class="relative scroll-mt-24" id="edit-rating">
				{#if isDirty('rating')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('rating')}>RATING (OPTIONAL)</Eyebrow>
				<div class="flex items-center gap-4">
					<StarRow value={rating ?? 0} size={28} oninput={(v) => (rating = v)} />
					<span class="font-mono text-[calc(var(--dt-base)*15/17)] font-medium text-ink">
						{rating != null ? `${rating.toFixed(1)} / 5` : '—'}
					</span>
					{#if rating != null}
						<button
							type="button"
							onclick={() => (rating = null)}
							class="hit-44-sq {FOCUS_RING} ml-auto text-[calc(var(--dt-base)*11/17)] text-muted transition-colors hover:text-ink"
							>Clear</button
						>
					{/if}
				</div>
			</div>

			<!-- Brewed at -->
			<div class="relative">
				{#if isDirty('brewedAtLocal')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('brewedAtLocal')}>BREWED AT</Eyebrow>
				<input
					aria-label="Brewed at"
					type="datetime-local"
					bind:value={brewedAtLocal}
					required
					class="min-h-12 w-full rounded-input border border-hairline bg-paper px-4 py-2 text-ink transition outline-none focus:border-copper focus:ring-2 focus:ring-copper/25"
				/>
			</div>

			<!-- Notes -->
			<div class="relative scroll-mt-24" id="edit-notes">
				{#if isDirty('notes')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('notes')}>NOTES</Eyebrow>
				<textarea
					aria-label="Notes"
					bind:value={notes}
					rows="3"
					placeholder="Stone fruit, jasmine on cool-down…"
					class="w-full resize-none rounded-input border border-hairline bg-paper px-4 py-4 font-display text-[max(16px,calc(var(--dt-base)*16/17))] leading-[1.45] text-ink-70 italic transition outline-none placeholder:text-muted focus:border-copper focus:ring-2 focus:ring-copper/25"
				></textarea>
			</div>

			<!-- Photo -->
			<div class="relative">
				{#if isDirty('photo')}
					<div
						class="absolute top-1 bottom-1 -left-2 w-1 rounded-full bg-copper"
						aria-hidden="true"
					></div>
				{/if}
				<Eyebrow class="mb-2" dirty={isDirty('photo')}>PHOTO</Eyebrow>
				<PhotoInput bind:photo label="photo" />
			</div>

			<!-- Publish to blog (Variant B — tinted card). Hidden until the public
			     blog is live — see BLOG_ENABLED in $lib/blog/config. -->
			{#if BLOG_ENABLED}
				<PublishToBlogSection
					bind:published
					bind:blogTitle
					bind:blogBody
					{publishedAt}
					dirty={isDirty('published', 'blogTitle', 'blogBody')}
				/>
			{/if}

			{#if error}
				<div
					role="alert"
					class="rounded-input border border-danger/20 bg-danger/8 p-3 text-sm text-danger"
				>
					{error}
				</div>
			{/if}

			<!-- Bottom Save. The only other submit lives in the non-sticky header, a
			     13-section scroll away — every sibling form ends with a reachable
			     full-width Save, and this one didn't. -->
			<Button size="large" variant="prominent" type="submit" full disabled={!dirty || submitting}
				>{submitting ? 'Saving…' : 'Save changes'}</Button
			>
		</div>
	</form>
{/if}
