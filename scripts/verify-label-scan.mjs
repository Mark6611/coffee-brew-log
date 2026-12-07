// Gate for the bag-label scan (bags/new and bags/[id]/edit).
//
// The scan is native-only: the text comes from LabelScanPlugin.swift, which no
// browser has. This drives the BUILT app in Chromium with native faked through
// Capacitor's own seam — `window.CapacitorCustomPlatform` for the platform and
// `window.Capacitor.PluginHeaders` / `nativePromise` for plugin calls — so the
// app's native branches run and LabelScan.recognize answers with the lines each
// case supplies. No test hook exists in src/. (Same recipe as sibling Chawan's
// verify-label-scan.mjs.)
//
// What it pins is everything AFTER the recogniser: which fields the form fills,
// that typed values are never overwritten, Undo, the name chips, a stale reading
// that must not land, and that the web shows nothing. What the recogniser itself
// reads off a real bag is a device check; what lines MEAN is unit-tested in
// src/lib/bags/labelRead.test.ts.
//
// Usage: npm run build && npm run verify:scan
// Exits 1 with a listing on any failure, 2 if the build is missing.

import { chromium, webkit } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const BUILD = resolve(process.env.SCAN_BUILD ?? 'build');
const PORT = Number(process.env.SCAN_PORT ?? 4329);

if (!existsSync(join(BUILD, 'index.html'))) {
	console.error(`verify-label-scan: no build at ${BUILD} — run \`npm run build\` first.`);
	process.exit(2);
}

const MIME = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.webmanifest': 'application/manifest+json'
};
const server = http.createServer(async (req, resp) => {
	const p = decodeURIComponent((req.url || '/').split('?')[0]);
	let file = join(BUILD, p === '/' ? 'index.html' : p);
	if (!existsSync(file) || !extname(file)) file = join(BUILD, 'index.html');
	resp.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
	resp.end(await readFile(file));
});
await new Promise((ok) => server.listen(PORT, ok));
const U = `http://localhost:${PORT}`;

const failures = [];
const passed = [];
function check(name, ok, detail = '') {
	if (ok) passed.push(name);
	else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

// SCAN_ENGINE=webkit runs the same gate in WebKit, the engine the app uses on iOS.
const browser = await (process.env.SCAN_ENGINE === 'webkit' ? webkit : chromium).launch();

// A real photo-sized image (3000×2000): the form downscales it through a canvas
// twice — once for the stored copy, once larger for the reader.
const PHOTO = await (async () => {
	const page = await browser.newPage();
	const b64 = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 3000;
		c.height = 2000;
		const g = c.getContext('2d');
		g.fillStyle = '#d8c8b0';
		g.fillRect(0, 0, 3000, 2000);
		return c.toDataURL('image/jpeg', 0.6).split(',')[1];
	});
	await page.close();
	return { name: 'bag.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
})();

// A roast date that is always recent, written unambiguously.
const ROASTED = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);

const LABEL = [
	'SEY COFFEE ROASTERS',
	'WORKA SAKARO',
	'Yirgacheffe, Ethiopia',
	'PROCESS: WASHED',
	'Tasting notes: jasmine, peach, bergamot',
	`ROASTED ON ${ROASTED}`,
	'NET WT 250g',
	'Brooklyn, NY 11206'
];

async function open({
	lines = [],
	native = true,
	delay = 0,
	path = '/bags/new',
	width = 393
} = {}) {
	const ctx = await browser.newContext({
		viewport: { width, height: 852 },
		locale: 'en-GB',
		serviceWorkers: 'block'
	});
	if (native) {
		await ctx.addInitScript(
			({ lines, delay }) => {
				window.CapacitorCustomPlatform = { name: 'ios' };
				window.__scanCalls = 0;
				window.Capacitor = {
					PluginHeaders: [
						{ name: 'LabelScan', methods: [{ name: 'recognize', rtype: 'promise' }] }
					],
					nativePromise: (plugin, method, options) => {
						if (plugin !== 'LabelScan' || method !== 'recognize')
							return Promise.reject(new Error(`${plugin}.${method} not stubbed`));
						window.__scanCalls++;
						window.__scanImage = options?.image;
						return new Promise((ok) => setTimeout(() => ok({ lines }), delay));
					}
				};
			},
			{ lines, delay }
		);
	}
	const page = await ctx.newPage();
	await page.goto(`${U}${path}`, { waitUntil: 'networkidle' });
	await page.waitForSelector('input[type="file"]', { state: 'attached' });
	return { ctx, page };
}

// Both forms label a field with an eyebrow above it; only the new-bag form has
// placeholders, so the fields are found by that label.
const field = (page, label, tag = 'input') =>
	page
		.locator(
			`xpath=//div[normalize-space(.)="${label}"]/following-sibling::*[1]/descendant-or-self::${tag}`
		)
		.first();
