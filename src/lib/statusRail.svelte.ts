// Whether the status-column rail is up right now ($lib/statusRail has the rule
// and why). Read by StatusRail, which draws it, and by Home, which drops the rows
// it replaces — one answer, so the two can never both show or both hide.
import { isNative } from './native';
import { railFits } from './statusRail';

let on = $state(false);

export const statusRail = {
	get on() {
		return on;
	}
};

/** Start following the insets. The body pads exactly the safe-area insets
 *  (layout.css; verify:duo holds it to that), so its padding IS the inset. It is
 *  read fresh whenever the body's box changes — a resize, folding, or the status
 *  column moving between the right and the top while the window keeps its size,
 *  which changes the padded box all the same (an inset jumping to the opposite
 *  side at equal width would not, and no device does that) — and when the hinge
 *  marks the device. */
export function watchStatusRail(): () => void {
	const root = document.documentElement;
	const update = () => {
		const body = getComputedStyle(document.body);
		on = railFits({
			native: isNative,
			foldable: 'foldable' in root.dataset,
			left: parseFloat(body.paddingLeft) || 0,
			right: parseFloat(body.paddingRight) || 0
		});
	};
	update();
	const box = new ResizeObserver(update);
	box.observe(document.body);
	const marks = new MutationObserver(update);
	marks.observe(root, { attributes: true, attributeFilter: ['data-foldable'] });
	return () => {
		box.disconnect();
		marks.disconnect();
	};
}
