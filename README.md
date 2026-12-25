# webOS Phoenix

Bringing the classic Palm webOS phone and tablet experience back, built on the
open-source **webOS Open Source Edition (OSE)**.

webOS OSE is a modern, maintained, Apache-2.0 platform (Linux, systemd, Qt 6,
Wayland, Chromium-based web runtime), but its UI is designed for TVs and
kiosks. Phoenix replaces that UI with the one that made webOS great on the Pre,
Pre 2, Pre 3, Veer and TouchPad: cards, gestures, the quick launch bar, stacked
notifications, Just Type. It reuses the original Open webOS artwork and
measurements wherever the license allows.

There are two lines. **1.x** stays very close to the original webOS and is
never deprecated: it is for the fans. **2.0** is a modern revamp in style
and features, including docking to monitors and TVs, to bring webOS back.
See [docs/ROADMAP.md](docs/ROADMAP.md#two-lines-1x-and-20).

**Try it** on a Mac or Ubuntu, in a clone of this repository:

```sh
./phoenix run
```

One command installs what is missing (Homebrew's Qt and tools on a Mac; Qt
6.11.3, Node.js 22 and the packages on Ubuntu; the assistant's models, its
voice, Kitten TTS, and its built-in language model, Qwen3 0.6B),
builds, and starts the simulator, adaptive: resize its window and it is a
phone or a tablet by the size, live. `./phoenix run phone` or `tablet` fixes
the layout, `./phoenix check` only says what it would install, and
`--no-assistant` / `--offline` skip downloads. Run again, it checks
everything in about two seconds. See [Run the simulator](#run-the-simulator).

| Lock screen | Card view | Card stack | Reordering | App | Launcher | Dashboard | Just Type | System menu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ![](docs/screenshots/locked.png) | ![](docs/screenshots/cards.png) | ![](docs/screenshots/stacks.png) | ![](docs/screenshots/reorder.png) | ![](docs/screenshots/maximized.png) | ![](docs/screenshots/launcher.png) | ![](docs/screenshots/dashboard.png) | ![](docs/screenshots/justtype.png) | ![](docs/screenshots/systemmenu.png) |

*Simulator at the Pre's native 320×480. Status bar, lock clock, quick launch,
launcher tabs and menus use the original Open webOS art.*

| Keyboard | Keyboard, sideways | TouchPad keyboard |
| --- | --- | --- |
| ![](docs/screenshots/keyboard.png) | ![](docs/screenshots/keyboard-landscape.png) | ![](docs/screenshots/tablet-keyboard.png) |

*The Open webOS phone and tablet keyboards (keyboard-efigs) on Just Type's
field: the app above shrinks into what is left of the screen.*

| Settings tab | Wi-Fi | Settings cards | System menu and Settings |
| --- | --- | --- | --- |
| ![](docs/screenshots/settings-launcher.png) | ![](docs/screenshots/settings-wifi.png) | ![](docs/screenshots/settings-cards.png) | ![](docs/screenshots/settings-systemmenu.png) |

*Phoenix Settings, a new React app drawn with the Enyo 1.0 artwork, running in
the simulator against simulated webOS OSE services. Turning Wi-Fi on in the
system menu updates the Settings card behind it.*

| Dial pad | In call | Incoming call | Messaging | Conversation |
| --- | --- | --- | --- | --- |
| ![](docs/screenshots/phone-dialpad.png) | ![](docs/screenshots/phone-incall.png) | ![](docs/screenshots/phone-incoming.png) | ![](docs/screenshots/messaging.png) | ![](docs/screenshots/messaging-thread.png) |

*Phoenix Phone and Messaging, drawn with the webOS dial pad and Enyo 1.0
art, against simulated legacy webOS telephony and messaging services
(F4 rings the phone, F5 delivers a text).*

| Camera | Photos | Viewer | Music | Now Playing | Media cards |
| --- | --- | --- | --- | --- | --- |
| ![](docs/screenshots/media-camera.png) | ![](docs/screenshots/media-photos.png) | ![](docs/screenshots/media-viewer.png) | ![](docs/screenshots/media-music.png) | ![](docs/screenshots/media-nowplaying.png) | ![](docs/screenshots/media-cards.png) |

*Camera, Photos and Music, new React apps in the webOS 2.x style, against the
simulated media indexer, camera and audio services. The camera uses
Chromium's test camera here; the wallpaper behind the cards was set from
Photos. The demo photos and chiptunes are generated.*

| Files | Select | Text editor | Info | Image viewer |
| --- | --- | --- | --- | --- |
| ![](docs/screenshots/files-browse.png) | ![](docs/screenshots/files-select.png) | ![](docs/screenshots/files-editor.png) | ![](docs/screenshots/files-info.png) | ![](docs/screenshots/files-viewer.png) |

*Files, a file manager with the feature set of Internalz Pro (the favourite
Preware file manager), designed anew in the webOS 2.x style, against a
simulated filesystem service; on a tablet, folders show in columns (or a list).*

| Tasks | Editor | Reminder | Tablet |
| --- | --- | --- | --- |
| ![](docs/screenshots/tasks-list.png) | ![](docs/screenshots/tasks-editor.png) | ![](docs/screenshots/tasks-reminder.png) | ![](docs/screenshots/tasks-tablet.png) |

*Tasks, after the webOS 1.x app: lists, due dates, priorities, Today /
Upcoming / Overdue, and reminders scheduled with the activity manager that
reach the shell as notifications (tap one to snooze it or mark it done).*

| Voice Memos | Recording | Transcript | Share |
| --- | --- | --- | --- |
| ![](docs/screenshots/voicememos-list.png) | ![](docs/screenshots/voicememos-recording.png) | ![](docs/screenshots/voicememos-transcript.png) | ![](docs/screenshots/voicememos-share.png) |

*Voice Memos in the webOS 2.x style: record with a level meter, play,
transcribe and search. On a device it transcribes with whisper.cpp; the
simulator records with Chromium's fake microphone and knows only the demo
memos' scripts.*

| Flashlight | On | Tablet |
| --- | --- | --- |
| ![](docs/screenshots/flashlight-off.png) | ![](docs/screenshots/flashlight-on.png) | ![](docs/screenshots/flashlight-tablet.png) |

*Flashlight: the flash LED with a brightness slider through LuneOS's torch
service (`org.webosports.service.torch`, simulated here), or a white screen
on devices without one.*

| QR Scanner | Web address | Authenticator key | Tablet |
| --- | --- | --- | --- |
| ![](docs/screenshots/scanner-wifi.png) | ![](docs/screenshots/scanner-url.png) | ![](docs/screenshots/scanner-otpauth.png) | ![](docs/screenshots/scanner-tablet.png) |

*QR Scanner reads QR codes and barcodes with zxing-wasm on the device and
acts on them: join a Wi-Fi network in Settings, open a web address, add a
contact, hand an `otpauth://` key to the authenticator, call, write, copy.
The codes here are videos for Chromium's fake camera.*

| Weather | Places | Offline | Tablet |
| --- | --- | --- | --- |
| ![](docs/screenshots/weather-current.png) | ![](docs/screenshots/weather-places.png) | ![](docs/screenshots/weather-offline.png) | ![](docs/screenshots/weather-tablet.png) |

*Weather from Open-Meteo (no API key; data CC BY 4.0): now, 24 hours and
7 days for the device's location and saved cities, in the region's units,
with the last forecast kept for offline use. It sends only coordinates
rounded to about a kilometre.*

| Maps | Directions | Navigation | Tablet |
| --- | --- | --- | --- |
| ![](docs/screenshots/maps-place.png) | ![](docs/screenshots/maps-directions.png) | ![](docs/screenshots/maps-navigation.png) | ![](docs/screenshots/maps-tablet.png) |

*Maps on OpenStreetMap: search, directions for driving, walking and cycling
with a turn list, turn-by-turn navigation with spoken directions, saved
places, sharing, and offline maps with offline search and directions. The
map tiles, search and routing servers are all configurable; the defaults
are keyless public services (see [docs/MAPS.md](docs/MAPS.md)). It ships
with a small demo region (downtown San Jose), which the simulator starts
in.*

| Passwords | Generator | Tablet | Locked in card view |
| --- | --- | --- | --- |
| ![](docs/screenshots/passwords-entry.png) | ![](docs/screenshots/passwords-generator.png) | ![](docs/screenshots/passwords-tablet.png) | ![](docs/screenshots/passwords-card-view.png) |

*Passwords, a KeePass password manager: KDBX 4 files that KeePassXC and
KeePassDX open too, TOTP codes from their `otp` fields, a generator, and a
clipboard that clears itself. It locks when the screen locks, when the card
is minimized (right: in phoenix-sim's card view) and after a while.*

| Authenticator | Unlock | Add from a scan | Import | Tablet |
| --- | --- | --- | --- | --- |
| ![](docs/screenshots/authenticator-codes.png) | ![](docs/screenshots/authenticator-lock.png) | ![](docs/screenshots/authenticator-confirm.png) | ![](docs/screenshots/authenticator-import.png) | ![](docs/screenshots/authenticator-tablet.png) |

*Authenticator: two-factor codes (TOTP and HOTP) with a countdown ring, tap
to copy, encrypted with the device passcode; codes from the QR scanner are
confirmed before they are added. Threat model:
[docs/SECURITY-APPS.md](docs/SECURITY-APPS.md).*

| Terminal | top | Tablet | vim |
| --- | --- | --- | --- |
| ![](docs/screenshots/terminal-phone.png) | ![](docs/screenshots/terminal-top.png) | ![](docs/screenshots/terminal-tablet.png) | ![](docs/screenshots/terminal-tablet-vim.png) |

*Terminal: a real shell (bash by default, zsh in Preferences) in a card,
drawn by xterm.js, with an extras row of Esc, sticky Ctrl and Alt, Tab and
arrows above the keyboard. On a device the shells run as the unprivileged
user under the `org.webosphoenix.pty` service; in the simulator they are
your own shell on your computer. See [docs/TERMINAL.md](docs/TERMINAL.md).*

| Videos | Podcasts | Now Playing | PDF View | Doc View | Excel |
| --- | --- | --- | --- | --- | --- |
| ![](docs/screenshots/videos-player.png) | ![](docs/screenshots/podcasts-episodes.png) | ![](docs/screenshots/podcasts-nowplaying.png) | ![](docs/screenshots/pdfview-search.png) | ![](docs/screenshots/docview-book.png) | ![](docs/screenshots/docview-excel.png) |

*Videos (resume, WebVTT/SRT subtitles, free rotation), Podcasts (RSS,
directory search, downloads, speed, sleep timer, OPML, background refresh),
PDF View on PDF.js, and Doc View for EPUB, Word, Excel, PowerPoint and
Markdown. Demo videos and documents are generated (CC0).*

| First Use | Tutorial | Help | Emergency Call | Restricted Phone | Medical ID | Location Services |
| --- | --- | --- | --- | --- | --- | --- |
| ![](docs/screenshots/firstuse-welcome.png) | ![](docs/screenshots/firstuse-tutorial.png) | ![](docs/screenshots/help-topic.png) | ![](docs/screenshots/lock-emergency.png) | ![](docs/screenshots/emergency-dialpad.png) | ![](docs/screenshots/emergency-medical-id.png) | ![](docs/screenshots/location-settings.png) |

| First Use, TouchPad | Emergency Call, TouchPad | Help, TouchPad |
| --- | --- | --- |
| ![](docs/screenshots/tablet-firstuse.png) | ![](docs/screenshots/tablet-emergency.png) | ![](docs/screenshots/tablet-help.png) |

*First Use runs at the first start, as on webOS, and ends with a cards and
gestures tutorial. Help's topics are Markdown files, found by Just Type.
The PIN pad's Emergency Call opens Phone in a restricted mode over the lock
screen, with the owner's Medical ID (Settings > Emergency Info). Location
Services lists the apps that asked for the position; the first ask raises
the original luna-systemui location alert.*

## Status

**Milestone 0: the shell runs in a desktop simulator.** You can use the card
view (swipe between cards, flick up to close, tap to maximize), card stacks
(an app's extra windows stack with it; press and hold a card to reorder it or
drag it into another stack), the gesture
area (swipe up for cards or the launcher, swipe left for back), the quick launch
bar and launcher, notification banners and the dashboard, the lock screen, Just
Type and the system menu. It runs on macOS and Linux.

The webOS OSE integration (a `meta-phoenix` Yocto layer and a compositor
adapter) is written but **has not yet run on a device**. That is Milestone 1.
See [docs/ROADMAP.md](docs/ROADMAP.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `shell/qml/Phoenix/Shell` | The system UI in QML: card view, status bar, launcher, notifications, lock screen, gestures |
| `shell/qml/Phoenix/Sim` | Mock apps and device status for the desktop simulator |
| `shell/qml/Phoenix/Lsm`, `shell/qml/WebOSCompositor` | Adapter that plugs the shell into webOS OSE's `luna-surfacemanager` |
| `shell/sim` | `phoenix-sim`, the desktop runner (also takes screenshots) |
| `apps/` | New Phoenix web apps in React + TypeScript (Settings, Phone, Messaging, Camera, Photos, Music, Files, Tasks, Voice Memos, Flashlight, QR Scanner, Weather, Maps, Passwords, Authenticator, Terminal, Videos, Podcasts, PDF View, Doc View, First Use, Help, Print Manager, Voice Dial), with the shared `@phoenix/ui` components, `@phoenix/luna` service client and `@phoenix/secrets` (TOTP, sealing, auto-lock), generated demo media (`apps/media-samples`), the Node.js Luna services of Files (`apps/files/service`) and Voice Memos (`apps/voicememos/service`, speech to text with whisper.cpp), and the CardDAV & CalDAV Synergy account with its sync service (`apps/dav`, see [docs/SYNERGY.md](docs/SYNERGY.md)) |
| `services/pty` | `org.webosphoenix.pty`, the Terminal's PTY Luna service (C++), whose core phoenix-sim also uses |
| `services/devices` | `phoenix-devices`: LunaSysMgr's `com.palm.display`, `com.palm.keys`, `com.palm.vibrate` and `com.palm.ambientLightSensor` on a device, which OSE lacks (C++; docs/HARDWARE.md); finds the hardware by looking and follows it as it comes and goes; `phoenix-devices --probe` prints what it finds |
| `services/hardware` | `org.webosphoenix.hardware`: the device's hardware matched against the signed driver catalog, the gaps the image leaves (newer firmware, out-of-tree drivers) installed with opkg and rolled back when they do not work (Settings > Hardware; docs/HARDWARE.md, docs/DRIVERS.md); its catalog tool is `server/drivers` |
| `runtime/` | The webOS web app runtime for the simulator and browsers (`PalmSystem`, simulated Luna services) |
| `shell/tests` | Behaviour tests (`qmltestrunner`) |
| `shell/tests-device` | The device shell's `Phoenix.Lsm` types over fake luna-surfacemanager modules (`fakes/`: the bus, `LS`, launch points) |
| `services/systemmanager` | `com.palm.systemmanager` on a device: the device lock (the passcode as scrypt, the security policies), the shell's state for the apps, the shell's start-up preferences (Node) |
| `services/clipboard` | `org.webosphoenix.clipboard` on a device: the runtime's clipboard history run as a Luna service (Node) |
| `shell/assets/openwebos` | Original Open webOS system UI artwork (Apache-2.0) |
| `meta-phoenix` | OpenEmbedded layer that adds Phoenix to a webOS OSE image |
| `scripts/setup-build.sh` | Sets up a webOS OSE build with `meta-phoenix` |
| `docs/` | Architecture, roadmap, licensing, and the legacy UI spec |

## Run the simulator

```sh
./phoenix run                       # adaptive: a phone or a tablet by the window's size
./phoenix run phone                 # the Pre, 320x480
./phoenix run tablet --scene cards  # the TouchPad; what follows goes to phoenix-sim
./phoenix run --marketplace         # with the Marketplace's catalog on this computer
./phoenix                           # install what is missing and build, no run
./phoenix check                     # what is there, what would be installed (a dry run)
```

`./phoenix` is the one command: it checks each prerequisite, installs only
what is missing (printing its size), and builds; options `--no-assistant`,
`--offline`, `--tests`, `--dry-run`. In the adaptive simulator **View >
Device Size** snaps the window to the Pre, the Pre 3, a modern phone, a
foldable folded or open, the TouchPad or a modern tablet, and the shell
switches between its phone and tablet layouts with the apps running on
([GETTING-STARTED.md](docs/GETTING-STARTED.md#phone-tablet-or-both-the-adaptive-simulator)).
What it does, by hand:

Requires Qt 6.8 or newer (6.8 is what a device's webOS OSE image ships;
the simulator's is 6.11.3, whose Qt WebEngine is the newest Qt has:
Chromium 140 with security fixes to 153) with Qt Quick and Qt5Compat. Qt WebEngine is
needed to run the web apps (the original webOS apps and new Phoenix apps);
without it the simulator shows placeholder apps only. Node.js 22 or 24
(the LTS lines; 20.19+ also works) builds the Phoenix apps (Settings, Phone,
Messaging); `cmake --build` runs `npm ci` and `npm run build` in `apps/` for
you, and warns if npm is missing. Odd-numbered Node releases (such as 23)
are short-lived and Enact's CLI refuses them, so with one the Enact demos
are skipped with a warning (`brew install node@22` on a Mac). The Flutter
demo is built when Flutter is installed (`brew install --cask flutter`) and
skipped otherwise.

First fetch the original Open webOS apps and frameworks (git submodules):

```sh
git submodule update --init
```

Step by step, with troubleshooting and the test tools:
[docs/GETTING-STARTED.md](docs/GETTING-STARTED.md). `./phoenix` (or
`scripts/mac-setup.sh` and `scripts/linux-setup.sh`, which call it) installs
everything and builds it.

**macOS**

```sh
brew install qt cmake ninja node@22
export PATH="$(brew --prefix)/opt/node@22/bin:$PATH"
cmake -S shell -B build -G Ninja -DCMAKE_PREFIX_PATH="$(brew --prefix qt)"
cmake --build build
```

| Command | What it does |
| --- | --- |
| `./build/phoenix-sim` | Adaptive, starting as the Pre (320x480) |
| `./build/phoenix-sim --phone` | Pre (320x480), fixed |
| `./build/phoenix-sim --size 480x800 --scale 1.5 --scene cards` | Pre 3 |
| `./build/phoenix-sim --tablet` | TouchPad (1024x768) |
| `./build/phoenix-sim --tablet --size 2560x1600 --scale 2` | A large tablet |

**Ubuntu 24.04**

```sh
./phoenix run
```

Ubuntu's own Qt packages stop at 6.4, so `./phoenix` installs Qt 6.11.3 into
`/opt/Qt` with aqtinstall (and Node.js 22, as Ubuntu's nodejs is too old),
then builds with `-DCMAKE_PREFIX_PATH=/opt/Qt/6.11.3/gcc_64`.

The window is the **Phoenix WebOS Simulator**: the device's screen under a
menu bar (on a Mac, the one at the top of the screen) and beside a toolbar.
**Device** has its buttons and switches (Power, Home, Back, the volume keys,
the ringer switch, turning it left or right, a screen capture, the Full Erase
and USB drive chords, a hardware keyboard), **Simulate** what happens to it
(an incoming call, text, picture message or IM, a notification, the battery
and chargers, a USB cable, the Touchstones, Touch to Share, a headset and its
button, the play/pause key, the light), **View** the device (phone, tablet
or adaptive; in the adaptive simulator Phone, Tablet and Device Size resize
the window and the layout follows live, otherwise they, the scale and a demo
scene restart it) and the developer overlays, **Services** what it runs on
this computer for the device (the Marketplace's catalog, below), **Window**
the simulators running on this computer (each `--instance`, from any
checkout or build: its layout and size, look and checkout; this one
checked; the one chosen comes to the front, as does the next with **Next
Simulator**, Ctrl+Shift+\) and the open apps: their cards in card view's
order (a window an app opened in its stack, under its card), the one in
front checked; choosing one brings it to the front, maximized, as a tap on
it in card view does (locked, it is the card in front once you unlock), and
Card View, Launcher, **Next Card** (Ctrl+Shift+]) and **Previous Card**
(Ctrl+Shift+[) are there too.
**Help > Keyboard Shortcuts…** lists every key below
in a window. Each menu item shows its key, so the menus teach them; they are
made from one list in `shell/qml/sim.qml` (`simActions`), as the keys are.
The toolbar has icons for the most used: Power, Home, Back, the hardware
keyboard and the virtual one, rotate, screen capture, incoming call, text,
notification, low battery, charger, Touchstone, phone and tablet; their
tooltips name the keys. Items that switch something say what they will do
now: **Attach Hardware Keyboard** / **Detach Hardware Keyboard**
(Ctrl+Shift+K), **Show Virtual Keyboard** / **Hide Virtual Keyboard**
(Ctrl+Shift+O, its icon's arrow the way the keyboard will go), **Show
Toolbar** / **Hide Toolbar**. The toolbar sits beside the screen (down the
right of an upright screen, along the top of one on its side), so the screen
keeps its size and `--screenshot` saves the screen alone; **View > Hide
Toolbar** or `--no-toolbar` hides it. A click on it leaves the keyboard focus
on the screen. On a Mac the menus are in the menu bar at the top of the
screen whatever has the focus in the simulator (click its window first if
another app is in front); `phoenix-sim --check-chrome` prints what the menu
bar has (CI runs it on Linux and macOS). Its icons need Qt's SVG plugin
(`libqt6svg6` on Ubuntu; Homebrew's `qt` has it); without it its buttons
show their names.

**Device > Capture Keyboard** (⌃⌥ on a Mac, Ctrl+Alt elsewhere, pressed
together and let go alone, turns it on and off) gives the device the keys
the computer keeps for itself, as a virtual machine's window does: on a Mac
⌘Tab, ⌘Space, ⌘H, ⌘Q and Mission Control's keys (so the shell's ⌘Tab card
switching can be tried), under X11 the window manager's Alt+Tab and
workspace keys. The simulator's own keys keep working, the window's title
says "Keyboard Captured", and it lets go when another app comes to the
front. On a Mac it needs Accessibility access for the app you started the
simulator from (Terminal, iTerm, …; System Settings > Privacy & Security >
Accessibility): the simulator asks the first time and says which app.
⌘⌥Esc stays macOS's. Wayland lets no program take the keyboard.

**The Marketplace's catalog.** The Marketplace reads the Phoenix catalog
from `http://127.0.0.1:8088/`, a PHP service in `server/marketplace` that
runs on this computer for now. Start it with **Services > Marketplace
Catalog**: the item says how it goes (setting up, the first time; running
at 127.0.0.1:8088; or failed, with the reason and **Show Catalog Log**),
and the Marketplace opens once it answers. Or tap **Start Local Catalog**
on the Marketplace's "Can't reach" card, or start the simulator with
`--marketplace` (`./phoenix run --marketplace`). **Services > Start Catalog
with the Simulator** starts it with every run where PHP is (on unless you
turn it off; `--no-marketplace` for one run), and **Open
Catalog in Browser** opens its review page. There is one catalog for all
your simulators, of any checkout, in `~/.local/share/phoenix/catalog` (on a
Mac `~/Library/Application Support/Phoenix/catalog`; **Show Catalog
Folder**): it runs while any simulator does and stops a few seconds after
the last one quits, and fills itself with the open-source web apps and the
2.0 apps of a built phoenix-default-apps next to this checkout (**Refill
Catalog**; docs/APP-STORE.md 3.16). It needs PHP 8 with sodium and
pdo_sqlite, which `./phoenix` installs.

Controls: drag with the mouse as you would with a finger. In card view a
two-finger trackpad swipe sideways moves between cards and a swipe up throws
the card under the pointer away; a mouse wheel moves one card per notch. The
same two-finger swipe moves between the launcher's pages and the keyboard's
clips (snapping to one, as card view does), scrolls the launcher's icons and
the notification list, and swiped sideways on a notification dismisses it
(`TrackpadSwipe.qml`). The strip at the
bottom is the gesture bar, on phones and tablets alike; it moves to the
bottom of the screen as you hold it. Press on it and drag (up: card view,
or out of Just Type; left: back), or swipe two fingers on a trackpad with
the pointer on it. Drag up from the bar's left or right quarter for the wave
launcher, slide along the wave and let go on an app; drag across the bar's
centre about half a phone's width (160 px) for the app beside (Switch apps).
Both are on by default; Settings > Advanced turns them off (Switch apps also
in Screen & Lock > Advanced gestures). `--home-button` simulates a device
whose maker uses a hardware Home button instead (no gesture bar; tablets
then take the bottom-edge flick). A big `--size` needs a matching
`--scale` to look like a real device (2 for most tablets of 2560 px). The
keyboard's microphone and Voice Dial transcribe with whisper.cpp on your
computer (`PHOENIX_WHISPER_CLI`, `PHOENIX_WHISPER_MODEL`); without a
microphone, `--microphone-file call.wav --microphone-file yes.wav` plays
WAV files as one, one per recording. Keys: **Esc** back, **F1** swipe up, **Home** the Home button,
**F2** demo notification (**Shift+F2** the assistant's follow-up questions now: its clock moved on until one waiting for later is sent), **F3** the Power button (the screen off and locked, or on again), **F4** incoming call (rings
the Phone app), **F5** incoming text message (for Messaging; **Shift+F5** a picture message, **Ctrl+F5** an instant message from a buddy once an IM account is set up), **F6** low
battery, **Shift+F6** the battery stops reporting (or reports again), **F7** plug a charger in or out, **F8** battery charged to full,
**Shift+F7** brings a Touch to Share phone in range (the glow) or takes it away, **Ctrl+F7** touches it to the device: the app in front sends what it shares (the browser its page) and its card is thrown (`--touch-to-share` starts with one in range),
**F12** set the device on a Touchstone (the inductive charger) or lift it off,
**Shift+F12** onto another Touchstone,
**F9** (or **Home**+**F3**, **Print Screen**, **Ctrl+Alt+P**) a screen capture,
**F10** / **F11** the volume keys (down / up),
**Ctrl+Shift+R** the ringer switch (silent mutes); with `--device clicks-communicator`,
**Ctrl+F1** / **Ctrl+F3** press / hold the Prompt Key, **Ctrl+F9** the Clicks Key and
**Ctrl+F12** its kill switch (docs/CLICKS-COMMUNICATOR.md, 4); **Ctrl+Shift+H** a headset
in or out, **Ctrl+Shift+B** its button (twice within a second: a double
click), **Ctrl+Shift+M** the play/pause media key, **Ctrl+Shift+L** the
light on the light sensor (dark, dim, indoor, outdoor: with automatic
brightness the screen dims in dim and dark light); **Ctrl+Shift+G** a
Bluetooth game controller (**Ctrl+Shift+A** presses its A), **Ctrl+Shift+U**
a USB drive in the device's port (OTG), **Ctrl+Shift+T** the battery's
temperature (31, 46, 51 °C: luna-systemui's heat warnings); apps hear them through
`com.palm.keys` and `com.palm.ambientLightSensor`, and an app's vibration
shakes the window under "Vibrating: …",
**Ctrl+Left** / **Ctrl+Right**
turn the device a quarter turn counter-clockwise / clockwise, type in card
view for Just Type. The original's key chords: hold **F3** and **F11**
(Power and Volume Up), then press **Home**: Full Erase's six-second
countdown; keep holding and the device is erased and starts again into
First Use (let go to stop it). **F3** with **F10** (Power and Volume Down)
on a USB cable: USB drive mode. **Shift+F8** plugs a USB cable from a
computer in or out (`--usb` starts with it in): luna-systemui asks
"Connected"; "USB Drive" puts the device into USB drive mode, until the
computer ejects it (**Ctrl+F8**) or the cable is pulled (then the drive is
checked: "OWWW! That hurts!"). `--usb-busy` makes it fail ("USB Drive
connection failed"). Left alone the screen dims and turns off as on a device
(Settings > Screen & Lock > Turn off after; 5 s on the lock screen); a
click, **F3** or **Home** turns it on (on a Mac, F3 to F11 need **fn**:
macOS keeps them for itself). `--stay-awake` keeps it on (as `--screenshot`
does). `--hardware-keyboard` starts with a hardware keyboard attached, and **Ctrl+Shift+K** attaches or detaches one: the virtual keyboard then stays down when a field takes the focus, a keyboard button above the gesture bar brings it up, and typing on the keyboard puts it away. **Ctrl+Shift+O** (Device > Show Virtual Keyboard, also in the toolbar) brings the on-screen keyboard up or puts it down, with a hardware keyboard attached too; with no text field in use it opens Just Type, whose field it types into. `--low-memory` acts as if memory were low: launching an app shows
"Sorry, Too Many Cards" instead. On a Touchstone the device goes into dock
mode, "Exhibition", as on webOS: at once with the screen off (or Power), or
when the screen would have turned off; an exhibition shows full screen (the
Time clocks, Photos' slideshow, the Agenda, any app that declares
`exhibitionMode`), picked from the status bar's title; Home, the swipe up
or lifting it off leaves (Settings > Exhibition). `--touchstone` starts on
one, in dock mode. `./build/phoenix-sim --open https://example.com` opens a
page in the browser. A text field taking the focus brings up the virtual
keyboard (the Open webOS phone and TouchPad keyboards); click its keys, or
keep typing on the desktop keyboard.

The window shows the device as it is held: turned on its side it becomes a
landscape window, and the UI follows 200 ms later with the original
300 ms turn, unless the rotation lock (system menu) or the app in front
holds it. `--orientation left|right|down` starts the device turned (`--size`
stays the screen upright, e.g. `--size 320x480 --orientation left` is a
480x320 window); `--turn left` turns it a second after start-up, for
screenshots of the turn (`--delay 1450` catches it halfway).

The **+** button in each placeholder app opens a second window, which joins
that app's card stack.

System sounds play as on the original: Open webOS's own sounds
(notifications, alerts, the ringtone for an incoming call, charging, battery
full, boot and, when the window closes, shutdown) and Phoenix-made keyboard
clicks, at the volumes and with the ringtone, alert tone and notification
tone set in Settings > Sounds & Ringtones. The simulator
plays them with the web engine's audio; `--quiet` leaves out the boot and
shutdown sounds (so do `--screenshot` and the offscreen platform).

The boot animation shows at start-up, as on a device, until the system UI
has loaded (not with `--screenshot` or `--no-boot-animation`;
`--boot-animation` shows it anyway, e.g. for a screenshot). After a system
update's Install Now it says "Updating the system" first. It takes every
touch while it shows, as on a device, so a script that drives the
simulator (`xdotool`) waits for `phoenix-sim: booted` in its output, plus
the logo's 700 ms fade, or passes `--no-boot-animation`.

`--security-policy minLength=6,maxRetries=4,alphaNumeric,noSimple,inactivity=300`
sets a device security policy, as an Exchange account did (any of the
parts; `none` removes it): the lock screen asks for a PIN or password that
meets it, counts the tries left, warns before the last one and erases the
device after it. Settings > Developer Mode (when on) has switches for the
frame rate counter and the touch plot. It is hidden until the Konami code
(`upupdowndownleftrightleftrightbastart`, or `webos20090606`) is typed in
Just Type, as on webOS; the developer apps (Notification Lab, the
framework demos, Terminal) show only while it is on
([docs/APP-RUNTIME.md](docs/APP-RUNTIME.md#developer-mode)).

`--launch com.palm.app.notes` opens an app at start-up (repeatable);
`--launch org.webosphoenix.settings.wifi` opens a Settings pane;
`--launch 'com.palm.app.contacts:{"launchType": "pseudo-card", "contact": {"phoneNumbers": [{"value": "4151234567"}]}}'`
opens an app with those launch params, as the application manager's launch
`{id, params}` would (`appId:{json}`; the params a JSON object).

`--scene locked|cards|stacks|reorder|maximized|heldcard|launcher|launcherinstall|dashboard|justtype|keyboard|systemmenu|pin|emergency|firstuse` opens
a demo state (`keyboard`: Just Type with the virtual keyboard up; `heldcard`: a card that keeps the upright orientation, drawn
turned in card view with `--orientation left`; `emergency`: the PIN pad's
Emergency Call; `firstuse`: First Use; `launcherinstall`: the launcher's
Downloads page with an app being installed and one whose install failed); add `--screenshot out.png`
to save a PNG and exit.

**First Use** runs at start-up, as on a new device, until it has been
finished or skipped once (the simulator remembers it in its settings
file); `--first-use` runs it again. It does not run with `--scene` or
`--launch`.

Tests:

```sh
QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import build/qml -input shell/tests
QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import build/qml -import shell/tests-device/fakes -input shell/tests-device
(cd apps && npm test && npm run typecheck)
./phoenix test --quick    # the quick checks CI runs first (tools/ci-checks.sh)
./phoenix test --web      # every web app test in Chromium, as CI runs them (tools/web-tests.txt)
```

| Command | What it does |
| --- | --- |
| `node tools/test-apps.cjs && node tools/test-settings.cjs` | Needs Playwright |
| `node tools/test-phone-messaging.cjs` | Calls, texts, MMS, Buddies without an account |
| `node tools/test-notices.cjs` | System notices (docs/NOTICES.md): the simulator's signed sample feed, each notice for this device shown once (also from Settings > Updates' check), dismissed, Phoenix announcements off, a critical notice's popup alert |
| `node tools/test-notification-stacks.cjs` | Notifications stacked per conversation and the missed calls' stack, through the shell's `NotificationStacks.js`; reading clears them |
| `node tools/test-xmpp.cjs`, `test-matrix.cjs`, `test-deltachat.cjs`, `test-telegram.cjs` | The messaging accounts with Messaging, against the simulator's demo servers |
| `node tools/test-xmpp-server.cjs` | The Jabber account against a real Prosody it starts (ports 15222, 15280; skipped without `prosody`: apt install prosody) |
| `node tools/test-voicedial.cjs` | Voice Dial |
| `node tools/test-media.cjs` | Camera, Photos, Music |
| `node tools/test-files.cjs` | Files (`--tablet`: its column view too) |
| `node tools/test-media-index.cjs` | The simulated media indexer's EXIF date and place for a picture (`getImageMetadata`), as OSE's indexer gives them |
| `node tools/test-exhibition.cjs` | Exhibitions (dock mode): Photos' slideshow and the Agenda as dock mode starts them (`listDockModeLaunchPoints`), and Settings > Exhibition turning them on and ordering them |
| `node tools/test-filepicker.cjs` | The file pickers: luna-systemui's for Clock, Email and Contacts; `org.webosphoenix.filepicker/pick`; the pick and save sheets in columns, and a phone's list |
| `node tools/test-webfiles.cjs` | A web page's own files (any web app, `tools/fixtures/webfiles`): file inputs, `showOpenFilePicker` / `showSaveFilePicker` and downloads go to Phoenix's pickers, never Chromium's dialogs |
| `node tools/test-tasks.cjs` | Tasks and reminders |
| `node tools/test-db8-pages.cjs` | Db8 shared by pages writing at once |
| `node tools/test-alarm.cjs` | A Clock alarm rings as a popup alert; one due when the Clock is opened rings after its card opens |
| `xvfb-run -a node tools/test-activities-sim.cjs [--tablet]` | The activity manager in phoenix-sim: a Clock alarm rings at its minute with the Clock closed, once; activities due together each fire once; `--launch 'appId:{json}'`; interval schedules fire on their grid after each complete until cancelled, the intervals OSE refuses refused |
| `node tools/test-contacts.cjs` | The simulated contacts service: favourites and an app's default, vCards counted, read, imported and exported, the sort order; the original Contacts opening a `.vcf` |
| `node tools/test-email.cjs` | The simulated mail transports under the original Email: SMTP's `_id`, moves and deletes (to Trash) finished, the sync state, `com.palm.pop/parseEmlMessage` |
| `node tools/test-device-services.cjs` | The Clock's alarm holds the display on (`com.palm.display`), a volume key or Power snoozes it (`com.palm.keys`), the ringer switch |
| `node tools/test-keyboard.cjs` | Web fields and the virtual keyboard |
| `node tools/test-voicememos.cjs` | Voice Memos |
| `node tools/test-maps.cjs` | Maps (no live map servers) |
| `node tools/test-assistant-maps.cjs` | The Assistant and Maps end to end: coffee near me, a place, directions, navigation, Back (recorded replies in `tools/fixtures/maps`) |
| `node tools/test-passwords.cjs` | Passwords (KeePass) |
| `node tools/test-authenticator.cjs` | Authenticator (TOTP/HOTP) |
| `node tools/test-clipboard.cjs` | Clipboard history: the Clipboard app and Settings > Clipboard |
| `node tools/test-drives.cjs` | Drives (Synergy DOCUMENTS) against fake WebDAV, Nextcloud Login Flow v2 and Dropbox servers: installed from the catalog, signed in, browsed and opened in Files, Save to Files from Screenshot, shared from Files, the file picker, a chunked upload as an ongoing activity, offline |
| `node tools/test-sftp.cjs [--tablet]` | The SFTP drive: its package packed with its SSH client's npm packages and installed; signed in to the demo server with a password and to a real OpenSSH `sshd` it starts (with a key made on the sign-in page, the server's key trusted), Files browsing, opening a picture, uploads (20 MB in chunks), a changed server key refused loudly, offline, the account removed with its key. The OpenSSH part is skipped without `sshd` (apt install openssh-server) |
| `node tools/test-signin-card.cjs` | OAuth sign-ins as a device does them: the OAuth service's device code (loopback listener, sealed key store) and the Sign In card's page in Chromium against a fake provider and the fake Mastodon server: Allow, Deny, the card closed, the redirect, tokens sealed, refresh and revocation |
| `xvfb-run -a node tools/test-signin-card-sim.cjs [--tablet]` | The Sign In card in phoenix-sim (the runtime's OAuth service switched to it), from Settings' Phoenix Account sign-in through the account service against the mock platform: its page under the shell's bar, Allow, CANCELED when the card closes, the sheet's redirect without the card; screenshots |
| `xvfb-run -a node tools/test-typing-sim.cjs [--tablet] [--layouts us,de,fr]` | Every character typed: the virtual keyboard into web pages (`shell/tests-web`, Qt WebEngine), and a hardware keyboard (US, German, French through Xvfb's keymap, Shift and AltGr) into Just Type, an Enyo 1.0 app, the Browser's address bar, a React app and the lock screen |
| `node tools/test-icloud-sync.cjs [--tablet]` | The iCloud account (a preset of CardDAV & CalDAV) against a stand-in of iCloud's servers (their redirects to the account's partition hosts, an app-specific password only; Radicale behind it): Accounts, the sign-in page refusing the Apple Account's own password, contacts and an event both ways, a group card and a Reminders list left alone |
| `node tools/test-connectors.cjs` | The provider accounts (Synergy) against stand-ins of their APIs, with no registration in the build: Todoist (installed from Connections, the API token, its projects in Tasks both ways, Add to Todoist from the share sheet) and Bluesky (an app password, people followed in Contacts, direct messages both ways in Messaging, a notification, posting from the share sheet); `--tablet` |
| `node tools/test-fediverse.cjs` | The Fediverse account against a fake Mastodon server and the real Marketplace catalog (PHP): Connections, the server's own page in the sign-in sheet, the people followed as contacts, direct mentions in Messaging and as notifications, a link and a photo shared, a FEEDS connector installed only in Developer Mode; `--tablet` |
| `node tools/test-sharing.cjs` | Sharing, sync and health (M6 F4): DropShare (Settings, receiving into Downloads, sending, the share sheet, Touch to Share), a subscribed .ics calendar, the temperature warnings |
| `node tools/test-community.cjs` | The community's features (M6 F4): Settings > Advanced, repeat alerts and lock screen previews reaching the shell, Contacts' tones and a text's tone, Email's cycling dashboard |
| `node tools/test-assistant.cjs` | The Assistant: the app's commands, read-backs and choices, Settings > Assistant with a stand-in cloud provider, the permission gate, conversations (the panes on a phone and a tablet, swipe to delete, Open in New Card with two cards) |
| `node tools/test-assistant-followups.cjs` | The Assistant's follow-up questions: asked after an event, answered by a quick reply, sent later as a notification with buttons, unread in Conversations, the app opened from it |
| `xvfb-run -a node tools/test-assistant-synergy-sim.cjs [--phone]` | The Assistant on accounts connected through Synergy, in phoenix-sim with the real Todoist, Bluesky and Jabber connectors (their stand-ins, the Jabber demo server): a task added to and read from a Todoist list, a Bluesky post read back naming the account and posted on Yes, a Jabber message read back and sent, the accounts listed; screenshots |
| `xvfb-run -a -s "-screen 0 1920x1200x24" node tools/test-locale-sim.cjs [--phone] [--only de-DE]` | The system UI in the device's language in phoenix-sim: English, German and Arabic set as Settings > Language & Region sets them, taken at once, then the lock screen and the system menu in each; screenshots |
| `python3 tools/get-index-model.py && xvfb-run -a node tools/test-index-sim.cjs [--phone]` | Search your phone in phoenix-sim with the real EmbeddingGemma 2 through llama.cpp's `llama-server` (fetched into `build/index`): the simulator's data indexed, its size in Settings, the Assistant finding a memo and an email by what they mean, Just Type's "From your phone"; screenshots |
| `node tools/test-terminal.cjs` | Terminal (simulated shell, then /bin/sh for real) |
| `build/pty/pty-test` | The Terminal's PTY service |
| `build/tts-test` | The Assistant's voice, phoenix-tts: numbers and words, the dictionary's phonemes, Kitten's symbols and voices; with the model (`tools/get-kitten.py`) speech, checked for length and loudness |
| `build/localmodels-test` | The shell's on-device model runner (a stand-in llama-server; built-in models) and Speech (Kitten TTS first, Flite when it cannot, the voice) |
| `build/devices/devices-test` | phoenix-devices: the display, keys, vibrator and light sensor services; the hardware found by looking, devices appearing and going, `--probe` |
| `node tools/test-videos.cjs` | Videos |
| `node tools/test-podcasts.cjs` | Podcasts |
| `node tools/test-docs.cjs` | PDF View and Doc View |
| `node tools/test-orientation.cjs` | Apps asking for and following an orientation |
| `node tools/test-firstuse.cjs` | First Use, every step |
| `node tools/test-hardware.cjs` | Settings > Hardware and First Use's Hardware step: newer firmware after its licence, a driver the kernel lacks (a failed install rolled back), another catalog with Developer Mode, a catalog with the wrong key refused, the hardware report, the firmware licences in Device Info (needs PHP) |
| `node tools/test-help.cjs` | Help, and Just Type finding it |
| `node tools/test-emergency.cjs` | Emergency Info, restricted Phone, Accessibility |
| `node tools/test-text-size.cjs` | Settings > Accessibility > Text size: every page's root font size (rem) follows it, live |
| `node tools/test-locale-dir.cjs` | The system language on every page: `PalmSystem.locale` from `localeInfo`, `<html lang>` and `<html dir>` (right to left) from the first frame, live |
| `node tools/test-location.cjs` | Location Services and permissions |
| `node tools/test-appmanager.cjs` | Launch points apps add, handlers, the installer's queries |
| `node tools/test-accounts.cjs` | Account templates found and reloaded as connectors are installed and removed, Accounts' "Find More ..." opening the Marketplace, Accounts launched with `{templateId}`, a template's Enyo 1.0 sign-in drawn in a frame of a page without Enyo 1.0 |
| `node tools/test-runtime-csp.cjs` | The runtime in a page whose Content-Security-Policy forbids eval (Passwords', Authenticator's): no violation, the runtime's own services answer, and a page without one still hosts the simulated services |
| `node tools/test-runtime-unload.cjs` | The original apps' unload listeners in a Chromium that no longer runs unload (158 and later): no permissions policy violation, each runs on pagehide as the page goes or its frame is taken out (capture, once, signal, removed, back/forward cache), and Enyo 1.0's window manager hands the app's root to another window when the main one closes |
| `node tools/test-sim-parity.cjs` | The simulator is not kinder than a device (docs/SIM-PARITY.md): Developer Mode answers in both forms and takes OSE's `{enabled}`, `master/getVolume {soundOutput}` is refused with audiod-pro's 204, and settingsservice answers `errorKey` with no subscription for keys never set |
| `node tools/test-security.cjs` | Security policy, erase, USB drive mode, debugging |
| `node tools/test-reset.cjs` | Settings > Device Info > Reset: iOS's resets (all settings, network, keyboard dictionary, home screen, location & privacy) and webOS's erases through the page, the PIN asked, an erase asked twice, another app refused by the bus |
| `node tools/test-browser.cjs` | The browser: pages, downloads, printing (Save as PDF), find on page, private browsing, the content blocker, user agent and search engine preferences |
| `node tools/test-links.cjs` | Links between apps: web, `mailto:`, `tel:`, `sms:` and web app links tapped in app pages open the right app with the link |
| `node tools/test-launch-contracts.cjs` | Buttons that open another app (docs/LAUNCH-CONTRACTS.md): Contacts' message, call, e-mail and address, Just Type's contact actions, Calendar's location, numbers in a message, an audio file in Music; `node tools/check-launch-contracts.cjs` checks every launch's params statically |
| `node tools/test-back.cjs` | The back gesture: an app takes Back where it can go back (Enyo 1 and 2, Phoenix, Ionic) and leaves it at its top level, where the card minimizes |
| `node tools/test-runtime-device.cjs` | The runtime on a device, in a stand-in for WebAppMgr's page (plain Node): the window properties the device shell reads (orientation, full screen, status bar colour, the caller to return to, a Back the page did not take), `{returnToCaller}` as `$caller`, copies sent to the clipboard service |
| `python3 tools/test-sounds-pcm.py` | The system sounds' raw PCM twins for OSE's audiod (`tools/sounds-to-pcm.py`) |
| `python3 tools/test-serve-rootfs.py` | `tools/serve-rootfs.py` answers every connection a browser makes while it is busy (its listen queue: on a Mac, one too many is reset and a page's script never runs) |
| `python3 tools/test-install-rootfs.py` | What `tools/install-rootfs.py` puts in a device image (its `--list`; the apps built first): each bus service's luna-service2 files and the code it runs, Open webOS's app services with OSE's bus files, db8 kinds and activities, the wallpapers, `servers.json`, the image's manifest for dev push |
| `node tools/test-nova-bundle.cjs` | Dev bundles ([DEV-PUSH.md](docs/DEV-PUSH.md)): the image's manifest (`install-rootfs.py --manifest`, `--stamp`), the bundle maker (`nova package --system`: only what changed, the restart map, refused paths, the same bytes from the same input) and the device's checks (signatures, build, product, device, replay, paths, the 64 MB cap, grants) |
| `node tools/test-nova.cjs [--tablet]` | Dev push in the simulator ([DEV-PUSH.md](docs/DEV-PUSH.md)): Settings > Developer Mode's Pair a Computer with `nova pair -d sim`, `nova put` of a shell QML file and a web app's page served from the developer overlay with the restarts asked, Pushed Changes, `nova revert PATH`, Developer Mode off, Revert to Image at the simulator's restart (`services/nova/sim.js` over serve-rootfs.py's data) |
| `xvfb-run -a node tools/test-instance-sim.cjs` | Two simulators at once with `--instance`: both run, each keeps its own data and web storage |
| `xvfb-run -a node tools/test-storage-shutdown-sim.cjs` | What a page stores (localStorage, a setting) survives phoenix-sim stopping a few seconds later: SIGTERM, SIGINT, SIGHUP, Device > Quit, `--screenshot`, `--instance`; each a clean exit |
| `xvfb-run -a node tools/test-screenshot-sim.cjs` | `--screenshot` waits for the scene: `--delay` counts from the start-up scene on the screen, and animations run on the clock, so a slow first run is not caught on the lock screen |
| `build/siminstances-test` | The simulators' registry behind Window > Simulators: two find each other (in one process and in two), one brings the other forward, a crashed one's entry is dropped |
| `build/useragent-test` | The user agent every page is told (docs/APP-RUNTIME.md, "The web engine and the user agent"): Chrome's current version on its four-week cadence, the override, the strings and client hints per form factor |
| `xvfb-run -a node tools/test-browser-sim.cjs` | The browser with phoenix-sim's page view: a server's 404 page is shown with no "Unable to Load Page" over it; a server that is not there still says so |
| `xvfb-run -a node tools/test-useragent-sim.cjs` | What a site is sent and its page reads in phoenix-sim (a header-echo site in a web app's card and the browser; phone, tablet, a live switch), and the engine in Settings > Device Info |

The table has the main ones. [docs/COMMANDS.md](docs/COMMANDS.md) lists every
test (Chromium, C++, Python, shell and PHP), each as a command to copy. CMake
registers no tests for `ctest`: run the C++ test programs by name after a
build (`build/devices/devices-test` and `build/simfonts-test` are built on
Linux only).

## Build a webOS OSE image (experimental)

On an Ubuntu build host with about 200 GB free:

```sh
scripts/setup-build.sh ../build-webos-phoenix qemux86-64
cd ../build-webos-phoenix && . ./oe-init-build-env
bitbake webos-phoenix-image
```

This pins webOS OSE `build-webos` and adds `meta-phoenix`. On a Mac, use
`scripts/mac-build.sh`, which runs the same build in a Linux container with
Apple's `container` tool; see [docs/BUILDING-MAC.md](docs/BUILDING-MAC.md). See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the shell is installed.

## Documentation

- [Getting started](docs/GETTING-STARTED.md): install on a Mac or Ubuntu, run, test, build images for devices, and set up Claude Code
- [Commands](docs/COMMANDS.md): every build, run and test command across the Phoenix repos, each one to copy
- [A local agent](docs/LOCAL-AGENT.md): a brief for a coding agent that builds and runs Phoenix on your own machines (1.0 and 2.0 side by side)
- [Building an OS image on a Mac](docs/BUILDING-MAC.md)
- [Architecture](docs/ARCHITECTURE.md): how Phoenix sits on top of webOS OSE
- [Roadmap](docs/ROADMAP.md): milestones from simulator to phones
- [Status](docs/STATUS.md): where the project stands, open decisions and next work
- [Web app runtime](docs/APP-RUNTIME.md): how the original webOS apps run
- [Hardware](docs/HARDWARE.md): target devices, drivers, installer and updates
- [Dev push](docs/DEV-PUSH.md): the plan for sending changed files to a test device in Developer Mode without a new image (`nova`); built so far: dev bundles, the image's manifest and `nova package`
- [Nova Helper](docs/DEV-HELPER.md): the plan for a desktop app that runs Phoenix in UTM on an iPad or Mac with one click (JIT through a debugger) and gathers the developer tools: inspector, logs, QML debugger, push, terminal, for devices and the simulator
- [App gaps](docs/APP-GAPS.md): the apps a modern phone needs, and which Phoenix still lacks
- [App store](docs/APP-STORE.md): PWAs as webOS apps, legacy `.ipk` apps, and the catalog
- [Android apps](docs/ANDROID.md): Android apps as webOS cards through Waydroid
- [Legacy UI spec](docs/spec/legacy-ui-spec.md): measurements and timings taken from the original source
- [Feature inventory](docs/spec/feature-inventory.md): everything legacy webOS did, as a checklist
- [Synergy](docs/SYNERGY.md) and [modern Synergy](docs/SYNERGY-MODERN.md): accounts, sync and merged messaging
- [HiDPI art](docs/spec/hidpi-art.md): how the shell picks art and app icons for dense screens, and how to add variants
- [Licensing and assets](docs/LEGAL.md)

## License

Apache-2.0, like webOS OSE and Open webOS. See [LICENSE](LICENSE) and
[NOTICE](NOTICE). "webOS" is a trademark of LG Electronics; this is an
independent community project and is not affiliated with LG, HP or Palm.
