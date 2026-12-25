# Good first issues

Starter tasks for new contributors, drawn from what Phoenix still lacks
([spec/GAPS.md](spec/GAPS.md), [STATUS.md](STATUS.md),
[APP-RUNTIME.md](APP-RUNTIME.md)). Each one can be done and tested in the
desktop simulator on a Mac or Linux; none needs a phone.

Sizes are rough: **S** is an evening or two, **M** a few days. Before you
start one, open an issue (or comment on its issue) saying you are taking it,
so two people don't do the same work. [CONTRIBUTING.md](../CONTRIBUTING.md)
has the build, the tests and the rules; [FIRST-APP.md](FIRST-APP.md) is a
good warm-up for the app tasks.

| # | Task | Area | Size |
| --- | --- | --- | --- |
| 1 | [Help topics for the apps that have none](#1-help-topics-for-the-apps-that-have-none) | Docs, Markdown | S |
| 2 | [Spot a difference from the original](#2-spot-a-difference-from-the-original) | Research, QML | S |
| 3 | [Check the status bar on a Retina Mac](#3-check-the-status-bar-on-a-retina-mac) | QML, art | S |
| 4 | [Calendar reminders, end to end](#4-calendar-reminders-end-to-end) | Tests, runtime | S–M |
| 5 | [Doc View: OpenDocument text](#5-doc-view-opendocument-text) | React, TypeScript | M |
| 6 | [Doc View: OpenDocument spreadsheets and presentations](#6-doc-view-opendocument-spreadsheets-and-presentations) | React, TypeScript | M |
| 7 | [A Fastmail account preset](#7-a-fastmail-account-preset) | Synergy, Node.js | M |
| 8 | [A Nextcloud account preset](#8-a-nextcloud-account-preset) | Synergy, Node.js | M |
| 9 | [Run real Enyo 2 apps](#9-run-real-enyo-2-apps) | Web runtime | S–M |
| 10 | [JavaScript dialogs in the browser's pages](#10-javascript-dialogs-in-the-browsers-pages) | QML, Enyo 1.0 | M |
| 11 | [A folder picker for web pages](#11-a-folder-picker-for-web-pages) | Web runtime | M |
| 12 | [Saved SSH hosts in Terminal](#12-saved-ssh-hosts-in-terminal) | React, TypeScript | M |

## 1. Help topics for the apps that have none

**What.** The Help app (`org.webosphoenix.help`) shows Markdown topics, and
Just Type finds them. Twenty-five apps and features have one; Maps, Weather,
Passwords, Authenticator, Terminal, Podcasts, Videos, Flashlight, QR
Scanner, PDF View and Doc View do not. Write a short topic for one or more
of them, in the plain, friendly style of the existing ones: what the app is
for, then the few things a new user needs.

**Files.** `apps/help/topics/*.md` (copy the front matter of
`apps/help/topics/camera.md`: `title`, `category`, `order`, `summary`,
`keywords`, `app`). The app picks up every file in the folder
(`apps/help/src/App.tsx`). The apps' own docs in
[APP-RUNTIME.md](APP-RUNTIME.md) say what each does.

**Test.** `cd apps && npm run build -w help`, then
`./phoenix run phone --launch org.webosphoenix.help`, and type the app's
name in Just Type from card view. `NODE_PATH="$(npm root -g)" node
tools/test-help.cjs` must still pass.

## 2. Spot a difference from the original

**What.** Phoenix reproduces luna-sysmgr's and luna-systemui's behaviour
from their source. If you know a Pre, Veer or TouchPad well (or have one),
compare a screen, animation, sound or gesture in the simulator with the
original, and find where they differ. Report it as an issue with a video or
screenshot of the original and, if you can, the place in the original
source that does it (file and line); then, if you like, fix it.

**Files.** The measurements already taken are in
[spec/legacy-ui-spec.md](spec/legacy-ui-spec.md); the open differences are
in [spec/GAPS.md](spec/GAPS.md); the shell is `shell/qml/Phoenix/Shell`.
The original sources are luna-sysmgr and luna-systemui (in `third_party/`,
or on GitHub under openwebos).

**Test.** A fix comes with a QML test in `shell/tests` that fails before it
(`QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import
build/qml -input shell/tests/tst_<area>.qml`), and a screenshot from
`./phoenix run phone --scene <scene> --screenshot out.png`.

## 3. Check the status bar on a Retina Mac

**What.** The status bar icons were once the wrong size at a device pixel
ratio of 2 (fixed in `a8590c1`; [STATUS.md](STATUS.md), "Next work"). CI
now runs the HiDPI tests at that ratio, but nobody has looked at it on a
real Retina screen since. If you have a Mac with one, run the simulator
and check the status bar, the system menu and the launcher's icons at
each size in **View > Device Size**, and report what you see (with
screenshots), or fix it.

**Files.** `shell/qml/Phoenix/Shell/StatusBar.qml`, the art in
`shell/assets/openwebos`, [spec/hidpi-art.md](spec/hidpi-art.md).

**Test.** `./phoenix run`; `QT_SCALE_FACTOR=2 QT_QPA_PLATFORM=offscreen
qmltestrunner -import shell/qml -import build/qml -input
shell/tests/tst_hidpi.qml`; art changes need `python3 tools/hidpi-art.py
--check`.

## 4. Calendar reminders, end to end

**What.** The original Calendar stores reminders for its events, and the
original reminders service (`com.palm.service.calendar.reminders`, in
`third_party/app-services`) schedules them with the activity manager. The
simulator's activity manager fires scheduled activities (the Clock's alarms
ring), but calendar reminders have never been checked end to end
([APP-RUNTIME.md](APP-RUNTIME.md#status-of-the-original-apps)). Find out
whether a reminder for an event shows at its time, fix what stops it, and
add a test.

**Files.** `runtime/phoenix-runtime.js` (the activity manager and the
services' bus), `compat/rootfs/` for any fix to the original service
(never `third_party/` itself), `tools/test-alarm.cjs` and
`tools/test-activities-sim.cjs` as models for the test.

**Test.** A new `tools/test-calendar-reminders.cjs`, listed in
`tools/web-tests.txt`, that creates an event with a reminder a minute ahead
and sees the reminder arrive.

## 5. Doc View: OpenDocument text

**What.** Doc View (`apps/docview`) reads EPUB, Word, Excel, PowerPoint,
Markdown and text, but not OpenDocument ([APP-GAPS.md](APP-GAPS.md),
"Document viewer"). Add `.odt`: the text, headings, lists, simple tables and
pictures, as the Word reader does. ODF is a zip of XML, like the Office
formats Phoenix already reads with its own code.

**Files.** `apps/docview/src/office.ts` (the OOXML readers to follow),
`apps/docview/src/zip.ts`, `apps/docview/src/formats.ts` (file types). A
sample document for the tests must be made for the purpose (generated, or
your own, CC0), not downloaded.

**Test.** Unit tests in `apps/docview/src/docview.test.ts` (`cd apps &&
npx vitest run docview`), and `NODE_PATH="$(npm root -g)" node
tools/test-docs.cjs`.

## 6. Doc View: OpenDocument spreadsheets and presentations

**What.** The same as task 5 for `.ods` (cell values as last calculated,
as the Excel reader shows them) and `.odp` (slides' text boxes and
pictures, as the PowerPoint reader shows them). Best taken after task 5, or
by the same person.

**Files and test.** As task 5.

## 7. A Fastmail account preset

**What.** Phoenix's CardDAV & CalDAV account has an iCloud preset: a
provider's own account type whose servers are fixed, so its sign-in asks
only for a user name and an app password. Fastmail is next on the list
([spec/GAPS.md](spec/GAPS.md), "Provider accounts"). Add a Fastmail preset
the same way, with Fastmail's documented CardDAV and CalDAV servers.

**Files.** `apps/dav/service/lib/presets.js` (the iCloud preset and how
presets work), `apps/dav/public/accounts/com.webosphoenix.icloud/` (its
account template, to copy), `apps/dav/accounts/IcloudWizard.js` (its
sign-in page). Don't use Fastmail's logo: trademarks aren't covered by the
licence ([LEGAL.md](LEGAL.md)).

**Test.** Unit tests like `apps/dav/service/icloud.test.ts`, and a
stand-in server test like `tools/test-icloud-sync.cjs` (its stand-in is
`apps/dav/service/test/icloud.cjs`). No real account is needed.

## 8. A Nextcloud account preset

**What.** Like task 7 for Nextcloud, also on the list in
[spec/GAPS.md](spec/GAPS.md). Nextcloud servers are self-hosted, so the
sign-in asks for the server's address too; the CardDAV and CalDAV paths
under it are Nextcloud's standard ones.

**Files and test.** As task 7.

## 9. Run real Enyo 2 apps

**What.** The simulator serves Enyo 2.5.2 with Onyx for apps built on
Enyo 2, and a demo app shows the widgets, but no real Enyo 2 app has been
tried yet ([STATUS.md](STATUS.md), "Next work";
[APP-RUNTIME.md](APP-RUNTIME.md#enyo-2-apps)). Take an open-source Enyo 2
app (LuneOS's `org.webosports.app.*` apps, or an App Museum title with a
permissive licence), run it in the simulator, and report what works and
what doesn't. Fix what you can in the runtime.

**Files.** `runtime/phoenix-runtime.js`, `runtime/rootfs.json` (the
framework paths), `compat/rootfs/` for app-specific fixes, `apps/enyo2demo`.
An app built outside the checkout can be added with `--extra-rootfs DIR`,
a folder laid out like the device's root, with the app in
`DIR/usr/palm/applications/<appId>/`. Don't commit an app
whose licence isn't permissive.

**Test.** `./phoenix run phone --extra-rootfs <dir> --launch <appId>`; a
fix comes with a `tools/test-*.cjs` that opens the app in Chromium.

## 10. JavaScript dialogs in the browser's pages

**What.** In the original browser, a web page's `alert()`, `confirm()`,
`prompt()` and HTTP sign-in showed the browser's own dialogs
(`dialogAlert`, `dialogConfirm`, `dialogPrompt`, `dialogUserPassword`; Enyo
`BasicWebView.js:409-426`). In Phoenix's page views they are Qt WebEngine's
own dialogs for now ([APP-RUNTIME.md](APP-RUNTIME.md), the page view's
table, "JavaScript dialogs, HTTP sign-in"). Route them to the browser's
dialogs as the original did.

**Files.** `shell/qml/Phoenix/Sim/Web/PageViewFactory.qml`,
`shell/qml/Phoenix/Sim/PageViews.js`; the original browser is
`third_party/isis/isis-browser` (read it, don't change it).

**Test.** A case in `tools/test-browser-sim.cjs` that opens a page calling
`alert()` and `confirm()` and answers them.

## 11. A folder picker for web pages

**What.** Web pages' file inputs and the File System Access API go to
Phoenix's own pickers, but there is no folder picker yet:
`showDirectoryPicker()` and `<input webkitdirectory>` aren't there
([SHARE-AND-FILES.md](SHARE-AND-FILES.md), "A web page's own files"). Add
them, on the file picker's columns, for pages that have the runtime.

**Files.** `runtime/phoenix-runtime.js` (where `showOpenFilePicker` is
answered), the pick and save sheets in `apps/sharesheet` (with their
columns), and the fixture pages in `tools/fixtures/webfiles`.

**Test.** Extend `tools/test-webfiles.cjs` (`NODE_PATH="$(npm root -g)"
node tools/test-webfiles.cjs`).

## 12. Saved SSH hosts in Terminal

**What.** Terminal runs a real shell in a card. The plan for saved SSH
hosts is written ([TERMINAL.md](TERMINAL.md), "Saved SSH hosts (the
plan)"; [spec/GAPS.md](spec/GAPS.md)): a "Hosts" list in the app menu,
each host a record in the Terminal's own db8 kind, opening `ssh` to it in a
new card. A first step on its own is that list and its sheet (adding,
editing, removing and opening hosts, signing in with a password); how a
key made on the device reaches `ssh` waits on the owner's decision
([OPEN-QUESTIONS.md](OPEN-QUESTIONS.md) Q111), so leave keys out.

**Files.** `apps/terminal/src/App.tsx`, `apps/terminal/src/prefs.ts`;
[TERMINAL.md](TERMINAL.md).

**Test.** Unit tests beside `apps/terminal/src/keys.test.ts`, and
`NODE_PATH="$(npm root -g)" node tools/test-terminal.cjs`.

---

Found something else that would make a good starter task? Add it here in a
pull request, with the files and the test, the way the ones above are
written.
