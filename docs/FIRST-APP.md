# Your first Phoenix app

This tutorial takes you from the template in `apps/templates/hello` to an
app of your own running in the simulator: a page in the webOS look, a call
to a system service, and a notification banner from the shell. With the
simulator already built, it takes about ten minutes.

![The finished app in the simulator, its banner at the bottom](screenshots/first-app.png)

Phoenix's own apps are React + TypeScript, built with Vite, in the npm
workspace in `apps/`. They share two packages:

- **`@phoenix/ui`** (`apps/shared/phoenix-ui`): React components with the
  webOS 1.x/2.x look, drawn with the Enyo 1.0 artwork: `PageHeader`,
  `Group`, `Row`, `Button`, `ToggleButton`, `Slider`, `Dialog`, `AppMenu`
  and more.
- **`@phoenix/luna`** (`apps/shared/luna`): a typed client for the Luna
  service bus, the way every webOS app talks to the system. `call()`
  returns a promise, `subscribe()` a subscription that can be cancelled,
  and `@phoenix/luna/react` has hooks such as `useLuna()` and
  `useLaunchParams()`.

You can write Phoenix apps in other frameworks too (Enact, Ionic, Flutter,
plain web pages): [APP-SDK.md](APP-SDK.md) covers them. This tutorial uses
the same setup as the built-in apps.

## 0. Before you start

You need a checkout that has been built once, which installs Node.js, the
apps' npm packages and the simulator:

```sh
./phoenix          # install what is missing and build (see GETTING-STARTED.md)
```

All the commands below run from the top of the checkout unless they say
`cd apps`.

## 1. Copy the template

```sh
cp -r apps/templates/hello apps/hello
cp apps/notificationlab/public/icon.png apps/hello/public/
```

The second line borrows another app's launcher icon for now (step 8 says
how a real app gets its own). The folder now holds:

| File | What it is |
| --- | --- |
| `public/appinfo.json` | The app's identity for webOS: its id, title, icon, and the services it may call |
| `index.html` | The page the card loads |
| `src/main.tsx` | The entry point: loads the styles, mounts the app, tells the runtime the first frame is ready |
| `src/App.tsx` | The app itself |
| `package.json` | Its npm package, with `build` and `typecheck` scripts |
| `vite.config.ts` | The build: everything goes into `dist/`, with relative URLs |
| `tsconfig.json` | TypeScript settings, shared with the other apps through `apps/tsconfig.base.json` |

## 2. Give it a name

Every webOS app has a unique id in reverse-DNS form. Pick one for your app
and put it in `apps/hello/public/appinfo.json`:

```json
    "id": "com.example.hello",
    "title": "Hello",
```

Keep `com.example.hello` for this tutorial if you like. Change the package
name in `apps/hello/package.json` too if you call the folder something else
(the built-in apps are named `@phoenix/<folder>`).

