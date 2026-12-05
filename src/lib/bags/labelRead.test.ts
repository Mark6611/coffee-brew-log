import { describe, expect, it } from 'vitest';
import { fillFrom, isEmptyRead, readLabel, unshout, type LabelFields } from './labelRead';

const today = new Date('2026-12-05T08:00:00Z');
const read = (lines: string[], extra = {}) => readLabel(lines, { today, ...extra });

describe('unshout', () => {
	it('title-cases a shouted line and keeps grades', () => {
		expect(unshout('FINCA EL PARAISO')).toBe('Finca el Paraiso');
		expect(unshout('KENYA AA KIRINYAGA')).toBe('Kenya AA Kirinyaga');
		expect(unshout('WORKA SAKARO  G1')).toBe('Worka Sakaro G1');
	});
	it('leaves mixed case alone', () => {
		expect(unshout('La Cabra')).toBe('La Cabra');
	});
});

describe('readLabel: a whole bag', () => {
	it('reads a typical specialty label', () => {
		const r = read([
			'SEY COFFEE ROASTERS',
			'WORKA SAKARO',
			'Yirgacheffe, Ethiopia',
			'PROCESS: WASHED',
			'Tasting notes: jasmine, peach, bergamot',
			'ROASTED ON 20/11/2026',
			'NET WT 250g',
			'Brooklyn, NY 11206 · www.seycoffee.com'
		]);
		expect(r).toEqual({
			roaster: 'Sey Coffee Roasters',
			origin: 'Yirgacheffe, Ethiopia',
			notes: 'jasmine, peach, bergamot',
			process: 'washed',
			roastedAt: '2026-11-20',
			weightGrams: 250,
			nameCandidates: ['Worka Sakaro']
		});
	});

	it('reads headings that sit on their own line', () => {
		const r = read([
			'Origin',
			'COLOMBIA',
			'Process',
			'Natural',
			'Tasting Notes',
			'Strawberry, cacao nibs',
			'Roast',
			'Light Roast',
			'12 oz (340 g)'
		]);
		expect(r.origin).toBe('Colombia');
		expect(r.process).toBe('natural');
		expect(r.notes).toBe('Strawberry, cacao nibs');
		expect(r.roastLevel).toBe('light');
		expect(r.weightGrams).toBe(340);
	});

	it('has nothing to say about a photo of something else', () => {
		expect(isEmptyRead(read([]))).toBe(true);
		expect(isEmptyRead(read(['12', '%%']))).toBe(true);
		expect(isEmptyRead(read(['Sunrise Blend']))).toBe(false);
	});
});

describe('origin', () => {
	it("ignores the country in the roaster's address", () => {
		const r = read(['HUILA', 'Colombia', '99/1 Sukhumvit Rd, Bangkok, Thailand']);
		expect(r.origin).toBe('Huila');
	});
	it('ignores "roasted in"', () => {
		expect(read(['Roasted in Thailand', 'Kenya AA']).origin).toBe('Kenya AA');
	});
	it('joins a blend of two countries', () => {
		expect(read(['Brazil', 'Ethiopia']).origin).toBe('Brazil / Ethiopia');
	});
	it('uses the plain country when the line is a sentence', () => {
		expect(read(['Grown by smallholders in the hills of Rwanda near the lake']).origin).toBe(
			'Rwanda'
		);
	});
});

describe('process', () => {
	it('prefers anaerobic over the word beside it', () => {
		expect(read(['Anaerobic Natural']).process).toBe('anaerobic');
	});
	it('reads honey only as a process, not as a flavour', () => {
		expect(read(['Notes: honey, peach']).process).toBeUndefined();
		expect(read(['Red Honey']).process).toBe('honey');
		expect(read(['Process: Honey']).process).toBe('honey');
	});
	it('does not take "natural sweetness" for a process', () => {
		expect(read(['A cup with natural sweetness']).process).toBeUndefined();
	});
	it('reads washed anywhere', () => {
		expect(read(['Fully washed and dried on raised beds']).process).toBe('washed');
	});
});

describe('roast level', () => {
	it('reads both word orders', () => {
		expect(read(['MEDIUM-DARK ROAST']).roastLevel).toBe('medium-dark');
		expect(read(['Roast level: Dark']).roastLevel).toBe('dark');
		expect(read(['Medium roast']).roastLevel).toBe('medium');
	});
	it('does not read a level out of "roasted"', () => {
		expect(read(['Roasted light and fast']).roastLevel).toBeUndefined();
	});
});

