import Capacitor
import UIKit
import Vision
import VisionKit

// Reads the text printed on a photographed coffee bag. JS calls
// LabelScan.recognize({ image: <base64 or data: URL> }) and gets back
// { lines: [String], engines: [String] }. Everything runs on the device: no
// network, no key, nothing leaves the phone.
//
// Ported from sibling Chawan, where both engines were measured: Live Text
// (ImageAnalyzer) is the one that reads a label the way a person does, and
// Vision is the fallback for devices where ImageAnalyzer.isSupported is false or
// where Live Text finds nothing. Fallback only, never both — on a simulator
// Vision added ten seconds and no text.
//
// What the text MEANS (roaster, origin, roast date, weight) is decided in
// src/lib/bags/labelRead.ts, where it can be unit-tested. Keep this file to
// pixels in, strings out.
@objc(LabelScanPlugin)
public class LabelScanPlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "LabelScanPlugin"
	public let jsName = "LabelScan"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "recognize", returnType: CAPPluginReturnPromise)
	]

	/// English first — a coffee bag is mostly Latin script — then whatever the
	/// phone itself is set to (Thai, Japanese…), limited to what the engine can
	/// read. Chawan puts Japanese first because its labels are mostly kanji; here
	/// that order would bend Latin names into lookalike characters.
	private static func locales(supported: [String]) -> [String] {
		var out: [String] = []
		for wanted in ["en-US"] + Locale.preferredLanguages {
			let language = wanted.split(separator: "-").first.map(String.init) ?? wanted
			guard
				let match = supported.first(where: { $0 == wanted })
					?? supported.first(where: { $0.split(separator: "-").first.map(String.init) == language })
			else { continue }
			if !out.contains(match) { out.append(match) }
		}
		return out.isEmpty ? ["en-US"] : out
	}

	@objc func recognize(_ call: CAPPluginCall) {
		guard let raw = call.getString("image") else {
			call.reject("image is required")
			return
		}
		// A bare base64 string or a data: URL — take whatever follows "base64,".
		let encoded = raw.range(of: "base64,").map { String(raw[$0.upperBound...]) } ?? raw
		guard
			let data = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters),
			let image = UIImage(data: data),
			let cgImage = image.cgImage
		else {
			call.reject("could not decode the image")
			return
		}
		let orientation = image.imageOrientation

		Task { @MainActor in
			var lines: [String] = []
			var engines: [String] = []

			if ImageAnalyzer.isSupported {
				var configuration = ImageAnalyzer.Configuration([.text])
				configuration.locales = Self.locales(
					supported: ImageAnalyzer.supportedTextRecognitionLanguages)
				if let analysis = try? await ImageAnalyzer().analyze(
					image, orientation: orientation, configuration: configuration)
				{
					let found = Self.split(analysis.transcript)
					if !found.isEmpty { engines.append("livetext") }
					lines.append(contentsOf: found)
				}
			}

			if lines.isEmpty {
				lines = await Self.visionLines(cgImage, orientation: orientation)
				if !lines.isEmpty { engines.append("vision") }
			}

			call.resolve(["lines": lines, "engines": engines])
		}
	}

	private static func split(_ transcript: String) -> [String] {
		transcript
			.components(separatedBy: .newlines)
			.map { $0.trimmingCharacters(in: .whitespaces) }
			.filter { !$0.isEmpty }
	}

	/// Vision blocks while it works, so it runs off the main thread. A failure is
	/// an empty result, not an error: the other engine may still have read it.
	private static func visionLines(_ image: CGImage, orientation: UIImage.Orientation) async -> [String] {
		await withCheckedContinuation { continuation in
			DispatchQueue.global(qos: .userInitiated).async {
				let request = VNRecognizeTextRequest()
				request.recognitionLevel = .accurate
				let supported = (try? request.supportedRecognitionLanguages()) ?? ["en-US"]
				request.recognitionLanguages = locales(supported: supported)
				request.usesLanguageCorrection = true
				let handler = VNImageRequestHandler(
					cgImage: image, orientation: cgOrientation(orientation), options: [:])
				try? handler.perform([request])
				let found = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
				continuation.resume(returning: split(found.joined(separator: "\n")))
			}
		}
	}

	// UIImage and Core Graphics number their orientations differently, and there
	// is no built-in conversion.
	private static func cgOrientation(_ orientation: UIImage.Orientation) -> CGImagePropertyOrientation {
		switch orientation {
		case .up: return .up
		case .down: return .down
		case .left: return .left
		case .right: return .right
		case .upMirrored: return .upMirrored
		case .downMirrored: return .downMirrored
		case .leftMirrored: return .leftMirrored
		case .rightMirrored: return .rightMirrored
		@unknown default: return .up
		}
	}
}
