# Project conventions

## Architecture

- All database access goes through `src/lib/db/repository.ts`.
- Components never import the Dexie `db` instance directly.
- Reason: phase 2 swaps the implementation to Supabase. The repository interface stays. Preserve this boundary.

## Data model

- `grindSetting` is a string, not a number (grinders use different scales).
- `brewedAt` is stored as an ISO string, not a `Date` object.
- Computed values (e.g. brew ratio) are derived at read time, never stored.

## Scope discipline

- Phase 1 is solo, local-only (IndexedDB via Dexie). No auth, no backend.
- Phase 2 adds Supabase, magic-link auth, invited authors, and a blog.
- Do not add phase 2 features into phase 1 code "to save time later."

## Layout (phones, iPad, and the iPhone Duo)

- Every page is a `mx-auto max-w-2xl` column (672px): it fills any viewport up
  to 672px and centres above it (iPad, desktop).
- **The iPhone Duo fills in every pose, via `html[data-foldable]`.** Measured by
  sibling Buffy on the iOS 27.2 Duo simulator: closed = outer display 466×678pt;
  open = inner display **951×669pt LANDSCAPE with the hinge down the middle**
  (669×951 is the open-and-turned pose, unmeasured). By width alone 951pt centres
  the column like an iPad. CSS cannot tell the two apart — WKWebView on 27.2 has
  no viewport-segments media features and no `navigator.devicePosture` — so
  `ios/App/App/HingePlugin.swift` (UIHingeInteraction, iOS 27.1+) reports the
  hinge, `src/lib/hinge.ts` sets `data-foldable` on `<html>`, and `layout.css`
  lets the column fill under it (unlayered — Tailwind's utilities layer beats any
  layered override). The attribute means "has a hinge", NOT "is open", and is
  never cleared: status and resize land a beat apart while folding.
- **Unfolded, the brew form splits at the fold — the half you touch on the
  RIGHT.** `.split` (layout.css) is a two-column grid whose columns meet at 50vw
  — the fold, not the middle of the inset area. `.split-main` (the form) is the
  right half, under the right thumb; `.split-aside` (the pane) is the left. The
  user's call, as in Buffy: apply it to any future two-pane layout. Source order is unchanged (the form
  first, for VoiceOver and the keyboard) — only `grid-area` swaps them. The form
  is therefore the half under the 84pt status column: about 380pt, within a few
  points of its column on the folded outer display. The page scrolls as a
  document, so the aside is `position: sticky` with its own scroll, not Buffy's
  absolute panes. Keyed on `data-foldable` + `min-width: 860px` — 2 × (334 + 84 +
  12), so the form keeps the 334pt it is checked at in Split View: the turned
  pose, Split View and the outer display stay one column and reach the same
  history as a sheet (`Sheet.svelte`) from the form's History button, which the
  split hides. Keep the column count even and each pane 12pt clear of the fold;
  a feature must never exist in one pose only.
- **The pane has two views, and the first is the bag picker's list.** With no
  coffee chosen it lists every bag in use (`BagList.svelte`) — a tap chooses,
  with no keyboard — and then shows that bag's history (`BagHistory.svelte`)
  with "‹ Coffees" back to the list, the bag still held and marked. The list
  is the picker's own, not a second one: the same row (`BagRow.svelte`) and the
  same `bagsInUse()` order, so one column is missing nothing — change either
  through those two, never in one place. `verify:duo` holds both to one
  expected order. The form owns the bag; the pane only says which view it is
  on (`browsing`), and the picker closes its own list when a bag arrives from
  outside, without waiting for a blur. Swapping the view moves the focus with
  it for a keyboard only (`:focus-visible` on the control pressed): WebKit
  draws a ring on a control focused from script after a tap. Quick-log mode
  has no list: its bag came with the link.
