// Verifies the layout at the iPhone Duo's logical viewports against the PRODUCTION
// build, including the live resize that folding produces and the Duo's safe-area
// insets. The WebView is the whole UI, so these are the sizes iOS hands it.
//
//   npm run build && node scripts/verify-duo-layout.mjs
//   DUO_OUT=/some/dir  … to keep the screenshots somewhere specific
//
// Geometry — MEASURED by sibling Buffy on the iOS 27.2 iPhone Duo simulator (Xcode
// 27.2, app built against the 27.2 SDK, logged from inside the WKWebView), pt @3x:
//   closed   — outer display 466×678
//   open     — inner display 951×669 LANDSCAPE, hinge down the middle (partially
//              open past the swap angle hands the WebView the same size)
//   insets   — 84 right + 34 bottom on both displays; on the outer display the
//              status area was also seen at the top instead (82 top, 0 right)
// NOT measured, kept as stress cases: the turned pose (669×951, inferred from the
// inner display's 2007×2853 framebuffer) and Split View (334pt, half of that).
//
// The page column is `mx-auto max-w-2xl` (672px). On a device with a hinge the
// native shell sets html[data-foldable] (HingePlugin.swift → src/lib/hinge.ts) and
// the column fills instead (layout.css); Chromium has no hinge, so this script sets
// the attribute itself — meaning it cannot reproduce the native timing (attribute
// after first paint, hinge status vs resize landing a beat apart). That contract
// is pinned by src/lib/hinge.test.ts and the on-device check.
//
// Chromium reports every env(safe-area-inset-*) as 0, so the server rewrites env()
// to real values in the CSS AND the JS it serves (the FABs and the confirm sheet
// carry their insets in inline styles, which live in the JS bundle).
//
// What a failure means: a horizontal scrollbar on the Duo, a column that floats
// like a phone on the unfolded display, an iPad/desktop that suddenly stops
// centring, content or a button inside a safe-area inset, or a form field small
// enough to trigger iOS focus-zoom.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const BUILD = resolve('build');
const PORT = 4361;
const OUT = process.env.DUO_OUT ?? join(tmpdir(), 'coffee-duo-verify');
const MIME = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.woff2': 'font/woff2'
};

if (!existsSync(join(BUILD, 'index.html'))) {
	console.error('build/ is missing — run `npm run build` first');
	process.exit(2);
}
await mkdir(OUT, { recursive: true });

// Insets the server bakes into env() while an inset case runs; all 0 otherwise.
let insets = { top: 0, right: 0, bottom: 0, left: 0 };
const ENV_RE = /env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g;
const rewriteEnv = (text) => text.replace(ENV_RE, (_, side) => `${insets[side]}px`);

const server = await new Promise((res) => {
	const s = createServer(async (rq, rs) => {
		try {
			const p = decodeURIComponent((rq.url || '/').split('?')[0]);
			let f = join(BUILD, p);
			if (p.endsWith('/')) f = join(f, 'index.html');
			if (!(extname(f) && existsSync(f)))
				f = existsSync(f + '.html') ? f + '.html' : join(BUILD, 'index.html');
			const ext = extname(f);
			let body = await readFile(f);
			if (ext === '.css' || ext === '.js' || ext === '.html')
				body = rewriteEnv(body.toString('utf8'));
			rs.writeHead(200, {
				'Content-Type': MIME[ext] ?? 'application/octet-stream',
				'Cache-Control': 'no-store'
			});
			rs.end(body);
		} catch {
			rs.writeHead(404);
			rs.end();
		}
	});
	s.listen(PORT, () => res(s));
});
const base = `http://localhost:${PORT}`;

const COLUMN_MAX = 672; // Tailwind max-w-2xl — every page's column
const BAG1 = '11111111-1111-4111-8111-111111111111';
const BREW1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const VIEWPORTS = [
	{ name: 'duo-outer', width: 466, height: 678, foldable: true, note: 'closed (measured)' },
	// The default unfolded pose. 951pt is above the column's 672px, so this only
	// fills because of data-foldable — the case the hinge plugin exists for.
	{
		name: 'duo-inner',
		width: 951,
		height: 669,
		foldable: true,
		note: 'open, landscape (measured)'
	},
	{
		name: 'duo-inner-turned',
		width: 669,
		height: 951,
		foldable: true,
		note: 'open, turned (unmeasured)'
	},
	{
		name: 'duo-split',
		width: 334,
		height: 951,
		foldable: true,
		note: 'Split View half (unmeasured)'
	},
	{
		name: 'wide-no-hinge',
		width: 951,
		height: 669,
		note: 'control: same width, no hinge — centres'
	},
	{ name: 'se-floor', width: 320, height: 568, note: 'control: narrowest iPhone' },
	{ name: 'iphone-393', width: 393, height: 852, note: 'control: the HIG-pass width' },
	{ name: 'desktop', width: 1280, height: 900, note: 'control: centred column' }
];

// The brew form with a bag picked: the one page that splits on the unfolded Duo
// (layout.css, .split) — the form RIGHT of the fold (the half you touch, under
// the right thumb), the bag's history left.
const SPLIT_ROUTE = `/brews/new?bagId=${BAG1}&method=espresso`;
// Below this width a foldable stays one column and the history is a sheet.
const SPLIT_MIN = 860;
// The narrowest box the form is checked in elsewhere (Split View, below). The
// form's half loses the status column and the fold gutter, and must keep this.
const FORM_MIN = 334;

const ROUTES = [
	'/',
	'/brews',
	`/brews/${BREW1}`,
	'/brews/new',
	SPLIT_ROUTE,
	`/brews/${BREW1}/edit`,
	'/bags',
	`/bags/${BAG1}`,
	'/stats',
	'/settings'
];

const failures = [];
const fail = (where, what) => {
	failures.push(`${where}: ${what}`);
	console.log(`  ✗ ${where}: ${what}`);
};

/** What the native shell does on the Duo: data-foldable on <html>, in every pose.
 *  An init script can run before <html> exists — wait for it. */
const markFoldable = () => {
	const set = () => {
		document.documentElement.dataset.foldable = '';
	};
	if (document.documentElement) return set();
	new MutationObserver((_, obs) => {
		if (!document.documentElement) return;
		obs.disconnect();
		set();
	}).observe(document, { childList: true });
};

/** A real function, not a string: page.evaluate() of an argument-less string that
 *  happens to be an arrow function returns the function object (Buffy hit this). */
const measure = () => {
	const de = document.documentElement;
	const px = (v) => parseFloat(v) || 0;
	const bs = getComputedStyle(document.body);
	const col = document.querySelector('.mx-auto.max-w-2xl');
	const fab = document.querySelector('a.fixed[class*="h-[60px]"]');
	const fr = fab ? fab.getBoundingClientRect() : null;
	const fields = [
		...document.querySelectorAll('input:not([type=file]):not([type=hidden]), textarea, select')
	].filter((f) => f.getClientRects().length > 0);
	const main = document.querySelector('.split-main');
	const aside = document.querySelector('.split-aside');
	const ar = aside ? aside.getBoundingClientRect() : null;
	const hist = [...document.querySelectorAll('button')].find(
		(b) => b.textContent.trim() === 'History'
	);
	return {
		vw: window.innerWidth,
		vh: window.innerHeight,
		scrollY: window.scrollY,
		// null on every page but the brew form
		split: main
			? {
					mainLeft: main.getBoundingClientRect().left,
					mainRight: main.getBoundingClientRect().right,
					mainPadLeft: px(getComputedStyle(main).paddingLeft),
					mainPadRight: px(getComputedStyle(main).paddingRight),
					asideShown: !!aside && getComputedStyle(aside).display !== 'none',
					aside: ar ? { left: ar.left, right: ar.right, top: ar.top, bottom: ar.bottom } : null,
					asidePadLeft: aside ? px(getComputedStyle(aside).paddingLeft) : null,
					asidePadRight: aside ? px(getComputedStyle(aside).paddingRight) : null,
					asideScrolls: aside ? aside.scrollHeight > aside.clientHeight + 1 : null,
					// present only once a bag is picked
					historyButton: hist ? getComputedStyle(hist).visibility : null
				}
			: null,
		foldable: 'foldable' in de.dataset,
		docOverflow: de.scrollWidth - de.clientWidth,
		bodyPad: { left: px(bs.paddingLeft), right: px(bs.paddingRight) },
		colWidth: col ? col.getBoundingClientRect().width : null,
		fab: fr ? { left: fr.left, rightGap: window.innerWidth - fr.right } : null,
		// smallest visible form-control font: below 16px iOS zooms on focus
		minField: fields.length
			? Math.min(...fields.map((f) => parseFloat(getComputedStyle(f).fontSize)))
			: null
	};
};

/** The two panes meet at the fold (50% of the viewport, not of the inset area):
 *  the form on the RIGHT, the history pane on the left, each 12px clear of the
 *  fold on top of its own gutter and both inside every inset. Anywhere it should
 *  not split, the aside must be gone and the History button — the way to the
 *  same content as a sheet — must be back. */
