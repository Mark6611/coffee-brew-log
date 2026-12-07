// Gate for the brew edit form (src/routes/brews/[id]/edit/+page.svelte).
//
// Drives the BUILT app in Chromium against seeded IndexedDB and pins:
//   - an espresso's taste verdict and temperature can be corrected (the compass
//     and the grind sweet spot read them; before, only delete-and-relog could);
//   - a brew whose bag was deleted can still be edited, keeping the coffee it
//     was logged against;
//   - clearing the coffee on a brew that HAS one still asks for a bag (it must
//     never silently unlink a brew);
//   - "Rate this brew" lands at the Rating field;
//   - the changes bar keeps its height, so the first edit moves nothing.
//
// Usage: npm run build && npm run verify:edit
// Exits 1 with a listing on any failure, 2 if the build is missing.

import { chromium } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const BUILD = resolve(process.env.EDIT_BUILD ?? 'build');
const PORT = Number(process.env.EDIT_PORT ?? 4335);

if (!existsSync(join(BUILD, 'index.html'))) {
	console.error(`verify-brew-edit: no build at ${BUILD} — run \`npm run build\` first.`);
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

const browser = await chromium.launch();
const BAG = '3f2b8a7e-1c4d-4e5f-9a6b-7c8d9e0f1a2b';
const SHOT = 'b1000000-0000-4000-8000-000000000001';
const ORPHAN = 'b1000000-0000-4000-8000-000000000002';

async function open() {
	const ctx = await browser.newContext({
		viewport: { width: 393, height: 852 },
		serviceWorkers: 'block'
	});
	const page = await ctx.newPage();
	await page.goto(`${U}/`, { waitUntil: 'networkidle' });
	await page.evaluate(
		async ({ BAG, SHOT, ORPHAN }) => {
			const conn = await new Promise((ok, err) => {
				const r = indexedDB.open('CoffeeBrewLog');
				r.onsuccess = () => ok(r.result);
				r.onerror = () => err(r.error);
			});
			await new Promise((ok, err) => {
				const now = Date.now();
				const iso = (ago) => new Date(now - ago).toISOString();
				const tx = conn.transaction(['bags', 'brews'], 'readwrite');
				tx.objectStore('bags').put({
					id: BAG,
					name: 'Worka Sakaro',
					roaster: 'Sey',
					createdAt: iso(864e5)
				});
				const base = {
					doseGrams: 18,
					yieldGrams: 38,
					brewTimeSeconds: 28,
					grindSetting: '0.5.5',
					method: 'espresso'
				};
				tx.objectStore('brews').put({
					...base,
					id: SHOT,
					brewedAt: iso(36e5),
					bagId: BAG,
					coffeeName: 'Worka Sakaro',
					roaster: 'Sey',
					extraction: 'bitter'
				});
				tx.objectStore('brews').put({
					...base,
					id: ORPHAN,
					brewedAt: iso(72e5),
					coffeeName: 'Gone Bag',
					roaster: 'Old Roaster'
				});
				tx.oncomplete = ok;
				tx.onerror = () => err(tx.error);
			});
			conn.close();
		},
		{ BAG, SHOT, ORPHAN }
	);
	return { ctx, page };
}

const getBrew = (page, id) =>
	page.evaluate(async (id) => {
		const conn = await new Promise((ok, err) => {
			const r = indexedDB.open('CoffeeBrewLog');
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		const row = await new Promise((ok) => {
			const r = conn.transaction('brews').objectStore('brews').get(id);
			r.onsuccess = () => ok(r.result);
		});
		conn.close();
		return row;
	}, id);

async function editPage(page, id, q = '') {
	await page.goto(`${U}/brews/${id}/edit${q}`, { waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /Save changes/ })
		.first()
		.waitFor({ timeout: 10000 });
}

// ── 1. Taste and temperature of a shot can be corrected ─────────────────
{
	const { ctx, page } = await open();
	await editPage(page, SHOT);
	const bar = page
		.locator('form > div')
		.filter({ hasText: /No changes yet|unsaved change/ })
		.first();
	const before = await bar.boundingBox();
	const sour = page.getByRole('button', { name: 'sour', exact: true });
	check('espresso edit shows TASTE', (await sour.count()) === 1);
	const sourBox = await sour.boundingBox();
	await sour.click();
	const after = await bar.boundingBox();
	check(
		'the changes bar keeps its height on the first edit',
		Math.abs(after.height - before.height) < 0.5,
		`${before.height} → ${after.height}`
	);
	const sourAfter = await sour.boundingBox();
	check(
		'so the control just tapped does not move',
		Math.abs(sourAfter.y - sourBox.y) < 0.5,
		`${sourBox.y} → ${sourAfter.y}`
	);
	await page.getByLabel('Brew temperature in °C').fill('93.5');
	await page
		.getByRole('button', { name: /Save changes/ })
		.first()
		.click();
	await page.waitForURL((u) => !u.pathname.endsWith('/edit'), { timeout: 10000 }).catch(() => {});
	const b = await getBrew(page, SHOT);
	check('the taste is saved', b?.extraction === 'sour', b?.extraction);
	check('the temperature is saved', b?.waterTempC === 93.5, String(b?.waterTempC));
	check('the bag is kept', b?.bagId === BAG);
	await ctx.close();
}

// ── 2. Clearing the coffee on a brew that has one still asks for a bag ──
{
	const { ctx, page } = await open();
	await editPage(page, SHOT);
	await page.getByRole('button', { name: 'Clear selection' }).click();
	await page.getByLabel('Grind setting').fill('0.5.6');
	await page
		.getByRole('button', { name: /Save changes/ })
		.first()
		.click();
	await page
		.getByText('Pick or create a bag for this brew.')
		.waitFor({ timeout: 3000 })
		.catch(() => {});
	check(
		'a cleared coffee is refused, not unlinked',
		(await page.getByText('Pick or create a bag for this brew.').count()) === 1
	);
	const b = await getBrew(page, SHOT);
	check('and the brew still points at its bag', b?.bagId === BAG && b?.grindSetting === '0.5.5');
	await ctx.close();
}

// ── 3. A brew whose bag was deleted stays editable ──────────────────────
{
	const { ctx, page } = await open();
	await editPage(page, ORPHAN);
	await page.getByLabel('Grind setting').fill('0.6.0');
	await page
		.getByRole('button', { name: /Save changes/ })
		.first()
		.click();
	await page.waitForURL((u) => !u.pathname.endsWith('/edit'), { timeout: 10000 }).catch(() => {});
	const b = await getBrew(page, ORPHAN);
	check('a bagless brew saves', b?.grindSetting === '0.6.0', b?.grindSetting);
	check(
		'keeping the coffee it was logged against',
		b?.coffeeName === 'Gone Bag' && b?.roaster === 'Old Roaster' && !b?.bagId
	);
	await ctx.close();
}

// ── 4. "Rate this brew" lands at Rating ─────────────────────────────────
{
	const { ctx, page } = await open();
	await page.setViewportSize({ width: 393, height: 600 });
	await editPage(page, SHOT, '?focus=rating');
	await page.waitForTimeout(800);
	const r = await page.locator('#edit-rating').boundingBox();
	check(
		'?focus=rating scrolls Rating into view',
		r && r.y >= 0 && r.y + r.height <= 600,
		JSON.stringify(r)
	);
	await ctx.close();
}

await browser.close();
server.close();

const line = '-'.repeat(52);
console.log(`\nBrew edit — ${passed.length} passed, ${failures.length} failed\n${line}`);
for (const p of passed) console.log(`  ✓ ${p}`);
if (failures.length) {
	console.log('');
	for (const f of failures) console.log(`  ✗ ${f}`);
	console.log(`\n${line}\nFAILED`);
	process.exit(1);
}
console.log(`${line}\nOK`);