describe('weight', () => {
	it('reads grams, kilos, ounces and pounds', () => {
		expect(read(['250 g']).weightGrams).toBe(250);
		expect(read(['1kg']).weightGrams).toBe(1000);
		expect(read(['NET WT 12 OZ']).weightGrams).toBe(340);
		expect(read(['2 lb']).weightGrams).toBe(907);
	});
	it('takes the net weight over a recipe on the back', () => {
		expect(
			read(['Recipe: 18g in, 36g out', 'Brew 60g per litre', 'Net weight 200g']).weightGrams
		).toBe(200);
	});
	it('ignores altitude and tiny figures', () => {
		expect(read(['1900 masl', '18g']).weightGrams).toBeUndefined();
	});
});

describe('roast date', () => {
	it('reads day-first by default and month-first when asked', () => {
		expect(read(['Roasted 03/11/2026']).roastedAt).toBe('2026-11-03');
		expect(read(['Roasted 11/03/2026'], { monthFirst: true }).roastedAt).toBe('2026-11-03');
	});
	it('falls back to the other order when the first is impossible', () => {
		// 25 cannot be a month; and 03 Dec read month-first would be 12 March.
		expect(read(['Roasted 11/25/2026']).roastedAt).toBe('2026-11-25');
	});
	it('reads named months, ISO and two-digit years', () => {
		expect(read(['Roast date: 20 Nov 2026']).roastedAt).toBe('2026-11-20');
		expect(read(['ROASTED NOVEMBER 20, 2026']).roastedAt).toBe('2026-11-20');
		expect(read(['Roasted: 2026-11-20']).roastedAt).toBe('2026-11-20');
		expect(read(['Roasted 20.11.26']).roastedAt).toBe('2026-11-20');
	});
	it('reads a Buddhist-era year from a Thai label', () => {
		expect(read(['วันที่คั่ว 20/11/2569']).roastedAt).toBe('2026-11-20');
		expect(read(['คั่ว 20/11/69']).roastedAt).toBe('2026-11-20');
	});
	it('takes the roast date, not the best-before', () => {
		expect(read(['ROASTED 01/11/2026 BEST BEFORE 01/11/2027']).roastedAt).toBe('2026-11-01');
		expect(read(['Best before', '01/06/2026', 'Roasted on', '01/11/2026']).roastedAt).toBe(
			'2026-11-01'
		);
	});
	it('does not take a lone best-before for the roast date', () => {
		expect(read(['Best before 01/11/2026']).roastedAt).toBeUndefined();
	});
	it('takes a lone unlabelled stamp, but not one of two', () => {
		expect(read(['20/11/2026']).roastedAt).toBe('2026-11-20');
		expect(read(['20/11/2026', '01/10/2026']).roastedAt).toBeUndefined();
	});
	it('rejects the future and the distant past', () => {
		expect(read(['Roasted 20/12/2026']).roastedAt).toBeUndefined();
		expect(read(['Roasted 20/11/2019']).roastedAt).toBeUndefined();
	});
});

describe('roaster', () => {
	it('recognises a roaster already on the shelf', () => {
		const r = read(['ONYX', 'Geometry'], { knownRoasters: ['Onyx'] });
		expect(r.roaster).toBe('Onyx');
		expect(r.nameCandidates).toEqual(['Geometry']);
	});
	it('does not take "Roasted by" or a roast date for a roaster', () => {
		expect(read(['Roast date 20/11/2026']).roaster).toBeUndefined();
		expect(read(['Roasted by hand in small batches every week']).roaster).toBeUndefined();
	});
});

describe('name candidates', () => {
	it('leaves out boilerplate, numbers and what was used elsewhere', () => {
		const r = read([
			'Specialty Coffee',
			'WHOLE BEAN',
			'El Diviso',
			'Colombia',
			'Variety: Sidra',
			'ESPRESSO',
			'Lot 2041889'
		]);
		expect(r.nameCandidates).toEqual(['El Diviso']);
	});
});

describe('fillFrom', () => {
	const empty: LabelFields = {
		roaster: '',
		origin: '',
		roastedAt: '',
		process: '',
		roastLevel: '',
		weightGrams: null,
		notes: ''
	};
	it('fills empty fields only', () => {
		const label = read(['Sey Coffee Roasters', 'Ethiopia', 'Washed', '250g']);
		expect(fillFrom(empty, label)).toEqual({
			roaster: 'Sey Coffee Roasters',
			origin: 'Ethiopia',
			process: 'washed',
			weightGrams: 250
		});
		expect(fillFrom({ ...empty, origin: 'Kenya', weightGrams: 200 }, label)).toEqual({
			roaster: 'Sey Coffee Roasters',
			process: 'washed'
		});
	});
});
