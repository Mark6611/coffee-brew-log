// Gate for "Save backup" in Settings.
//
// The iOS web view ignores <a download> (Capacitor hands the blob: URL to the
// system and cancels it), so in the app the backup goes through
// BackupFilePlugin.swift, which writes it to the Files app and offers the share
// sheet. This drives the BUILT app in Chromium:
//   - on the web, a real download whose JSON holds every brew and bag;
//   - in the app (native faked through Capacitor's own seam), the plugin gets
//     the same file, and the message says where it went;
//   - a failed save says so and leaves the button usable — never "Exported";
//   - the file is named for the LOCAL day: every context runs in Bangkok at
//     00:30 on 8 December, when UTC still says the 7th (build 28 named it for
//     the UTC day — seen in the 27.2 simulator just after midnight).
//
// Usage: npm run build && npm run verify:backup
// Exits 1 with a listing on any failure, 2 if the build is missing.

import { chromium } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const BUILD = resolve(process.env.BACKUP_BUILD ?? 'build');
const PORT = Number(process.env.BACKUP_PORT ?? 4333);

if (!existsSync(join(BUILD, 'index.html'))) {
	console.error(`verify-backup: no build at ${BUILD} — run \`npm run build\` first.`);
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
const JUST_AFTER_MIDNIGHT = new Date('2026-12-07T17:30:00Z');
const BAG = '3f2b8a7e-1c4d-4e5f-9a6b-7c8d9e0f1a2b';

/** Settings with one bag and two brews. `native`: 'saved' | 'shared' | 'fail'. */
async function open(native) {
	const ctx = await browser.newContext({
		viewport: { width: 393, height: 852 },
		serviceWorkers: 'block',
		acceptDownloads: true,
		timezoneId: 'Asia/Bangkok'
	});
	// Fixed, not paused: Date says 00:30 local, timers (the stub's 150ms) still run.
	await ctx.clock.setFixedTime(JUST_AFTER_MIDNIGHT);
	if (native)
		await ctx.addInitScript((mode) => {
			window.CapacitorCustomPlatform = { name: 'ios' };
			window.__saved = [];
			window.Capacitor = {
				PluginHeaders: [{ name: 'BackupFile', methods: [{ name: 'save', rtype: 'promise' }] }],
				nativePromise: (plugin, method, options) => {
					if (plugin !== 'BackupFile')
						return Promise.reject(new Error(`${plugin}.${method} not stubbed`));
					window.__saved.push(options);
					if (mode === 'fail') return Promise.reject(new Error('disk full'));
					return new Promise((ok) => setTimeout(() => ok({ status: mode }), 150));
				}
			};
		}, native);
	const page = await ctx.newPage();
	await page.goto(`${U}/`, { waitUntil: 'networkidle' });
	await page.evaluate(async (bagId) => {
		const db = await new Promise((ok, err) => {
			const r = indexedDB.open('CoffeeBrewLog');
			r.onsuccess = () => ok(r.result);
			r.onerror = () => err(r.error);
		});
		const now = Date.now();
		const iso = (ago) => new Date(now - ago).toISOString();
		await new Promise((ok, err) => {
			const tx = db.transaction(['bags', 'brews'], 'readwrite');
			tx.objectStore('bags').put({ id: bagId, name: 'Worka Sakaro', createdAt: iso(86_400_000) });
			for (const [i, id] of [
				'b1000000-0000-4000-8000-000000000001',
				'b1000000-0000-4000-8000-000000000002'
			].entries())
				tx.objectStore('brews').put({
					id,
					method: 'espresso',
					brewedAt: iso(3_600_000 * (i + 1)),
					bagId,
					coffeeName: 'Worka Sakaro',
					doseGrams: 18,
					yieldGrams: 38,
					brewTimeSeconds: 28,
					grindSetting: '1.3'
				});
			tx.oncomplete = ok;
			tx.onerror = () => err(tx.error);
		});
		db.close();
	}, BAG);
	await page.goto(`${U}/settings`, { waitUntil: 'networkidle' });
	await page.getByText('BACKUP', { exact: true }).waitFor({ timeout: 10000 });
	return { ctx, page };
}

// 00:30 on 8 December in Bangkok (UTC+7) is 17:30 on the 7th in UTC.
const NAME = 'coffee-brew-log-2026-12-08.json';

// ── 1. Web: a real download ─────────────────────────────────────────────
{
	const { ctx, page } = await open(null);
	const btn = page.getByRole('button', { name: /Download backup/ });
	check('web: the button says Download backup', (await btn.count()) === 1);
	const [dl] = await Promise.all([
		page.waitForEvent('download', { timeout: 5000 }).catch(() => null),
		btn.click()
	]);
	check('web: a file is downloaded', dl != null);
	if (dl) {
		check('web: named for today', dl.suggestedFilename() === NAME, dl.suggestedFilename());
		const body = JSON.parse(await readFile(await dl.path(), 'utf8'));
		check(
			'web: it holds every brew and bag',
			body.version === 1 && body.brews?.length === 2 && body.bags?.length === 1,
			JSON.stringify(body.counts)
		);
	}
	const msg = await page
		.getByText(/Downloaded coffee-brew-log/)
		.textContent()
		.catch(() => '');
	check('web: the message names the file and counts', /2 brews and 1 bag/.test(msg), msg);
	await ctx.close();
}

// ── 2. App: the plugin gets the file, the message says where it is ──────
for (const mode of ['saved', 'shared']) {
	const { ctx, page } = await open(mode);
	const btn = page.getByRole('button', { name: /Save backup/ });
	check(`app (${mode}): the button says Save backup`, (await btn.count()) === 1);
	await btn.click();
	check(
		`app (${mode}): it says Saving… meanwhile`,
		(await page.getByRole('button', { name: /Saving…/ }).count()) === 1
	);
	await page
		.getByText(/Backup saved in Files/)
		.waitFor({ timeout: 5000 })
		.catch(() => {});
	const saved = await page.evaluate(() => window.__saved);
	check(
		`app (${mode}): the plugin got one file`,
		saved.length === 1 && saved[0].filename === NAME,
		JSON.stringify(saved.map((s) => s.filename))
	);
	const body = saved[0] ? JSON.parse(saved[0].content) : {};
	check(
		`app (${mode}): with every brew and bag`,
		body.brews?.length === 2 && body.bags?.length === 1
	);
	const msg = await page
		.getByText(/Backup saved in Files/)
		.textContent()
		.catch(() => '');
	check(
		`app (${mode}): the message says where it went`,
		/Files › Coffee Brew Log/.test(msg) && /2 brews and 1 bag/.test(msg),
		msg
	);
	check(
		`app (${mode}): the button is back`,
		await page.getByRole('button', { name: /Save backup/ }).isEnabled()
	);
	await ctx.close();
}

// ── 3. App: a failed save says so ───────────────────────────────────────
{
	const { ctx, page } = await open('fail');
	await page.getByRole('button', { name: /Save backup/ }).click();
	await page
		.getByText(/Couldn't save the backup/)
		.waitFor({ timeout: 5000 })
		.catch(() => {});
	const err = await page
		.getByText(/Couldn't save the backup/)
		.textContent()
		.catch(() => '');
	check('app (fail): the error says the backup was not saved', /disk full/.test(err), err);
	check(
		'app (fail): no success message',
		(await page.getByText(/Backup saved|Exported|Downloaded/).count()) === 0
	);
	check(
		'app (fail): the button is usable again',
		await page.getByRole('button', { name: /Save backup/ }).isEnabled()
	);
	await ctx.close();
}

await browser.close();
server.close();

const line = '-'.repeat(52);
console.log(`\nBackup — ${passed.length} passed, ${failures.length} failed\n${line}`);
for (const p of passed) console.log(`  ✓ ${p}`);
if (failures.length) {
	console.log('');
	for (const f of failures) console.log(`  ✗ ${f}`);
	console.log(`\n${line}\nFAILED`);
	process.exit(1);
}
console.log(`${line}\nOK`);
