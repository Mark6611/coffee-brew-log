// What a photographed bag label SAYS, as far as the form's fields go.
//
// LabelScanPlugin.swift turns pixels into lines of text, on the device; this
// file turns the lines into field values. It is deliberately conservative: a
// field is only reported when the label says it in a way that is hard to
// mistake, because a wrong value filled in silently is worse than an empty
// field. The two things a label cannot reliably tell us are which line is the
// coffee's NAME and which is the roaster (the recogniser gives no type sizes),
// so the name is never filled — the lines that could be it are offered instead.

import type { Process, RoastLevel } from '$lib/db/types';
import { resolveOrigins } from '$lib/origin/resolve';

export interface LabelRead {
	roaster?: string;
	origin?: string;
	process?: Process;
	roastLevel?: RoastLevel;
	/** YYYY-MM-DD */
	roastedAt?: string;
	weightGrams?: number;
	/** The roaster's tasting notes, as printed. */
	notes?: string;
	/** Lines that could be the coffee's name, in label order. */
	nameCandidates: string[];
}

export interface LabelOptions {
	/** "Now", for deciding what a date can be. */
	today?: Date;
	/** Read 03/04/2026 as March 4th (US) rather than 3 April. */
	monthFirst?: boolean;
	/** Roasters already on the shelf: a line naming one of them is the roaster. */
	knownRoasters?: string[];
}

const SMALL_WORDS = new Set(['of', 'de', 'la', 'el', 'da', 'do', 'del', 'and', 'the', 'y']);

/** Labels shout. "FINCA EL PARAISO" → "Finca el Paraiso"; mixed case is left alone. */
export function unshout(text: string): string {
	const s = text.trim().replace(/\s+/g, ' ');
	if (!/[A-Z]/.test(s)) return s;
	if (s !== s.toUpperCase()) return s;
	return s
		.split(' ')
		.map((word, i) => {
			if (/\d/.test(word)) return word;
			const lower = word.toLowerCase();
			if (i > 0 && SMALL_WORDS.has(lower)) return lower;
			// Grades and abbreviations: AA, SL, G1.
			if (word.replace(/[^A-Z]/g, '').length <= 2) return word;
			return lower.replace(/(^|[-'’/])(\p{L})/gu, (_, pre: string, ch: string) => {
				return pre + ch.toUpperCase();
			});
		})
		.join(' ');
}

const words = (line: string): string[] => line.split(/[\s,/·•|]+/).filter(Boolean);

// A postal address, a web address, or a "roasted in …" line: a country named
// here says where the ROASTER is, not where the coffee grew.
const ADDRESS =
	/\d{5}|\b(road|rd|street|st|soi|ave|avenue|blvd|suite|floor|district|tel|phone|fax)\b\.?|www\.|\.com\b|\.co\b|@|\b(roasted|packed|made|produced|printed)\s+(in|by)\b|\bproduct\s+of\b/i;

// ── Weight ──────────────────────────────────────────────────────────────

const GRAMS = /(?<![\d.,])(\d{2,4})\s?(?:g|gr|gm|grams?)\b(?!\s*\/)/gi;
const KILOS = /(?<![\d.,])(\d(?:[.,]\d+)?)\s?(?:kg|kilos?)\b/i;
const OUNCES = /(?<![\d.,])(\d{1,2}(?:\.\d+)?)\s?(?:oz|ounces?)\b/i;
const POUNDS = /(?<![\d.,])(\d(?:\.\d+)?)\s?(?:lbs?|pounds?)\b/i;

const plausibleBag = (g: number) => g >= 50 && g <= 2500;

function readWeight(lines: string[]): number | undefined {
	// A "net weight" line is the bag's; any other gram figure may be a recipe
	// ("18g in"), which the 50 g floor already keeps out.
	const ordered = [...lines].sort(
		(a, b) => Number(/\bnet\b/i.test(b)) - Number(/\bnet\b/i.test(a))
	);
	for (const line of ordered) {
		for (const m of line.matchAll(GRAMS)) {
			const g = Number(m[1]);
			if (plausibleBag(g)) return g;
		}
	}
	for (const line of ordered) {
		const kg = KILOS.exec(line);
		if (kg) {
			const g = Math.round(Number(kg[1].replace(',', '.')) * 1000);
			if (plausibleBag(g)) return g;
		}
	}
	for (const line of ordered) {
		const oz = OUNCES.exec(line);
		if (oz) {
			const g = Math.round(Number(oz[1]) * 28.3495);
			if (plausibleBag(g)) return g;
		}
		const lb = POUNDS.exec(line);
		if (lb) {
			const g = Math.round(Number(lb[1]) * 453.592);
			if (plausibleBag(g)) return g;
		}
	}
	return undefined;
}

// ── Process and roast level ─────────────────────────────────────────────

const PROCESS_HEADING = /\b(process(ing|ed)?|method)\b/i;
const PROCESS_VOCABULARY = new Set([
	'natural',
	'sun',
	'dried',
	'sundried',
	'dry',
	'honey',
	'red',
	'yellow',
	'black',
	'white',
	'pulped',
	'process',
	'processed',
	'processing',
	'method'
]);

function readProcess(lines: string[]): Process | undefined {
	if (lines.some((l) => /\b(anaerobic|carbonic|maceration)\b/i.test(l))) return 'anaerobic';
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const honey = /\bhoney\b|\bpulped\s+natural\b/i.test(line);
		const natural = /\bnatural\b|\bsun[\s-]?dried\b|\bdry[\s-]process/i.test(line);
		if (!honey && !natural) continue;
		// "Honey" and "natural" are also tasting words ("honey, peach", "natural
		// sweetness"). They only count beside the word "process", under a
		// "PROCESS" heading, or on a line that says nothing else.
		const headed = i > 0 && /^(process(ing)?|method)\s*:?$/i.test(lines[i - 1].trim());
		const bare = words(line.replace(/[:.\-–]/g, ' ')).every((w) =>
			PROCESS_VOCABULARY.has(w.toLowerCase())
		);
		if (PROCESS_HEADING.test(line) || headed || bare) return honey ? 'honey' : 'natural';
	}
	if (lines.some((l) => /\b(fully[\s-])?washed\b|\blavado\b|\bwet[\s-]process/i.test(l))) {
		return 'washed';
	}
	return undefined;
}

