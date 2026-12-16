// The iPhone Duo's status column as a home for the app's sections.
//
// On the Duo the system's status column (clock, battery, camera) runs down one
// edge: 84pt on the RIGHT on both displays (measured; see verify:duo). The body
// pads it out, so under the status items it was 84pt of empty paper on every
// screen. Teams puts its tab bar there — a glass pill in the column, low enough
// for the right thumb — and the user asked for the app's sections to live there
// the same way (2026-12-16: Bags, Stats and Settings, then All brews too).
// StatusRail draws it; Home drops the list of rows it replaces.
//
// When the rail shows is decided from the insets, not from the hinge: the native
// HingePlugin's first report lands after first paint, so waiting for it would draw
// Home with its rows and then pull them away. The iPhone app is portrait
// only, so on a phone a right inset this wide with nothing on the left can only be
// the status column; landscape (iPad, or any phone that allowed it) insets both
// sides. `foldable` stands in for `native` where the shell is faked (verify:duo).

export type RailSection = 'brews' | 'bags' | 'stats' | 'settings';

/** Narrower than this and it is not the status column (Buffy measured 84pt). */
export const RAIL_MIN_INSET = 60;

export function railFits(o: {
	native: boolean;
	foldable: boolean;
	left: number;
	right: number;
}): boolean {
	return (o.native || o.foldable) && o.right >= RAIL_MIN_INSET && o.left < 1;
}

/** `/bags/` and `/bags` are the same screen; `/` stays `/`. */
function norm(path: string): string {
	return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/** Forms are tasks with their own way out (Cancel, Save) — like a tab bar, the
 *  rail steps aside for them, so a tap beside the form cannot drop an entry. */
const NO_RAIL = [
	/^\/brews\/new$/,
	/^\/bags\/new$/,
	/^\/brews\/[^/]+\/edit$/,
	/^\/bags\/[^/]+\/edit$/,
	/^\/dev(\/|$)/
];

export function railShownOn(pathname: string): boolean {
	const p = norm(pathname);
	return !NO_RAIL.some((re) => re.test(p));
}

/** The section a screen belongs to, for the rail's "you are here". Privacy is
 *  opened from Settings (navMotion's PARENT says the same). */
export function railSection(pathname: string): RailSection | null {
	const p = norm(pathname);
	if (p === '/brews' || p.startsWith('/brews/')) return 'brews';
	if (p === '/bags' || p.startsWith('/bags/')) return 'bags';
	if (p === '/stats' || p.startsWith('/stats/')) return 'stats';
	if (p === '/settings' || p.startsWith('/settings/') || p === '/privacy') return 'settings';
	return null;
}
