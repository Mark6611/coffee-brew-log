import Capacitor
import UIKit

// Saves a backup where the user can find it, then offers to send it on. JS calls
// BackupFile.save({ filename, content }) and gets { status: "shared" | "saved" }.
//
// Why this exists: the web's <a download> does nothing inside the iOS web view.
// Capacitor hands the blob: URL to the system as an outside link and cancels the
// navigation, so Settings said "Exported …" while no file was written — and the
// Danger Zone tells the user to download a backup before erasing.
//
// The file goes to the app's Documents folder, which the Files app shows
// (Info.plist: UIFileSharingEnabled + LSSupportsOpeningDocumentsInPlace) under
// "Coffee Brew Log". It stays there whatever the user does with the share sheet,
// so a cancelled share is still a saved backup. Only the newest few are kept.
@objc(BackupFilePlugin)
public class BackupFilePlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "BackupFilePlugin"
	public let jsName = "BackupFile"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
	]

	/// Backups kept in Documents, newest first by name (the names carry the date).
	private static let keep = 5
	private static let prefix = "coffee-brew-log-"

	@objc func save(_ call: CAPPluginCall) {
		guard let filename = call.getString("filename"), let content = call.getString("content") else {
			call.reject("filename and content are required")
			return
		}
		// A bare name only: never a path out of Documents.
		guard !filename.isEmpty, !filename.contains("/"), !filename.hasPrefix(".") else {
			call.reject("invalid filename")
			return
		}
		let fm = FileManager.default
		guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else {
			call.reject("no Documents folder")
			return
		}
		let url = docs.appendingPathComponent(filename)
		do {
			try content.write(to: url, atomically: true, encoding: .utf8)
		} catch {
			call.reject("Could not write the backup: \(error.localizedDescription)")
			return
		}
		Self.prune(docs, keeping: filename)

		DispatchQueue.main.async { [weak self] in
			guard let controller = self?.bridge?.viewController else {
				call.resolve(["status": "saved"])
				return
			}
			let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
			// Once only: some activities report more than one completion.
			var answered = false
			sheet.completionWithItemsHandler = { _, completed, _, _ in
				guard !answered else { return }
				answered = true
				call.resolve(["status": completed ? "shared" : "saved"])
			}
			// iPad shows the sheet as a popover, which needs an anchor or it crashes.
			if let popover = sheet.popoverPresentationController {
				popover.sourceView = controller.view
				popover.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 0, height: 0)
				popover.permittedArrowDirections = []
			}
			controller.present(sheet, animated: true)
		}
	}

	/// Best-effort housekeeping: a failure here never fails the save.
	private static func prune(_ docs: URL, keeping current: String) {
		let fm = FileManager.default
		guard let names = try? fm.contentsOfDirectory(atPath: docs.path) else { return }
		let backups = names
			.filter { $0.hasPrefix(prefix) && $0.hasSuffix(".json") && $0 != current }
			.sorted(by: >)
		for name in backups.dropFirst(keep - 1) {
			try? fm.removeItem(at: docs.appendingPathComponent(name))
		}
	}
}