function checkSplit(where, m, splits, inset) {
	const s = m.split;
	const near = (a, b) => Math.abs(a - b) <= 0.5;
	if (!splits) {
		if (s.asideShown) fail(where, 'history pane showing where the form should be one column');
		if (s.mainPadLeft !== 0 || s.mainPadRight !== 0)
			fail(where, `form keeps the fold gutter (${s.mainPadLeft}/${s.mainPadRight}px)`);
		if (s.historyButton != null && s.historyButton !== 'visible')
			fail(where, 'History button hidden with no pane to stand in for it');
		return;
	}
	const fold = m.vw / 2;
	if (!s.asideShown || !s.aside) return fail(where, 'no history pane on the unfolded Duo');
	// the form is the RIGHT half, under the status column; the pane is the left
	if (!near(s.mainLeft, fold)) fail(where, `form starts at ${s.mainLeft}, want the fold ${fold}`);
	if (!near(s.mainRight, m.vw - inset.right))
		fail(where, `form ends at ${s.mainRight}, want ${m.vw - inset.right} (the right inset)`);
	if (!near(s.aside.left, inset.left))
		fail(where, `pane starts at ${s.aside.left}, want ${inset.left} (the left inset)`);
	if (!near(s.aside.right, fold))
		fail(where, `pane ends at ${s.aside.right}, want the fold ${fold}`);
	if (s.mainPadLeft !== 12 || s.mainPadRight !== 0)
		fail(
			where,
			`form padding ${s.mainPadLeft}/${s.mainPadRight}px, want 12/0 (clear of the fold only)`
		);
	if (s.asidePadRight !== 32 || s.asidePadLeft !== 20)
		fail(
			where,
			`pane padding ${s.asidePadLeft}/${s.asidePadRight}px, want 20/32 (its gutter; 20 + 12 at the fold)`
		);
	// what is left of the right half for the form — the reason for the 860px floor
	const room = s.mainRight - s.mainLeft - s.mainPadLeft;
	if (room < FORM_MIN - 0.5)
		fail(where, `the form has ${room}px beside the pane, below the ${FORM_MIN}px it is checked at`);
	// Pinned: at the top inset however far the form has scrolled.
	if (!near(s.aside.top, inset.top ?? 0))
		fail(where, `pane top ${s.aside.top} at scroll ${m.scrollY}, want ${inset.top ?? 0}`);
	if (s.aside.bottom > m.vh - (inset.bottom ?? 0) + 0.5)
		fail(where, `pane bottom ${s.aside.bottom} runs into the bottom inset`);
	if (s.historyButton != null && s.historyButton !== 'hidden')
		fail(where, 'History button showing beside the pane it would duplicate');
}

/** `foldable` is what the CASE says the device is — never read back from the page,
 *  or a lost data-foldable would quietly turn "must fill" into "may centre". */
function check(where, m, foldable, inset = { left: 0, right: 0 }) {
	if (m.foldable !== foldable)
		fail(where, foldable ? 'data-foldable missing' : 'data-foldable set on a hinge-less case');
	if (m.docOverflow > 0) fail(where, `page scrolls horizontally by ${m.docOverflow}px`);
	// Body pads exactly the inset sides, never mirrored (the Duo's status column
	// takes ONE edge). Global rule: with no inset it is 0 and changes nothing.
	if (m.bodyPad.left !== inset.left || m.bodyPad.right !== inset.right)
		fail(
			where,
			`body padding ${m.bodyPad.left}/${m.bodyPad.right}, want ${inset.left}/${inset.right}`
		);
	if (m.colWidth == null) return fail(where, 'no .mx-auto.max-w-2xl column');
	const room = m.vw - inset.left - inset.right;
	// The brew form is the right HALF on the unfolded Duo: from the fold to the
	// right inset.
	const splits = m.split != null && foldable && m.vw >= SPLIT_MIN;
	const want = splits ? m.vw / 2 - inset.right : foldable ? room : Math.min(room, COLUMN_MAX);
	if (Math.abs(m.colWidth - want) > 0.5)
		fail(
			where,
			`column ${m.colWidth}px, want ${want}px (${splits ? 'right half, from the fold' : foldable ? 'fill (data-foldable)' : room <= COLUMN_MAX ? 'fill' : 'centre at max-w-2xl'})`
		);
	if (m.split) checkSplit(where, m, splits, inset);
	if (m.fab) {
		if (m.fab.left < inset.left) fail(where, `FAB left edge ${m.fab.left} inside the left inset`);
		if (m.fab.rightGap < inset.right + 20 - 0.5)
			fail(where, `FAB ${m.fab.rightGap}px from the right edge, want ≥ ${inset.right + 20}`);
	}
	if (m.minField != null && m.minField < 16)
		fail(where, `a form field is ${m.minField}px — iOS zooms on focus below 16px`);
}

/** Navigate and wait until the page has RENDERED its column — pages show a
 *  "Loading…" line while IndexedDB answers, and a fixed sleep measured that line
 *  instead of the page on a loaded machine (a false "no column" failure). */
async function gotoRendered(page, route) {
	await page.goto(base + route, { waitUntil: 'networkidle' });
	await page.waitForSelector('.mx-auto.max-w-2xl', { timeout: 15000 }).catch(() => {});
	await page.waitForTimeout(150);
}

async function seed(page) {
	await page.goto(base + '/', { waitUntil: 'networkidle' });
	await page.evaluate(
		async ({ BAG1, BREW1 }) => {
			const db = await new Promise((res, rej) => {
				const req = indexedDB.open('CoffeeBrewLog');
				req.onsuccess = () => res(req.result);
				req.onerror = () => rej(req.error);
			});
			const day = 86_400_000;
			const iso = (ago) => new Date(Date.now() - ago).toISOString();
			const bag = {
				id: BAG1,
				name: 'Worka Sakaro',
				roaster: 'Sey Coffee',
				origin: 'Ethiopia',
				process: 'washed',
				roastLevel: 'light',
				weightGrams: 250,
				roastedAt: iso(8 * day).slice(0, 10),
				notes: 'Bergamot, jasmine, white peach.',
				createdAt: iso(9 * day)
			};
			const names = [
				'Worka Sakaro',
				'La Esperanza',
				'Bourbon Barrel Blend',
				'Hayes Valley',
				'Gedeb Natural',
				'El Diamante'
			];
			const brews = names.map((n, i) => ({
				id: i === 0 ? BREW1 : crypto.randomUUID(),
				method: 'espresso',
				coffeeName: n,
				bagId: i === 0 ? BAG1 : undefined,
				doseGrams: 18,
				yieldGrams: 36 + i,
				brewTimeSeconds: 26 + i,
				grindSetting: '2.5',
				notes: i === 0 ? 'Floral, long finish.' : '',
				rating: (i % 5) + 1,
				brewedAt: iso(i * day),
				createdAt: iso(i * day),
				updatedAt: iso(i * day)
			}));
			await new Promise((res, rej) => {
				const tx = db.transaction(['bags', 'brews'], 'readwrite');
				tx.objectStore('bags').clear();
				tx.objectStore('brews').clear();
				tx.objectStore('bags').put(bag);
				for (const b of brews) tx.objectStore('brews').put(b);
				tx.oncomplete = () => res();
				tx.onerror = () => rej(tx.error);
			});
			db.close();
		},
		{ BAG1, BREW1 }
	);
}

