# webOS Phoenix

[![CI](https://github.com/thebestbradley/webos-phoenix/actions/workflows/ci.yml/badge.svg)](https://github.com/thebestbradley/webos-phoenix/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

**The webOS 1.x–3.x phone and tablet experience, back on modern hardware.**
Cards, gestures, Just Type, stacked notifications and Synergy, rebuilt as an
open-source system UI on top of [webOS Open Source Edition
(OSE)](https://www.webosose.org/).

webOS OSE is a maintained, Apache-2.0 Linux platform (systemd, Qt 6, Wayland,
a Chromium web runtime), but its UI is made for TVs and kiosks. Phoenix
replaces that UI with the one the Palm Pre, Pre 3, Veer and HP TouchPad had,
reusing the original Open webOS artwork and measurements wherever the
license allows. The original Open webOS apps run on it unmodified, beside
about thirty new Phoenix apps written in React and TypeScript.

| Lock screen | Cards | Card stacks | Launcher | Notifications | Just Type | An app |
| --- | --- | --- | --- | --- | --- | --- |
| ![Lock screen](docs/screenshots/locked.png) | ![Card view](docs/screenshots/cards.png) | ![Card stacks](docs/screenshots/stacks.png) | ![Launcher](docs/screenshots/launcher.png) | ![Dashboard](docs/screenshots/dashboard.png) | ![Just Type](docs/screenshots/justtype.png) | ![Settings, Wi-Fi](docs/screenshots/settings-wifi.png) |

*The desktop simulator at the Pre's 320×480. More, app by app:
[docs/GALLERY.md](docs/GALLERY.md).*

## Where it stands

- **It runs in a desktop simulator today**, on macOS and Ubuntu 24.04. The
  shell (cards, stacks, gestures, launcher, notifications and dashboard,
  lock screen, Just Type, system menu, virtual keyboard, rotation) and the
  apps work there, against simulated webOS services.
- **It has not run on a phone or tablet yet.** The device side (the
  `meta-phoenix` Yocto layer, the compositor adapter, the device services)
  is written and tested against fakes, but no image has been booted on
  hardware. That is Milestone 1. The first device target is the Clicks
  Communicator; the plans for it and the other targets are in
  [docs/HARDWARE.md](docs/HARDWARE.md).
- There are two lines. **1.x** stays close to the original webOS and is
  never deprecated. **2.0** is a modern revamp in style and features
  (docking to monitors and TVs among them), developed separately
  ([docs/ROADMAP.md](docs/ROADMAP.md#two-lines-1x-and-20)).

The details: [docs/STATUS.md](docs/STATUS.md) (what is done),
[docs/ROADMAP.md](docs/ROADMAP.md) (milestones) and
[docs/spec/GAPS.md](docs/spec/GAPS.md) (what is still missing next to the
original).

## Quick start

On a Mac (Homebrew) or Ubuntu 24.04:

```sh
git clone https://github.com/thebestbradley/webos-phoenix.git
cd webos-phoenix
./phoenix run
```

`./phoenix` checks what you have, installs only what is missing (Homebrew's
Qt on a Mac; Qt 6.11.3 into `/opt/Qt` and Node.js 22 on Ubuntu; the git
submodules, the apps' npm packages and the assistant's models), builds, and
opens the simulator. The first run downloads and builds a lot; after that a
run checks everything in about two seconds. Before installing anything you
can see what it would do:

```sh
./phoenix check                     # a dry run: what is there, what it would install
./phoenix run --no-assistant        # skip the assistant's model downloads
```

Some things to try:

```sh
./phoenix run phone                 # the Pre, 320x480
./phoenix run tablet --scene cards  # the TouchPad, in card view
./phoenix run tablet --launch org.webosphoenix.settings
./phoenix run phone --scene justtype --screenshot out.png   # save a PNG and exit
```

In the simulator, drag with the mouse as you would with a finger: drag up
from the gesture bar at the bottom for card view, flick a card up to close
it, type in card view for Just Type. **F4** rings the phone, **F5** delivers
a text, **F2** posts a notification. **Help > Keyboard Shortcuts** lists every
key. The full reference (menus, keys, options, scenes, test commands) is
[docs/SIMULATOR.md](docs/SIMULATOR.md); installing by hand and
troubleshooting are in [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md).

## What is in it

- **The system UI** (QML), ported from luna-sysmgr: card view and stacks,
  the gesture area, quick launch and launcher, banners and the dashboard,
  lock screen, Just Type, system menu, the Pre and TouchPad keyboards, the
  original system sounds.
- **The original Open webOS apps** (the TouchPad's webOS 3.x versions, the
  only ones Palm and HP open-sourced) and their frameworks, unmodified,
  through a web runtime that provides `PalmSystem` and the Luna services
  they expect. Enyo 2, Enact, Ionic and Flutter apps run too.
- **New Phoenix apps** in React and TypeScript: Settings, Phone, Messaging,
  Camera, Photos, Music, Files, Tasks, Maps, Weather, Passwords,
  Authenticator, Terminal, Podcasts and more, drawn in the webOS 2.x style.
- **Synergy accounts**: CardDAV and CalDAV (with an iCloud preset), and
  messaging and provider accounts at various stages
  ([docs/SYNERGY.md](docs/SYNERGY.md)).

## Repository layout

| Path | Contents |
| --- | --- |
| `shell/qml/Phoenix/Shell` | The system UI in QML (`Shell.qml` puts it together) |
| `shell/qml/Phoenix/Sim`, `shell/sim` | The desktop simulator, `phoenix-sim`, and its simulated device |
| `shell/qml/Phoenix/Lsm` | The same shell on a device, under webOS OSE's luna-surfacemanager |
| `shell/native` | C++ QML types (`Phoenix.Native`) |
| `runtime/` | The web app runtime: `PalmSystem` and the simulated Luna services |
| `apps/` | Phoenix's React + TypeScript apps (npm workspaces), with the shared `@phoenix/ui` components and `@phoenix/luna` service client |
| `services/` | Phoenix's own system services for a device (C++ and Node.js) |
| `third_party/` | The original Open webOS apps and frameworks, as git submodules (never modified; see `compat/`) |
| `compat/` | The compatibility overlay: files that replace or add to the originals' |
| `meta-phoenix/` | The OpenEmbedded layer that adds Phoenix to a webOS OSE image |
| `server/` | The Marketplace catalog, update feed and driver catalog services (PHP) |
| `tools/` | Tests, checks and generators |
| `docs/` | Architecture, roadmap, status, specs and licensing |

## Get involved

Contributions are welcome, whether you write QML, React, C++ or
documentation, test on a device, or remember how the original behaved.

- **[CONTRIBUTING.md](CONTRIBUTING.md)**: how to build, test, and send a
  pull request, and the project's few firm rules.
- **[docs/GOOD-FIRST-ISSUES.md](docs/GOOD-FIRST-ISSUES.md)**: starter tasks,
  each with the files involved and how to test it.
- **[docs/FIRST-APP.md](docs/FIRST-APP.md)**: write a Phoenix app and open it
  in the simulator in about ten minutes.
- Found a bug or have an idea? [Open an
  issue](https://github.com/thebestbradley/webos-phoenix/issues/new/choose).
  Security problems go privately, as [SECURITY.md](SECURITY.md) explains.

Everyone taking part is expected to follow the [Code of
Conduct](CODE_OF_CONDUCT.md).

## Documentation

- [Getting started](docs/GETTING-STARTED.md): install on a Mac or Ubuntu, run, test, build images, troubleshooting
- [The simulator](docs/SIMULATOR.md): its menus, keys, options, scenes and test commands
- [Commands](docs/COMMANDS.md): every build, run and test command across the Phoenix repositories, each one to copy
- [Architecture](docs/ARCHITECTURE.md): how Phoenix sits on top of webOS OSE
- [Status](docs/STATUS.md) and [Roadmap](docs/ROADMAP.md): where the project stands and where it is going
- [Web app runtime](docs/APP-RUNTIME.md): how the original webOS apps run
- [Building Phoenix apps](docs/APP-SDK.md): the app SDK, and [your first app](docs/FIRST-APP.md)
- [Hardware](docs/HARDWARE.md): target devices, drivers, installer and updates
- [Building an OS image on a Mac](docs/BUILDING-MAC.md)
- [App gaps](docs/APP-GAPS.md) and [app store](docs/APP-STORE.md): the apps a modern phone needs, and the catalog
- [Synergy](docs/SYNERGY.md) and [modern Synergy](docs/SYNERGY-MODERN.md): accounts, sync and merged messaging
- [Legacy UI spec](docs/spec/legacy-ui-spec.md), [feature inventory](docs/spec/feature-inventory.md) and [gaps](docs/spec/GAPS.md): what the original did, measured from its source, and what Phoenix still lacks
- [Licensing and assets](docs/LEGAL.md)

## Build a webOS OSE image (experimental)

Not booted on hardware yet (see above). On an Ubuntu build host with about
200 GB free:

```sh
scripts/setup-build.sh ../build-webos-phoenix qemux86-64
cd ../build-webos-phoenix && . ./oe-init-build-env
bitbake webos-phoenix-image
```

This pins webOS OSE `build-webos` and adds `meta-phoenix`. On a Mac, use
`scripts/mac-build.sh`, which runs the same build in a Linux container
([docs/BUILDING-MAC.md](docs/BUILDING-MAC.md)).
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the shell is
installed.

## License

Apache-2.0, like webOS OSE and Open webOS. See [LICENSE](LICENSE) and
[NOTICE](NOTICE). "webOS" is a trademark of LG Electronics; this is an
independent community project, not affiliated with LG, HP or Palm.