const LEVEL = '(light|medium[\\s-]?dark|medium|dark)';
const LEVEL_BEFORE = new RegExp(`\\b${LEVEL}\\s+roast\\b`, 'i');
const LEVEL_AFTER = new RegExp(
	`\\broast(?:\\s+(?:level|profile|degree))?\\s*[:\\-–]\\s*${LEVEL}\\b`,
	'i'
);

function readRoastLevel(lines: string[]): RoastLevel | undefined {
	for (const line of lines) {
		const m = LEVEL_BEFORE.exec(line) ?? LEVEL_AFTER.exec(line);
		if (!m) continue;
		const level = m[1].toLowerCase().replace(/\s+/g, '-');
		return level === 'mediumdark' ? 'medium-dark' : (level as RoastLevel);
	}
	return undefined;
}

// ── Roast date ──────────────────────────────────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const DATE_SHAPES: { re: RegExp; kind: 'ymd' | 'numeric' | 'dMonY' | 'monDY' }[] = [
	{ re: /(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/gi, kind: 'ymd' },
	{ re: /(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/gi, kind: 'numeric' },
	{
		re: new RegExp(
			`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s.\\-]*${MON}[\\s,.\\-]*(\\d{4}|\\d{2})(?!\\d)`,
			'gi'
		),
		kind: 'dMonY'
	},
	{
		re: new RegExp(`\\b${MON}\\s*(\\d{1,2})(?:st|nd|rd|th)?[\\s,]+(\\d{4})(?!\\d)`, 'gi'),
		kind: 'monDY'
	}
];

const ROAST_WORD = /roast|คั่ว|焙煎/i;
const EXPIRY_WORD = /best|\bbb\b|\bbbe\b|exp|use\s+by|before|หมดอายุ|ควรบริโภค|賞味/i;

const DAY_MS = 86_400_000;

function toIso(y: number, m: number, d: number, today: Date): string | undefined {
	if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
	const date = new Date(Date.UTC(y, m - 1, d));
	if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
	// A roast date is in the past, and not the distant past. One day of grace
	// for a bag stamped across a time zone.
	const age = today.getTime() - date.getTime();
	if (age < -DAY_MS || age > 730 * DAY_MS) return undefined;
	return date.toISOString().slice(0, 10);
}

/** A printed year: 26 → 2026, 2569 (Buddhist era, Thai labels) → 2026, 69 → 2026. */
function gregorianYears(raw: string): number[] {
	const n = Number(raw);
	if (raw.length === 4) return n > 2400 ? [n - 543] : [n];
	return [2000 + n, 2500 + n - 543];
}

function datesIn(
	line: string,
	today: Date,
	monthFirst: boolean
): { iso: string; start: number; end: number }[] {
	const found: { iso: string; start: number; end: number }[] = [];
	for (const { re, kind } of DATE_SHAPES) {
		for (const m of line.matchAll(re)) {
			const start = m.index ?? 0;
			const end = start + m[0].length;
			if (found.some((f) => start < f.end && end > f.start)) continue;
			let tries: [number, number, number][] = [];
			if (kind === 'ymd') {
				tries = gregorianYears(m[1]).map((y) => [y, Number(m[2]), Number(m[3])]);
			} else if (kind === 'numeric') {
				const a = Number(m[1]);
				const b = Number(m[2]);
				for (const y of gregorianYears(m[3])) {
					const dayFirst: [number, number, number] = [y, b, a];
					const monFirst: [number, number, number] = [y, a, b];
					if (monthFirst) tries.push(monFirst, dayFirst);
					else tries.push(dayFirst, monFirst);
				}
			} else if (kind === 'dMonY') {
				const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
				tries = gregorianYears(m[3]).map((y) => [y, mon, Number(m[1])]);
			} else {
				const mon = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
				tries = gregorianYears(m[3]).map((y) => [y, mon, Number(m[2])]);
			}
			for (const [y, mo, d] of tries) {
				const iso = toIso(y, mo, d, today);
				if (iso) {
					found.push({ iso, start, end });
					break;
				}
			}
		}
	}
	return found.sort((a, b) => a.start - b.start);
}

function readRoastDate(lines: string[], today: Date, monthFirst: boolean): string | undefined {
	const loose = new Set<string>();
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const dates = datesIn(line, today, monthFirst);
		let from = 0;
		for (const date of dates) {
			// What the label says just before this date decides what the date is.
			// A date that starts its line is labelled by the line above.
			let lead = line.slice(from, date.start);
			if (lead.trim() === '' && i > 0) lead = lines[i - 1];
			from = date.end;
			if (EXPIRY_WORD.test(lead)) continue;
			if (ROAST_WORD.test(lead)) return date.iso;
			loose.add(date.iso);
		}
	}
	// No "roasted" beside any of them: a lone unlabelled date is the stamp.
	return loose.size === 1 ? [...loose][0] : undefined;
}

