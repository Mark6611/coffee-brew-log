// Native-shell (Capacitor) helpers. Every function no-ops on the web, and the
// plugins are loaded via dynamic import inside try/catch, so the Vercel PWA
// build carries no hard dependency on any Capacitor plugin.

import { Capacitor } from '@capacitor/core';

export const isNative = typeof window !== 'undefined' && Capacitor.isNativePlatform();

/**
 * Style the iOS status bar to match the effective theme. Plugin semantics:
 * Style.Dark = light text (for dark UIs), Style.Light = dark text (for light
 * UIs). Called on boot and again whenever the theme toggle changes.
 */
export async function setupNativeChrome(theme: 'light' | 'dark'): Promise<void> {
	if (!isNative) return;
	try {
		const { StatusBar, Style } = await import('@capacitor/status-bar');
		await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
	} catch {
		/* plugin may be absent */
	}
}

/** Hide the native splash once the app has painted (kills the cold-launch black gap). */
export async function hideSplash(): Promise<void> {
	if (!isNative) return;
	try {
		const { SplashScreen } = await import('@capacitor/splash-screen');
		await SplashScreen.hide({ fadeOutDuration: 200 });
	} catch {
		/* plugin may be absent */
	}
}

// Loaded once and kept, so only the first tick pays for the import.
let hapticsModule: Promise<typeof import('@capacitor/haptics')> | null = null;

/**
 * A light haptic tick — what a native switch or segmented control gives when it
 * changes. Best-effort and native-only: the web build stays silent (iOS Safari
 * has no vibration API, and a buzzing Android PWA is not the intent).
 */
export async function hapticTick(): Promise<void> {
	if (!isNative) return;
	try {
		hapticsModule ??= import('@capacitor/haptics');
		const { Haptics, ImpactStyle } = await hapticsModule;
		await Haptics.impact({ style: ImpactStyle.Light });
	} catch {
		hapticsModule = null; // plugin absent or the load failed — try again next time
	}
}

// ─── iCloud sync bridge (CloudSyncPlugin.swift, registered in ViewController) ──
// Ported from sibling Buffy: the native side moves opaque {id, updatedAt, json}
// records in/out of CloudKit's private database; all merge logic lives in JS
// ($lib/cloudSync). registerPlugin is safe to call on web — every wrapper
// no-ops before touching it.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { parseHingeState, type HingeState } from './hinge';

export interface CloudRecord {
	id: string;
	updatedAt: string;
	json: string;
}
interface CloudSyncBridge {
	isAvailable(): Promise<{ available: boolean }>;
	pull(opts: { type: string; keysOnly?: boolean }): Promise<{ recordsJson: string }>;
	fetch(opts: { type: string; ids: string[] }): Promise<{ recordsJson: string }>;
	push(opts: { type: string; recordsJson: string }): Promise<void>;
}
const CloudSync = registerPlugin<CloudSyncBridge>('CloudSync');

/** Is iCloud available (device signed in, capability provisioned)? False on web. */
export async function cloudSyncIsAvailable(): Promise<boolean> {
	if (!isNative) return false;
	try {
		return (await CloudSync.isAvailable()).available;
	} catch {
		return false;
	}
}

/** Full snapshot of one record type from CloudKit. Throws on failure —
 * callers must NOT treat an error as an empty cloud. */
export async function cloudSyncPull(type: string): Promise<CloudRecord[]> {
	if (!isNative) return [];
	const { recordsJson } = await CloudSync.pull({ type });
	return JSON.parse(recordsJson) as CloudRecord[];
}

/** Every record of `type` as {id, updatedAt} only (json is ""): what a sync
 *  pass needs to decide, without downloading every inline photo each time.
 *  Throws on failure — never an empty cloud. */
export async function cloudSyncPullIndex(type: string): Promise<CloudRecord[]> {
	if (!isNative) return [];
	const { recordsJson } = await CloudSync.pull({ type, keysOnly: true });
	return JSON.parse(recordsJson) as CloudRecord[];
}

/** The full records of `type` with these ids (those that still exist). */
export async function cloudSyncFetch(type: string, ids: string[]): Promise<CloudRecord[]> {
	if (!isNative || ids.length === 0) return [];
	const { recordsJson } = await CloudSync.fetch({ type, ids });
	return JSON.parse(recordsJson) as CloudRecord[];
}

/** Upsert records of `type` to CloudKit — overwrites the server copy (the
 * merge decision already happened in JS). Throws on failure. */