const nameIn = (page) => field(page, 'NAME');
const roasterIn = (page) => field(page, 'ROASTER');
const originIn = (page) => field(page, 'ORIGIN');
const dateIn = (page) => field(page, 'ROAST DATE');
const weightIn = (page) => field(page, 'WEIGHT (G)');
const notesIn = (page) => field(page, 'NOTES', 'textarea');
const washed = (page) => page.getByRole('button', { name: 'Washed', exact: true });
const attach = (page) => page.locator('input[type="file"]').setInputFiles(PHOTO);
const card = (page) => page.locator('[data-label-scan]');
const read = (page) => page.locator('[data-label-scan="read"]');

async function savedBags(page) {
	return page.evaluate(async () => {
		const db = await new Promise((ok, err) => {
			const r = indexedDB.open('CoffeeBrewLog');
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		const rows = await new Promise((ok, err) => {
			const r = db.transaction('bags').objectStore('bags').getAll();
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		db.close();
		return rows;
	});
}

// ── 1. A label fills the empty form ─────────────────────────────────────
{
	const { ctx, page } = await open({ lines: LABEL });
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	check('the card appears once the label is read', (await read(page).count()) === 1);
	check('roaster filled', (await roasterIn(page).inputValue()) === 'Sey Coffee Roasters');
	check(
		"origin filled in the label's words",
		(await originIn(page).inputValue()) === 'Yirgacheffe, Ethiopia',
		await originIn(page).inputValue()
	);
	check('roast date filled', (await dateIn(page).inputValue()) === ROASTED);
	check('weight filled', (await weightIn(page).inputValue()) === '250');
	check('process chosen', (await washed(page).getAttribute('aria-pressed')) === 'true');
	check('tasting notes filled', (await notesIn(page).inputValue()) === 'jasmine, peach, bergamot');
	check('the name is never guessed', (await nameIn(page).inputValue()) === '');
	const text = await card(page).innerText();
	check(
		'the card names what it filled',
		/Roaster, Origin, Roast date, Process, Weight, Notes\./.test(text.replace(/\s+/g, ' ')),
		text
	);
	const chip = card(page).getByRole('button', { name: 'Worka Sakaro', exact: true });
	check('the line that could be the name is offered', (await chip.count()) === 1);
	check(
		'the address line is not offered as a name',
		(await card(page)
			.getByRole('button', { name: /Brooklyn/ })
			.count()) === 0
	);
	await chip.click();
	check('a tap makes it the name', (await nameIn(page).inputValue()) === 'Worka Sakaro');
	check(
		'the offer goes once there is a name',
		(await card(page).getByRole('button', { name: 'Worka Sakaro', exact: true }).count()) === 0
	);
	check('the recogniser was asked once', (await page.evaluate(() => window.__scanCalls)) === 1);
	const size = await page.evaluate(async () => {
		const img = new Image();
		img.src = window.__scanImage;
		await img.decode();
		return [img.naturalWidth, img.naturalHeight];
	});
	check('the reading copy is 2048 on its long edge', size[0] === 2048, `${size[0]}×${size[1]}`);
	const box = await card(page).boundingBox();
	check('the card sits inside the column', box.x >= 20 && box.x + box.width <= 393 - 20);
	await page.screenshot({ path: 'design-review/label-scan--filled.png', fullPage: true });

	// Save, and the bag carries it.
	await page.getByRole('button', { name: 'Save bag' }).click();
	await page.waitForURL(/\/bags$/, { timeout: 8000 }).catch(() => {});
	const bags = await savedBags(page);
	const bag = bags[0] ?? {};
	check(
		'the saved bag carries what the label gave',
		bag.name === 'Worka Sakaro' &&
			bag.roaster === 'Sey Coffee Roasters' &&
			bag.origin === 'Yirgacheffe, Ethiopia' &&
			bag.roastedAt === ROASTED &&
			bag.process === 'washed' &&
			bag.weightGrams === 250 &&
			typeof bag.photo === 'string',
		JSON.stringify({ ...bag, photo: typeof bag.photo })
	);

	// ── 2. Editing: a replaced photo fills only what is empty ────────────
	await page.goto(`${U}/bags/${bag.id}/edit`, { waitUntil: 'networkidle' });
	await weightIn(page).waitFor({ timeout: 8000 });
	await roasterIn(page).fill('Typed By Hand');
	await weightIn(page).fill('');
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	check(
		'edit: the typed roaster is kept',
		(await roasterIn(page).inputValue()) === 'Typed By Hand'
	);
	check('edit: the emptied weight is filled again', (await weightIn(page).inputValue()) === '250');
	const editText = (await card(page).innerText()).replace(/\s+/g, ' ');
	check('edit: the card names only the weight', /label Weight\./i.test(editText), editText);
	check(
		'edit: a bag with a name is offered no names',
		(await card(page).locator('button[aria-pressed]').count()) === 0
	);
	await ctx.close();
}

// ── 3. Typed values win, and Undo takes back only the scan ──────────────
{
	const { ctx, page } = await open({ lines: LABEL });
	await roasterIn(page).fill('My Roaster');
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	check(
		'a typed roaster is not overwritten',
		(await roasterIn(page).inputValue()) === 'My Roaster'
	);
	const text = (await card(page).innerText()).replace(/\s+/g, ' ');
	check('the card does not claim the roaster', !/Roaster/.test(text), text);
	// Picking a name moves Undo up under the finger: a second tap right away is
	// the same gesture, and must not undo everything. Both taps in one tick, so
	// the check does not depend on how fast the browser answers.
	await card(page).evaluate((el) => {
		const buttons = () => [...el.querySelectorAll('button')];
		buttons()
			.find((b) => b.textContent.trim() === 'Worka Sakaro')
			.click();
		buttons()
			.find((b) => b.textContent.trim() === 'Undo')
			.click();
	});
	const named = (await card(page).innerText()).replace(/\s+/g, ' ');
	check('a picked name counts as filled from the label', /Name, Origin/.test(named), named);
	check(
		'an Undo tap right after picking a name is ignored',
		(await nameIn(page).inputValue()) === 'Worka Sakaro' &&
			(await weightIn(page).inputValue()) === '250'
	);
	// The person corrects a field the scan filled: Undo leaves the correction.
	await field(page, 'WEIGHT (G)').fill('340');
	await page.waitForTimeout(350);
	await card(page).getByRole('button', { name: 'Undo' }).click();
	check(
		'undo leaves a field the person corrected',
		(await weightIn(page).inputValue()) === '340',
		await weightIn(page).inputValue()
	);
	const undoneText = (await card(page).innerText()).replace(/\s+/g, ' ');
	check(
		'and says the hand-made change was kept',
		/What you changed by hand is kept/.test(undoneText),
		undoneText
	);
	await weightIn(page).fill('');
	check('undo empties the origin', (await originIn(page).inputValue()) === '');
	check('undo empties the roast date', (await dateIn(page).inputValue()) === '');
	check('undo clears the process', (await washed(page).getAttribute('aria-pressed')) === 'false');
	check('undo takes the chosen name back', (await nameIn(page).inputValue()) === '');
	check('undo leaves what was typed', (await roasterIn(page).inputValue()) === 'My Roaster');
	check(
		'after undo the names are offered again and Undo is gone',
		(await card(page).getByRole('button', { name: 'Worka Sakaro', exact: true }).count()) === 1 &&
			(await card(page).getByRole('button', { name: 'Undo' }).count()) === 0
	);
	check(
		'the photo is kept through an undo',
		(await page.locator('img[alt$="photo"]').count()) === 1
	);
	await card(page).getByRole('button', { name: 'Dismiss' }).click();
	// It slides away (200 ms), then is gone.
	await card(page)
		.waitFor({ state: 'detached', timeout: 2000 })
		.catch(() => {});
	check('dismiss removes the card', (await card(page).count()) === 0);
	await ctx.close();
}

// ── 4. A name typed after the chip is not undone ────────────────────────
{
	const { ctx, page } = await open({ lines: LABEL });
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	await card(page).getByRole('button', { name: 'Worka Sakaro', exact: true }).click();
	await nameIn(page).fill('Worka Sakaro Lot 2');
	await page.waitForTimeout(350);
	await card(page).getByRole('button', { name: 'Undo' }).click();
	check(
		'undo leaves a name that was edited by hand',
		(await nameIn(page).inputValue()) === 'Worka Sakaro Lot 2'
	);
	await ctx.close();
}

// ── 5. Nothing readable ─────────────────────────────────────────────────
{
	const { ctx, page } = await open({ lines: [] });
	await attach(page);
	await page
		.locator('[data-label-scan="nothing"]')
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	const text = (
		await card(page)
			.innerText()
			.catch(() => '')
	).replace(/\s+/g, ' ');
	check('an unreadable photo says so', /Nothing on it could be read/.test(text), text);
	check('and the photo is kept', (await page.locator('img[alt$="photo"]').count()) === 1);
	check('and nothing was filled', (await weightIn(page).inputValue()) === '');
	await page.screenshot({ path: 'design-review/label-scan--nothing.png', fullPage: true });
	await ctx.close();
}

// ── 6. A reading that arrives after its photo was removed ───────────────
{
	const { ctx, page } = await open({ lines: LABEL, delay: 900 });
	await attach(page);
	await page
		.locator('[data-label-scan="reading"]')
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	check(
		'the card says it is reading',
		(await page.locator('[data-label-scan="reading"]').count()) === 1
	);
	await page.getByRole('button', { name: /Remove label photo/ }).click();
	await page.waitForTimeout(1500);
	check('a stale reading fills nothing', (await roasterIn(page).inputValue()) === '');
	check('and shows no card', (await card(page).count()) === 0);
	await ctx.close();
}

// ── 6b. The card grows from "Reading…" to the result smoothly ───────────
{
	const { ctx, page } = await open({ lines: LABEL, delay: 600 });
	await attach(page);
	await page
		.locator('[data-label-scan="reading"]')
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	// Let the slide-in finish, so "Reading…" is at its own height.
	await page.waitForTimeout(400);
	const h0 = await card(page).evaluate((el) => el.offsetHeight);
	await read(page).waitFor({ timeout: 8000 });
	const anim = await card(page).evaluate((el) =>
		el.getAnimations().map((a) => a.effect?.getKeyframes?.().map((k) => k.height))
	);
	await page.waitForTimeout(400);
	const h1 = await card(page).evaluate((el) => el.offsetHeight);
	check(
		'the card animates its height from Reading… to the result',
		anim.some(
			(frames) => Array.isArray(frames) && frames[0] === `${h0}px` && frames[1] === `${h1}px`
		) && h1 > h0,
		JSON.stringify({ h0, h1, anim })
	);
	await ctx.close();
}

// ── 6c. Picking a name shrinks the card smoothly too ────────────────────
// The chip row goes, Undo moves up. A screen recording of the 27.2 simulator
// could not tell a 200ms ease-out from a jump (no frame landed in between), so
// the shrink is frozen 60ms in here: its keyframes must run from the tall card
// to the short one, and the frozen frame must sit between them.
{
	const { ctx, page } = await open({ lines: LABEL });
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	await page.waitForTimeout(400);
	const h0 = await card(page).evaluate((el) => el.offsetHeight);
	await card(page).evaluate((el) => {
		const own = el.animate.bind(el);
		window.__morph = [];
		el.animate = (frames, opts) => {
			const a = own(frames, opts);
			window.__morph.push(frames.map((f) => f.height));
			a.pause();
			a.currentTime = 60;
			return a;
		};
	});
	await card(page).getByRole('button', { name: 'Worka Sakaro', exact: true }).click();
	await page
		.waitForFunction(() => window.__morph.length > 0, null, { timeout: 3000 })
		.catch(() => {});
	const mid = await card(page).evaluate((el) => el.offsetHeight);
	const box = await card(page).boundingBox();
	if (box)
		await page.screenshot({
			path: 'design-review/label-scan--shrink-mid.png',
			clip: { x: 0, y: Math.max(0, box.y - 24), width: 393, height: box.height + 140 }
		});
	await card(page).evaluate((el) => el.getAnimations().forEach((a) => a.finish()));
	const h1 = await card(page).evaluate((el) => el.offsetHeight);
	const frames = await page.evaluate(() => window.__morph);
	check(
		'picking a name shrinks the card smoothly, not at once',
		frames.length === 1 &&
			frames[0][0] === `${h0}px` &&
			frames[0][1] === `${h1}px` &&
			h1 < h0 &&
			mid < h0 &&
			mid > h1,
		JSON.stringify({ h0, mid, h1, frames })
	);
	await ctx.close();
}

// ── 7. Long candidates stay inside a narrow column ──────────────────────
{
	const { ctx, page } = await open({
		width: 320,
		lines: [
			'Finca La Esperanza de los Andes Microlot',
			'Guillermo Antonio Rodriguez Family',
			'Pink Bourbon Extended Fermentation',
			'Colombia'
		]
	});
	await attach(page);
	await read(page)
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	const over = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	check('long name candidates do not widen the page at 320', over <= 0, `${over}px over`);
	await page.screenshot({ path: 'design-review/label-scan--narrow.png', fullPage: true });
	await ctx.close();
}

// ── 8. The web has no recogniser and shows nothing ──────────────────────
{
	const { ctx, page } = await open({ native: false });
	await attach(page);
	await page
		.locator('img[alt$="photo"]')
		.waitFor({ timeout: 8000 })
		.catch(() => {});
	await page.waitForTimeout(400);
	check('web: the photo is still added', (await page.locator('img[alt$="photo"]').count()) === 1);
	check('web: no scan card', (await card(page).count()) === 0);
	await ctx.close();
}

await browser.close();
server.close();

const line = '-'.repeat(52);
console.log(`\nLabel scan — ${passed.length} passed, ${failures.length} failed\n${line}`);
for (const p of passed) console.log(`  ✓ ${p}`);
if (failures.length) {
	console.log('');
	for (const f of failures) console.log(`  ✗ ${f}`);
	console.log(`\n${line}\nFAILED`);
	process.exit(1);
}
console.log(`${line}\nOK`);
