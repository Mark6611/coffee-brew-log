import SwiftUI
import WidgetKit

// The app's one widget extension. It holds only the brew timer's Live Activity
// for now; a Home Screen widget (roadmap phase 5) would join it here.
@main
struct TimerWidgetBundle: WidgetBundle {
	var body: some Widget {
		BrewTimerLiveActivity()
	}
}
