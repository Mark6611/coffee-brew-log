import ActivityKit
import SwiftUI
import WidgetKit

// The running brew timer on the Lock Screen and in the Dynamic Island. It only
// shows the time: Stop is in the app, where the time lands in the form.
//
// The count is Text(timerInterval:countsDown: false) from the start, which the
// system advances on its own — no update is sent per second, and none could be
// while the app is suspended. It reads m:ss ("0:27", "2:47"), which is how both
// the shot and the pour-over are read off a scale. NOT Text(_:style: .timer):
// on the iOS 27.2 Lock Screen that rendered as "<1 minute" (seen in the
// simulator), a phrase where a running count was promised.

/// The app's copper (--color-copper, #9c4a1f) — on the light Lock Screen material.
private let copper = Color(red: 0.612, green: 0.290, blue: 0.122)
/// Its dark-theme value (--color-copper-rgb in the dark block): the Dynamic Island
/// is always black.
private let copperOnDark = Color(red: 0.824, green: 0.510, blue: 0.353)

private typealias TimerState = BrewTimerAttributes.ContentState

private func icon(_ state: TimerState) -> String {
	state.kind == "Shot" ? "timer" : "drop.fill"
}

/// "Shot · Worka Sakaro", or just "Shot timer" before a coffee is chosen.
private func title(_ state: TimerState) -> String {
	state.coffee.isEmpty ? "\(state.kind) timer" : "\(state.kind) · \(state.coffee)"
}

private struct ElapsedText: View {
	let state: TimerState
	var body: some View {
		// Counting up from the start; the far end only bounds it (the activity is
		// stale after an hour and ends when the app is next opened).
		Text(
			timerInterval: state.startedAt...state.startedAt.addingTimeInterval(12 * 3600),
			countsDown: false
		)
		.monospacedDigit()
	}
}

struct BrewTimerLiveActivity: Widget {
	var body: some WidgetConfiguration {
		ActivityConfiguration(for: BrewTimerAttributes.self) { context in
			// Lock Screen and the banner
			HStack(spacing: 12) {
				Image(systemName: icon(context.state))
					.font(.title2)
					.foregroundStyle(copper)
					.accessibilityHidden(true)
				VStack(alignment: .leading, spacing: 2) {
					Text(title(context.state))
						.font(.caption)
						.foregroundStyle(.secondary)
						.lineLimit(1)
					ElapsedText(state: context.state)
						.font(.system(.title, design: .rounded).weight(.semibold))
						.lineLimit(1)
				}
				Spacer(minLength: 8)
				// An hour on (the plugin's staleDate) it was surely forgotten: say so,
				// instead of a count that has stopped meaning anything.
				Text(context.isStale ? "Left running —\nopen the app" : "Stop in the app")
					.font(.caption2)
					.foregroundStyle(.secondary)
					.multilineTextAlignment(.trailing)
					.fixedSize()
			}
			.padding(16)
			.accessibilityElement(children: .combine)
		} dynamicIsland: { context in
			DynamicIsland {
				DynamicIslandExpandedRegion(.leading) {
					Label("\(context.state.kind) timer", systemImage: icon(context.state))
						.font(.caption)
						.foregroundStyle(copperOnDark)
						.lineLimit(1)
				}
				DynamicIslandExpandedRegion(.trailing) {
					ElapsedText(state: context.state)
						.font(.system(.title3, design: .rounded).weight(.semibold))
						.multilineTextAlignment(.trailing)
						.frame(maxWidth: 80, alignment: .trailing)
						.foregroundStyle(copperOnDark)
				}
				DynamicIslandExpandedRegion(.bottom) {
					if !context.state.coffee.isEmpty {
						Text(context.state.coffee)
							.font(.caption)
							.foregroundStyle(.secondary)
							.lineLimit(1)
					}
				}
			} compactLeading: {
				Image(systemName: icon(context.state)).foregroundStyle(copperOnDark)
			} compactTrailing: {
				// Text(.timer) asks for all the width it is offered and lays its
				// digits out from the leading edge: cap it, and align it to the
				// island's edge, with room for "10:00".
				ElapsedText(state: context.state)
					.multilineTextAlignment(.trailing)
					.frame(maxWidth: 52, alignment: .trailing)
					.foregroundStyle(copperOnDark)
			} minimal: {
				Image(systemName: icon(context.state)).foregroundStyle(copperOnDark)
			}
		}
	}
}