`"launcherTab": 1` in the same file puts the app on the launcher's
Downloads page (0 is Apps, 2 is Settings). The other keys are in
[APP-RUNTIME.md](APP-RUNTIME.md#phoenix-apps-react--typescript).

## 3. Add it to the workspace

Add the folder to the `workspaces` list in `apps/package.json`:

```json
  "workspaces": [
    ...
    "connectors/drives/service",
    "hello"
  ],
```

Then let npm link it (this also records it in `apps/package-lock.json`):

```sh
cd apps
npm install
```

## 4. Build it

Still in `apps/`:

```sh
npm run typecheck -w hello
npm run build -w hello
```

The build writes `apps/hello/dist/`: `index.html`, the bundled script and
styles, and everything from `public/`. The simulator takes any
`apps/<name>/dist/appinfo.json` as an app (`runtime/rootfs.json`,
`applicationDirs`), so there is nothing to register.

(`./phoenix` and `cmake --build build` also build every app when a file in
`apps/` has changed, so after this first time you can skip this step and
just run the simulator.)

## 5. Run it in the simulator

From the top of the checkout:

```sh
./phoenix run phone --launch com.example.hello
```

The card opens with your app. Tap **Say hello** and a banner slides in at
the bottom of the screen. Swipe up from the gesture bar for card view: your
app is a card like any other. Its icon is on the launcher's Downloads page.

On Linux without a display, take a screenshot instead:

```sh
QTWEBENGINE_DISABLE_SANDBOX=1 xvfb-run -a -s "-screen 0 1920x1200x24" \
    ./phoenix run phone --launch com.example.hello --screenshot hello.png --delay 8000
```

## 6. Read the code

**`src/main.tsx`** mounts the app and does two webOS things:

```tsx
import "@phoenix/ui/styles.css";      // the webOS look, once per app
...
<BackProvider><App /></BackProvider>   // the back gesture goes to the app first (useBack)
...
PalmSystem?.stageReady?.();           // tells the card its first frame is ready
```

**`src/App.tsx`** is an ordinary React component. It asks the system
service for the time zone:

```tsx
call("luna://com.webos.service.systemservice/time/getSystemTime", {})
    .then((reply) => setTimezone(String((reply as { timezone?: string }).timezone ?? "unknown")))
    .catch(() => setTimezone("no system service"));
```

In the simulator the web runtime (`runtime/phoenix-runtime.js`) answers
this call; on a device, webOS OSE's own system service does. The page's
look comes from `@phoenix/ui`:

```tsx
<Page>
    <PageHeader title="Hello, Phoenix" />
    <Group label="This device">
        <Row title="Time zone" value={timezone} />
    </Group>
    <Button variant="affirmative" onClick={sayHello}>Say hello</Button>
</Page>
```

and the banner is the classic webOS call, `PalmSystem.addBannerMessage`.

**`public/appinfo.json`** has one line worth knowing about:

```json
    "requiredPermissions": ["time.query"],
```

As on a device, the simulator checks every service call against the
groups the app holds, and refuses the rest with luna-service2's answer
(`Denied method call ...`). `time.query` is the group of
`time/getSystemTime`. Take the line out, rebuild, and the row says "no
system service": the call was refused. When you call a new method, look up
its group in `tools/devicecheck/bus-permissions.json` and add it here
([SIM-PARITY.md, "Bus permissions"](SIM-PARITY.md#bus-permissions)). The
browser console shows each refusal as `[phoenix-runtime] bus: refused ...`.

## 7. Change something

Try adding a switch to the group in `src/App.tsx`:

```tsx
import { ToggleButton } from "@phoenix/ui";
...
const [on, setOn] = useState(false);
...
<Row title="Greeting">
    <ToggleButton value={on} onChange={setOn} />
</Row>
```

Rebuild (`npm run build -w hello` in `apps/`) and run the simulator again.
For faster turns on the page alone, serve the device filesystem to your
browser:

```sh
python3 tools/serve-rootfs.py      # then open http://127.0.0.1:8765/
```

It lists every app and opens each with the web runtime, so service calls
work as in the simulator; rebuild and reload to see a change.

To find what else there is, look at a small built-in app that does
something like what you want: `apps/flashlight` (one service, a slider, an
app menu) and `apps/tasks` (db8 data, notifications) are good ones. The
component list is in `apps/shared/phoenix-ui/src/index.ts`; the services
the apps use are typed in `apps/shared/luna/src/types.ts`.

## 8. Test it

Open it in headless Chromium the way CI checks every app:

```sh
NODE_PATH="$(npm root -g)" node tools/test-apps.cjs com.example.hello
```

It prints `PASS (unexpected: mark it as working in app-expectations.json)`:
the app loaded with no errors, and the test does not know it yet. Its
screenshot is in `build/app-tests/phone/`. Add `--tablet` for the TouchPad's
size.

Unit tests are [Vitest](https://vitest.dev/) files beside the code
(`src/*.test.ts`), run with `npx vitest run` in `apps/`; add the app's
folder to the `include` list in `apps/vitest.config.ts` so they are found.

## If you want to contribute your app

A new built-in app is welcome when it fills a gap ([APP-GAPS.md](APP-GAPS.md)).
Open an issue first to agree on it, then, beside the code:

- an id under `org.webosphoenix.` and a launcher icon of its own, drawn as
  an SVG in `art/app-icons` and rendered by `tools/render-app-icons.cjs`
  ([spec/app-icons.md](spec/app-icons.md));
- its expectation in `tools/app-expectations.json`, and a
  `tools/test-<app>.cjs` for its behaviour, listed in `tools/web-tests.txt`;
- only Apache-2.0 or permissive code and art, with new art recorded in a
  `PROVENANCE.md` ([LEGAL.md](LEGAL.md)).

[CONTRIBUTING.md](../CONTRIBUTING.md) has the rest.

## Clean up

To remove the tutorial app: take `"hello"` out of the workspaces in
`apps/package.json`, delete `apps/hello`, and run `npm install` in `apps/`
again so the lock file forgets it.