// ── Origin, roaster, notes ──────────────────────────────────────────────

const ORIGIN_HEADING = /^(origin|country|region|from)\b\s*[:\-–]?\s*(.*)$/i;

function readOrigin(lines: string[]): { origin?: string; used: Set<number> } {
	const used = new Set<number>();
	for (let i = 0; i < lines.length; i++) {
		const m = ORIGIN_HEADING.exec(lines[i].trim());
		if (!m) continue;
		const value = m[2].trim() !== '' ? m[2] : (lines[i + 1] ?? '');
		if (resolveOrigins(value).length > 0) {
			used.add(i);
			if (m[2].trim() === '') used.add(i + 1);
			return { origin: unshout(value), used };
		}
	}
	const countries: string[] = [];
	let only: string | undefined;
	for (let i = 0; i < lines.length; i++) {
		if (ADDRESS.test(lines[i])) continue;
		const here = resolveOrigins(lines[i]);
		if (here.length === 0) continue;
		used.add(i);
		for (const o of here) if (!countries.includes(o.country)) countries.push(o.country);
		// The label's own wording when it is short ("Yirgacheffe, Ethiopia"); the
		// plain country when the line is a sentence.
		only ??= words(lines[i]).length <= 4 ? unshout(lines[i]) : here[0].country;
	}
	if (countries.length === 0) return { used };
	if (countries.length === 1) return { origin: only, used };
	return { origin: countries.join(' / '), used };
}

const ROASTER_WORD =
	/\b(roasters?|roastery|roasting|coffee\s+(co\.?|company|lab|works|house|bar|project|collective))\b/i;
const NOT_A_ROASTER = /\broast(ed)?\s+(date|on|by|in|level|profile)\b/i;

const normal = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

function readRoaster(lines: string[], known: string[]): { roaster?: string; at?: number } {
	const shelf = known.map((k) => ({ name: k, key: normal(k) })).filter((k) => k.key.length >= 3);
	for (let i = 0; i < lines.length; i++) {
		const key = ` ${normal(lines[i])} `;
		const hit = shelf.find((k) => key.includes(` ${k.key} `));
		if (hit) return { roaster: hit.name, at: i };
	}
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!ROASTER_WORD.test(line)) continue;
		if (NOT_A_ROASTER.test(line)) continue;
		if (ADDRESS.test(line)) continue;
		if (words(line).length > 5) continue;
		return { roaster: unshout(line), at: i };
	}
	return {};
}

const NOTES_HEADING =
	/^(?:(?:tasting|taste|flavou?r|cup)\s+notes?|notes?|flavou?rs?|we\s+taste|tastes?\s+like|cup\s+profile|in\s+the\s+cup)\b\s*[:\-–]?\s*(.*)$/i;

