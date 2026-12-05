# Brew Log roadmap (drafted 2026-12-05)

From the market check against other coffee-log apps. 1.9 is live; the next
upload needs a new version number. Each phase is one shippable release and
passes the usual gate (`npm run verify`, `npm run build && npm run verify:duo`,
`asc-preflight`) before it ships.

| Phase | Release | What ships                               | Size         | Data model           | New native code      |
| ----- | ------- | ---------------------------------------- | ------------ | -------------------- | -------------------- |
| 1     | 1.10    | Scan a bag label                         | Small        | none                 | 1 plugin (ported)    |
| 2     | 1.10    | Brew timer in the form                   | Small–medium | none                 | keep-awake only      |
| 3     | 1.11    | Timer on the Lock Screen (Live Activity) | Medium       | none                 | new extension target |
| 4     | 2.0     | More brew methods                        | Medium       | 1 optional field     | none                 |
| 5     | 2.1     | Widgets and rate-from-Lock-Screen        | Large        | none (snapshot file) | App Group, intents   |
| 6     | any     | Bluetooth scale returns                  | Medium       | none                 | BLE package          |
| 7     | filler  | Share a brew, review prompt              | Small        | none                 | none                 |

## Phase 1 — Scan a bag label

Status: on TestFlight as 1.10 (build 24), 2026-12-05; not submitted for review.
The scan runs when a label photo is added (no separate button), as in Chawan.
Waiting on a real-bag test and real bag photos.

Goal: a new bag is filled from one photo instead of typing.

- Port `LabelScanPlugin.swift` from Chawan (121 lines, VisionKit `ImageAnalyzer`,
  on-device, works on the iOS 16.4 floor). Register it in
  `ViewController.capacitorDidLoad` and add the four `project.pbxproj` entries.
- New `src/lib/bags/labelRead.ts`: turn the recognised lines into
  `{ name, roaster, origin, process, roastLevel, roastedAt, weightGrams }`.
  Chawan's `label-match.ts` is a tea catalogue matcher and does not carry over;
  only its plugin and its native-stub test seam do. Origin goes through the
  existing `origin/resolve.ts`.
- `bags/new` and `bags/[id]/edit`: a "Scan label" button beside the photo
  field. It fills empty fields only, shows what it read, and keeps the photo as
  the bag photo. Hidden on the web (no native recogniser).
- Tests: unit tests on real transcripts; the gate uses the native stub.
- Needs from the user: photos of 8–10 real bags to build the parser against.
- Cannot be verified here: the camera on real bags. That check is the user's.

## Phase 2 — Brew timer in the form

Status (2026-12-06): on TestFlight as 1.10 (build 25), not submitted. Built from the existing design system
(bordered Start, prominent Stop, the fields' own box) rather than a Claude Design
round; the web Wake Lock API instead of a keep-awake plugin (as in Buffy).

Goal: start and stop a timer where the time is entered today.

- A start/stop control on the brew-time field (espresso in seconds, pour-over
  in m:ss). Elapsed time is computed from a start timestamp, so it survives
  backgrounding and a folded/unfolded Duo.
- Screen stays awake while it runs (keep-awake plugin); a haptic on stop.
- Works on the web and in every pose; `verify:duo` gets a check that the
  control fits the 334pt form column.
- Needs a design round for the control (Claude Design), per the scope rule.

## Phase 3 — Timer on the Lock Screen

Status (2026-12-06): built, not shipped. Display only (no Stop button on the
Lock Screen, so no App Group yet). Phase 2 is on TestFlight as 1.10 (build 25).

Goal: a running timer shows on the Lock Screen and in the Dynamic Island.

- New Widget Extension target with an ActivityKit Live Activity (iOS 16.1+),
  `NSSupportsLiveActivities`, and a small plugin that starts and ends it.
- Risk: the first second target in this app. It needs its own bundle ID and
  provisioning profile, and `scripts/deploy-ios.sh` and `asc-preflight.mjs`
  must learn about it. Buffy's entitlement-stripping trap applies.
- Kept apart from phase 2 so signing trouble cannot hold the timer back.

## Phase 4 — More brew methods

Goal: AeroPress, French press, moka pot and cold brew can be logged.

- Recommended shape: keep the two `method` values and add an optional `brewer`
  field on non-espresso brews (`v60`, `aeropress`, `french-press`, `moka`,
  `cold-brew`, `other`). Reason: iCloud sync validates every record with
  `BrewSchema`, so a new `method` value would be rejected by an older install
  on another device. An optional field is ignored there instead.
  Known cost: an old install that edits such a brew drops the field.
- Dexie version 4 with an `upgrade()` in the same commit; a Supabase column via
  `scripts/migrate.mjs` (check first whether the project is still paused).
- UI: method picker, labels ("steep time"), hours for cold brew, the Stats
  method split, the per-bag grind sweet spot keyed by brewer.
- Mirror any origin/resolver change to `html-brew`; the blog snapshot shows the
  brewer.
- Needs a design round for the picker, and new App Store screenshots.

## Phase 5 — Widgets and rate-from-Lock-Screen

Goal: the current bag on the Home Screen; rate the last shot without opening
the app.

- The extension cannot read IndexedDB. A plugin writes a small JSON snapshot
  (current bag, last brew) to an App Group on every save; the widget reads it.
- An App Intent writes a pending rating to the App Group; the app merges it
  through `repository.ts` on next launch.
- Builds on phase 3's extension target. Largest phase; decide after 2.0 ships
  whether it is still wanted.

## Phase 6 — Bluetooth scale returns

- Reinstall `@capacitor-community/bluetooth-le`, restore
  `src/lib/scale/scale.svelte.ts` (now stubbed to `unsupported`), add the
  Bluetooth usage string. `ScaleAssist` is still mounted in the form.
- Apple rejected this once under 2.1 for lack of a hardware demo. It needs a
  video of the user's Acaia driving the app, attached to the review notes.
- Independent of every other phase; ships whenever the video exists.

## Phase 7 — Small additions

- Share a brew as an image card through the system share sheet.
- Ask for an App Store rating after a run of logged brews.
- Grinder and machine profiles: only if asked for; `grindSetting` stays a
  string either way.

## Decisions that belong to the user

1. Phase 4's data shape: optional `brewer` field (recommended) or new methods.
2. Design rounds for the timer control and the method picker.
3. Bag photos for phase 1; the scale video for phase 6.
