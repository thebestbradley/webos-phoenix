# Contributing to webOS Phoenix

Thanks for wanting to help. Phoenix brings the webOS 1.x–3.x experience
(cards, gestures, Just Type, notifications, Synergy) to modern devices, on
top of webOS OSE. There is room for every kind of help:

- **Code**: the shell (QML), the apps (React + TypeScript), the web runtime
  (JavaScript), the device services (C++ and Node.js), the image layer
  (Yocto/OpenEmbedded).
- **Testing**: running the simulator on your machine, and later images on
  your devices, and reporting what you find.
- **Memory of the original**: how a webOS screen, gesture or sound really
  behaved. Screenshots, videos and source references are gold.
- **Documentation**: anything that confused you is worth fixing.

Not sure where to start? [docs/GOOD-FIRST-ISSUES.md](docs/GOOD-FIRST-ISSUES.md)
lists starter tasks, and [docs/FIRST-APP.md](docs/FIRST-APP.md) walks you
through writing an app. Everyone who takes part follows the [Code of
Conduct](CODE_OF_CONDUCT.md).

## Set up

On a Mac (Homebrew) or Ubuntu 24.04:

```sh
git clone https://github.com/thebestbradley/webos-phoenix.git
cd webos-phoenix
./phoenix --tests     # install what is missing, plus the test tools (Playwright), and build
./phoenix run         # start the simulator
```

`./phoenix check` shows what it would install without changing anything.
Other Linux distributions work by hand: see
[docs/GETTING-STARTED.md](docs/GETTING-STARTED.md), which also covers
troubleshooting.

Look at your change in the real simulator, not only in tests:

```sh
./phoenix run tablet --launch org.webosphoenix.settings --screenshot out.png --delay 8000
```

On Linux without a display, prefix commands that open the simulator with
`QTWEBENGINE_DISABLE_SANDBOX=1 xvfb-run -a -s "-screen 0 1920x1200x24"`, and
use a fresh `HOME` for a clean device. The simulator's keys, options and
scenes are in [docs/SIMULATOR.md](docs/SIMULATOR.md).

## Test

Run the tests that cover your change before you open a pull request. CI runs
all of them on every pull request.

| What changed | Run |
| --- | --- |
| Anything (CI's first job, about 5 minutes, no build needed) | `./phoenix test --quick` (`--list` names the checks; give IDs to run only those) |
| The shell (QML) | `QT_QPA_PLATFORM=offscreen qmltestrunner -import shell/qml -import build/qml -input shell/tests` |
| The apps | `cd apps && npm run typecheck && npx vitest run` |
| An app in Chromium | `NODE_PATH="$(npm root -g)" node tools/test-<area>.cjs` (`tools/test-apps.cjs` opens every app) |
| Every web test, as CI shards them | `./phoenix test --web [--shard I/N] [NAME...]` |
| Art or stylesheets | `python3 tools/hidpi-art.py --check` |

`qmltestrunner` comes with Qt: on Ubuntu it is
`/opt/Qt/6.11.3/gcc_64/bin/qmltestrunner` (installed by `./phoenix`), on a
Mac `$(brew --prefix qt)/bin/qmltestrunner`. QML must keep working on Qt 6.8,
the version a device runs; CI also runs the QML tests on 6.8.1.

A new `tools/test-*.cjs` goes in `tools/web-tests.txt` (the list CI runs); a
new quick check goes in `tools/ci-checks.sh`. If you change a command, change
it in `tools/commands-doc.py` and run `python3 tools/commands-doc.py` to
regenerate [docs/COMMANDS.md](docs/COMMANDS.md). Every test command is listed
there.

## The project's rules

A few rules keep Phoenix true to webOS and safe to distribute. Pull requests
that break them can't be merged, however good the code.

1. **Follow the original.** The behaviour to match is luna-sysmgr's,
   luna-systemui's and the original apps'. Where Phoenix reproduces
   something specific, cite the source (file and line) in a comment. The
   measurements already taken are in
   [docs/spec/legacy-ui-spec.md](docs/spec/legacy-ui-spec.md).
2. **Never modify `third_party/`.** It holds the original Open webOS apps
   and frameworks as git submodules, unmodified. To fix or add to one of
   their files, put your version at the same device path under
   `compat/rootfs/` (the compatibility overlay; see
   [compat/README.md](compat/README.md)) and say at its top what it fixes
   and why.
3. **Licensing: Apache-2.0 or permissive only.** Code, libraries, fonts,
   sounds and art must be under Apache-2.0 or a permissive licence
   (MIT, BSD, CC0, CC BY). Palm and HP art, sounds and wallpapers that were
   not in the Open webOS release are never shipped, traced or reproduced,
   and neither are trademarks or logos. Record where any new art comes from
   in the `PROVENANCE.md` beside it. [docs/LEGAL.md](docs/LEGAL.md) has the
   details and the reasoning.
4. **HiDPI art keeps 1x unchanged.** Every picture needs exact @2x and @3x
   variants listed in `tools/hidpi-art.json`; adding them must not change
   the 1x behaviour or layout.
5. **Phoenix first.** Where Phoenix has its own service, app or component,
   it is the one used, never another layer's version (LuneOS's, for
   example). [docs/LUNEOS.md](docs/LUNEOS.md) names the gaps other layers
   fill for now.
6. **Find the root cause.** A failing test is never "a flake" until it is
   proven to be one: reproduce it, explain it, fix it. No workarounds that
   hide a problem.
7. **Keep the checklists true.** When you finish a feature, update
   [docs/spec/feature-inventory.md](docs/spec/feature-inventory.md) and
   [docs/spec/GAPS.md](docs/spec/GAPS.md).

## Branches and pull requests

1. Fork the repository (or, with write access, create a branch) from
   `main`. One topic per branch, with a name that says what it is, such as
   `fix/launcher-scroll-fade` or `docs/first-app`.
2. Make the change, with tests. A bug fix comes with a test that fails
   before the fix and passes after it.
3. Write clear commit messages: a short summary line, then what changed
   and why. Leave the names of AI models and tools out of commits, pull
   requests and docs.
4. Open a pull request into `main` and fill in the template: what changed,
   why, the tests you ran and their results, and anything that needs a
   device to check.
5. CI must pass. Each review finding is either fixed (with a test that
   fails first, where it is a bug) or answered with the reason it should
   stay as it is.

Small, focused pull requests are reviewed faster than large ones. If you
plan something big, open an issue first so we can agree on the approach.

## Reporting bugs and asking for features

Use the [issue forms](https://github.com/thebestbradley/webos-phoenix/issues/new/choose).
For a bug, say what you ran (the commit, your OS, the `./phoenix run`
command), what you expected, and what happened; a screenshot from
`--screenshot` helps a lot. Report security problems privately, as
[SECURITY.md](SECURITY.md) describes, not in a public issue.

## Licence of your contribution

Phoenix is licensed under [Apache-2.0](LICENSE). Unless you say otherwise,
anything you submit for inclusion is licensed under the same terms
(section 5 of the licence). Only submit work you have the right to
contribute.