function readNotes(lines: string[]): { notes?: string; used: Set<number> } {
	const used = new Set<number>();
	for (let i = 0; i < lines.length; i++) {
		const m = NOTES_HEADING.exec(lines[i].trim());
		if (!m) continue;
		used.add(i);
		const inline = m[1].trim();
		if (inline !== '') return { notes: unshout(inline), used };
		const next = lines[i + 1]?.trim();
		if (next) {
			used.add(i + 1);
			return { notes: unshout(next), used };
		}
	}
	return { used };
}

// ── Name candidates ─────────────────────────────────────────────────────

// Lines every bag prints that are never the coffee's name.
const BOILERPLATE =
	/\b(specialty|speciality|whole\s+beans?|coffee\s+beans?|ground\s+coffee|net\s+(wt|weight)|roast(ed)?\b|best\s+before|use\s+by|process(ing|ed)?|variet(y|al|ies)|altitude|elevation|masl|producer|farm(er)?\s*:|harvest|lot\s*(no|#|:)|batch|ingredients?|store\s+in|keep\s+in|100%|arabica|single\s+origin|notes?)\b/i;
// A roast-style tag on a line of its own.
const STYLE_TAG = /^(espresso|filter|omni(\s*roast)?|coffee|decaf)$/i;

function nameCandidates(lines: string[], taken: Set<number>): string[] {
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (taken.has(i)) continue;
		const line = lines[i].trim();
		if (line.length < 3 || line.length > 40) continue;
		if ((line.match(/\p{L}/gu) ?? []).length < 3) continue;
		if (/\d{3,}/.test(line)) continue;
		if (words(line).length > 5) continue;
		if (ADDRESS.test(line) || BOILERPLATE.test(line) || STYLE_TAG.test(line)) continue;
		const tidy = unshout(line);
		if (!out.some((o) => o.toLowerCase() === tidy.toLowerCase())) out.push(tidy);
		if (out.length === 6) break;
	}
	return out;
}

// ── The read ────────────────────────────────────────────────────────────

export function readLabel(rawLines: string[], options: LabelOptions = {}): LabelRead {
	const today = options.today ?? new Date();
	const lines = rawLines.map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l !== '');

	const origin = readOrigin(lines);
	const roaster = readRoaster(lines, options.knownRoasters ?? []);
	const notes = readNotes(lines);

	const taken = new Set<number>([...origin.used, ...notes.used]);
	if (roaster.at !== undefined) taken.add(roaster.at);

	const read: LabelRead = { nameCandidates: nameCandidates(lines, taken) };
	if (roaster.roaster) read.roaster = roaster.roaster;
	if (origin.origin) read.origin = origin.origin;
	if (notes.notes) read.notes = notes.notes;
	const process = readProcess(lines);
	if (process) read.process = process;
	const roastLevel = readRoastLevel(lines);
	if (roastLevel) read.roastLevel = roastLevel;
	const roastedAt = readRoastDate(lines, today, options.monthFirst ?? false);
	if (roastedAt) read.roastedAt = roastedAt;
	const weightGrams = readWeight(lines);
	if (weightGrams !== undefined) read.weightGrams = weightGrams;
	return read;
}

/** Nothing on the label was of any use — not even a line that could be a name. */
export function isEmptyRead(read: LabelRead): boolean {
	return Object.keys(read).length === 1 && read.nameCandidates.length === 0;
}

// ── Filling a form from a read ──────────────────────────────────────────

/** The bag form's fields a label can speak to, as the form holds them. */
export interface LabelFields {
	roaster: string;
	origin: string;
	roastedAt: string;
	process: Process | '';
	roastLevel: RoastLevel | '';
	weightGrams: number | null;
	notes: string;
}

export const LABEL_FIELD_NAMES: Record<keyof LabelFields, string> = {
	roaster: 'Roaster',
	origin: 'Origin',
	roastedAt: 'Roast date',
	process: 'Process',
	roastLevel: 'Roast level',
	weightGrams: 'Weight',
	notes: 'Notes'
};

/** What the read would put into the form: only fields that are still EMPTY.
 *  Whatever the person already typed wins over what a camera thought it saw. */
export function fillFrom(current: LabelFields, read: LabelRead): Partial<LabelFields> {
	const patch: Partial<LabelFields> = {};
	if (read.roaster && current.roaster.trim() === '') patch.roaster = read.roaster;
	if (read.origin && current.origin.trim() === '') patch.origin = read.origin;
	if (read.roastedAt && current.roastedAt === '') patch.roastedAt = read.roastedAt;
	if (read.process && current.process === '') patch.process = read.process;
	if (read.roastLevel && current.roastLevel === '') patch.roastLevel = read.roastLevel;
	if (read.weightGrams !== undefined && current.weightGrams == null) {
		patch.weightGrams = read.weightGrams;
	}
	if (read.notes && current.notes.trim() === '') patch.notes = read.notes;
	return patch;
}
