import Capacitor
import CloudKit
import Foundation

// Syncs Brew Log's data via CloudKit's private database (the signed-in iCloud
// account — no separate login, no server we run). Each entity (Bag, Brew) is
// stored as one CKRecord: id + updatedAt + the
// entity's full JSON. Mapping every nested field into CloudKit's own schema
// would multiply the surface area for no real benefit — JS already owns the
// data shape and the last-write-wins merge, so CloudKit just needs to move
// opaque blobs around reliably.
//
// Records live in ONE CUSTOM ZONE PER TYPE (zone name == record type), and
// pull uses CKFetchRecordZoneChangesOperation rather than CKQuery. Why:
//  - CKQuery with TRUEPREDICATE requires a "recordName is queryable" index
//    that CloudKit's just-in-time schema never creates — queries would fail
//    from the second sync onward unless someone hand-edits the Dashboard.
//    Zone fetches need no index at all.
//  - Zone fetches paginate via moreComing/continuation tokens, so a long
//    history can't be silently truncated the way an uncursored query is.
//  - Custom zones are the prerequisite for real delta sync later (persist the
//    change token instead of passing nil).
// Deletions are app-level tombstones inside the JSON (deletedAt), synced like
// any other edit — CloudKit-level record deletes are never issued.
//
// Parameters cross the bridge as JSON strings (not nested arrays-of-objects)
// to keep this file using only the plain getString/getArray primitives that
// are stable across Capacitor versions.
@objc(CloudSyncPlugin)
public class CloudSyncPlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "CloudSyncPlugin"
	public let jsName = "CloudSync"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "pull", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "fetch", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "push", returnType: CAPPluginReturnPromise)
	]

	// CloudKit caps a modify operation at 400 records AND at a request size of
	// about 2 MB. Records here carry the whole row as json, photos included (an
	// inline JPEG is 135-330 KB once encoded), so counting records alone sent
	// batches CloudKit refused with limitExceeded — every pass, for good. Chunks
	// are built under both limits, and Apple's guidance for limitExceeded is
	// followed anyway: split the chunk in half and try again.
	private static let pushChunkSize = 200
	private static let pushChunkBytes = 1_500_000

	// CKContainer.default() validates the iCloud entitlement *synchronously in its
	// initializer*, and when that entitlement is absent from the signed build it
	// raises an Objective-C NSException (CKException) — not a Swift error, so no
	// Swift do/catch can contain it; it aborts the process with SIGABRT. That is
	// exactly the state of a build whose profile wasn't provisioned for CloudKit.
	//
	// CloudSyncSafeContainer wraps the construction in an Objective-C @try/@catch
	// (the only language that can catch an NSException) and returns nil on failure.
	// When nil, `container`/`db` stay nil and every method below degrades to a
	// clean "unavailable" instead of crashing. Kept lazy so merely registering the
	// plugin at launch never touches CloudKit.
	private lazy var container: CKContainer? = CloudSyncSafeContainer.defaultContainer()
	private var db: CKDatabase? { container?.privateCloudDatabase }

	private func zoneID(for type: String) -> CKRecordZone.ID {
		CKRecordZone.ID(zoneName: type, ownerName: CKCurrentUserDefaultName)
	}

	@objc func isAvailable(_ call: CAPPluginCall) {
		guard let container else {
			// No iCloud entitlement in this build — report unavailable, never crash.
			call.resolve(["available": false])
			return
		}
		container.accountStatus { status, _ in
			call.resolve(["available": status == .available])
		}
	}

	/// Fetch every record of `type` (full snapshot: nil change token, chaining
	/// moreComing pages). Resolves { recordsJson: "[{id,updatedAt,json}]" }.
	/// With `keysOnly: true` it is an INDEX: ids and updatedAt only, json "" —
	/// the json carries inline photos, and a sync pass needs it only for the
	/// records iCloud has newer, which it then asks for by id (`fetch`).
	@objc func pull(_ call: CAPPluginCall) {
		guard let db else {
			call.reject("iCloud is not available in this build")
			return
		}
		guard let type = call.getString("type") else {
			call.reject("type is required")
			return
		}
		let zone = zoneID(for: type)
		let keysOnly = call.getBool("keysOnly") ?? false
		var results: [[String: String]] = []
		var finished = false // guard against resolve/reject firing twice

		func finishSuccess() {
			guard !finished else { return }
			finished = true
			let encoded = (try? JSONSerialization.data(withJSONObject: results)).flatMap { String(data: $0, encoding: .utf8) }
			call.resolve(["recordsJson": encoded ?? "[]"])
		}
		func finishFailure(_ error: Error) {
			guard !finished else { return }
			finished = true
			// A zone that doesn't exist yet just means nothing was ever pushed from
			// any device — an empty cloud, not an error.
			if let ck = error as? CKError, ck.code == .zoneNotFound || ck.code == .userDeletedZone {
				call.resolve(["recordsJson": "[]"])
			} else {
				call.reject("CloudKit pull failed: \(error.localizedDescription)")
			}
		}

		func fetchPage(_ token: CKServerChangeToken?) {
			let config = CKFetchRecordZoneChangesOperation.ZoneConfiguration()
			config.previousServerChangeToken = token
			if keysOnly { config.desiredKeys = ["updatedAt"] }
			let op = CKFetchRecordZoneChangesOperation(recordZoneIDs: [zone], configurationsByRecordZoneID: [zone: config])
			op.recordWasChangedBlock = { recordID, result in
				if case .success(let record) = result {
					results.append([
						"id": recordID.recordName,
						"updatedAt": (record["updatedAt"] as? String) ?? "",
						"json": (record["json"] as? String) ?? ""
					])
				}
			}
			op.recordZoneFetchResultBlock = { _, result in
				switch result {
				case .success(let (serverToken, _, moreComing)):
					if moreComing {
						fetchPage(serverToken)
					} else {
						finishSuccess()
					}
				case .failure(let error):
					finishFailure(error)
				}
			}
			op.fetchRecordZoneChangesResultBlock = { result in
				if case .failure(let error) = result {
					finishFailure(error)
				}
			}
			db.add(op)
		}
		fetchPage(nil)
	}

	/// Fetch the full records of `type` with these ids (`ids: [String]`), in
	/// batches. Resolves { recordsJson: "[{id,updatedAt,json}]" } for the ones
	/// that exist; one gone since the index was read is simply left out.
	@objc func fetch(_ call: CAPPluginCall) {
		guard let db else {
			call.reject("iCloud is not available in this build")
			return
		}
		guard let type = call.getString("type"), let ids = call.getArray("ids", String.self) else {
			call.reject("type and ids are required")
			return
		}
		guard !ids.isEmpty else {
			call.resolve(["recordsJson": "[]"])
			return
		}
		let zone = zoneID(for: type)
		let recordIDs = ids.map { CKRecord.ID(recordName: $0, zoneID: zone) }
		let batch = 100
		let chunks = stride(from: 0, to: recordIDs.count, by: batch).map {
			Array(recordIDs[$0..<min($0 + batch, recordIDs.count)])
		}
		var results: [[String: String]] = []

		// Sequential, like push: the next batch starts once this one answered.
		func fetchChunk(_ index: Int) {
			guard index < chunks.count else {
				let encoded = (try? JSONSerialization.data(withJSONObject: results)).flatMap {
					String(data: $0, encoding: .utf8)
				}
				call.resolve(["recordsJson": encoded ?? "[]"])
				return
			}
			let op = CKFetchRecordsOperation(recordIDs: chunks[index])
			op.perRecordResultBlock = { recordID, result in
				if case .success(let record) = result {
					results.append([
						"id": recordID.recordName,
						"updatedAt": (record["updatedAt"] as? String) ?? "",
						"json": (record["json"] as? String) ?? ""
					])
				}
			}
			op.fetchRecordsResultBlock = { result in
				switch result {
				case .success:
					fetchChunk(index + 1)
				case .failure(let error):
					// Some ids not found (deleted since the index) is a partial
					// failure, not a failed fetch: what was found is kept. Anything
					// not fetched is still newer in iCloud and comes next pass.
					if (error as? CKError)?.code == .partialFailure {
						fetchChunk(index + 1)
					} else {
						call.reject("CloudKit fetch failed: \(error.localizedDescription)")
					}
				}
			}
			db.add(op)
		}
		fetchChunk(0)
	}

	/// Upsert records of `type`. `recordsJson` is "[{id,updatedAt,json}]".
	/// Last-write-wins is already resolved on the JS side before this is called, so
	/// this always overwrites the server copy (.allKeys) rather than diffing.
	/// The zone is (re)saved first — idempotent, and cheaper than getting a
	/// zone-existence cache right across CloudKit's arbitrary callback queues.
	@objc func push(_ call: CAPPluginCall) {
		guard let db else {
			call.reject("iCloud is not available in this build")
			return
		}
		guard let type = call.getString("type"), let recordsJson = call.getString("recordsJson") else {
			call.reject("type and recordsJson are required")
			return
		}
		guard let data = recordsJson.data(using: .utf8),
			let items = (try? JSONSerialization.jsonObject(with: data)) as? [[String: String]]
		else {
			call.reject("recordsJson was not valid JSON")
			return
		}
		guard !items.isEmpty else {
			call.resolve()
			return
		}
		let zone = zoneID(for: type)
		var chunks: [[CKRecord]] = []
		var current: [CKRecord] = []
		var currentBytes = 0
		for item in items {
			guard let id = item["id"] else { continue }
			let record = CKRecord(recordType: type, recordID: CKRecord.ID(recordName: id, zoneID: zone))
			record["updatedAt"] = item["updatedAt"] as CKRecordValue?
			record["json"] = item["json"] as CKRecordValue?
			let bytes = (item["json"]?.utf8.count ?? 0) + id.utf8.count + 64
			if !current.isEmpty,
				current.count >= Self.pushChunkSize || currentBytes + bytes > Self.pushChunkBytes
			{
				chunks.append(current)
				current = []
				currentBytes = 0
			}
			current.append(record)
			currentBytes += bytes
		}
		if !current.isEmpty { chunks.append(current) }

		// Sequential: the next chunk only starts after this one saved; the first
		// failure rejects — except limitExceeded on a chunk of more than one
		// record, which is split in half and pushed again.
		var queue = chunks
		func pushNext() {
			guard let chunk = queue.first else {
				call.resolve()
				return
			}
			let op = CKModifyRecordsOperation(recordsToSave: chunk, recordIDsToDelete: nil)
			op.savePolicy = .allKeys
			op.modifyRecordsResultBlock = { result in
				switch result {
				case .success:
					queue.removeFirst()
					pushNext()
				case .failure(let error):
					if (error as? CKError)?.code == .limitExceeded, chunk.count > 1 {
						let half = chunk.count / 2
						queue.replaceSubrange(0..<1, with: [Array(chunk[..<half]), Array(chunk[half...])])
						pushNext()
					} else {
						call.reject("CloudKit push failed: \(error.localizedDescription)")
					}
				}
			}
			db.add(op)
		}

		let ensureZone = CKModifyRecordZonesOperation(recordZonesToSave: [CKRecordZone(zoneID: zone)], recordZoneIDsToDelete: nil)
		ensureZone.modifyRecordZonesResultBlock = { result in
			switch result {
			case .success:
				pushNext()
			case .failure(let error):
				call.reject("CloudKit zone setup failed: \(error.localizedDescription)")
			}
		}
		db.add(ensureZone)
	}
}