const browser = await chromium.launch();
try {
	const contexts = {};
	for (const foldable of [false, true]) {
		const ctx = await browser.newContext({
			viewport: { width: 393, height: 852 },
			colorScheme: 'light',
			serviceWorkers: 'block'
		});
		if (foldable) await ctx.addInitScript(markFoldable);
		const page = await ctx.newPage();
		page.on('pageerror', (e) => fail(`pageerror${foldable ? ' (foldable)' : ''}`, e.message));
		await seed(page);
		contexts[foldable] = page;
	}

	// ── Static pass: every route at every viewport ──────────────────────────
	for (const vp of VIEWPORTS) {
		console.log(`── ${vp.name} ${vp.width}×${vp.height} (${vp.note})`);
		const page = contexts[!!vp.foldable];
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const route of ROUTES) {
			await gotoRendered(page, route);
			check(`${vp.name} ${route}`, await page.evaluate(measure), !!vp.foldable);
			const slug = route === '/' ? 'home' : route.replace(/[^a-z0-9]+/gi, '-').slice(1, 30);
			await page.screenshot({ path: join(OUT, `${vp.name}--${slug}.png`) });
		}
	}

	// ── Fold walk: the Duo resizes continuously; data-foldable stays put ─────
	// The simulator produced closed → open → partially open → closed; partially
	// open is the same 951×669 as open. Then the two UNMEASURED poses, then closed.
	// Walked twice: on /brews, and on the brew form, where the split has to
	// appear and go again with the width alone — nothing may cache a pose.
	for (const walkRoute of ['/brews', SPLIT_ROUTE]) {
		console.log(`── fold walk on ${walkRoute} (no reloads)`);
		const page = contexts[true];
		await page.setViewportSize({ width: 466, height: 678 });
		await gotoRendered(page, walkRoute);
		await page.evaluate(() => window.scrollTo(0, 300));
		for (const [w, h, label] of [
			[466, 678, 'closed'],
			[951, 669, 'open'],
			[669, 951, 'open turned'],
			[334, 951, 'split view'],
			[466, 678, 'closed again']
		]) {
			await page.setViewportSize({ width: w, height: h });
			await page.waitForTimeout(300);
			const m = await page.evaluate(measure);
			check(`fold→${label} ${w}×${h}`, m, true);
			console.log(
				`   ${label.padEnd(13)} column=${m.colWidth}px overflow=${m.docOverflow}` +
					(m.split ? ` pane=${m.split.asideShown ? 'shown' : 'hidden'}` : '')
			);
			const tag = walkRoute === '/brews' ? '' : 'form-';
			await page.screenshot({
				path: join(OUT, `fold-${tag}${label.replace(/\s+/g, '-')}.png`)
			});
		}
	}

	// ── A history sheet opened folded must not survive unfolding ────────────
	// The sheet and the pane show the same thing. Opened on the outer display
	// and left up, the sheet would sit across the fold over a dimmed pane, so
	// the page closes it when the pane appears — and the scroll lock has to go
	// with it, or the form is stuck. Folding again must not bring it back.
	{
		console.log('── history sheet across a fold');
		const where = 'history sheet, opened folded then unfolded';
		const page = contexts[true];
		await page.setViewportSize({ width: 466, height: 678 });
		await gotoRendered(page, SPLIT_ROUTE);
		await page.getByRole('button', { name: 'History' }).click();
		const sheet = page.locator('[role="dialog"]');
		await sheet.waitFor({ state: 'visible', timeout: 3000 });
		await page.setViewportSize({ width: 951, height: 669 });
		const closed = await sheet.waitFor({ state: 'detached', timeout: 3000 }).then(
			() => true,
			() => false
		);
		if (!closed) {
			fail(where, 'the sheet is still up, over the pane that shows the same history');
			await page.keyboard.press('Escape');
			await sheet.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
		}
		const after = await page.evaluate(() => ({
			locked: document.body.style.overflow === 'hidden',
			pane: getComputedStyle(document.querySelector('.split-aside')).display !== 'none'
		}));
		if (!after.pane) fail(where, 'no history pane after unfolding');
		if (after.locked) fail(where, 'the page is still scroll-locked after the sheet closed');
		await page.setViewportSize({ width: 466, height: 678 });
		await page.waitForTimeout(400);
		const back = await sheet.count();
		if (back) fail(where, 'the sheet came back on folding again');
		console.log(
			`   sheet ${closed ? 'closed' : 'STILL UP'} on unfolding, pane ${after.pane ? 'shown' : 'missing'}, scroll ${after.locked ? 'LOCKED' : 'free'}, folded again: ${back ? 'sheet back' : 'no sheet'}`
		);
	}

	// ── A shelf of bags ─────────────────────────────────────────────────────
	// Eleven bags in use and one archived, for the two places a bag is chosen
	// from: the picker's list (every pose) and the unfolded Duo's pane. ORDER is
	// what both must show — last used first, a bag never brewed from counting as
	// used when it was added.
	// name, added (hours ago), last brewed (hours ago), extra
	const SHELF = [
		['Worka Sakaro', 960, 2],
		['La Esperanza', 720, 26],
		['Gedeb Natural', 600, 216],
		['El Diamante', 480, 72],
		['Hayes Valley', 360, null],
		['Bourbon Barrel Blend', 290, 288],
		['Kayon Mountain', 240, 50],
		['Finca Deborah', 190, 144],
		['Halo Beriti', 120, 119],
		['Santa Felisa', 40, null],
		['Chelbesa', 12, null],
		['Old Decaf', 1000, 1, { archived: true }]
	];
	const ORDER = [
		'Worka Sakaro',
		'Chelbesa',
		'La Esperanza',
		'Santa Felisa',
		'Kayon Mountain',
		'El Diamante',
		'Halo Beriti',
		'Finca Deborah',
		'Gedeb Natural',
		'Bourbon Barrel Blend',
		'Hayes Valley'
	];
	/** Chromium has no on-screen keyboard: a stand-in visualViewport shrinks
	 *  instead, reporting what Safari on iOS 26.5 was measured to report (see
	 *  the picker section below). window.__keyboard(h) raises or drops it. */
	const fakeKeyboard = () => {
		let k = 0;
		const t = new EventTarget();
		for (const [key, get] of Object.entries({
			offsetTop: () => Math.min(scrollY, k),
			offsetLeft: () => 0,
			pageTop: () => scrollY,
			pageLeft: () => 0,
			scale: () => 1,
			width: () => innerWidth,
			height: () => innerHeight - k
		}))
			Object.defineProperty(t, key, { get });
		Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => t });
		window.__keyboard = (h) => {
			k = h;
			t.dispatchEvent(new Event('resize'));
		};
	};
	const seedShelf = (page) =>
		page.evaluate(async (SHELF) => {
			const db = await new Promise((res, rej) => {
				const req = indexedDB.open('CoffeeBrewLog');
				req.onsuccess = () => res(req.result);
				req.onerror = () => rej(req.error);
			});
			const iso = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
			const bags = SHELF.map(([name, added, , extra]) => ({
				id: crypto.randomUUID(),
				name,
				roaster: 'Sey Coffee',
				origin: 'Ethiopia',
				process: 'washed',
				weightGrams: 250,
				roastedAt: iso(added + 48).slice(0, 10),
				createdAt: iso(added),
				...extra
			}));
			const brews = SHELF.flatMap(([name, , last], i) =>
				last == null
					? []
					: [
							{
								id: crypto.randomUUID(),
								method: 'espresso',
								coffeeName: name,
								bagId: bags[i].id,
								doseGrams: 18,
								yieldGrams: 36,
								brewTimeSeconds: 28,
								grindSetting: '2.5',
								notes: '',
								brewedAt: iso(last),
								createdAt: iso(last),
								updatedAt: iso(last)
							}
						]
			);
			await new Promise((res, rej) => {
				const tx = db.transaction(['bags', 'brews'], 'readwrite');
				tx.objectStore('bags').clear();
				tx.objectStore('brews').clear();
				for (const b of bags) tx.objectStore('bags').put(b);
				for (const b of brews) tx.objectStore('brews').put(b);
				tx.oncomplete = () => res();
				tx.onerror = () => rej(tx.error);
			});
			db.close();
		}, SHELF);

	// ── The bag picker with a shelf of bags ─────────────────────────────────
	// The list under the coffee field holds every bag in use, the one last
	// brewed from on top, and scrolls. Under a keyboard it must still end above
	// the keyboard, with the last bag and "Add a new bag" in reach — the new-brew
	// page is too short to scroll that far by itself, so the picker borrows room
	// below it and has to hand it back. Chromium has no on-screen keyboard: a
	// stand-in visualViewport shrinks instead (the heights are stand-ins too),
	// and it reports what Safari on iOS 26.5 was MEASURED to report under a real
	// keyboard: pageTop is the scroll position, and offsetTop is not 0 — it
	// grows with the scroll, up to the keyboard's height. The first picker
	// passed here against a stand-in that said 0, then on a phone counted the
	// scroll twice: the list ran under the keyboard, and a deleted search left
	// one row. What WebKit does while a real keyboard animates in is still an
	// on-device check; the numbers it settles on are no longer a guess.
	{
		console.log('── bag picker: every bag, recent first, clear of a keyboard');
		const r1 = (n) => Math.round(n * 10) / 10;
		const PICKER_CASES = [
			{
				name: 'iphone',
				w: 393,
				h: 852,
				keyboard: 336,
				inset: { top: 59, right: 0, bottom: 34, left: 0 }
			},
			{
				name: 'duo-outer-top',
				w: 466,
				h: 678,
				keyboard: 300,
				foldable: true,
				inset: { top: 82, right: 0, bottom: 34, left: 0 }
			},
			{
				name: 'duo-inner',
				w: 951,
				h: 669,
				keyboard: 320,
				foldable: true,
				inset: { top: 0, right: 84, bottom: 34, left: 0 }
			}
		];
		const state = () => {
			const box = document.getElementById('bag-listbox');
			if (!box) return null;
			const opts = [...box.querySelectorAll('[role="option"]')];
			const rows = opts.slice(0, -1);
			const list = rows[0]?.parentElement;
			const last = rows.at(-1)?.getBoundingClientRect();
			const vv = window.visualViewport;
			return {
				names: rows.map((o) => o.querySelector('.font-display')?.textContent.trim()),
				scrolls: list ? list.scrollHeight > list.clientHeight + 1 : false,
				listHeight: list?.clientHeight ?? 0,
				rowHeight: rows[0]?.offsetHeight ?? 0,
				content: list?.scrollHeight ?? 0,
				boxTop: box.getBoundingClientRect().top,
				boxHeight: box.offsetHeight,
				fieldBottom: document
					.querySelector('input[role="combobox"]')
					.parentElement.getBoundingClientRect().bottom,
				boxBottom: box.getBoundingClientRect().bottom,
				addBottom: opts.at(-1).getBoundingClientRect().bottom,
				fieldTop: document
					.querySelector('input[role="combobox"]')
					.parentElement.getBoundingClientRect().top,
				visibleBottom: vv.pageTop - scrollY + vv.height,
				last: last && {
					x: last.left + last.width / 2,
					y: last.top + last.height / 2,
					bottom: last.bottom
				}
			};
		};
		for (const c of PICKER_CASES) {
			const where = `picker ${c.name}`;
			insets = c.inset;
			const ctx = await browser.newContext({
				viewport: { width: c.w, height: c.h },
				colorScheme: 'light',
				serviceWorkers: 'block',
				hasTouch: true
			});
			await ctx.addInitScript(fakeKeyboard);
			if (c.foldable) await ctx.addInitScript(markFoldable);
			const page = await ctx.newPage();
			page.on('pageerror', (e) => fail(`pageerror (${where})`, e.message));
			await page.goto(base + '/', { waitUntil: 'networkidle' });
			await seedShelf(page);
			await gotoRendered(page, '/brews/new');
			await page.locator('input[role="combobox"]').tap();
			await page.waitForSelector('#bag-listbox', { timeout: 3000 }).catch(() => {});
			await page.waitForTimeout(600);
			const open = await page.evaluate(state);
			if (!open) {
				fail(where, 'tapping the coffee field did not open the list');
				await ctx.close();
				continue;
			}
			if (open.names.join('|') !== ORDER.join('|'))
				fail(
					where,
					`lists ${open.names.length} bags [${open.names.join(', ')}], want all ${ORDER.length} in use, last used first`
				);
			if (!open.scrolls) fail(where, 'the list does not scroll');
			if (open.addBottom > c.h - c.inset.bottom + 0.5)
				fail(where, `"Add a new bag" ends at ${r1(open.addBottom)}, inside the bottom inset`);

			await page.evaluate((k) => window.__keyboard(k), c.keyboard);
			await page.waitForTimeout(900);
			const up = await page.evaluate(state);
			if (up.boxBottom > up.visibleBottom + 0.5)
				fail(
					where,
					`with a keyboard up the list ends at ${r1(up.boxBottom)}, ${r1(up.boxBottom - up.visibleBottom)}px under it`
				);
			if (up.fieldTop < c.inset.top + 36 - 0.5)
				fail(where, `the field was pushed to ${r1(up.fieldTop)}, its label under the top inset`);
			// Ending above the keyboard is not enough: a list squeezed to one row
			// does that too. With the field as high as it may go — under its label,
			// under the top inset — this many rows fit, and that many must show.
			// (It is the borrowed room that lets the page rise that far.)
			const fits = Math.min(
				up.rowHeight * 4.5,
				up.content,
				up.visibleBottom -
					8 -
					(c.inset.top + 36 + (up.fieldBottom - up.fieldTop)) -
					(up.boxTop - up.fieldBottom) -
					(up.boxHeight - up.listHeight)
			);
			if (up.listHeight < fits - 1)
				fail(
					where,
					`with a keyboard up the list shows ${r1(up.listHeight / up.rowHeight)} rows where ${r1(fits / up.rowHeight)} fit — the page did not rise far enough`
				);
			await page.evaluate((k) => {
				const d = document.createElement('div');
				d.id = '__keyboard';
				d.textContent = 'keyboard (stand-in)';
				d.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${k}px;z-index:99999;pointer-events:none;background:rgba(58,58,60,.93);color:#fff;font:600 13px sans-serif;display:grid;place-items:center`;
				document.body.append(d);
			}, c.keyboard);
			await page.screenshot({ path: join(OUT, `picker-${c.name}--keyboard.png`) });

			// A search typed, the page moved while the list is one row long, the
			// search deleted: every bag is back, and so are its rows — the page
			// goes back up for them. (The report from a phone: "one bag is still
			// there after I delete the search".)
			await page.keyboard.type('ged', { delay: 40 });
			await page.waitForTimeout(400);
			const narrowed = await page.evaluate(state);
			if (narrowed.names.join('|') !== 'Gedeb Natural')
				fail(where, `typing "ged" lists [${narrowed.names.join(', ')}], want Gedeb Natural alone`);
			await page.evaluate(() => window.scrollBy(0, -150));
			await page.waitForTimeout(400);
			for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace', { delay: 40 });
			await page.waitForTimeout(900);
			const cleared = await page.evaluate(state);
			if (cleared.names.length !== ORDER.length)
				fail(
					where,
					`the search deleted, ${cleared.names.length} bags are listed, want ${ORDER.length}`
				);
			if (cleared.listHeight < fits - 1)
				fail(
					where,
					`the search deleted, the list shows ${r1(cleared.listHeight / cleared.rowHeight)} rows where ${r1(fits / cleared.rowHeight)} fit`
				);
			if (cleared.boxBottom > cleared.visibleBottom + 0.5)
				fail(
					where,
					`the search deleted, the list ends ${r1(cleared.boxBottom - cleared.visibleBottom)}px under the keyboard`
				);

			// the far end of the list: in reach, and a tap on it picks that bag
			await page.evaluate(() => {
				document.querySelector('#bag-listbox [role="option"]').parentElement.scrollTop = 1e6;
			});
			await page.waitForTimeout(150);
			const far = await page.evaluate(state);
			let picked = null;
			if (far.last.bottom > far.visibleBottom + 0.5)
				fail(where, 'the last bag cannot be scrolled clear of the keyboard');
			else {
				await page.touchscreen.tap(far.last.x, far.last.y);
				await page.waitForTimeout(50);
				await page.evaluate(() => {
					window.__keyboard(0);
					document.getElementById('__keyboard')?.remove();
				});
				await page.waitForTimeout(1300);
				picked = await page.evaluate(
					() =>
						document
							.querySelector('button[aria-label="Clear selection"]')
							?.parentElement.querySelector('.font-display')
							?.textContent.trim() ?? null
				);
				if (picked !== ORDER.at(-1))
					fail(where, `tapping the last bag picked ${picked ?? 'nothing'}, want ${ORDER.at(-1)}`);
				// the room borrowed below the page goes back, and the page with it
				const rest = await page.evaluate(() => ({
					borrowed:
						document.documentElement.scrollHeight -
						(document.body.getBoundingClientRect().bottom + scrollY),
					past: scrollY - (document.documentElement.scrollHeight - innerHeight)
				}));
				if (rest.borrowed > 1)
					fail(
						where,
						`the page is still ${r1(rest.borrowed)}px longer than its content after picking`
					);
				if (rest.past > 1)
					fail(where, `the page rests ${r1(rest.past)}px past its end after picking`);
			}
			console.log(
				`   ${c.name}: ${open.names.length} bags, first ${open.names[0]}; keyboard ${c.keyboard} → ${r1(up.listHeight / up.rowHeight)} rows show, ending ${r1(up.visibleBottom - up.boxBottom)}px above it, field at ${r1(up.fieldTop)}; picked ${picked ?? '—'}`
			);
			await ctx.close();
		}
		insets = { top: 0, right: 0, bottom: 0, left: 0 };
	}

	// ── The unfolded Duo's pane: the bags, then the chosen bag's history ─────
	// With no coffee chosen the pane is the list to choose one from — the same
	// bags in the same order as the picker's list (both are held to ORDER), so
	// the one-column poses, which have no pane, are not missing a feature. A tap
	// chooses with no keyboard and the pane turns to that bag's history;
	// "‹ Coffees" brings the list back with the bag still held, marked and in
	// sight; another bag can be taken from the list; clearing the coffee on the
	// form brings the list back; and a bag picked here while the picker's own
	// list is open under a keyboard closes that list and hands back the room it
	// borrowed. Swapping the view takes the focus along for a keyboard and
	// leaves it alone for a finger: Safari on iOS 26.5 was SEEN to ring
	// "‹ Coffees" when it was focused from script after a tap, which Chromium
	// does not show — so what is held here is that a tap moves no focus at all.
	// Quick mode has no list: its bag came with the link.
	{
		console.log('── pane: the bag list, a tap to choose, the way back');
		const r1 = (n) => Math.round(n * 10) / 10;
		const PANE_CASES = [
			// measured, open
			{ name: 'duo-inner', w: 951, h: 669, keyboard: 320 },
			// the split's floor: the narrowest the pane ever is
			{ name: 'duo-split-floor', w: 860, h: 669, keyboard: 320 }
		];
		const PANE_INSET = { top: 0, right: 84, bottom: 34, left: 0 };
		const pane = () => {
			const aside = document.querySelector('.split-aside');
			if (!aside || getComputedStyle(aside).display === 'none') return null;
			const rect = (el) => {
				const r = el.getBoundingClientRect();
				return {
					left: r.left,
					right: r.right,
					top: r.top,
					bottom: r.bottom,
					x: r.left + r.width / 2,
					y: r.top + r.height / 2,
					h: r.height
				};
			};
			const name = (el) => el.querySelector('.font-display')?.textContent.trim();
			const rows = [...aside.querySelectorAll('li > button')];
			const marked = aside.querySelector('[aria-current="true"]');
			const back = aside.querySelector('[data-pane-back]');
			const active = document.activeElement;
			return {
				...rect(aside),
				label: aside.getAttribute('aria-label'),
				names: rows.map(name),
				rows: rows.map(rect),
				marked: marked ? { name: name(marked), ...rect(marked) } : null,
				back: back ? { text: back.textContent.trim(), ...rect(back) } : null,
				title: aside.querySelector('h2')?.textContent.trim() ?? null,
				says: aside.textContent.replace(/\s+/g, ' ').trim().slice(0, 90),
				scrollTop: aside.scrollTop,
				scrolls: aside.scrollHeight > aside.clientHeight + 1,
				pageY: scrollY,
				// what the form holds: the picker's chip
				chip:
					document
						.querySelector('button[aria-label="Clear selection"]')
						?.parentElement.querySelector('.font-display')
						?.textContent.trim() ?? null,
				typing: !!active && ['INPUT', 'TEXTAREA'].includes(active.tagName),
				focusInPane: !!active && aside.contains(active),
				focusOn: !active
					? null
					: active === back
						? 'back'
						: active === marked
							? 'marked'
							: aside.contains(active)
								? 'pane'
								: active.tagName,
				pickerOpen: !!document.getElementById('bag-listbox'),
				borrowed:
					document.documentElement.scrollHeight -
					(document.body.getBoundingClientRect().bottom + scrollY),
				past: scrollY - (document.documentElement.scrollHeight - innerHeight)
			};
		};
		const paneTo = (page, top) =>
			page.evaluate((t) => {
				document.querySelector('.split-aside').scrollTop = t;
			}, top);
		insets = PANE_INSET;
		for (const c of PANE_CASES) {
			const where = `pane ${c.name}`;
			const fold = c.w / 2;
			const floor = c.h - PANE_INSET.bottom;
			const ctx = await browser.newContext({
				viewport: { width: c.w, height: c.h },
				colorScheme: 'light',
				serviceWorkers: 'block',
				hasTouch: true
			});
			await ctx.addInitScript(fakeKeyboard);
			await ctx.addInitScript(markFoldable);
			const page = await ctx.newPage();
			page.on('pageerror', (e) => fail(`pageerror (${where})`, e.message));
			await page.goto(base + '/', { waitUntil: 'networkidle' });
			await seedShelf(page);
			await gotoRendered(page, '/brews/new');
			await page.waitForTimeout(250);

			// the list
			const list = await page.evaluate(pane);
			if (!list) {
				fail(where, 'no pane on the unfolded Duo');
				await ctx.close();
				continue;
			}
			if (list.names.join('|') !== ORDER.join('|'))
				fail(
					where,
					`the pane lists ${list.names.length} bags [${list.names.join(', ')}], want the picker's ${ORDER.length}, last used first — "${list.says}"`
				);
			if (list.names.length === 0) {
				await ctx.close();
				continue;
			}
			if (list.label !== 'Coffees')
				fail(where, `the pane is labelled "${list.label}" while it lists the bags`);
			if (list.marked) fail(where, `${list.marked.name} is marked with no coffee chosen`);
			if (!list.scrolls) fail(where, `${ORDER.length} bags do not scroll inside the pane`);
			// each row inside the pane's own gutters: 20 from the left inset, and
			// 32 from the fold (20 + the 12 that keeps controls out of the curve)
			const out = list.rows.filter(
				(r) => r.left < PANE_INSET.left + 20 - 0.5 || r.right > fold - 32 + 0.5
			);
			if (out.length)
				fail(
					where,
					`${out.length} rows run ${r1(out[0].left)}–${r1(out[0].right)}, outside the pane's ${PANE_INSET.left + 20}–${fold - 32}`
				);
			const low = Math.min(...list.rows.map((r) => r.h));
			if (low < 44) fail(where, `a bag's row is ${r1(low)}px tall, under the 44pt touch floor`);
			await page.screenshot({ path: join(OUT, `pane-${c.name}--list.png`) });

			// the far end: in reach above the bottom inset, and the page stays put
			await paneTo(page, 1e6);
			await page.waitForTimeout(150);
			const far = await page.evaluate(pane);
			const last = far.rows.at(-1);
			if (last.bottom > floor + 0.5)
				fail(where, `the last bag ends at ${r1(last.bottom)}, under the bottom inset (${floor})`);
			if (far.pageY !== 0) fail(where, `scrolling the pane moved the page to ${far.pageY}`);

			// a tap chooses: the form holds the bag, the pane shows its history —
			// from its top, though the list was left at its far end. (A history
			// shorter than the pane cannot be anywhere else; this one is made long.)
			const tall = await page.addStyleTag({
				content: '.split-aside h2 { margin-bottom: 1400px !important; }'
			});
			await page.touchscreen.tap(last.x, Math.min(last.y, floor - 8));
			await page.waitForTimeout(350);
			const chosen = await page.evaluate(pane);
			await tall.evaluate((el) => el.remove());
			await page.waitForTimeout(100);
			const LAST = ORDER.at(-1);
			if (chosen.chip !== LAST)
				fail(
					where,
					`tapping ${LAST} in the pane left the form holding ${chosen.chip ?? 'nothing'}`
				);
			if (chosen.title !== LAST || chosen.names.length)
				fail(where, `after the tap the pane shows "${chosen.says}", want ${LAST}'s history`);
			if (chosen.label !== 'Bag history')
				fail(where, `the pane is labelled "${chosen.label}" while it shows a history`);
			if (chosen.scrollTop !== 0)
				fail(where, `the history opens ${chosen.scrollTop}px down, where the list was left`);
			if (chosen.typing)
				fail(where, 'the tap left a text field focused — a keyboard would come up');
			if (chosen.focusOn === 'back')
				fail(where, 'the tap moved the focus to "Coffees" — WebKit draws a ring round it');
			await page.screenshot({ path: join(OUT, `pane-${c.name}--history.png`) });
			if (chosen.back?.text !== 'Coffees') {
				fail(where, 'no "Coffees" control in the pane to go back to the list');
				await ctx.close();
				continue;
			}
			if (chosen.back.left < PANE_INSET.left + 20 - 0.5 || chosen.back.right > fold - 32 + 0.5)
				fail(
					where,
					`"Coffees" runs ${r1(chosen.back.left)}–${r1(chosen.back.right)}, outside the pane`
				);

			// back: the list again, the bag still held, marked and in sight
			await page.touchscreen.tap(chosen.back.x, chosen.back.y);
			await page.waitForTimeout(350);
			const again = await page.evaluate(pane);
			if (again.names.length !== ORDER.length)
				fail(where, `"Coffees" shows ${again.names.length} bags, want ${ORDER.length}`);
			if (again.chip !== LAST)
				fail(
					where,
					`"Coffees" left the form holding ${again.chip ?? 'nothing'}, want ${LAST} kept`
				);
			if (again.marked?.name !== LAST)
				fail(where, `back in the list ${again.marked?.name ?? 'nothing'} is marked, want ${LAST}`);
			else if (again.marked.top < again.top - 0.5 || again.marked.bottom > floor + 0.5)
				fail(
					where,
					`the marked bag is at ${r1(again.marked.top)}–${r1(again.marked.bottom)}, out of sight (pane ${r1(again.top)}–${floor})`
				);
			if (again.focusOn === 'marked')
				fail(where, 'the tap on "Coffees" moved the focus to the marked bag');
			if (again.names.length === 0) {
				await ctx.close();
				continue;
			}
			await page.screenshot({ path: join(OUT, `pane-${c.name}--list-marked.png`) });

			// another bag, from the list
			await paneTo(page, 0);
			await page.waitForTimeout(120);
			const top = await page.evaluate(pane);
			await page.touchscreen.tap(top.rows[0].x, top.rows[0].y);
			await page.waitForTimeout(350);
			const changed = await page.evaluate(pane);
			if (changed.chip !== ORDER[0] || changed.title !== ORDER[0])
				fail(
					where,
					`tapping ${ORDER[0]} in the list: the form holds ${changed.chip ?? 'nothing'}, the pane shows ${changed.title ?? 'no history'}`
				);

			// cleared on the form: the list again, nothing marked
			await page.locator('button[aria-label="Clear selection"]').tap();
			await page.waitForTimeout(450);
			const cleared = await page.evaluate(pane);
			if (cleared.names.length !== ORDER.length || cleared.marked)
				fail(
					where,
					`with the coffee cleared the pane shows ${cleared.names.length} bags${cleared.marked ? `, ${cleared.marked.name} still marked` : ''}`
				);

			// From the keyboard the focus goes with the view: Tab to a bag, Enter,
			// and it is on "Coffees"; Enter again, and it is on the marked bag —
			// not dropped at the top of the page with the control that was removed.
			if (cleared.pickerOpen) {
				await page.keyboard.press('Escape');
				await page.waitForTimeout(250);
			}
			await page.evaluate(() => {
				document.querySelectorAll('.split-aside li > button')[1].focus();
			});
			await page.keyboard.press('Tab');
			await page.keyboard.press('Enter');
			await page.waitForTimeout(350);
			const keyed = await page.evaluate(pane);
			if (keyed.chip !== ORDER[2] || keyed.title !== ORDER[2])
				fail(
					where,
					`Enter on ${ORDER[2]}: the form holds ${keyed.chip}, the pane shows ${keyed.title}`
				);
			if (keyed.focusOn !== 'back')
				fail(
					where,
					`a bag chosen from the keyboard left the focus on ${keyed.focusOn ?? 'nothing'}, want "Coffees"`
				);
			await page.keyboard.press('Enter');
			await page.waitForTimeout(350);
			const keyedBack = await page.evaluate(pane);
			if (keyedBack.marked?.name !== ORDER[2] || keyedBack.focusOn !== 'marked')
				fail(
					where,
					`"Coffees" from the keyboard: ${keyedBack.marked?.name ?? 'nothing'} is marked and the focus is on ${keyedBack.focusOn ?? 'nothing'}, want it on ${ORDER[2]}`
				);

			// A bag set from the pane while the picker's own list is open under a
			// keyboard. A tap on the pane blurs the field, and that blur closes
			// the list (measured in Safari on iOS 26.5) — but a bag can be set
			// with no blur at all, and then the picker must close because it holds
			// one. So the blur is swallowed here and the row is click()ed: the
			// list has to go, and the room it borrowed with it.
			await page.locator('button[aria-label="Clear selection"]').tap();
			await page.waitForTimeout(450);
			// The step needs a page too short to bring the coffee field up to the
			// top of what the keyboard leaves, so that the picker has to borrow room
			// below it. On the inner display the espresso form outgrew that when the
			// brew timer arrived (+68px), so the timer is taken out for this step —
			// the hand-back is what is under test, not the form. (Cutting the form
			// at the coffee field instead goes too far: a page shorter than the
			// viewport reads as "borrowed" in the measure below.)
			await page.evaluate(() => {
				const t = document.querySelector('[data-brew-timer]');
				t.setAttribute('data-gate-cut', '');
				t.style.display = 'none';
			});
			if (!(await page.evaluate(pane)).pickerOpen)
				await page.locator('input[role="combobox"]').tap();
			await page.waitForSelector('#bag-listbox', { timeout: 3000 }).catch(() => {});
			await page.evaluate((k) => window.__keyboard(k), c.keyboard);
			await page.waitForTimeout(900);
			const under = await page.evaluate(pane);
			if (!under.pickerOpen) fail(where, 'the picker did not open beside the pane');
			if (under.borrowed < 1)
				fail(where, 'the picker borrowed no room under a keyboard — nothing to hand back');
			await page.evaluate(() => {
				addEventListener('blur', (e) => e.stopImmediatePropagation(), true);
				document.querySelectorAll('.split-aside li > button')[1].click();
			});
			await page.waitForTimeout(100);
			const shut = await page.evaluate(pane);
			if (shut.chip !== ORDER[1])
				fail(where, `a bag set in the pane beside the open picker: the form holds ${shut.chip}`);
			await page.evaluate(() => window.__keyboard(0));
			await page.waitForTimeout(1300);
			const rest = await page.evaluate(pane);
			if (rest.borrowed > 1)
				fail(
					where,
					`a bag set from the pane left the picker's list open behind the chip: the page is still ${r1(rest.borrowed)}px longer than its content`
				);
			if (rest.past > 1)
				fail(where, `the page rests ${r1(rest.past)}px past its end after the pick`);
			await page.evaluate(() => {
				for (const n of document.querySelectorAll('[data-gate-cut]')) {
					n.removeAttribute('data-gate-cut');
					n.style.display = '';
				}
			});

			// quick mode: its bag is fixed — the history, and no list to change it
			const quickId = await page.evaluate(async (name) => {
				const db = await new Promise((res) => {
					const req = indexedDB.open('CoffeeBrewLog');
					req.onsuccess = () => res(req.result);
				});
				const bags = await new Promise((res) => {
					const req = db.transaction('bags').objectStore('bags').getAll();
					req.onsuccess = () => res(req.result);
				});
				db.close();
				return bags.find((b) => b.name === name)?.id;
			}, ORDER[0]);
			await gotoRendered(page, `/brews/new?quick=1&bagId=${quickId}&method=espresso`);
			await page.waitForTimeout(250);
			const quick = await page.evaluate(pane);
			if (quick?.title !== ORDER[0] || quick.names.length || quick.back)
				fail(
					where,
					`quick mode: the pane shows "${quick?.says}"${quick?.back ? ' with a way back to the list' : ''}, want ${ORDER[0]}'s history alone`
				);

			console.log(
				`   ${c.name}: ${list.names.length} bags in the pane ${r1(list.left)}–${r1(list.right)}, rows ${r1(low)}px; picked ${chosen.chip}, back with ${again.marked?.name ?? '—'} marked at ${r1(again.marked?.top ?? 0)}; focus follows the keyboard only; picker closed by a bag from the pane`
			);
			await ctx.close();
		}

		// no bags at all: the pane says so, and offers no empty list
		{
			const ctx = await browser.newContext({
				viewport: { width: 951, height: 669 },
				colorScheme: 'light',
				serviceWorkers: 'block'
			});
			await ctx.addInitScript(markFoldable);
			const page = await ctx.newPage();
			await page.goto(base + '/', { waitUntil: 'networkidle' });
			await gotoRendered(page, '/brews/new');
			await page.waitForTimeout(250);
			const empty = await page.evaluate(pane);
			if (!empty || empty.names.length || !/No coffees yet/.test(empty.says))
				fail('pane empty', `with no bags the pane shows "${empty?.says}"`);
			await page.screenshot({ path: join(OUT, 'pane-empty.png') });
			await ctx.close();
		}
		insets = { top: 0, right: 0, bottom: 0, left: 0 };
	}

	// ── Input floor at the smallest Dynamic Type size ───────────────────────
	// On iOS, :root takes `font: -apple-system-body`, so 1rem IS the Dynamic Type
	// size — 14px at xSmall. Chromium has no such font, so 1rem stays 16px and an
	// unfloored field could never show as too small. Pin the root at 14px to
	// stand in for xSmall: a size-less field the floor misses then drops to 14px
	// (iOS focus-zooms below 16). The floor's own band stops at 600px, so the
	// Duo's inner poses (669, 951) are covered ONLY by its data-foldable rule.
	console.log('── input floor at xSmall Dynamic Type (root 14px)');
	{
		const page = contexts[true];
		for (const [w, h] of [
			[951, 669],
			[669, 951],
			[466, 678]
		]) {
			await page.setViewportSize({ width: w, height: h });
			for (const route of ['/brews/new', `/brews/${BREW1}/edit`, '/bags/new']) {
				await gotoRendered(page, route);
				await page.addStyleTag({ content: ':root { font-size: 14px !important; }' });
				await page.waitForTimeout(200);
				const m = await page.evaluate(measure);
				if (m.minField == null) fail(`xsmall ${w}×${h} ${route}`, 'no visible form fields');
				else if (m.minField < 16)
					fail(`xsmall ${w}×${h} ${route}`, `a form field is ${m.minField}px at xSmall`);
				else console.log(`   ${w}×${h} ${route.padEnd(48)} min field ${m.minField}px`);
			}
		}
	}

	// ── Safe-area insets: env() rewritten in what the server sends ───────────
	console.log('── safe-area insets (env() rewritten in served CSS + JS)');
	const INSET_CASES = [
		// measured, closed: the status column down the right edge
		{
			name: 'duo-outer',
			w: 466,
			h: 678,
			foldable: true,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		// measured, closed: the status area at the top instead
		{
			name: 'duo-outer-top',
			w: 466,
			h: 678,
			foldable: true,
			inset: { top: 82, right: 0, bottom: 34, left: 0 }
		},
		// measured, open: fills via data-foldable, inside the right inset
		{
			name: 'duo-inner',
			w: 951,
			h: 669,
			foldable: true,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		// the split's floor, with the Duo's measured insets: the narrowest width at
		// which the form still has its 334pt beside the status column…
		{
			name: 'duo-split-floor',
			w: 860,
			h: 669,
			foldable: true,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		// …and one point under it, where there is one column and the sheet again
		{
			name: 'duo-under-floor',
			w: 859,
			h: 669,
			foldable: true,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		// control: the same inset with no hinge still centres, inside the inset
		{
			name: 'wide-no-hinge',
			w: 951,
			h: 669,
			foldable: false,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		// simulated: an inset on the LEFT must not be mirrored to the right
		{
			name: 'duo-split-asym',
			w: 334,
			h: 951,
			foldable: true,
			inset: { top: 48, right: 0, bottom: 21, left: 24 }
		}
	];
	for (const c of INSET_CASES) {
		insets = c.inset;
		const page = contexts[c.foldable];
		await page.setViewportSize({ width: c.w, height: c.h });
		for (const route of ['/brews', `/brews/${BREW1}`]) {
			await gotoRendered(page, route);
			check(`inset ${c.name} ${route}`, await page.evaluate(measure), c.foldable, c.inset);
		}
		// The confirm sheet is fixed to the viewport, so the body padding never
		// reaches it — it must add each inset to its own 12px gutter.
		await page
			.getByRole('button', { name: /delete/i })
			.first()
			.click();
		const dlg = page.locator('[role="alertdialog"]');
		await dlg.waitFor({ state: 'visible', timeout: 3000 });
		await page.waitForTimeout(300);
		const r = await dlg.boundingBox();
		const gapL = r.x;
		const gapR = c.w - (r.x + r.width);
		const gapB = c.h - (r.y + r.height);
		if (Math.abs(gapL - (12 + c.inset.left)) > 0.5)
			fail(`inset ${c.name} sheet`, `left gap ${gapL}, want ${12 + c.inset.left}`);
		if (Math.abs(gapR - (12 + c.inset.right)) > 0.5)
			fail(`inset ${c.name} sheet`, `right gap ${gapR}, want ${12 + c.inset.right}`);
		if (gapB < 12 + c.inset.bottom - 0.5)
			fail(`inset ${c.name} sheet`, `bottom gap ${gapB}, want ≥ ${12 + c.inset.bottom}`);
		await page.screenshot({ path: join(OUT, `inset-${c.name}--sheet.png`) });
		await page.keyboard.press('Escape');
		await dlg.waitFor({ state: 'detached', timeout: 3000 });
		console.log(`   ${c.name.padEnd(15)} sheet gaps L${gapL} R${gapR} B${Math.round(gapB)}`);

		await gotoRendered(page, SPLIT_ROUTE);
		if (c.foldable && c.w >= SPLIT_MIN) {
			// Unfolded Duo: no sheet — the history is the pane left of the fold, and
			// the form, right of it, is the one that pays the 84pt status column.
			// Measured at the top and again with the form scrolled, where the pane
			// must not have moved.
			check(`inset ${c.name} split`, await page.evaluate(measure), true, c.inset);
			// The picture of the layout as it is used; the "tall" one below is a stress case.
			await page.screenshot({ path: join(OUT, `inset-${c.name}--split.png`) });
			await page.evaluate(() => window.scrollTo(0, 400));
			await page.waitForTimeout(200);
			const scrolled = await page.evaluate(measure);
			if (scrolled.scrollY < 100) fail(`inset ${c.name} split`, 'form did not scroll');
			check(`inset ${c.name} split, scrolled`, scrolled, true, c.inset);
			// A history taller than the display scrolls inside the pane.
			await page.addStyleTag({ content: '.split-aside ol { min-height: 1400px; }' });
			await page.waitForTimeout(200);
			const tall = await page.evaluate(measure);
			check(`inset ${c.name} split, tall`, tall, true, c.inset);
			if (!tall.split?.asideScrolls)
				fail(`inset ${c.name} split, tall`, 'a tall history does not scroll inside the pane');
			if (Math.abs(tall.split.aside.bottom - (c.h - c.inset.bottom)) > 0.5)
				fail(
					`inset ${c.name} split, tall`,
					`pane bottom ${tall.split.aside.bottom}, want ${c.h - c.inset.bottom} when full`
				);
			await page.screenshot({ path: join(OUT, `inset-${c.name}--split-tall.png`) });
			const a = tall.split.aside;
			console.log(
				`   ${c.name.padEnd(15)} split: pane ${a.left}–${a.right}, form ${tall.split.mainLeft}–${tall.split.mainRight}, pane pinned at ${a.top}, bottom ${a.bottom}`
			);
		} else {
			// The brew form's history sheet is the other fixed overlay, with the same
			// 12px gutter plus each inset. It differs in two ways: it is capped to the
			// page column and centred (so on a wide display its side gaps are equal,
			// not 12), and its body scrolls — so its height must stop short of the top
			// inset. The injected min-height makes the content tall enough to bind.
			// First the form itself: one column, no pane, and the History button
			// back — measured, so a split that shows up under its floor is a named
			// failure here and not a click that times out on a hidden button.
			const form = await page.evaluate(measure);
			check(`inset ${c.name} form`, form, c.foldable, c.inset);
			if (form.split?.historyButton !== 'visible') {
				if (form.split?.historyButton == null)
					fail(`inset ${c.name} form`, 'no History button on the brew form with a bag picked');
				continue;
			}
			await page.getByRole('button', { name: 'History' }).click();
			const hist = page.locator('[role="dialog"]');
			await hist.waitFor({ state: 'visible', timeout: 3000 });
			await page.addStyleTag({ content: '[role="dialog"] ol { min-height: 1400px; }' });
			await page.waitForTimeout(300);
			const h = await hist.boundingBox();
			const hL = h.x - c.inset.left;
			const hR = c.w - (h.x + h.width) - c.inset.right;
			const hB = c.h - (h.y + h.height) - c.inset.bottom;
			const hT = h.y - c.inset.top;
			const capped = h.width > 648 - 0.5;
			if (capped ? Math.abs(hL - hR) > 1 || hL < 11.5 : Math.abs(hL - 12) > 0.5)
				fail(
					`inset ${c.name} history`,
					`left gap ${hL} inside the inset, want ${capped ? 'centred' : 12}`
				);
			if (!capped && Math.abs(hR - 12) > 0.5)
				fail(`inset ${c.name} history`, `right gap ${hR} inside the inset, want 12`);
			if (Math.abs(hB - 12) > 0.5)
				fail(`inset ${c.name} history`, `bottom gap ${hB} inside the inset, want 12`);
			if (Math.abs(hT - 56) > 0.5)
				fail(`inset ${c.name} history`, `top gap ${hT} below the inset, want 56 when full`);
			await page.screenshot({ path: join(OUT, `inset-${c.name}--history.png`) });
			await page.keyboard.press('Escape');
			await hist.waitFor({ state: 'detached', timeout: 3000 });
			console.log(
				`   ${c.name.padEnd(15)} history gaps inside the insets L${hL} R${hR} B${hB} T${hT}` +
					(capped ? ' (capped, centred)' : '')
			);
		}
	}
	// ── Status-column rail (StatusRail, $lib/statusRail) ─────────────────────
	// On the Duo, the app's sections (All brews, Bags, Stats, Settings) live in the
	// status column the way
	// Teams' tab bar does: INSIDE the right inset — the one thing allowed there —
	// centred in it, low (the right thumb), clear of the clock, battery and camera
	// above, with 44pt targets, the section you are in marked, gone on the forms,
	// under every sheet, and Home without the list it replaces. Where the column is
	// not on the right, or there is none, there is no rail and Home keeps all four.
	console.log('── status-column rail');
	// The status items end ~150pt down the column (the user's Duo screenshots of
	// this app and of Teams, 2026-12-16); the pill must start below that.
	const STATUS_CLEAR = 180;
	const railBox = () => {
		const nav = document.querySelector('[data-status-rail]');
		if (!nav) return null;
		const r = nav.firstElementChild.getBoundingClientRect();
		const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return {
			pill: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
			links: [...nav.querySelectorAll('a')].map((a) => ({
				label: a.getAttribute('aria-label'),
				current: a.getAttribute('aria-current'),
				w: a.getBoundingClientRect().width,
				h: a.getBoundingClientRect().height
			})),
			onTop: nav.contains(hit)
		};
	};
	// Home's section rows: links in the page column that end in a section's path.
	const homeRows = () =>
		[...document.querySelectorAll('.mx-auto.max-w-2xl a')]
			.map((a) => a.getAttribute('href'))
			.filter((h) => /\/(brews|bags|stats|settings)$/.test(h ?? ''));
	const fabBox = () => {
		const f = document.querySelector('a.fixed[class*="h-[60px]"]');
		if (!f) return null;
		const b = f.getBoundingClientRect();
		return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
	};
	const DUO_RIGHT = { top: 0, right: 84, bottom: 34, left: 0 };
	const RAIL_CASES = [
		{ name: 'duo-outer', w: 466, h: 678, foldable: true, inset: DUO_RIGHT, rail: true },
		{ name: 'duo-inner', w: 951, h: 669, foldable: true, inset: DUO_RIGHT, rail: true },
		{
			name: 'duo-outer-top',
			w: 466,
			h: 678,
			foldable: true,
			inset: { top: 82, right: 0, bottom: 34, left: 0 },
			rail: false
		},
		{ name: 'wide-no-hinge', w: 951, h: 669, foldable: false, inset: DUO_RIGHT, rail: false },
		{
			name: 'iphone-393',
			w: 393,
			h: 852,
			foldable: false,
			inset: { top: 0, right: 0, bottom: 0, left: 0 },
			rail: false
		}
	];
	const SECTIONS = [
		['/', null],
		['/brews', 'All brews'],
		[`/brews/${BREW1}`, 'All brews'],
		['/bags', 'Bags'],
		[`/bags/${BAG1}`, 'Bags'],
		['/stats', 'Stats'],
		['/settings', 'Settings'],
		['/privacy', 'Settings']
	];
	const FORMS = [
		'/brews/new',
		SPLIT_ROUTE,
		`/brews/${BREW1}/edit`,
		'/bags/new',
		`/bags/${BAG1}/edit`
	];
	for (const c of RAIL_CASES) {
		insets = c.inset;
		const page = contexts[c.foldable];
		await page.setViewportSize({ width: c.w, height: c.h });
		const where = `rail ${c.name}`;
		await gotoRendered(page, '/');
		const home = await page.evaluate(railBox);
		const rows = await page.evaluate(homeRows);
		if (!c.rail) {
			if (home) fail(where, 'a rail where the status column is not on the right');
			if (rows.length !== 4)
				fail(where, `Home has ${rows.length} section rows, want all 4 with no rail`);
			console.log(`   ${c.name.padEnd(15)} no rail, Home keeps its ${rows.length} rows`);
			continue;
		}
		if (!home) {
			fail(where, 'no rail on Home');
			continue;
		}
		if (rows.length !== 0)
			fail(where, `Home rows ${JSON.stringify(rows)}, want none beside the rail`);
		const p = home.pill;
		const colLeft = c.w - c.inset.right;
		if (p.left < colLeft - 0.5 || p.right > c.w + 0.5)
			fail(where, `pill ${p.left}–${p.right} outside the status column ${colLeft}–${c.w}`);
		if (Math.abs((p.left + p.right) / 2 - (colLeft + c.w) / 2) > 0.5)
			fail(where, `pill centred at ${(p.left + p.right) / 2}, want ${(colLeft + c.w) / 2}`);
		if (Math.abs(c.h - p.bottom - (c.inset.bottom + 8)) > 0.5)
			fail(where, `pill ${c.h - p.bottom}px from the bottom, want ${c.inset.bottom + 8}`);
		if (p.top < STATUS_CLEAR)
			fail(where, `pill starts at ${p.top}, among the status items (want ≥ ${STATUS_CLEAR})`);
		const labels = home.links.map((l) => l.label).join(', ');
		if (labels !== 'All brews, Bags, Stats, Settings') fail(where, `rail holds ${labels}`);
		for (const l of home.links)
			if (l.w < 43.5 || l.h < 43.5) fail(where, `${l.label} is ${l.w}×${l.h}, want 44pt`);
		if (!home.onTop) fail(where, 'something is drawn over the rail');
		await page.screenshot({ path: join(OUT, `rail-${c.name}--home.png`) });
		for (const [route, want] of SECTIONS) {
			await gotoRendered(page, route);
			const r = await page.evaluate(railBox);
			if (!r) {
				fail(`${where} ${route}`, 'no rail');
				continue;
			}
			const cur = r.links.filter((l) => l.current === 'page').map((l) => l.label);
			if (JSON.stringify(cur) !== JSON.stringify(want ? [want] : []))
				fail(`${where} ${route}`, `marked ${JSON.stringify(cur)}, want ${want ?? 'none'}`);
			if (Math.abs(r.pill.top - p.top) > 0.5 || Math.abs(r.pill.left - p.left) > 0.5)
				fail(
					`${where} ${route}`,
					`pill at ${r.pill.left},${r.pill.top}, on Home ${p.left},${p.top}`
				);
			const f = await page.evaluate(fabBox);
			const apart = (a, b) =>
				a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
			if (f && !apart(f, r.pill)) fail(`${where} ${route}`, 'the + button overlaps the rail');
		}
		await gotoRendered(page, '/bags');
		await page.screenshot({ path: join(OUT, `rail-${c.name}--bags.png`) });
		// Dark theme — the owner's: the section you are in steps up to the lighter
		// copper (copper-dk on the dark glass was the dimmest icon of the three).
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.waitForTimeout(250);
		const dark = await page.evaluate(() => {
			const cur = document.querySelector('[data-status-rail] a[aria-current="page"]');
			const probe = document.createElement('span');
			probe.className = 'text-copper';
			document.body.append(probe);
			const want = getComputedStyle(probe).color;
			probe.remove();
			return {
				theme: document.documentElement.dataset.theme,
				got: cur ? getComputedStyle(cur).color : null,
				want
			};
		});
		if (dark.theme !== 'dark') fail(where, `theme "${dark.theme}" under a dark system scheme`);
		else if (dark.got !== dark.want)
			fail(where, `current section drawn ${dark.got} in dark, want copper ${dark.want}`);
		await page.screenshot({ path: join(OUT, `rail-${c.name}--bags-dark.png`) });
		await page.emulateMedia({ colorScheme: 'light' });
		await page.waitForTimeout(250);
		for (const route of FORMS) {
			await gotoRendered(page, route);
			if (await page.evaluate(railBox)) fail(`${where} ${route}`, 'rail showing on a form');
		}
		// Under the confirm sheet's scrim, like every other control.
		await gotoRendered(page, `/brews/${BREW1}`);
		await page
			.getByRole('button', { name: /delete/i })
			.first()
			.click();
		const dlg = page.locator('[role="alertdialog"]');
		await dlg.waitFor({ state: 'visible', timeout: 3000 });
		await page.waitForTimeout(300);
		if ((await page.evaluate(railBox))?.onTop) fail(where, 'the rail is above the confirm sheet');
		await page.keyboard.press('Escape');
		await dlg.waitFor({ state: 'detached', timeout: 3000 });
		// And a tap goes where it says.
		await gotoRendered(page, '/');
		await page.click('[data-status-rail] a[aria-label="Stats"]');
		await page.waitForURL('**/stats', { timeout: 5000 }).catch(() => {});
		if (!new URL(page.url()).pathname.endsWith('/stats'))
			fail(where, `Stats in the rail led to ${page.url()}`);
		// Live, with Home already open — every case above loads the page fresh, so
		// this is the only place the swap itself runs. On the outer display the
		// status column sometimes sits on top instead: the rail must go and Home's
		// rows come back in place, then the reverse. A fold resizes the window
		// under the same page: the rail stays, re-seated in the wider column. The
		// body's padding IS the inset ($lib/statusRail.svelte.ts), so an inline
		// padding stands in for the inset moving.
		if (c.name === 'duo-outer') {
			await gotoRendered(page, '/');
			const frames = () =>
				page.evaluate(
					() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
				);
			const pad = (top, right) =>
				page.evaluate(
					([t, r]) => {
						document.body.style.paddingTop = t;
						document.body.style.paddingRight = r;
					},
					[top, right]
				);
			await pad('82px', '0px');
			await frames();
			const topRail = await page.evaluate(railBox);
			const topRows = (await page.evaluate(homeRows)).length;
			if (topRail) fail(`${where} live`, 'the rail stayed up after the column moved to the top');
			if (topRows !== 4)
				fail(`${where} live`, `Home shows ${topRows} rows with the column on top, want 4`);
			await pad('', '');
			await frames();
			const back = await page.evaluate(railBox);
			const backRows = (await page.evaluate(homeRows)).length;
			if (!back) fail(`${where} live`, 'the rail did not come back with the column on the right');
			else if (Math.abs(back.pill.top - p.top) > 0.5 || Math.abs(back.pill.left - p.left) > 0.5)
				fail(
					`${where} live`,
					`rail back at ${back.pill.left},${back.pill.top}, want ${p.left},${p.top}`
				);
			if (backRows !== 0) fail(`${where} live`, `Home kept ${backRows} rows beside the rail`);
			const inner = { w: 951, h: 669 };
			await page.setViewportSize({ width: inner.w, height: inner.h });
			await frames();
			const open = await page.evaluate(railBox);
			const openRows = (await page.evaluate(homeRows)).length;
			const mid = inner.w - c.inset.right / 2;
			if (!open) fail(`${where} live`, 'the rail went away when the window unfolded');
			else {
				if (Math.abs((open.pill.left + open.pill.right) / 2 - mid) > 0.5)
					fail(
						`${where} live`,
						`unfolded rail centred at ${(open.pill.left + open.pill.right) / 2}, want ${mid}`
					);
				if (Math.abs(inner.h - open.pill.bottom - (c.inset.bottom + 8)) > 0.5)
					fail(`${where} live`, `unfolded rail ${inner.h - open.pill.bottom}px from the bottom`);
			}
			if (openRows !== 0) fail(`${where} live`, `Home shows ${openRows} rows after unfolding`);
			await page.setViewportSize({ width: c.w, height: c.h });
			await frames();
			const said = (r) => (r ? `rail at ${r.pill.left}–${r.pill.right}` : 'no rail');
			console.log(
				`   ${c.name.padEnd(15)} live: column on top → ${said(topRail)}, ${topRows} rows; back → ${said(back)}, ${backRows} rows; unfolded → ${said(open)}, ${openRows} rows`
			);
		}
		console.log(
			`   ${c.name.padEnd(15)} rail ${p.left}–${p.right} × ${p.top}–${p.bottom}, Home rows ${rows.length}`
		);
	}
	insets = { top: 0, right: 0, bottom: 0, left: 0 };

	// ── Arrival animation: fixed chrome must not move with the page ──────────
	// A screen change eases the new page in from the side ($lib/navMotion). The
	// page wrapper is as tall as the document, so if that motion is ever written
	// as a transform (or anything else that makes the wrapper a containing block)
	// every position:fixed element inside it — the + buttons, the edit bar, a
	// sheet — jumps to the PAGE's edges for the length of the animation, and with
	// insets it double-counts them. So: navigate in-app, freeze the animation
	// 60ms in, and require each fixed element to be exactly where it ends up.
	// Also: the page arrives from the right going deeper and from the left going
	// back up — by link as well as by history, since the app's own back controls
	// are links — and it cannot be dragged sideways while it is 24px off-screen.
	console.log('── arrival animation (frozen mid-flight)');
	const freezeArrival = () => {
		const animate = Element.prototype.animate;
		window.__nav = [];
		Element.prototype.animate = function (...args) {
			const a = animate.apply(this, args);
			if (this.matches?.('[data-nav-stage]')) {
				a.pause();
				a.currentTime = 60;
				window.__nav.push(a);
			}
			return a;
		};
	};
	const snapArrival = () => {
		const stage = document.querySelector('[data-nav-stage]');
		const box = (el) => {
			const r = el.getBoundingClientRect();
			return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n * 10) / 10);
		};
		const rail = document.querySelector('[data-status-rail] > *');
		return {
			frozen: window.__nav.length,
			stageLeft: stage.getBoundingClientRect().left,
			// outside the stage: it must not slide with the page either
			rail: rail ? box(rail) : null,
			fixed: [...stage.querySelectorAll('*')]
				.filter((el) => getComputedStyle(el).position === 'fixed')
				.map((el) => ({
					what: el.getAttribute('aria-label') ?? el.className.toString().slice(0, 24),
					box: box(el)
				}))
		};
	};
	const ARRIVAL_CASES = [
		{
			name: 'phone',
			w: 393,
			h: 852,
			foldable: false,
			inset: { top: 0, right: 0, bottom: 0, left: 0 }
		},
		{
			name: 'duo-outer',
			w: 466,
			h: 678,
			foldable: true,
			inset: { top: 0, right: 84, bottom: 34, left: 0 }
		},
		{
			name: 'duo-outer-top',
			w: 466,
			h: 678,
			foldable: true,
			inset: { top: 82, right: 0, bottom: 34, left: 0 }
		}
	];
	for (const c of ARRIVAL_CASES) {
		insets = c.inset;
		const page = contexts[c.foldable];
		await page.setViewportSize({ width: c.w, height: c.h });
		const arrive = async (label, act, wantDir, wantFixed) => {
			const where = `arrival ${c.name} ${label}`;
			await page.evaluate(() => (window.__nav = []));
			await act();
			await page
				.waitForFunction(() => window.__nav.length > 0, null, { timeout: 5000 })
				.catch(() => {});
			await page.waitForTimeout(200); // IndexedDB answers and the list renders
			const mid = await page.evaluate(snapArrival);
			if (!mid.frozen) return fail(where, 'the arrival animation did not run');
			await page.mouse.move(120, 300);
			await page.mouse.wheel(60, 0);
			await page.waitForTimeout(150);
			const draggedTo = await page.evaluate(() => window.scrollX);
			await page.evaluate(() => window.__nav.forEach((a) => a.finish()));
			await page.waitForTimeout(100);
			const end = await page.evaluate(snapArrival);
			const travel = mid.stageLeft - end.stageLeft;
			if (wantDir === 'forward' ? !(travel > 1) : !(travel < -1))
				fail(
					where,
					`page is ${travel.toFixed(1)}px from rest mid-flight, want it coming ${wantDir}`
				);
			if (draggedTo !== 0) fail(where, `the page scrolled sideways to ${draggedTo} while arriving`);
			if (JSON.stringify(mid.rail) !== JSON.stringify(end.rail))
				fail(where, `the rail is at [${mid.rail}] mid-flight but rests at [${end.rail}]`);
			if (end.fixed.length < wantFixed)
				fail(
					where,
					`found ${end.fixed.length} fixed element(s), expected ${wantFixed} — nothing to check`
				);
			if (mid.fixed.length !== end.fixed.length)
				fail(
					where,
					`fixed elements changed mid-flight (${mid.fixed.length} → ${end.fixed.length})`
				);
			else
				mid.fixed.forEach((f, i) => {
					const moved = f.box.some((n, k) => Math.abs(n - end.fixed[i].box[k]) > 0.5);
					if (moved)
						fail(
							where,
							`"${f.what}" is at [${f.box}] mid-flight but rests at [${end.fixed[i].box}]`
						);
				});
			console.log(
				`   ${c.name.padEnd(14)} ${label.padEnd(22)} ${travel > 0 ? '+' : ''}${travel.toFixed(1)}px mid-flight, ` +
					`${end.fixed.length} fixed element(s) still`
			);
		};
		await gotoRendered(page, '/');
		await page.evaluate(freezeArrival);
		await arrive('home → brews', () => page.click('a[href$="/brews"]'), 'forward', 1);
		// "‹ Home" is a plain link — the only kind of back the native shell has.
		await arrive('brews → home (link)', () => page.click('.header a'), 'back', 0);
		await arrive('home → bags', () => page.click('a[href$="/bags"]'), 'forward', 1);
		await arrive('bags → home (history)', () => page.goBack(), 'back', 0);
		await gotoRendered(page, `/brews/${BREW1}`);
		await page.evaluate(freezeArrival);
		await arrive(
			'detail → edit',
			() => page.click(`a[href$="/brews/${BREW1}/edit"]`),
			'forward',
			1
		);
		// The new-bag form is a sub-task of the brew form: entered forward, and
		// left BACK by its own Cancel link although the two screens sit at the
		// same depth. (By depth alone the return arrived from the right, as if
		// going deeper.) The way in is the form's coffee picker, a goto(); a
		// planted link stands in for it — the same client-side navigation.
		await gotoRendered(page, '/brews/new');
		await page.evaluate(freezeArrival);
		await arrive(
			'new brew → new bag',
			() =>
				page.evaluate(() => {
					const a = document.createElement('a');
					a.href = '/bags/new?returnTo=%2Fbrews%2Fnew';
					document.body.append(a);
					a.click();
					a.remove();
				}),
			'forward',
			0
		);
		await arrive(
			'new bag → new brew (Cancel)',
			() => page.click('form a[href*="/brews/new"]'),
			'back',
			0
		);
	}
	insets = { top: 0, right: 0, bottom: 0, left: 0 };

	// Reset seeded state (house rule).
	for (const page of Object.values(contexts)) {
		await page.evaluate(async () => {
			const db = await new Promise((res) => {
				const req = indexedDB.open('CoffeeBrewLog');
				req.onsuccess = () => res(req.result);
			});
			await new Promise((res) => {
				const tx = db.transaction(['bags', 'brews'], 'readwrite');
				tx.objectStore('bags').clear();
				tx.objectStore('brews').clear();
				tx.oncomplete = () => res();
			});
			db.close();
			localStorage.clear();
		});
	}
} finally {
	await browser.close();
	server.close();
}

console.log(`\nscreenshots: ${OUT}`);
if (failures.length) {
	console.log(`\n${failures.length} failure(s)`);
	process.exit(1);
}
console.log('duo layout: all green');
