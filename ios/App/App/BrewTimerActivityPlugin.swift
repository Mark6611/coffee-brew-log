import ActivityKit
import Capacitor
import Foundation

// Puts the new-brew form's running timer on the Lock Screen and in the Dynamic
// Island (TimerWidget/BrewTimerLiveActivity.swift draws it). JS calls:
//   BrewTimerActivity.show({ startedAt, kind, coffee }) — start it, or update the
//                                                          one already showing
//   BrewTimerActivity.end()                             — the timer stopped
// One activity at a time: a second show() updates in place (a new request would
// re-present it with a flash), and any extra is ended.
//
// Calls run strictly in order (`serial`): a show() and an end() sent a moment
// apart must not finish the other way round and leave a stopped timer showing.
@objc(BrewTimerActivityPlugin)
public class BrewTimerActivityPlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "BrewTimerActivityPlugin"
	public let jsName = "BrewTimerActivity"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
	]

	/// No brew outlives the app: a timer belongs to a form that a relaunch does
	/// not bring back (the draft is session storage). So whatever is still
	/// showing at launch is left over, and goes.
	override public func load() {
		Self.serial {
			await Self.endAll()
		}
	}

	@objc func show(_ call: CAPPluginCall) {
		guard let startMs = call.getDouble("startedAt") else {
			call.reject("startedAt is required")
			return
		}
		let state = BrewTimerAttributes.ContentState(
			startedAt: Date(timeIntervalSince1970: startMs / 1000),
			kind: call.getString("kind") ?? "Brew",
			coffee: call.getString("coffee") ?? ""
		)
		Self.serial {
			// Stale an hour after the start, the form's own limit on a draft's timer
			// ($lib/brews/timer TIMER_MAX_MS): a forgotten one greys out.
			let content = ActivityContent(state: state, staleDate: state.startedAt.addingTimeInterval(3600))
			let running = Activity<BrewTimerAttributes>.activities
			if let current = running.first {
				await current.update(content)
				for extra in running.dropFirst() {
					await extra.end(nil, dismissalPolicy: .immediate)
				}
				call.resolve()
				return
			}
			guard ActivityAuthorizationInfo().areActivitiesEnabled else {
				call.resolve() // switched off in Settings: the timer works without it
				return
			}
			do {
				_ = try Activity.request(attributes: BrewTimerAttributes(), content: content, pushType: nil)
				call.resolve()
			} catch {
				call.reject("Live Activity start failed: \(error.localizedDescription)")
			}
		}
	}

	@objc func end(_ call: CAPPluginCall) {
		Self.serial {
			await Self.endAll()
			call.resolve()
		}
	}

	private static func endAll() async {
		for activity in Activity<BrewTimerAttributes>.activities {
			await activity.end(nil, dismissalPolicy: .immediate)
		}
	}

	// ── one call at a time ───────────────────────────────────────────────────
	@MainActor private static var last: Task<Void, Never>?

	private static func serial(_ work: @escaping @Sendable () async -> Void) {
		Task { @MainActor in
			let previous = last
			last = Task {
				await previous?.value
				await work()
			}
		}
	}
}
