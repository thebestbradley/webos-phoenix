# Gallery

Screenshots of webOS Phoenix in its desktop simulator (`phoenix-sim`), app by
app. Each one was taken with the simulator's `--screenshot` option, so what
you see is what `./phoenix run` shows. For how to run it, see
[GETTING-STARTED.md](GETTING-STARTED.md); for the simulator's controls,
[SIMULATOR.md](SIMULATOR.md).

## The system UI

| Lock screen | Card view | Card stack | Reordering | App | Launcher | Dashboard | Just Type | System menu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ![](screenshots/locked.png) | ![](screenshots/cards.png) | ![](screenshots/stacks.png) | ![](screenshots/reorder.png) | ![](screenshots/maximized.png) | ![](screenshots/launcher.png) | ![](screenshots/dashboard.png) | ![](screenshots/justtype.png) | ![](screenshots/systemmenu.png) |

*Simulator at the Pre's native 320×480. Status bar, lock clock, quick launch,
launcher tabs and menus use the original Open webOS art.*

| Keyboard | Keyboard, sideways | TouchPad keyboard |
| --- | --- | --- |
| ![](screenshots/keyboard.png) | ![](screenshots/keyboard-landscape.png) | ![](screenshots/tablet-keyboard.png) |

*The Open webOS phone and tablet keyboards (keyboard-efigs) on Just Type's
field: the app above shrinks into what is left of the screen.*

| Settings tab | Wi-Fi | Settings cards | System menu and Settings |
| --- | --- | --- | --- |
| ![](screenshots/settings-launcher.png) | ![](screenshots/settings-wifi.png) | ![](screenshots/settings-cards.png) | ![](screenshots/settings-systemmenu.png) |

*Phoenix Settings, a new React app drawn with the Enyo 1.0 artwork, running in
the simulator against simulated webOS OSE services. Turning Wi-Fi on in the
system menu updates the Settings card behind it.*

| Dial pad | In call | Incoming call | Messaging | Conversation |
| --- | --- | --- | --- | --- |
| ![](screenshots/phone-dialpad.png) | ![](screenshots/phone-incall.png) | ![](screenshots/phone-incoming.png) | ![](screenshots/messaging.png) | ![](screenshots/messaging-thread.png) |

*Phoenix Phone and Messaging, drawn with the webOS dial pad and Enyo 1.0
art, against simulated legacy webOS telephony and messaging services
(F4 rings the phone, F5 delivers a text).*

| Camera | Photos | Viewer | Music | Now Playing | Media cards |
| --- | --- | --- | --- | --- | --- |
| ![](screenshots/media-camera.png) | ![](screenshots/media-photos.png) | ![](screenshots/media-viewer.png) | ![](screenshots/media-music.png) | ![](screenshots/media-nowplaying.png) | ![](screenshots/media-cards.png) |

*Camera, Photos and Music, new React apps in the webOS 2.x style, against the
simulated media indexer, camera and audio services. The camera uses
Chromium's test camera here; the wallpaper behind the cards was set from
Photos. The demo photos and chiptunes are generated.*

| Files | Select | Text editor | Info | Image viewer |
| --- | --- | --- | --- | --- |
| ![](screenshots/files-browse.png) | ![](screenshots/files-select.png) | ![](screenshots/files-editor.png) | ![](screenshots/files-info.png) | ![](screenshots/files-viewer.png) |

*Files, a file manager with the feature set of Internalz Pro (the favourite
Preware file manager), designed anew in the webOS 2.x style, against a
simulated filesystem service; on a tablet, folders show in columns (or a list).*

| Tasks | Editor | Reminder | Tablet |
| --- | --- | --- | --- |
| ![](screenshots/tasks-list.png) | ![](screenshots/tasks-editor.png) | ![](screenshots/tasks-reminder.png) | ![](screenshots/tasks-tablet.png) |

*Tasks, after the webOS 1.x app: lists, due dates, priorities, Today /
Upcoming / Overdue, and reminders scheduled with the activity manager that
reach the shell as notifications (tap one to snooze it or mark it done).*

| Voice Memos | Recording | Transcript | Share |
| --- | --- | --- | --- |
| ![](screenshots/voicememos-list.png) | ![](screenshots/voicememos-recording.png) | ![](screenshots/voicememos-transcript.png) | ![](screenshots/voicememos-share.png) |

*Voice Memos in the webOS 2.x style: record with a level meter, play,
transcribe and search. On a device it transcribes with whisper.cpp; the
simulator records with Chromium's fake microphone and knows only the demo
memos' scripts.*

| Flashlight | On | Tablet |
| --- | --- | --- |
| ![](screenshots/flashlight-off.png) | ![](screenshots/flashlight-on.png) | ![](screenshots/flashlight-tablet.png) |

*Flashlight: the flash LED with a brightness slider through LuneOS's torch
service (`org.webosports.service.torch`, simulated here), or a white screen
on devices without one.*

| QR Scanner | Web address | Authenticator key | Tablet |
| --- | --- | --- | --- |
| ![](screenshots/scanner-wifi.png) | ![](screenshots/scanner-url.png) | ![](screenshots/scanner-otpauth.png) | ![](screenshots/scanner-tablet.png) |

