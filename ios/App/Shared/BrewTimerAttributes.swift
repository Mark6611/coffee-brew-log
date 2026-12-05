import ActivityKit
import Foundation

// Shared between the app (BrewTimerActivityPlugin, which starts, updates and ends
// the activity) and the widget extension (BrewTimerLiveActivity, which draws it).
// Compiled into both targets.
//
// The Lock Screen counts up by itself from `startedAt` (Text(_:style: .timer)):
// nothing is pushed per second, so it stays right while the app is suspended.
struct BrewTimerAttributes: ActivityAttributes {
	public struct ContentState: Codable, Hashable {
		/// When the timer was started — the form's own `timerStartedAt`.
		var startedAt: Date
		/// "Shot" (espresso) or "Brew" (pour-over).
		var kind: String
		/// The coffee chosen on the form; "" when none is yet.
		var coffee: String

		init(startedAt: Date, kind: String, coffee: String) {
			self.startedAt = startedAt
			self.kind = kind
			self.coffee = coffee
		}

		// Decoded by hand so an activity started by an older build still renders
		// after an update (Buffy's lesson): the synthesized decoder throws on a
		// missing key even when a property could default.
		public init(from decoder: Decoder) throws {
			let c = try decoder.container(keyedBy: CodingKeys.self)
			startedAt = try c.decode(Date.self, forKey: .startedAt)
			kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "Brew"
			coffee = try c.decodeIfPresent(String.self, forKey: .coffee) ?? ""
		}
	}
}