export async function cloudSyncPush(type: string, records: CloudRecord[]): Promise<void> {
	if (!isNative || records.length === 0) return;
	await CloudSync.push({ type, recordsJson: JSON.stringify(records) });
}

// ─── iPhone Duo hinge (HingePlugin.swift, registered in ViewController) ──────
// Why the layout needs it: src/lib/hinge.ts.
interface HingeBridge {
	getState(): Promise<{ state: string }>;
	addListener(event: 'change', cb: (e: { state: string }) => void): Promise<PluginListenerHandle>;
}
const Hinge = registerPlugin<HingeBridge>('Hinge');

/** Follow the iPhone Duo's hinge. Devices without a hinge only ever report 'none';
 *  on the web this never calls back at all. */
export async function watchHinge(onChange: (state: HingeState) => void): Promise<void> {
	if (!isNative) return;
	try {
		// Subscribe first, then read the current state — and drop that read if a
		// change event already landed while it was in flight, or a stale state could
		// overwrite a newer one mid-fold.
		let events = 0;
		await Hinge.addListener('change', (e) => {
			events++;
			onChange(parseHingeState(e.state));
		});
		const before = events;
		const { state } = await Hinge.getState();
		if (events === before) onChange(parseHingeState(state));
	} catch {
		/* native shell without the plugin: width-only layout, as before */
	}
}

// ─── Native appearance (AppearancePlugin.swift, registered in ViewController) ──
// The in-app theme has three settings; iOS only knows the system one. Without
// this, choosing Dark in the app on a Light phone leaves everything UIKit draws
// — the keyboard, the date and time pickers, the share sheet and file picker —
// in Light over a dark app. `color-scheme` in layout.css covers what the web
// engine draws; this covers the rest by overriding the window's interface style.
interface AppearanceBridge {
	setStyle(opts: { style: 'light' | 'dark' | 'system' }): Promise<void>;
}
const Appearance = registerPlugin<AppearanceBridge>('Appearance');

/**
 * Make native UI follow the in-app theme PREFERENCE (not the effective theme):
 * 'system' clears the override so iOS goes back to following the device live.
 *
 * Side effect to know about: the override also drives `prefers-color-scheme`
 * inside the web view. That is harmless while the preference is explicit (the
 * theme store never consults it then) and on switching back to System the query
 * corrects itself a moment after the override clears — the store's own
 * matchMedia listener then re-applies.
 */
export async function setNativeAppearance(pref: 'light' | 'dark' | 'system'): Promise<void> {
	if (!isNative) return;
	try {
		await Appearance.setStyle({ style: pref });
	} catch {
		/* native shell without the plugin: native UI follows the system, as before */
	}
}

// ─── Bag-label reading (LabelScanPlugin.swift, registered in ViewController) ──
interface LabelScanBridge {
	recognize(options: { image: string }): Promise<{ lines: string[] }>;
}
const LabelScan = registerPlugin<LabelScanBridge>('LabelScan');

// Reading takes a second or so. A call that has not answered by now never will,
// and the form must not sit on "Reading the label…" for ever.
const LABEL_READ_TIMEOUT_MS = 20_000;

/**
 * The text printed on a photographed bag, one line per item — read on the
 * device, never sent anywhere. `image` is a data: URL. `null` means there is no
 * recogniser HERE (the web). On the phone the answer is always a list: a photo
 * with no text, a failed read and a timeout are all "nothing was read", which is
 * what the person holding the bag needs to be told. What the lines mean is
 * $lib/bags/labelRead.ts's business.
 */
export async function recognizeLabel(image: string): Promise<string[] | null> {
	if (!isNative) return null;
	try {
		const { lines } = await Promise.race([
			LabelScan.recognize({ image }),
			new Promise<never>((_, reject) =>
				setTimeout(() => reject(new Error('label read timed out')), LABEL_READ_TIMEOUT_MS)
			)
		]);
		return Array.isArray(lines) ? lines.filter((l) => typeof l === 'string') : [];
	} catch {
		return [];
	}
}

// ─── Keep the screen on (the brew timer) ─────────────────────────────────────
// Ported from sibling Buffy: the web Wake Lock API works inside the iOS web
// view (16.4+) and in the PWA, so no native plugin is needed. The OS drops the
// lock whenever the page is hidden; reacquireWakeLock() takes it back on return.
type WakeSentinel = { release: () => Promise<void> };
let wakeLock: WakeSentinel | null = null;
let wantWake = false;
let wakeReq: Promise<WakeSentinel | null> | null = null; // single-flight