*QR Scanner reads QR codes and barcodes with zxing-wasm on the device and
acts on them: join a Wi-Fi network in Settings, open a web address, add a
contact, hand an `otpauth://` key to the authenticator, call, write, copy.
The codes here are videos for Chromium's fake camera.*

| Weather | Places | Offline | Tablet |
| --- | --- | --- | --- |
| ![](screenshots/weather-current.png) | ![](screenshots/weather-places.png) | ![](screenshots/weather-offline.png) | ![](screenshots/weather-tablet.png) |

*Weather from Open-Meteo (no API key; data CC BY 4.0): now, 24 hours and
7 days for the device's location and saved cities, in the region's units,
with the last forecast kept for offline use. It sends only coordinates
rounded to about a kilometre.*

| Maps | Directions | Navigation | Tablet |
| --- | --- | --- | --- |
| ![](screenshots/maps-place.png) | ![](screenshots/maps-directions.png) | ![](screenshots/maps-navigation.png) | ![](screenshots/maps-tablet.png) |

*Maps on OpenStreetMap: search, directions for driving, walking and cycling
with a turn list, turn-by-turn navigation with spoken directions, saved
places, sharing, and offline maps with offline search and directions. The
map tiles, search and routing servers are all configurable; the defaults
are keyless public services (see [docs/MAPS.md](MAPS.md)). It ships
with a small demo region (downtown San Jose), which the simulator starts
in.*

| Passwords | Generator | Tablet | Locked in card view |
| --- | --- | --- | --- |
| ![](screenshots/passwords-entry.png) | ![](screenshots/passwords-generator.png) | ![](screenshots/passwords-tablet.png) | ![](screenshots/passwords-card-view.png) |

*Passwords, a KeePass password manager: KDBX 4 files that KeePassXC and
KeePassDX open too, TOTP codes from their `otp` fields, a generator, and a
clipboard that clears itself. It locks when the screen locks, when the card
is minimized (right: in phoenix-sim's card view) and after a while.*

| Authenticator | Unlock | Add from a scan | Import | Tablet |
| --- | --- | --- | --- | --- |
| ![](screenshots/authenticator-codes.png) | ![](screenshots/authenticator-lock.png) | ![](screenshots/authenticator-confirm.png) | ![](screenshots/authenticator-import.png) | ![](screenshots/authenticator-tablet.png) |

*Authenticator: two-factor codes (TOTP and HOTP) with a countdown ring, tap
to copy, encrypted with the device passcode; codes from the QR scanner are
confirmed before they are added. Threat model:
[docs/SECURITY-APPS.md](SECURITY-APPS.md).*

| Terminal | top | Tablet | vim |
| --- | --- | --- | --- |
| ![](screenshots/terminal-phone.png) | ![](screenshots/terminal-top.png) | ![](screenshots/terminal-tablet.png) | ![](screenshots/terminal-tablet-vim.png) |

*Terminal: a real shell (bash by default, zsh in Preferences) in a card,
drawn by xterm.js, with an extras row of Esc, sticky Ctrl and Alt, Tab and
arrows above the keyboard. On a device the shells run as the unprivileged
user under the `org.webosphoenix.pty` service; in the simulator they are
your own shell on your computer. See [docs/TERMINAL.md](TERMINAL.md).*

| Videos | Podcasts | Now Playing | PDF View | Doc View | Excel |
| --- | --- | --- | --- | --- | --- |
| ![](screenshots/videos-player.png) | ![](screenshots/podcasts-episodes.png) | ![](screenshots/podcasts-nowplaying.png) | ![](screenshots/pdfview-search.png) | ![](screenshots/docview-book.png) | ![](screenshots/docview-excel.png) |

*Videos (resume, WebVTT/SRT subtitles, free rotation), Podcasts (RSS,
directory search, downloads, speed, sleep timer, OPML, background refresh),
PDF View on PDF.js, and Doc View for EPUB, Word, Excel, PowerPoint and
Markdown. Demo videos and documents are generated (CC0).*

| First Use | Tutorial | Help | Emergency Call | Restricted Phone | Medical ID | Location Services |
| --- | --- | --- | --- | --- | --- | --- |
| ![](screenshots/firstuse-welcome.png) | ![](screenshots/firstuse-tutorial.png) | ![](screenshots/help-topic.png) | ![](screenshots/lock-emergency.png) | ![](screenshots/emergency-dialpad.png) | ![](screenshots/emergency-medical-id.png) | ![](screenshots/location-settings.png) |

| First Use, TouchPad | Emergency Call, TouchPad | Help, TouchPad |
| --- | --- | --- |
| ![](screenshots/tablet-firstuse.png) | ![](screenshots/tablet-emergency.png) | ![](screenshots/tablet-help.png) |

*First Use runs at the first start, as on webOS, and ends with a cards and
gestures tutorial. Help's topics are Markdown files, found by Just Type.
The PIN pad's Emergency Call opens Phone in a restricted mode over the lock
screen, with the owner's Medical ID (Settings > Emergency Info). Location
Services lists the apps that asked for the position; the first ask raises
the original luna-systemui location alert.*
