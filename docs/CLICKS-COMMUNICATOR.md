# Clicks Communicator (and Minimal Phone 2): the first target

The owner, 29 November 2026: the Clicks Communicator "will have an unlocked
bootloader upon request ... this is the golden device for webOS". A
hardware-keyboard phone with a notification light is the closest thing to a
Palm Pre made today, so it moves to the top of every device list
([HARDWARE.md](HARDWARE.md#first-targets)). Phoenix will be as ready as it
can be by the time units ship. A tablet goes on in parallel
([below](#the-tablet-in-parallel)).

The facts below were checked on 29 November 2026. Each claim has its source;
anything not confirmed says so.

## Where it stands

| | |
| --- | --- |
| Shipping | **Not yet.** Clicks' 20 November update: circuit-board materials arrive late December, assembly starts early January, and **deliveries start late January 2027**. About two-thirds of orders ship before Chinese New Year and the rest at the end of February. New orders ship in Q2 2027; still Clicks' latest word on 21 December ([update](https://discover.clicks.tech/communicator-manufacturing-update); [9to5Google](https://9to5google.com/2026/11/20/clicks-communicator-minor-timeline-delay/)) |
| Price | $649; $499 for pre-orders until 1 October 2026 ([clicksphone.com](https://clicksphone.com/communicator)) |
| Bootloader | **Unlockable through Clicks.** Clicks' CEO has said a buyer can order an unlocked device and Clicks will provide a code to unlock the bootloader, which may affect the warranty (the owner, 29 November 2026). Reddit users report that Clicks support confirmed this by email; other user reports are on [Lemmy](https://l.hostux.net/post/1054965) and the [/e/OS forum](https://community.e.foundation/t/clicks-communicator/78653). Clicks' own pages don't describe the process yet, nor whether we can relock with our own verified-boot keys. The owner's decision: go ahead on this; a Linux port of the SoC widens support anyway |
| Kernel source | Not published; no developer program yet |
| FCC | **The phone is filed and granted: FCC ID 2BVEP-CC1000** (model CC1000), applied for and granted 11 December 2026 ([fccid.io](https://fccid.io/2BVEP-CC1000)). Wi-Fi 2.4 and 5 GHz, Bluetooth, NFC (13.56 MHz), cellular, and 3.6–3.9 GHz (5G band n77). Public now: labels, antenna specs, test and SAR reports. The user manual and internal photos are held confidential until 9 June 2027. Schematics, block diagram and parts list are held with no release date. The Power Keyboard is 2BVEP-CP1000 (20 May 2026). A grant is a step toward shipping, not word that deliveries have started |

## The hardware

From [clicksphone.com/communicator](https://clicksphone.com/communicator)
unless marked otherwise.

| Part | What it is | What Phoenix needs |
| --- | --- | --- |
| SoC | MediaTek **Dimensity 8300** (MT6897; MediaTek's IoT name MT8883), 4 nm | The port: [below](#the-port) |
| Memory | 12 GB RAM; 256 GB storage, microSD up to 2 TB | — |
| Screen | 4.03" AMOLED, 1080×1200 (nearly square) | A device profile; the phone layout checked at this shape |
| GPU | Mali-G615 | Mesa's panthor (works on the same SoC on mainline) |
| Keyboard | Physical, backlit; QWERTY, QWERTZ, AZERTY, Korean and Arabic. **The key surface is touch-sensitive**: swiping across the keys scrolls ([TechCrunch](https://techcrunch.com/2026/01/02/clicks-debuts-its-own-take-on-the-blackberry-smartphone-plus-a-79-snap-on-mobile-keyboard/)). Its interface (I2C, HID, a microcontroller) is unknown | [Keyboard and touch surface](#1-keyboard-and-touch-surface) |
| Fingerprint | In the space bar; type and vendor unknown | [Fingerprint](#3-fingerprint) |
| Signal Light | A notification light on the side, with colours and patterns per contact or app ([TechCrunch](https://techcrunch.com/2026/01/02/clicks-debuts-its-own-take-on-the-blackberry-smartphone-plus-a-79-snap-on-mobile-keyboard/)) | [Notification light](#2-the-notification-light) |
| Keys | Prompt Key (hold to dictate), Clicks Key (shortcuts), and a kill switch that can be set to do-not-disturb, airplane mode or turning the light off ([milestones](https://discover.clicks.tech/new-hardware-and-software-milestones-communicator)) | [Keys and switch](#4-the-keys-and-the-switch) |
| Radio | 5G, LTE, WCDMA and GSM on wide bands; nano-SIM plus eSIM, both active at once; NFC; Wi-Fi 6 (6E per [Wikipedia](https://en.wikipedia.org/wiki/Clicks_Communicator)), Bluetooth 5.4 | Telephony: [the port](#the-port) |
| Other | 50 MP rear camera with OIS, 24 MP front; 4,350 mAh battery, Qi2, USB-C, 3.5 mm jack; swappable back covers | — |
| Stock | Android 17, with updates promised to Android 20 and 5 years of security patches | Halium on Clicks' Android build |

## The port

The Dimensity 8300's built-in modem speaks MediaTek's CCCI protocol, which
only the vendor kernel has. Mainline Linux has drivers only for MediaTek's
PCIe modem modules (`t7xx`). So:

1. **Halium first** (tier c, [HARDWARE.md](HARDWARE.md#c-android-devices-through-halium)).
   Phoenix runs on Clicks' Android kernel and vendor drivers through
   libhybris. That gets calls, data, cameras, the fingerprint reader and
   sensors through Android's own drivers. MediaTek phones already run Linux
   this way: the Volla Quintus (Dimensity 7050) runs Ubuntu Touch, with
   calls and fingerprint through Android's drivers
   ([devices.ubuntu-touch.io](https://devices.ubuntu-touch.io/device/algiz)).
   It needs Clicks' kernel source and a Treble-compliant build (likely on
   Android 17, not confirmed). Phoenix first applies
   ([LUNEOS.md](LUNEOS.md)): LuneOS's Halium pieces fill gaps only where
   Phoenix has none.
2. **Mainline later, if it gets there.** A hobbyist runs mainline Linux on
   the Lenovo Xiaoxin Pad Pro 12.7 (TB375FC), which has the same SoC. Display,
   GPU (panthor), Wi-Fi, Bluetooth, audio, charging and suspend work; cameras,
   fingerprint and USB host don't. That's 182 patches, one merged so far
   ([buntos-TB375FC](https://github.com/ducdx86/buntos-TB375FC)). Without a
   modem driver, mainline means a phone with no calls, so it waits.

**One port, two phones (the owner, 29 November 2026):** the **Minimal Phone
2** is a target alongside the Communicator, because it is "basically the same
phone":
- the same Dimensity 8300;
- a QWERTY keyboard under a 3.92" 1080×1240 AMOLED (90 Hz);
- 12 GB for units ordered in the Kickstarter and pre-orders, 8 GB after
  (12 GB on the 512 GB model);
- unlockable, per its Kickstarter FAQ;
- shipping 1-8 February 2027, per the maker
  ([minimalcompany.com](https://minimalcompany.com/products/minimal-phone-2),
  29 November 2026), a week or two after the Communicator's first deliveries.

Its keyboard is "touch-capacitive" and "can also detect touch" (the maker's
page); whether a swipe scrolls, and how the touch reaches the system, isn't
said.

The Halium port, the keyboard work and the simulator profile serve both, and
`--device minimal-phone-2` gets its own profile. Its touch surface,
fingerprint reader and notification light are unconfirmed, so each feature
is switched on per device in `device.json`. The Lenovo TB375FC tablet shares
the SoC as well.

| Subsystem | Verdict, 29 Nov 2026 |
| --- | --- |
| Bootloader unlock | An unlock code from Clicks, per its CEO (warranty may be affected); the process isn't published yet |
| Boot, display, GPU | Halium: needs porting. Mainline: works on the same SoC's tablet |
| Wi-Fi, Bluetooth | Needs porting |
| Modem | Halium: needs porting, feasible. Mainline: blocked |
| Keyboard keys | Unknown, likely plain evdev |
| Touch surface | Unknown |
| Notification light | Needs porting; Linux's multicolour LED class fits |
| Fingerprint | Halium: through Android's driver. Mainline: blocked (the reader is tied to the vendor's secure enclave) |
| Cameras | Halium only |

## What Phoenix builds now, before the phone ships

All three missing features are built and tested in the simulator first, the
way everything else is (`--device clicks-communicator`). Then each needs only
its backend when hardware arrives.

### 1. Keyboard and touch surface

- **The device profile:** the 4.03" 1080×1200 screen, a hardware keyboard
  that is always present, so the on-screen keyboard stays away (GAPS V8), and
  Clicks' layouts.
- **The touch surface:** a swipe across the keys scrolls the page, and moves
  the cursor in a text field. The same swipe through card view moves between
  cards, as `TrackpadSwipe.qml` does for a trackpad. A tap is still a key.
- **Webos's own keyboard behaviours:**
  - the Pre's Orange/Sym keys and Just Type from the first key pressed
    (feature inventory);
  - copy, paste and select with the keyboard;
  - the backlight following the screen and the ambient light.
- **Backend:** evdev, whatever the interface turns out to be. The touch
  surface is read as a pointer or scroll device, and the code maps it to
  gestures.

**Built (29 November 2026, `cloud/clicks-keyboard`).** In the simulator,
tested; the device side is written and waits for units (GAPS V11).

- **The profile:** `--device clicks-communicator`
  (`meta-phoenix/recipes-phoenix/phoenix-device-config/files/`,
  `clicks-communicator/device.json`; HARDWARE.md, "Device profiles"): the
  panel 1080x1200 at 4.03", ~401 ppi, so density 2.25 by the shell's rule
  (`Theme.densityFor`, as every profile), 480x533 legacy pixels in the phone
  layout; 8 cores, 12 GB; the gesture bar on (no Home button); no corner or
  cutout data, which the profile's notes say. The phone layout at this
  nearly square shape needed no change: the status bar, a four-column
  launcher, the cards, the dashboard and Just Type's field all fit.
- **The keyboard:** `hardwareKeyboard.builtIn`, so it is always attached
  and a field never brings the virtual keyboard up by itself (its button
  above the gesture bar still does); Clicks' five layouts listed (QWERTY,
  QWERTZ and AZERTY are the keyboard layer's; Korean and Arabic need an
  input method it lacks). The simulator draws the keyboard under the
  screen (`SimHardwareKeyboard.qml`, Phoenix's own drawing): a click types a
  key through the platform's queue, as the keyboard does.
- **The touch surface** (`KeySurface.qml`, one component for both kinds):
  past 3 mm (half a key's pitch) a swipe locks to an axis; up or down it
  scrolls what has the focus, with momentum after a flick (0.998 a ms,
  UIScrollView's normal deceleration; a finger held still 40 ms before it
  lifts makes no flick, as Android's VelocityTracker assumes then); sideways in a text field it moves the
  cursor a character every 1.6 mm (a quarter key, as GAPS V4's cursor
  control), selecting with Shift held; in card view sideways it moves
  between the cards through `TrackpadSwipe`, and up or down does nothing. A
  key pressed or held before the swipe locks makes the touch a key press;
  once locked, the keyboard's keys are dropped until 150 ms after it ends,
  so a swipe never types and a press never scrolls. The gain is 2.5 screen
  mm per surface mm: a swipe across the ~25 mm of keys moves the content
  about a screen.
- **Backend:** `KeySurfaceInput` (Phoenix.Native) opens the evdev node
  device.json's `keySurface.name` names, as a wheel (`REL_WHEEL` /
  `REL_HWHEEL`, their high-resolution forms preferred) or a touch surface
  (`ABS_MT_*` slot 0, or `ABS_X`/`ABS_Y` with `BTN_TOUCH`, in mm by the
  kernel's resolution or `unitsPerMm`), grabbed so the compositor does not
  make it a pointer. The name is empty until units ship; then it is one line
  in device.json. The scroll reaches an app as a wheel event on its window
  (the simulator's web view; on a device the app's Wayland surface,
  `LsmWindowSource.scrollTarget`, not run). On a device the shell's own
  keyboard is not the input method (maliit-server's is), so the shell
  learns of an app's text field from luna-surfacemanager's input method
  (`compositor.inputMethod.methods[displayId]`: `active` while an app's
  `wl_text_model` is, `targetSurfaceItem` its surface;
  `waylandtextmodel.cpp:140-212`), as `LsmWindowSource.inputFocusChanged`;
  the cursor's arrows go to that surface with their evdev keycodes, a Shift
  pressed around them to select (`LsmWindowSource.sendInputKey`; not run).
- **webOS's keyboard:** Orange is the keyboard's Alt and Sym its Control, as
  the Pre's (`WindowServer.cpp:619-625`, `PreKeymap.h:42`); Clicks' 123 key
  is the Orange key (`orangeKey: "alt"`), and Sym has no known key yet
  (`symKey: ""`). Shift and Orange latch for one key and lock pressed twice
  (the Pre's, and Clicks' own guide for the 123 key); Shift latches on every
  built-in keyboard, one with no Orange key known too (the Minimal Phone
  2's), and a latched Shift shifts every key as a held one (Shift then `.`
  is `>`); Orange types each
  key's alternate (`hardwareKeyboard.alternates`; the simulator's legends
  are Phoenix's own, after BlackBerry's, until Clicks' are known); Sym
  alone shows the virtual keyboard's symbols, where the Pre's opened
  WebKit's symbol picker; Shift or Orange pressed in card view or the
  launcher opens Just Type at once (`OverlayWindowManager.cpp:981-985`),
  and any letter did already.
- **The backlight:** `phoenix-devices` lights the LED named in
  `keyboardBacklight`, or any `*kbd_backlight`, as luna-sysmgr lit the
  Pre's keypad (`DisplayManager::getKeypadBrightness`,
  `DisplayManager.cpp:2098-2137`): at the display's maximum brightness,
  less on a low battery without a charger, off while the display is dimmed
  or off, in dock mode and outdoors. The simulator's drawing goes dark with
  the screen. Following the ambient light more finely than "outdoors" is
  left.
- **The Minimal Phone 2** (same SoC; the owner, 29 November 2026) has a
  profile beside it, `--device minimal-phone-2`: 3.92" 1080x1240, ~420 ppi,
  density 2.25; a built-in QWERTY keyboard drawn with the same component;
  no `keySurface` until its touch-capacitive keys are understood
  (HARDWARE.md, "Device profiles").
- **Left for hardware:** the surface's evdev name and kind, the keys
  Orange and Sym send, Clicks' printed Orange legends, and how the panel is
  mounted (`compositor.env` assumes upright); then a run on the device.

### 2. The notification light

webOS had this: the LED throbber and Blink Notifications
(luna-sysmgr `Src/base/CoreNaviLeds.cpp`, `conf/defaultPreferences.txt`
`LEDThrobberEnabled` and `BlinkNotifications`). It is an open item in the
[feature inventory](spec/feature-inventory.md). Phoenix brings it back and
goes further:

- **The original first:** a pulse while the phone is asleep with unread
  notifications, and the Blink Notifications preference.
- **Colours per app and per contact:** the default colour comes from the app's
  icon; a contact's colour is set in Contacts. Patterns tell kinds apart:
  missed call, message, reminder, low battery, charging.
- **Settings > Notifications > Light:** turn it on or off, the colours, the
  patterns, and quiet hours. The kill switch can turn it off.
- **Backend:** Linux's multicolour LED class with the pattern trigger, through
  a `com.palm.leds`-style Luna service, so apps keep webOS's API. In the
  simulator, a light at the screen's edge.

**Built (29 November 2026, `cloud/clicks-light`).** In the simulator,
tested; the device side is written and waits for units (GAPS N10).

- **What the original did** (luna-sysmgr; the shell follows it): the
  throbber is CoreNaviManager's (`CoreNaviManager.cpp:444-660`). Each
  window with new content holds a request (`WebAppMgrProxy.cpp:380-393`):
  every Enyo dashboard while it has unread layers, again when layers are
  added (`DashboardContent.js:73-152`), and a popup alert opened with
  `throb` (`windows.js:180-188`); a banner alone never did. With any
  request it double-pulses (`ledDoublePulse`: 150 ms up, 100 ms held,
  100 ms apart, then 3 s dark, `:577-580`) at 50, or 100 outdoors
  (`:544-570`; its night-time 15/25 never runs, as `tm_hour > 6 ||
  tm_hour < 22` is always true, `:555`), **only while the display is
  off** (`:573`, `:604-628`). The display coming on stops it and keeps the
  requests; unlocking, or Power on the lock screen, clears them all
  (`:648-649`; `DisplayStates.cpp:1289-1293`). Of the two preferences in
  `conf/defaultPreferences.txt`, only `BlinkNotifications` was read, into
  `ledThrobberEnabled` (`Preferences.cpp:577-582`). No Luna service for
  the LED existed: apps used `PalmSystem.addNewContentIndicator`, which
  WebAppMgr passed to LunaSysMgr.
- **Phoenix the same:** `NotificationLight.qml` keeps the requests (each
  notification row, again when a layer is pushed on it; not live
  activities; `PalmSystem.addNewContentIndicator` and
  `removeNewContentIndicator`, now real in both runtimes, through
  shellhost on a device) and `NotificationLight.js` makes the light's
  program: the original's pulse, timing, brightness and rules.
  `BlinkNotifications` (the original's key; Settings used to write
  `blinkNotifications`, still read) is whether notifications light it;
  `LEDThrobberEnabled` is the light at all.
- **Colours:** a contact's first (Contacts > Edit > Tones > Light colour,
  kept in `org.webosphoenix.contacttone:1` with the message tone, the
  record Phoenix already keeps beside the person, readable by Phone and
  Messaging; a text or a missed call from them carries `lightColor`),
  then the user's per app (Settings), then the app icon's dominant colour
  (`ImageTools.dominantColor`: hue-binned, weighted by opacity and
  saturation, at full value; worked out once per app), else white.
- **Patterns by kind:** missed call three pulses; message the original's
  two; reminder or alarm one slow breath; other apps two; low battery
  (10% or less, no charger) a red blink every 5 s; charging steady amber,
  green or off once full, **off by default** (Clicks describes it as an
  option). Several pending: each colour and pattern once, in the order
  they came, then again. Notifications come before the battery.
- **Settings > Screen & Lock > Notification light** (`NotificationLight.tsx`;
  deep link `{page: "screen", section: "light"}`): the light, Blink
  notifications, what lights it (each kind), the per-app colours, quiet
  hours and "dark with Do Not Disturb" (the ringer switch silent, which is
  Phoenix's Do Not Disturb). It sits under Screen & Lock, where the Blink
  toggle was, because a top-level Notifications page needs a launcher icon
  of its own (new art).
- **The kill switch's hook:** `shell.notificationLight.suppressed`, one
  state; while true the light stays dark. Lane 4 sets it.
- **Backend:** `phoenix-devices`' `NotificationLed` drives the LED
  device.json names (`notificationLight: {"led", "multicolor"}`; HARDWARE.md,
  "Device configuration"), never guessed: the colour to `multi_intensity`
  in `multi_index`'s order, the pattern as the `pattern` trigger's
  brightness/ms pairs (`repeat` -1, or 1 with several colours, each in
  turn), else the `timer` trigger's `delay_on`/`delay_off`, else steady.
  A single-colour LED (the Pre's) shows the patterns only. The shell sends
  the program to `com.palm.display/phoenix/light` (shell only, like the
  display reports); there is no app-facing LED API, as there was none.
- **The simulator:** `--device clicks-communicator` draws the Signal
  Light on the right side (the profile's `light`; `SimNotificationLight.qml`),
  live colour, pattern and brightness, over the dark screen; Device >
  Notification Light > Test Pulse, and Mark Notifications Seen;
  `--scene notificationlight`.
- **Tests:** `tst_notificationlight` (the rules, the shell over the
  simulator's source), `tst_lsmstatus`, `devices-test` (a fake multicolour
  LED with the pattern trigger, a single-colour one with the timer, the
  service), Settings' vitest (`NotificationLight.test.tsx`),
  `tools/test-community.cjs` (the Settings page, Contacts' Light colour
  and a text carrying it), `tools/test-device-profiles.py`.
- **Left for hardware:** the Signal Light's LED name (and whether it is a
  multicolour LED with the pattern trigger), then a run on the device. The
  Minimal Phone 2's light is unconfirmed, so its profile has none.

### 3. Fingerprint

webOS 1 to 3 had no fingerprint reader: its security was the passcode
alone. So Phoenix follows the original's passcode, lock screen and security
model exactly, and adds the finger on top, never in place of the passcode:

- **Settings > Screen & Lock > Fingerprints:** enrol a finger, name it,
  remove it.
- **Lock screen:** unlock with a finger, with the passcode always as the
  fallback. A failed read counts toward its own limit, not the passcode's.
- **Apps:** an approval prompt (`com.webosphoenix.biometric`) for the
  Passwords app, payments and app sign-ins. Apps never see the fingerprint
  itself, only "yes" or "no".
- **Backend:** Android's fingerprint driver through Halium on this phone, and
  fprintd/libfprint where a mainline device has a supported reader. In the
  simulator, a fake reader under Device > Fingerprint.

**Built (29 November 2026, `cloud/clicks-fingerprint`; on #158 and #159).**
In the simulator, tested; the fprintd backend is written and tested against
a fake fprintd; the Halium bridge waits for a device port (GAPS K6).

- **What the original did, and still does here:** the passcode is set in
  Screen & Lock and checked by the device lock service, never by the shell
  (luna-sysmgr `Security::matchPasscode`, `Security.cpp:325-385`): three
  wrong in a row hold the next try off for 15 s (`:43-44`), and an Exchange
  security policy's `maxRetries` end in a wipe (`Security::eraseDevice`,
  `:420-432`; `EASPolicyManager.cpp`). The lock screen asks for it once
  "Lock after" has passed (`LockWindow::requiresPasscode`,
  `LockWindow.cpp:1316-1327`), through its PIN pad or password panel
  (`LockWindow::tryUnlock`, `:1257-1287`). None of this changes: a finger
  is accepted only where the passcode would have been asked for.
- **The service:** `com.webosphoenix.biometric` (`services/biometric`): one
  core (`biometric.js`) that the device's Node service, the simulator's
  runtime and the shell's QML tests all run, over one small reader
  interface (`backends.js`). It keeps each finger's name, an id and the
  reader's own handle for it (fprintd's finger name, the HAL's fingerId):
  **never a template**. Matching stays inside the reader (libfprint's
  driver or a match-on-chip sensor) or the TEE (Android's HAL), which keep
  the prints; Phoenix sees only "match" or "no match". Its state is a 0600
  file on a device (`/var/lib/phoenix/biometric/state.json`).
- **A passcode first.** Enrolling needs a passcode set, and the passcode
  entered (`authorize {passCode}`, checked by `com.palm.systemmanager` and
  counted there like any try; it gives a token good for ten minutes).
  Why, as on every phone with a reader: a finger stands in for the
  passcode, so whoever adds one must show they know it (otherwise anyone
  holding an unlocked phone could add their own finger and come back
  later); and without a passcode there is nothing for the finger to stand
  in for, and no way back in when a finger stops counting. Turning the
  passcode off removes every finger, from the reader too.
- **When the passcode is needed in place of a finger** (the service
  decides; the shell only shows it): after a restart (a boot id: the
  passcode was not entered since this boot), after 48 hours without the
  passcode (or the clock set back past it), after 5 failed fingers in a
  row, once the passcode changed (until the new one is entered), and in a
  lockdown. The lock screen says which ("PIN required after restart",
  "Too many tries. Enter your PIN" ...) and the reader is not read. The
  last three are one latched state, cleared only by the passcode.
- **Failed fingers count toward their own limit, not the passcode's.** The
  passcode's tries and a policy's wipe protect the secret the user chose
  against guessing. A finger is not a guess at that secret; a reader rejects
  real fingers often (wet, cold, off-centre), and wiping a phone for a wet
  thumb would be wrong. The finger's own limit already bounds a stranger:
  5 tries, then the passcode, whose tries are counted (and wiped on) as
  before. Partial reads (too short, not centred) are not counted at all:
  the reader never compared them. A match resets the count.
- **The lockdown hook (lane 4):** `shell.fingerprintLockdown()` (or
  `phoenix/lockdown` on the bus, the shell or the device lock service):
  one state, the passcode until it is entered.
- **The lock screen** (`LockScreen.qml`, `Biometric.qml`): with a finger
  enrolled and "Unlock with fingerprint" on, the reader is read while
  locked (the screen off too: a finger wakes it and unlocks, as a side
  sensor does on Android); a match unlocks past the padlock, the PIN pad
  and "Lock after". Not in dock mode, with a call ringing, or while a
  security policy's dialog is up (it asks for the passcode itself). A
  failed finger shows "Not recognized. Try again" under the padlock (or
  the panel) and shakes.
- **The approval API:** `luna://com.webosphoenix.biometric/authenticate
  {reason}` -> `{returnValue, approved}`. The shell's sheet
  (`BiometricSheet.qml`, over everything, after the unlock) says "Use
  fingerprint for <app>" and the reason, reads the reader, and offers Use
  PIN / Use Password and Cancel; it asks for the passcode at once when a
  finger does not count now, and after the fifth failed finger. The app
  hears only the answer. A device with no passcode answers `NOT_AVAILABLE`
  (nothing to approve with). ACG groups: `biometric.authenticate` (trust
  level dev: any app may ask; the user answers), `biometric.manage`
  (Settings), `biometric.shell` (the shell: reading the reader, the
  sheet's prompts and answers) and `biometric.passcode` (the device lock
  service tells it of the passcode). The first user: **Passwords** asks
  before it shows or copies a password or a protected field, once per
  entry opened (`@phoenix/luna` `approved()`).
- **Backends** (`device.json` `fingerprint: {backend, sensor}`; HARDWARE.md,
  "Device configuration"):
  - `fprintd`: `net.reactivated.Fprint` on the system D-Bus (Manager
    `GetDefaultDevice`; Device `Claim`, `ListEnrolledFingers`,
    `EnrollStart`/`Stop`, `VerifyStart("any")`/`Stop`,
    `DeleteEnrolledFinger`, `Release`; the `EnrollStatus` and
    `VerifyStatus` signals), through `dbus-next` (the image adds that Node
    module; without it the reader says it is not available). fprintd keeps
    prints by finger name, so each Phoenix finger takes one of its ten.
  - `halium`: a stub that says "not available" until the port's bridge
    exists (below).
  The Communicator's profile: `{"backend": "halium", "sensor": "spacebar"}`.
  The Minimal Phone 2's reader is unconfirmed: none.
- **The simulator:** a fake reader (Device > Fingerprint: Touch with
  Enrolled Finger, Ctrl+F2; Touch with Unknown Finger, Ctrl+F4; Lift
  Finger, Ctrl+F6; Ask for Approval), read by whichever page armed it (the
  lock screen, the sheet, Settings enrolling). An enrolment takes six
  touches with a lift between. `--device clicks-communicator` marks the
  sensor in the drawn space bar, brighter while it is read and with a
  finger on it; each start of phoenix-sim is a restart. `--scene
  fingerprint` sets a PIN of 2580 and opens Settings > Fingerprints.
- **Tests:** `tst_fingerprint` (the fallback rules, the lock screen, the
  enrol flow, the approval sheet, over the service's own core and a fake
  reader), `services/biometric/biometric.test.ts` (the fprintd backend
  against a fake fprintd: claim, enrol stages, verify and its restart,
  delete, release; the Halium stub; the choice by device.json),
  `systemmanager.test.ts` (it tells the service of the passcode),
  Settings' vitest (`Fingerprints.test.tsx`), `tools/test-passwords.cjs`
  (the approval before Show and Copy), `tools/test-device-profiles.py`.

**What the Halium port must provide** (the Communicator; any Halium phone):

1. **A bridge process**, `phoenix-fingerprint-hal`, that the service starts
   and talks to in JSON lines on its standard input and output (the
   protocol is in `backends.js`, `createHaliumBackend`): `info`, `enroll`,
   `verify`, `cancel`, `remove`, and the events `progress {remaining}`,
   `done {fingerId}`, `match {fingerId}`, `nomatch`, `acquired {info}`,
   `error`. It replaces the stub in `chooseBackend`.
2. **The HAL through libhybris:** `android.hardware.biometrics.fingerprint`
   `IBiometricsFingerprint@2.1`-`2.3` (HIDL: `setNotify`, `preEnroll`,
   `enroll(hat, gid, timeout)`, `postEnroll`, `authenticate(operationId,
   gid)`, `cancel`, `remove(gid, fid)`, `enumerate`, `setActiveGroup`) or
   `IFingerprint` (AIDL, Android 12 on: `createSession(sensorId, userId,
   cb)`, then `ISession` `enroll(hat)`, `authenticate(operationId)`,
   `removeEnrollments`, `enumerateEnrollments`, and the callbacks
   `onEnrollmentProgress`, `onAuthenticationSucceeded`/`Failed`,
   `onAcquired`), whichever Clicks' vendor image has, with its
   `setActiveGroup` / user id and a writable template directory for it.
3. **A HardwareAuthToken for enrolling.** The HAL refuses to enrol without
   one: Android's Gatekeeper (`IGatekeeper` `enroll`/`verify`) issues it
   for a verified credential. The port enrols Phoenix's passcode with
   Gatekeeper when it is set or changed (com.palm.systemmanager tells the
   bridge), and `authorize` gets the token from `verify` for the enrolment.
   The passcode itself never leaves the device lock service and the
   bridge.
4. **The vendor's services running:** the fingerprint HAL service and
   Gatekeeper/Keymaster in the TEE (the vendor's `init` scripts under
   Halium), the sensor's power and its SELinux contexts as Android has them.
5. **The space bar's touch:** whether the sensor sends its own touch event
   (a wake from suspend, as Android's `onAcquired` with the screen off) so
   that a finger wakes the device to unlock.

### 4. The keys and the switch

- **Prompt Key:** hold it to talk to the Assistant, the same as the gesture
  bar's hold.
- **Clicks Key:** a shortcut the user picks in Settings: an app, a Just Type
  action, or the flashlight.
- **The switch:** do-not-disturb, airplane mode or the light, chosen in
  Settings.

**Built (29 November 2026, `cloud/clicks-keys`; on #162, #159 and #158).**
In the simulator, tested; the device side is written and waits for units
(GAPS V12).

- **The nearest original:** webOS had none of these keys; the Pre's ringer
  switch is the closest. luna-sysmgr kept the switch's last state
  (`InputManager::setKeyState`, `InputManager.cpp:801-806`) and answered
  `com.palm.keys /switches/status {get}` from it (`getKeyState`,
  `:768-777`); audiod kept the ringer silent for as long as it was down
  (`NativeAlertManager::actOnChanged`, `NativeAlertManager.cpp:374-382`);
  Key_Ringer went through with the screen off and over the lock screen
  without waking it (`DisplayManager.cpp:3147-3165`, `LockWindow.cpp:1934,
  1963`); and the system menu's Mute Sound sent the same key
  (`SystemMenu.cpp:900-915`). The kill switch follows all of that.
- **Prompt Key** (`DeviceKeys.qml`): down, the screen comes on and the
  Assistant opens listening, through the same `Shell.openAssistant` the
  quick launch's held launcher button uses (`QuickLaunch.assistantRequested`;
  the gesture bar's own hold is the meta key, `GestureArea.metaHeld`, so it
  is the launcher button's hold that the key shares): not over the lock
  screen, in First Use or dock mode, nor with the Assistant turned off.
  Held past 400 ms (the gesture bar's hold, `GestureArea.holdDelay`) it is
  push to talk: the recording goes on until the key is let go
  (`AssistantOverlay.pushToTalk`, `endPushToTalk`), then what was said is
  asked. **A short press** starts exactly what the hold starts, and the
  Assistant then stops listening by itself when the speaker does (its
  microphone's `autoStop`). Why: a press that did nothing would make the
  key feel broken, and one that did something else would teach two
  gestures for one key; the press and the hold differ only in how the
  recording ends, as Clicks describes the key ("hold to dictate"). Already
  open, the key listens again.
- **Clicks Key:** Settings > Screen & Lock > Keys and Switch
  (`KeysAndSwitch.tsx`; the system preference `deviceKeys.clicksKey`): the
  flashlight, an app, a Just Type action (a Quick Action from Just Type's
  list: its app with its launch parameter empty, as Just Type launches it)
  or nothing. **The default is the flashlight:** it is the one choice that
  needs no set-up and works with the screen off and locked (torchd's
  `toggle`, as the Flashlight app uses it), and a torch is what a phone's
  spare key most often does. An app or an action turns the screen on and
  opens over the unlocked device; locked, the lock screen is what shows.
- **The kill switch:** a position, not a press. While it is on its job is
  done and held; off, the state from before it is put back (the owner,
  30 November 2026): turning it on records the setting the job changes
  first (`killSwitchPrior`), so Do Not Disturb or airplane mode that was
  already on stays on when the switch goes off, and one that was off goes
  off again, however often it is flipped. Its job (`deviceKeys.killSwitch`): **Do Not Disturb**
  (the default, the Pre's ringer switch: the sound muted through the same
  `system.muted` the system menu's Mute Sound sets, which the notification
  light's "dark with Do Not Disturb" now follows as well as the ringer
  switch), **airplane mode** (`system.airplaneMode`, the system menu's own
  row) or **the notification light off** (lane 2's
  `NotificationLight.suppressed`; no setting changes, so nothing to
  record). A new job chosen while it is on: the old one put back as it
  was, the new one recorded and done, at once. At boot the position is
  applied once the preferences are in; what the switch last did and the
  setting before it are kept (`killSwitchApplied`, `killSwitchPrior`: the
  device's system preferences, the simulator's settings), so a restart
  while it is on still puts back the state from before it, and one turned
  off while the device was off puts it back at boot. Reset All Settings
  while it is on makes the reset's default for the job's setting (Do Not
  Disturb off, airplane mode off) the state from before it, so the switch
  off then gives the reset's state; the job stays held while the switch is
  on (the device's reset service writes `killSwitchPrior`, the runtime's
  reset reports it; the shell takes it only while the switch holds
  `dnd` or `airplane`: `killSwitchPriorReported`). The effects of a job that arrives with the system service's
  report wait until that report is applied, or they would not be saved
  (found in the simulator: muted came back after the switch went off).
  `shell.fingerprintLockdown()` (lane 3) is not one of the jobs: Clicks
  lists three, and none is lockdown.
- **With the screen off** the two keys still act, as Power does: asleep,
  the shell's `UserActivity` drops every key but those it is told to let
  through, and it now lets the keys' scan codes through
  (`passScanCodes`, from `DeviceKeys.scanCodes`). The Prompt Key wakes
  the screen (the Assistant opens only once unlocked, as above); the Clicks
  Key's flashlight toggles and the screen stays dark; an app or action
  wakes it. The switch is not a key event (phoenix-devices reports it on
  the bus), so the screen being off never stopped it. Letting them through
  the asleep filter, rather than installing DeviceKeys' filter ahead of it,
  keeps the rule in the one place that decides what reaches the device
  while asleep; filter order is only creation order (found in #163's
  review: the simulator's menu called the shell directly, which hid it;
  its entries now send the keys' real scan codes through the platform).
- **The simulator:** Device > Clicks Keys: Press Prompt Key (Ctrl+F1), Hold
  Prompt Key (Ctrl+F3, checked while held: choose again to let go), Press
  Clicks Key (Ctrl+F9), Kill Switch On (Ctrl+F12, checked while on). The
  switch is drawn on the device's left edge (the profile's `switch`; where
  Clicks puts it is not known), orange with its knob down while on, and it
  stays where it was left from one start to the next, so a start applies it
  as a boot does. **The modifier leak lane 3 found** (Ctrl+Alt+digit
  shortcuts left the Communicator's Orange latched): Qt sends a key a
  shortcut takes only as a `ShortcutOverride`, never as a key press, so
  `KeyboardAccess` saw Alt pressed and let go with nothing between, and
  latched it. It now counts a `ShortcutOverride` as the other key
  (`tst_keyboardaccess` test_shortcutDoesNotLatch); the new shortcuts use
  Ctrl with function keys all the same, as Ctrl never latches.
- **Tests:** `tst_devicekeys` (the switch's rules at start and live, the
  light, the Prompt Key's tap, hold and scan code, the Clicks Key's
  shortcuts), `tst_keyboardaccess`, `devices-test` (the switch on
  `/switches`, device.json), Settings' vitest (`KeysAndSwitch.test.tsx`),
  `systemmanager.test.ts` (getSystemStatus `keysAndSwitch`),
  `tools/test-device-profiles.py`.

**The device contract** (what the shell expects; the real codes are not
known until units ship):

| | Linux input event | How it reaches the shell | device.json |
| --- | --- | --- | --- |
| Prompt Key | `EV_KEY` `KEY_ASSISTANT` (583), press and release | the compositor's key event, scan code 591 (code + 8), taken whatever has the focus (`SystemKeys.scanCodes`) | `"promptKey": {"code": 583}` |
| Clicks Key | `EV_KEY` `KEY_PROG1` (148), press | the compositor's key event, scan code 156 | `"clicksKey": {"code": 148}` |
| Kill switch | `EV_SW` `SW_MUTE_DEVICE` (14), 1 on, 0 off; readable at any time (`EVIOCGSW`) | `phoenix-devices`: `com.palm.keys /switches` `{key: "killswitch", state: "down" \| "up"}`, and `{get: "killswitch"}` at start | `"killSwitch": {"type": "EV_SW", "code": 14, "onValue": 1}` |

The port either makes the kernel send these (the keys' `linux,code` in the
device tree, or a udev hwdb keymap for the keyboard's controller) or
changes the numbers in device.json to what the hardware sends; nothing
else changes. A switch that sends keys instead (`EV_KEY`, as OnePlus's
alert slider) is `"type": "EV_KEY"` with its code and the value that means
on. If the keys come through Android's input stack under Halium, the
bridge passes them on as these evdev events (a `uinput` device). Left: the
real codes, where the switch sits (for the simulator's drawing), and a run
on the device.

## The tablet in parallel

**The owner's choice (29 November 2026): the Lenovo Xiaoxin Pad Pro 12.7
(TB375FC) is the main tablet**, and the PineTab2 stays an active target.

The TB375FC has the Communicator's SoC, so one kernel and one set of drivers
serve both tracks. A mainline port of it already runs display, GPU, Wi-Fi,
Bluetooth, audio and suspend ([buntos-TB375FC](https://github.com/ducdx86/buntos-TB375FC)).
Its unlock relies on a development bootloader image of unknown origin, which
needs checking.

PINE64 paused all its Linux devices from 20 August 2026 until mid-2027 at the
earliest
([Tom's Hardware](https://www.tomshardware.com/pc-components/dram/pine64-halts-all-linux-device-production-until-at-least-mid-2027-as-memory-shortage-bites)).
The PineTab2 still has its image built and waiting for the owner's boot, and
stays a target for the units people own.

## The order of work

1. **Wrap up what's in flight (this weekend, local):**
   - the Rev 45 UTM pass;
   - the PinePhone Pro image;
   - the arm64 VM image upload;
   - the PineTab2 boot (the owner's tablet).

   After that, Fairphone 6, Odin 2 Portal, Raspberry Pi 4, GPD Pocket 4 and
   Zinwa Q25 keep only their CI parsing.
2. **The simulator features (cloud):** the device profile and touch surface,
   the notification light, fingerprint, then the keys and the switch, in
   that order.
3. **Port groundwork (cloud and local):**
   - a `clicks-communicator` machine on Phoenix's Halium base;
   - the Dimensity 8300 pieces: panthor, MediaTek's audio, CCCI through
     Android's radio driver;
   - tested in the arm64 VM until a phone exists.
4. **Ask Clicks** (worth doing, but not a blocker; the owner, 29 Nov):
   - the unlock process and its warranty terms;
   - relocking with our own verified-boot keys;
   - the kernel source date;
   - a developer unit or program.
5. **On delivery:** unlock, dump the partitions and the device tree, then
   bring it up in the order in [HARDWARE.md](HARDWARE.md#bring-up-order-every-device).

## Watching for it to ship

Cloud checks every few days and reports anything new to the owner and the
board:
- Clicks' [updates page](https://clicks.tech/pages/communicator-updates)
  (newsletter sign-up), its [blog](https://discover.clicks.tech) and its X
  account (@clickskeyboard);
- FCC grantee [2BVEP](https://fccid.io/2BVEP), for the phone's own filing;
- XDA and the Linux-phone communities, for unlock and kernel-source reports
  once units ship.