- **The app's sections live in the Duo's status column** (the user's call,
  2026-12-16, after Teams): `StatusRail.svelte` is a glass pill of four 44pt
  icon links (All brews, Bags, Stats, Settings), centred in the 84pt right inset
  and 8pt above the bottom inset — the right thumb, and clear of the
  clock/battery/camera (~150pt down; `verify:duo` holds it ≥ 180). It is the one
  thing allowed INSIDE an inset. Shown when the right inset is ≥ 60 with none on
  the left, on native or a hinged device (`$lib/statusRail`) — decided from the
  insets, not the hinge, because the hinge report lands after first paint and
  Home would lose its list in front of the user. Home drops its section list
  while it shows; with the status area on top, or on any other device, there is
  no rail and Home keeps all four rows. Hidden on the forms (new/edit brew and
  bag), which keep their own way out. Fixed, outside `[data-nav-stage]`, z-40
  under every sheet; its insets ride in an inline style (verify:duo rewrites
  `env()` inside class NAMES too); dark theme marks the section in the lighter
  copper. The glyphs are `SectionIcon`, shared with Home's rows.
- Safe areas: left and right are handled SEPARATELY — the Duo's status column
  takes **84pt on the right** (+34pt bottom) on both displays, sometimes 82pt at
  the top instead on the outer one. `body` pads every side by its inset; anything
  `position: fixed` (the FABs, ConfirmSheet, Sheet) sits outside that padding and
  must add its own. Any new edge-anchored overlay needs the same, and a check in
  `verify:duo` beside the two sheets'.
- **The bag picker fits its list to the VISIBLE viewport, in JS — in PAGE
  coordinates.** No CSS unit follows the keyboard, so `fit()` in
  `BagPicker.svelte` gives the list what `visualViewport` leaves below the field
  (up to four and a half rows) and, when that is short, moves the page up to an
  absolute target — when the list opens, the keyboard changes or the rows do,
  never in answer to a scroll. Never add `visualViewport.offsetTop` to a client
  rect: under a keyboard WebKit on iOS measures rects from the visual viewport
  AND reports that viewport as offset (measured in Safari on iOS 26.5:
  `pageTop` = `scrollY`, `offsetTop` grows with the scroll up to the keyboard's
  height), so the sum counts the scroll twice. Build 21 did: the list ran under
  the keyboard, and a deleted search left one row. `rect + scrollY` and
  `pageTop` mean the same thing in both engines. A new brew is too short a page
  to scroll that far, so while the list is open the picker borrows room below
  the page (an invisible spacer at its root) and walks the page back before
  handing it over. The list is every bag in use, ordered by `bagsByRecentUse`
  (last brew, or the day it was added), not by `createdAt`. `verify:duo` pins
  all of it with a stand-in `visualViewport` that reports those measured
  numbers; a real keyboard is checked in the Simulator's Safari against the dev
  server (`open_url http://localhost:5179/…` — no Xcode build needed).
- The input focus-zoom floor's band stops at 600px, so the Duo's inner poses get
  it only through `data-foldable` — keep both rules in step (layout.css).
- Never cache `innerWidth` or branch on orientation: folding resizes the window
  continuously, and CSS must just reflow.
