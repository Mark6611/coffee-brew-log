// Gate for the brew timer on the new-brew form (BrewTimer.svelte).
//
// Drives the BUILT app in Chromium with Playwright's fake clock, so every
// reading is exact: the readout, the field it fills each second, Stop, a slip
// under a second, a method switch mid-brew, the time the app spent in the
// background (the clock jumps with no timer firing, as on iOS), the new-bag
// round trip (the draft carries the running timer), Save while it runs, the
// screen wake lock, and the fit at 320pt and on the unfolded Duo.
//
// What it cannot check: the haptic tick (native only — it pins the attribute
// that asks for one) and the real iOS wake lock.
//
// Usage: npm run build && npm run verify:timer
// Exits 1 with a listing on any failure, 2 if the build is missing.

import { chromium } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const BUILD = resolve(process.env.TIMER_BUILD ?? 'build');
const PORT = Number(process.env.TIMER_PORT ?? 4331);

if (!existsSync(join(BUILD, 'index.html'))) {
	console.error(`verify-brew-timer: no build at ${BUILD} — run \`npm run build\` first.`);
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

/** A fresh app on /brews/new with a counting stand-in for navigator.wakeLock
 *  and Playwright's clock installed. `bag` seeds one bag and picks it. */
async function open({
	width = 393,
	height = 852,
	bag = false,
	theme,
	foldable = false,
	paused = false,
	native = false
} = {}) {
	const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
	// Native faked through Capacitor's own seam (as verify:scan does): the app's
	// native branches run, and the Live Activity plugin's calls are recorded.
	// Every other plugin call is refused, which the app already shrugs off.
	if (native)
		await ctx.addInitScript(() => {
			window.CapacitorCustomPlatform = { name: 'ios' };
			window.__activity = [];
			window.Capacitor = {
				PluginHeaders: [
					{
						name: 'BrewTimerActivity',
						methods: [
							{ name: 'show', rtype: 'promise' },
							{ name: 'end', rtype: 'promise' }
						]
					}
				],
				nativePromise: (plugin, method, options) => {
					if (plugin !== 'BrewTimerActivity')
						return Promise.reject(new Error(`${plugin}.${method} not stubbed`));
					window.__activity.push(method === 'show' ? { ...options } : { end: true });
					return Promise.resolve();
				}
			};
		});
	await ctx.addInitScript(
		({ theme, foldable }) => {
			window.__wake = { requested: 0, released: 0 };
			Object.defineProperty(navigator, 'wakeLock', {
				configurable: true,
				value: {
					request: async () => {
						window.__wake.requested++;
						return {
							release: async () => {
								window.__wake.released++;
							}
						};
					}
				}
			});
			if (theme) localStorage.setItem('theme', theme);
			if (foldable)
				new MutationObserver(() => {
					if (!document.documentElement.hasAttribute('data-foldable'))
						document.documentElement.setAttribute('data-foldable', '');
				}).observe(document, { childList: true, subtree: true });
		},
		{ theme, foldable }
	);
	const page = await ctx.newPage();
	await page.clock.install();
	await page.goto(`${U}/`, { waitUntil: 'networkidle' });
	if (bag) {
		await page.evaluate(async (id) => {
			const db = await new Promise((ok, err) => {
				const r = indexedDB.open('CoffeeBrewLog');
				r.onsuccess = () => ok(r.result);
				r.onerror = () => err(r.error);
			});
			await new Promise((ok, err) => {
				const tx = db.transaction('bags', 'readwrite');
				tx.objectStore('bags').put({
					id,
					name: 'Worka Sakaro',
					roaster: 'Sey Coffee',
					createdAt: new Date(Date.now() - 86_400_000).toISOString()
				});
				tx.oncomplete = ok;
				tx.onerror = () => err(tx.error);
			});
			db.close();
		}, BAG);
	}
	await page.goto(`${U}/brews/new${bag ? `?bagId=${BAG}` : ''}`, { waitUntil: 'networkidle' });
	await page.locator('[data-brew-timer]').waitFor({ timeout: 10000 });
	// Installed, the clock still runs in real time, and a click takes real
	// milliseconds. Paused, only runFor moves it: the readings are exact.
	if (paused) await page.clock.pauseAt((await pageNow(page)) + 1000);
	return { ctx, page };
}

const pageNow = (page) => page.evaluate(() => Date.now());
const timer = (page) => page.locator('[data-brew-timer]');
const state = (page) => timer(page).getAttribute('data-brew-timer');
const readoutOf = (page) => page.locator('[role="timer"]').textContent();
const startBtn = (page) => timer(page).getByRole('button', { name: /^Start/ });
const stopBtn = (page) => timer(page).getByRole('button', { name: 'Stop timer' });
const field = (page, label) =>
	page
		.locator(
			`xpath=//div[normalize-space(.)="${label}"]/following-sibling::*[1]/descendant-or-self::input`
		)
		.first();
const wake = (page) => page.evaluate(() => window.__wake);

// ── 1. Espresso: start, read, fill, stop ────────────────────────────────
{
	const { ctx, page } = await open({ paused: true });
	check('espresso: the timer is there, idle', (await state(page)) === 'idle');
	check(
		'espresso: its controls ask for a haptic tick',
		(await startBtn(page).getAttribute('data-haptic')) !== null
	);
	await startBtn(page).click();
	check('espresso: Start runs it', (await state(page)) === 'running');
	await page.clock.runFor(27_460);
	check(
		'espresso: reads seconds and tenths',
		(await readoutOf(page)) === '27.4',
		await readoutOf(page)
	);
	const shot = field(page, 'SHOT TIME');
	check(
		'espresso: SHOT TIME fills each second',
		(await shot.inputValue()) === '27',
		await shot.inputValue()
	);
	check('espresso: SHOT TIME is read-only while it runs', await shot.evaluate((i) => i.readOnly));
	check('espresso: the screen is kept on', (await wake(page)).requested === 1);
	check(
		'espresso: Stop sits where Start was',
		(await stopBtn(page).getAttribute('data-haptic')) !== null
	);
	await page.clock.runFor(500);
	await stopBtn(page).click();
	check(
		'espresso: Stop leaves the whole seconds',
		(await shot.inputValue()) === '27',
		await shot.inputValue()
	);
	check('espresso: Stop makes it idle again', (await state(page)) === 'idle');
	check('espresso: SHOT TIME is editable again', !(await shot.evaluate((i) => i.readOnly)));
	check('espresso: the screen may sleep again', (await wake(page)).released === 1);

	// A slip: start and stop inside a second writes nothing over the value.
	await startBtn(page).click();
	await page.clock.runFor(600);
	await stopBtn(page).click();
	check('a start-stop under a second changes nothing', (await shot.inputValue()) === '27');

	// The app in the background: no timer fires, the clock jumps. On return the
	// reading is right at once.
	await startBtn(page).click();
	await page.clock.runFor(2_000);
	await page.clock.setSystemTime((await pageNow(page)) + 40_000);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await page.waitForTimeout(50);
	const back = await readoutOf(page);
	check('back from the background, the readout has caught up', back === '42.0', back);
	await stopBtn(page).click();
	await ctx.close();
}

// ── 2. Pour-over: m:ss, two fields, presets out of the way ──────────────
{
	const { ctx, page } = await open({ paused: true });
	await page.getByRole('button', { name: 'Pour-over', exact: true }).click();
	await timer(page).waitFor();
	check(
		'pour-over: presets show while idle',
		(await page.getByRole('button', { name: '3:00' }).count()) === 1
	);
	await startBtn(page).click();
	await page.clock.runFor(167_950);
	check('pour-over: reads m:ss', (await readoutOf(page)) === '2:47', await readoutOf(page));
	check(
		'pour-over: MIN and SEC fill',
		(await field(page, 'MIN').inputValue()) === '2' &&
			(await field(page, 'SEC').inputValue()) === '47'
	);
	check(
		'pour-over: presets are hidden while it runs',
		(await page.getByRole('button', { name: '3:00' }).count()) === 0
	);
	// Switch method mid-brew: the timer keeps running and fills the other field.
	await page.getByRole('button', { name: 'Espresso', exact: true }).click();
	await page.clock.runFor(1_000);
	check('a method switch keeps it running', (await state(page)) === 'running');
	const w = await wake(page);
	check(
		'and keeps the screen on through the remount',
		w.requested - w.released === 1,
		JSON.stringify(w)
	);
	check(
		"and fills the new method's field",
		(await field(page, 'SHOT TIME').inputValue()) === '168',
		await field(page, 'SHOT TIME').inputValue()
	);
	await page.getByRole('button', { name: 'Pour-over', exact: true }).click();
	await page.clock.runFor(1_000);
	await stopBtn(page).click();
	check(
		'pour-over: Stop leaves 2:49',
		(await field(page, 'MIN').inputValue()) === '2' &&
			(await field(page, 'SEC').inputValue()) === '49'
	);
	check(
		'pour-over: presets come back',
		(await page.getByRole('button', { name: '3:00' }).count()) === 1
	);
	await ctx.close();
}

// ── 3. The new-bag round trip carries a running timer ───────────────────
{
	// Navigation needs the clock to run, so this one runs on real time and is
	// judged against the page's own clock instead of an exact reading.
	const { ctx, page } = await open();
	const t0 = await pageNow(page);
	await startBtn(page).click();
	await page.clock.runFor(5_000);
	const search = page.locator('input[placeholder="Search or add a coffee…"]');
	await search.click();
	await search.fill('Halo Beriti');
	await page.getByText('Create new bag').click();
	await page.waitForURL(/\/bags\/new/, { timeout: 10000 });
	check('the timer stops its interval off the form', (await wake(page)).released >= 1);
	await page.clock.runFor(3_000);
	await page.getByRole('link', { name: /Cancel/ }).click();
	await page.waitForURL(/\/brews\/new/, { timeout: 10000 });
	await timer(page).waitFor();
	await page.clock.runFor(1_000);
	check('back on the form, the timer is still running', (await state(page)) === 'running');
	const r = Number(await readoutOf(page));
	const expected = ((await pageNow(page)) - t0) / 1000;
	// 5 s before leaving, 3 s on the new-bag form, 1 s back, plus real time.
	check(
		'and has counted the time away',
		r >= 9 && Math.abs(r - expected) < 0.4,
		`read ${r}, clock says ${expected.toFixed(2)}`
	);
	await ctx.close();
}

// ── 4. Save while it runs: the brew gets the time ───────────────────────
{
	const { ctx, page } = await open({ bag: true });
	await page.locator('input[placeholder="e.g. 0.5.5"]').fill('1.3');
	await field(page, 'YIELD').fill('38');
	await startBtn(page).click();
	await page.clock.runFor(25_700);
	await page.getByRole('button', { name: /Save brew/ }).click();
	await page
		.waitForURL((u) => !u.pathname.endsWith('/brews/new'), { timeout: 10000 })
		.catch(() => {});
	const brews = await page.evaluate(async () => {
		const db = await new Promise((ok, err) => {
			const r = indexedDB.open('CoffeeBrewLog');
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		const rows = await new Promise((ok, err) => {
			const r = db.transaction('brews').objectStore('brews').getAll();
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		db.close();
		return rows;
	});
	check(
		'Save while running records the time on the clock',
		brews.length === 1 && brews[0].brewTimeSeconds === 25,
		JSON.stringify(brews.map((b) => b.brewTimeSeconds))
	);
	check('and lets the screen sleep', (await wake(page)).released >= 1);
	await ctx.close();
}

// ── 4a. Return in a field mid-brew puts the keyboard away, nothing more ──
{
	const { ctx, page } = await open({ paused: true, bag: true });
	const grind = page.locator('input[placeholder="e.g. 0.5.5"]');
	await field(page, 'YIELD').fill('38');
	await startBtn(page).click();
	await page.clock.runFor(9_000);
	await grind.fill('1.3');
	await grind.press('Enter');
	await page.waitForTimeout(300);
	check(
		'Return mid-brew does not save',
		page.url().endsWith('/brews/new?bagId=' + BAG) || page.url().includes('/brews/new')
	);
	check('and the timer keeps running', (await state(page)) === 'running');
	check(
		'and the field lets go of the keyboard',
		!(await grind.evaluate((el) => el === document.activeElement))
	);
	await stopBtn(page).click();
	await ctx.close();
}

// ── 4b. Save refused (no coffee): the timer stops where Save was tapped ──
{
	const { ctx, page } = await open({ paused: true });
	await page.locator('input[placeholder="e.g. 0.5.5"]').fill('1.3');
	await field(page, 'YIELD').fill('38');
	await startBtn(page).click();
	await page.clock.runFor(12_300);
	await page.getByRole('button', { name: /Save brew/ }).click();
	await page
		.getByText('Pick or create a bag')
		.waitFor({ timeout: 5000 })
		.catch(() => {});
	check('a refused Save says why', (await page.getByText('Pick or create a bag').count()) === 1);
	check('and the timer has stopped at the tap', (await state(page)) === 'idle');
	await page.clock.runFor(5_000);
	check(
		'so the time stays what it was when Save was tapped',
		(await field(page, 'SHOT TIME').inputValue()) === '12',
		await field(page, 'SHOT TIME').inputValue()
	);
	await ctx.close();
}

// ── 4c. The Lock Screen: the form drives the Live Activity (native) ──────
{
	const { ctx, page } = await open({ paused: true, native: true, bag: true });
	const calls = () => page.evaluate(() => window.__activity.splice(0));
	await page.waitForTimeout(200);
	// A page load ends any Live Activity left over from a web view iOS killed
	// in the background (plugins are not reloaded then, so load() never runs).
	const atLoad = await calls();
	check(
		'a page load ends any leftover Live Activity, and shows none',
		atLoad.length >= 1 && atLoad.every((x) => x.end),
		JSON.stringify(atLoad)
	);
	await startBtn(page).click();
	await page.waitForTimeout(100);
	let c = await calls();
	const startedAt = c[0]?.startedAt;
	check(
		'Start shows it: a shot, the coffee, the start',
		c.length >= 1 &&
			c.every((x) => !x.end) &&
			c.at(-1).kind === 'Shot' &&
			c.at(-1).coffee === 'Worka Sakaro' &&
			typeof startedAt === 'number' &&
			Math.abs(startedAt - (await pageNow(page))) < 1000,
		JSON.stringify(c)
	);
	await page.clock.runFor(5_000);
	check('the running seconds send nothing (the Lock Screen counts)', (await calls()).length === 0);
	await page.getByRole('button', { name: 'Pour-over', exact: true }).click();
	await page.waitForTimeout(100);
	c = await calls();
	check(
		'a method switch updates it in place, same start',
		c.length >= 1 &&
			c.every((x) => !x.end) &&
			c.at(-1).kind === 'Brew' &&
			c.at(-1).startedAt === startedAt,
		JSON.stringify(c)
	);
	await stopBtn(page).click();
	await page.waitForTimeout(100);
	c = await calls();
	check('Stop ends it', c.length === 1 && c[0].end === true, JSON.stringify(c));
	await ctx.close();
}
{
	// Leaving for the new-bag form keeps it; coming back updates it; Cancel ends it.
	const { ctx, page } = await open({ native: true });
	const calls = () => page.evaluate(() => window.__activity.splice(0));
	await startBtn(page).click();
	await page.waitForTimeout(100);
	await calls();
	const search = page.locator('input[placeholder="Search or add a coffee…"]');
	await search.click();
	await search.fill('Halo Beriti');
	await page.getByText('Create new bag').click();
	await page.waitForURL(/\/bags\/new/, { timeout: 10000 });
	await page.waitForTimeout(200);
	let c = await calls();
	check(
		'off to the new-bag form, it stays on the Lock Screen',
		!c.some((x) => x.end),
		JSON.stringify(c)
	);
	await page.getByRole('link', { name: /Cancel/ }).click();
	await page.waitForURL(/\/brews\/new/, { timeout: 10000 });
	await timer(page).waitFor();
	await page.waitForTimeout(200);
	c = await calls();
	check(
		'back on the form, it is shown again with the same start',
		c.length >= 1 && !c.some((x) => x.end) && typeof c.at(-1).startedAt === 'number',
		JSON.stringify(c)
	);
	await page
		.getByRole('link', { name: /Cancel/ })
		.first()
		.click();
	await page.waitForURL((u) => !u.pathname.endsWith('/brews/new'), { timeout: 10000 });
	await page.waitForTimeout(200);
	c = await calls();
	check(
		'Cancel with the timer running ends it',
		c.some((x) => x.end),
		JSON.stringify(c)
	);
	await ctx.close();
}
{
	// Save ends it (the timer is settled first).
	const { ctx, page } = await open({ native: true, bag: true });
	const calls = () => page.evaluate(() => window.__activity.splice(0));
	await page.locator('input[placeholder="e.g. 0.5.5"]').fill('1.3');
	await field(page, 'YIELD').fill('38');
	await startBtn(page).click();
	await page.clock.runFor(3_000);
	await calls();
	await page.getByRole('button', { name: /Save brew/ }).click();
	await page
		.waitForURL((u) => !u.pathname.endsWith('/brews/new'), { timeout: 10000 })
		.catch(() => {});
	await page.waitForTimeout(200);
	const c = await calls();
	check('Save ends it', c.some((x) => x.end) && !c.at(-1).kind, JSON.stringify(c));
	await ctx.close();
}

// ── 5. Fit: 320pt, and the right half of the unfolded Duo ───────────────
for (const c of [
	{ name: '320', width: 320, height: 640 },
	{ name: 'Duo unfolded', width: 951, height: 669, foldable: true, bag: true }
]) {
	for (const theme of ['light', 'dark']) {
		const { ctx, page } = await open({ ...c, theme });
		await startBtn(page).click();
		await page.clock.runFor(128_000);
		const m = await page.evaluate(() => {
			const t = document.querySelector('[data-brew-timer]').getBoundingClientRect();
			const b = document.querySelector('[data-brew-timer] button').getBoundingClientRect();
			const col = (
				document.querySelector('.split-main') ?? document.querySelector('.mx-auto.max-w-2xl')
			).getBoundingClientRect();
			return {
				over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				t: { l: t.left, r: t.right },
				b: { l: b.left, r: b.right },
				col: { l: col.left, r: col.right },
				vw: innerWidth
			};
		});
		check(`${c.name} ${theme}: no sideways scroll while it runs`, m.over <= 0, `${m.over}px`);
		check(
			`${c.name} ${theme}: the timer stays in its column`,
			m.t.l >= m.col.l - 0.5 && m.t.r <= m.col.r + 0.5,
			JSON.stringify(m)
		);
		check(`${c.name} ${theme}: Stop stays inside the timer`, m.b.r <= m.t.r && m.b.l >= m.t.l);
		if (c.foldable)
			check(
				`${c.name} ${theme}: on the touch half, right of the fold`,
				m.t.l >= m.vw / 2,
				JSON.stringify(m)
			);
		await timer(page).scrollIntoViewIfNeeded();
		await page.screenshot({
			path: `design-review/brew-timer--${c.name.replace(/\s+/g, '-').toLowerCase()}--${theme}.png`
		});
		await ctx.close();
	}
}

await browser.close();
server.close();

const line = '-'.repeat(52);
console.log(`\nBrew timer — ${passed.length} passed, ${failures.length} failed\n${line}`);
for (const p of passed) console.log(`  ✓ ${p}`);
if (failures.length) {
	console.log('');
	for (const f of failures) console.log(`  ✗ ${f}`);
	console.log(`\n${line}\nFAILED`);
	process.exit(1);
}
console.log(`${line}\nOK`);