/** Keep the screen on while a timer runs. Best-effort: silently nothing where
 *  the API is missing or refused. */
export async function keepAwake(): Promise<void> {
	wantWake = true;
	try {
		const nav = navigator as unknown as {
			wakeLock?: { request: (type: 'screen') => Promise<WakeSentinel | null> };
		};
		// A second call while a request is in flight must not fire another — the
		// first sentinel would be orphaned and held for ever.
		if (nav.wakeLock && document.visibilityState === 'visible' && !wakeLock && !wakeReq) {
			wakeReq = nav.wakeLock.request('screen');
			const sentinel = await wakeReq;
			wakeReq = null;
			// allowSleep() may have run while the request was in flight.
			if (!wantWake) await sentinel?.release().catch(() => {});
			else wakeLock = sentinel;
		}
	} catch {
		wakeReq = null;
	}
}

/** Let the screen sleep again. */
export async function allowSleep(): Promise<void> {
	wantWake = false;
	// Let go of the sentinel BEFORE awaiting its release. A keepAwake() that runs
	// meanwhile (the timer remounting on a method switch: the old one's teardown,
	// then the new one's start) must see no lock and take a fresh one; Buffy's
	// order nulled it after the await and left the screen free to sleep mid-brew.
	const held = wakeLock;
	wakeLock = null;
	try {
		await held?.release();
	} catch {
		/* already released */
	}
}

/** Take the lock back after returning to the foreground, if it is still wanted. */
export async function reacquireWakeLock(): Promise<void> {
	wakeLock = null; // the OS released it when the page was hidden
	if (wantWake) await keepAwake();
}

// ─── The brew timer on the Lock Screen (BrewTimerActivityPlugin.swift) ───────
// A Live Activity that counts up from the timer's start by itself (the widget
// extension draws it, TimerWidget/BrewTimerLiveActivity.swift). Native only, and
// best-effort: with Live Activities switched off the timer works as before.
interface BrewTimerActivityBridge {
	show(options: { startedAt: number; kind: string; coffee: string }): Promise<void>;
	end(): Promise<void>;
}
const BrewTimerActivity = registerPlugin<BrewTimerActivityBridge>('BrewTimerActivity');

// Calls go one after another: an end() sent just after a show() must never land
// first and leave a stopped timer on the Lock Screen. (The plugin serialises as
// well; this keeps the order from the moment JS decides it.)
let activityChain: Promise<void> = Promise.resolve();
function inTurn(call: () => Promise<void>): Promise<void> {
	activityChain = activityChain.then(call).catch(() => {});
	return activityChain;
}

/** Show the running timer, or update the one already showing. */
export function showTimerActivity(options: {
	startedAt: number;
	kind: 'Shot' | 'Brew';
	coffee: string;
}): Promise<void> {
	if (!isNative) return Promise.resolve();
	return inTurn(() => BrewTimerActivity.show(options));
}

/** The timer stopped (or its form is gone): take it off the Lock Screen. */
export function endTimerActivity(): Promise<void> {
	if (!isNative) return Promise.resolve();
	return inTurn(() => BrewTimerActivity.end());
}

// Once per page load, ahead of anything else in the queue. The plugin ends
// leftovers only at app launch, but iOS can kill the web content alone while
// the app is in the background; Capacitor then reloads the page without
// reloading plugins, and the Lock Screen went on counting for a timer no form
// held. A form restored with a running timer shows it again after this.
if (isNative) void endTimerActivity();

// ─── Saving a backup (BackupFilePlugin.swift on native) ──────────────────────
interface BackupFileBridge {
	save(options: { filename: string; content: string }): Promise<{ status: 'shared' | 'saved' }>;
}
const BackupFile = registerPlugin<BackupFileBridge>('BackupFile');

/**
 * Put a backup file where the user can get at it. On the web: a download. In
 * the app: the web's <a download> does nothing inside the iOS web view, so the
 * native side writes it to the app's folder in the Files app and offers the
 * share sheet. "saved" means it is in Files but was not sent anywhere; that is
 * still a backup. Throws if the file could not be written.
 */
export async function saveBackupFile(
	filename: string,
	content: string
): Promise<'downloaded' | 'saved' | 'shared'> {
	if (isNative) {
		const { status } = await BackupFile.save({ filename, content });
		return status;
	}
	const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	// Revoked a moment later: some browsers read the blob after click() returns.
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	return 'downloaded';
}