- Gate: `npm run build && npm run verify:duo` (needs a build; the native
  `npm run ios:sync` build works too — it only drops the service worker). It sets
  `data-foldable` itself (so the native timing is pinned only by
  `src/lib/hinge.test.ts` and an on-device run), rewrites `env()` in the served
  CSS **and JS** to the measured insets (Chromium reports them all as 0), and
  stands a 14px root in for xSmall Dynamic Type (Chromium's 1rem is always 16px).

## Motion, haptics and native appearance

- **A screen change moves the page with `left`, never a transform.** The document
  scrolls, so the page wrapper in `+layout.svelte` (`[data-nav-stage]`) is as tall
  as the page. A transform on it — or `translate`, `filter`, `will-change` — makes
  it the containing block for every `position: fixed` element inside: the + buttons
  on Brews and Bags, the edit bar, `Sheet`. For the length of the animation they
  jump to the page's edges and double-count their insets. (Buffy translates its
  container; Buffy's container is a fixed 100dvh box, so it can.) The rule and the
  motion live in `src/lib/navMotion.ts`; `verify:duo` freezes the animation
  mid-flight and fails if anything fixed has moved.
- `body` carries `overflow-x: clip` for the same animation: the incoming page
  starts 24px past the right edge, and without the clip the document can be
  dragged sideways for that quarter second. Don't remove it as "unused".
- **Direction comes from the route tree, not from history.** Nothing calls
  `history.back()` — every "‹ Brews", Cancel and post-save return is a link or a
  `goto()`, and the native shell has no back button or gesture. A move to an
  ANCESTOR of the current screen arrives from the left, anything else from the
  right (a shallower screen in another branch — a bag page to Brews — is
  onward, not up); a real history step (the web's back button) keeps its own
  direction. Three kinds of move do not follow the tree, and each is a named
  table in `navMotion.ts`: `PARENT` (Privacy hangs off Settings), `SUBTASKS`
  (the new-bag form is entered from a brew form and always left by returning to
  it) and `RETURNS` (quick log's Cancel goes back to the bag it was opened
  from). A new route like any of them needs an entry there and a test.
- Reduce Motion: no arrival animation at all (the `$lib/motion` rule).
- **Haptics are one delegated listener** in the root layout: a light tick for
  `[role="switch"]`, `[aria-pressed]` and `[data-haptic]` controls, native only
  (`@capacitor/haptics`). A new toggle, segment or chip gets it by carrying one of
  those attributes — no per-site haptic calls. `data-haptic` is for a toggle whose
  label changes (the brew timer's Start/Stop), where aria-pressed would read
  wrong. Read-only scales are excluded by their `aria-hidden`.
- **Native UI follows the in-app theme through `AppearancePlugin.swift`.** The
  keyboard, the date picker, the share sheet and the file picker are drawn by
  UIKit, which only knows the device setting; the plugin overrides the window's
  interface style with the theme PREFERENCE sent by `theme.svelte.ts` (`system`
  clears it). The override also drives `prefers-color-scheme` inside the web view,
  so never read that query while the preference is explicit — the theme store
  only consults it in System mode, and its `change` listener is what brings the
  app back when the override clears.
- A new app-local Swift plugin needs BOTH `registerPluginInstance` in
  `ViewController.capacitorDidLoad` and four hand-written entries in
  `project.pbxproj` (build file, file reference, group, Sources phase). Capacitor's
  own plugins are picked up by `cap sync` instead (`CapApp-SPM/Package.swift`).

## Brew timer (new-brew form)

- `BrewTimer.svelte` sits above the time field(s): SHOT TIME for espresso (seconds
  and tenths), MIN/SEC for pour-over (m:ss). Start and Stop share one spot, so
  the thumb that started it stops it. While it runs the field fills each whole
  second, read-only, and the pour-over presets hide; Stop leaves the whole
  seconds shown (floored, never rounded up); a start-stop under a second writes
  nothing.
- **The page owns the timer's only state, `timerStartedAt`** (epoch ms). All
  readings derive from it and the clock (`$lib/brews/timer`), never from counting
  ticks: JS timers stop in the background. Because the page holds it, a method
  switch keeps it running, the draft carries it through the new-bag round trip,
  and Save settles it first — a refused Save leaves the time it was tapped at.
- The screen stays on while it runs: the web Wake Lock API (Buffy's port in
  `native.ts`, no plugin). `allowSleep()` drops its sentinel BEFORE awaiting the
  release, or a remount's `keepAwake()` sees a stale lock and takes none.
- **The running timer is also a Live Activity** (Lock Screen and Dynamic Island,
  native only). The form's `$effect` shows it when `timerStartedAt` is set
  (kind "Shot"/"Brew", the coffee's name) and ends it when the timer stops, on
  Save and on leaving the form — except for the new-bag round trip, which keeps
  it (`keepActivity`) and updates it on return. The widget counts up by itself
  (`Text(_:style: .timer)`): nothing is sent per second. It only shows the time;
  Stop stays in the app. `BrewTimerActivityPlugin` updates one activity in place,
  runs calls strictly in order (JS chains them too), ends leftovers at launch,
  and goes stale an hour after the start.
- **The app now has a second target: `TimerWidget`** (a WidgetKit extension,
  bundle `com.mark.brewlog.TimerWidget`, iOS 16.4). It must share the app's
  `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` (deploy-ios.sh bumps every
  line; asc-preflight checks they agree; the deploy gate checks the appex inside
  the signed IPA). Release signs it manually with the "BrewLog TimerWidget App
  Store" profile, mapped in `ios/ExportOptions.plist`. `Shared/` holds
  `BrewTimerAttributes.swift`, compiled into both targets. The target was added
  with the `xcodeproj` gem (it re-sorts the pbxproj, and it links Foundation
  through a hard-coded old SDK path — remove that link, Swift autolinks it).
  Only the app needs `NSSupportsLiveActivities`; no App Group is needed while the
  Live Activity has no buttons.
- Gate: `npm run build && npm run verify:timer` (Playwright's clock, paused where
  the reading must be exact; a counting stand-in for `navigator.wakeLock`; native
  faked through Capacitor's seam to record the Live Activity calls). What the
  Lock Screen draws is a simulator or device check.

## Bag-label scan (native only)

- A label photo added on `bags/new` or `bags/[id]/edit` is read on the device and
  fills the form. `LabelScanPlugin.swift` (ported from Chawan: Live Text, Vision
  as the fallback, never both) turns pixels into lines; `src/lib/bags/labelRead.ts`
  decides what the lines mean; `LabelScanCard.svelte` owns the card. Keep that
  split: Swift never interprets, and the parser stays unit-testable.
- The rules: only EMPTY fields are filled, the card names what it filled, one Undo
  takes it back, and the coffee's NAME is never guessed (the recogniser gives no
  type sizes, so the roaster and the name cannot be told apart) — the lines that
  could be it are offered as chips. The parser is conservative on purpose: a wrong
  value filled in silently is worse than an empty field. "Honey" and "natural"
  count as a process only beside the word, under a "PROCESS" heading, or alone on
  their line; a country in an address line is the roaster's, not the coffee's.
- The reader gets a 2048px copy made from the picked file (`PhotoInput`'s
  `onpicked`), not the stored 1280px photo: small print needs the pixels.
- The web has no recogniser: `recognizeLabel` returns `null` and the card never
  renders. That is a platform limit, not a pose — the form is complete without it.
- Gate: `npm run build && npm run verify:scan`. It fakes native through
  Capacitor's own seam (`window.CapacitorCustomPlatform` + `PluginHeaders` /
  `nativePromise`), so there is no test hook in `src/`. It pins everything after
  the recogniser; what Live Text reads off a real bag is a device check.

## iCloud sync (native)

- Last-write-wins by `updatedAt`, decided in JS (`cloudSync.ts`); the Swift
  plugin only moves `{id, updatedAt, json}` records. A pass reads an INDEX of
  each type (`pull` with `keysOnly`: ids and updatedAt, no json), plans from it
  (`planSync`, which `mergeRecords` also uses), then `fetch`es in full only the
  ids iCloud has newer — the json carries inline photos, and every pass used to
  download all of them. A failed index or fetch fails that type's pass before
  anything is pushed. Pushes are chunked by count AND bytes (~1.5 MB), and a
  `limitExceeded` chunk is split in half and retried.
- A pulled row is written only if this device has nothing newer
  (`applySynced*`, in a Dexie transaction): a write made during the pass wins.
- The erase holds sync off for its whole length (`suspendCloudSync`; resume in a
  `finally`), reads the rows only once quiet, tombstones every row live on
  EITHER side (a full pull; `wipeTargets`), brews before bags, photos dropped.
- The foreground pass is skipped when the last good one is under a minute old.

## Files out of the app (backups)

- **`<a download>` does nothing in the iOS web view**: Capacitor treats the
  `blob:` URL as an outside link, hands it to the system and cancels it. Until
  build 27 "Download backup" said "Exported …" and wrote nothing. Every file
  the app hands out goes through `saveBackupFile()` (`native.ts`): a download
  on the web; `BackupFilePlugin.swift` in the app, which writes to Documents
  (shown in the Files app as "Coffee Brew Log", via UIFileSharingEnabled), keeps
  the newest five, then offers the share sheet. A cancelled share is still a
  saved backup. Gate: `npm run build && npm run verify:backup`.
- **A file is named for the LOCAL day** (`backupFilename()`, `$lib/backup`), never
  `toISOString().slice(0, 10)`: that is the UTC day, and build 28 named every
  backup made before 07:00 in Thailand for the day before. The plugin prunes by
  sorting the names, so they must follow the user's calendar. The gate runs in
  Bangkok at 00:30, when UTC still says yesterday.

## iOS 27 SDK: the scene lifecycle is mandatory

- An app built with the iOS 27 SDK without a `UIApplicationSceneManifest` is
  killed by UIKit ~6s after launch on iOS 27 (SIGTRAP in
  `UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`). Linked-on-SDK
  gate: the same binary runs on iOS 26, so it only shows up the first time you
  build with Xcode 27. Adopted with Capacitor 8.5+ (`migrateToUIScene`, which no
  CLI command exposes — it was run from `@capacitor/cli/dist/tasks`).
- **The window comes from `Main.storyboard`, not from code.** The manifest names
  the storyboard, so UIKit builds the window — rooted at `ViewController`, where
  the app-local plugins (CloudSync, Hinge, Appearance, LabelScan, BrewTimerActivity)
  are registered — before
  `scene(_:willConnectTo:)` runs. Never adopt Capacitor's template body there: it
  builds a second window with a plain `CAPBridgeViewController()`, which silently
  drops all of them.
- Build for the simulator with `-destination 'generic/platform=iOS Simulator'`:
  `xcodebuild` lists no iOS 27.x simulator as a destination. Sign it ad-hoc
  (`CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=
PROVISIONING_PROFILE_SPECIFIER=`), NOT `CODE_SIGNING_ALLOWED=NO`: an unsigned
  build has no iCloud entitlement, and on iOS 27.2 CloudKit then throws inside its
  own `dispatch_once` at launch, which libdispatch makes fatal — past the `@try`
  in `CloudSyncSafeContainer`. Signed builds (TestFlight, App Store) carry the
  entitlement and are unaffected. The Duo needs the
  device-specific `iOS-27-2-iPhone19-4` runtime; if 27.x runtimes vanish from
  `simctl list runtimes`, `xcrun simctl runtime scan-and-mount` re-registers them.

## Gates (all against a fresh `npm run build`)

- `npm run verify` (types, unit tests, lint, build, built-CSS floor), then
  `verify:duo` (Duo layout), `verify:scan` (label scan), `verify:timer` (brew
  timer + Live Activity calls), `verify:backup` (Save backup), `verify:edit`
  (brew edit: shot taste/temp, bagless brews, never unlink a brew, `?focus=`).
  Each fakes native through Capacitor's own seam where it needs to; none has a
  test hook in `src/`. Run them all before a TestFlight build.

## Sibling projects on this machine (avoid wrong-repo operations)

- `~/Desktop/CODE` — THIS repo: the coffee brew-log PWA (SvelteKit).
- `~/Desktop/buffy` — Buffy workout tracker (SvelteKit + Capacitor iOS → TestFlight).
  Has its own CLAUDE.md and ship pipeline (`scripts/ship.sh` / the ship-buffy skill).
- `~/Desktop/html-brew` — Brew Sheet, the Astro blog companion to this app.
- `~/Desktop/chawan` — matcha brew-log PWA (sibling of this app).
  Before ANY git commit/push: state which repo you are in. The Bash tool resets cwd
  between calls — never assume the previous call's directory.

## Deliverables

When generating an artifact (export, report, dashboard), always print its absolute
path and open/reveal it — never leave outputs to be hunted for.
