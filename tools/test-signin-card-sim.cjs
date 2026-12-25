#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Sign In card in phoenix-sim (the device's way of an OAuth sign-in,
// services/oauth/signincard.js; the simulator's sheet stays the default),
// driven as the product drives it: Settings > Phoenix Account's "Sign in on
// this device" (apps/settings/src/pages/Account.tsx: the account service's
// signIn {method: "browser"}), whose service (services/account, holding
// oauth.signin) asks org.webosphoenix.service.oauth to authorize, against
// the mock platform (tools/platform-mock/server.cjs, with its sign-in page)
// set up as Developer Mode's servers. The runtime's OAuth service switched
// to the card (__phoenixRuntime.oauthUseCard(true)), the card
// org.webosphoenix.signin opens the platform's page under the shell's bar
// (SignInBar: host, lock, Cancel), Allow pressed, the redirect to the
// loopback address stopped by the card and the code handed to the account
// service: signed in. Then a sign-in whose card is closed: CANCELED; then,
// without the card, the sheet's redirect. Screenshots of the whole
// simulator window.
//
// Every call goes through the simulator's bus permissions as on a device
// (docs/SIM-PARITY.md, "Bus permissions"): Settings' to the account
// service, the account service's to the OAuth service.
//
// The pages are driven over Qt WebEngine's DevTools protocol
// (QTWEBENGINE_REMOTE_DEBUGGING); the screen is captured from the X display.
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" node tools/test-signin-card-sim.cjs [--tablet] [--sim build/phoenix-sim] [--out DIR]
//
// Needs phoenix-sim built, the apps built (Settings, whose page the
// sign-in starts from), ImageMagick's import, a display (Xvfb).

"use strict";
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const tablet = args.includes("--tablet");
const form = tablet ? "tablet" : "phone";
const SIM = path.resolve(opt("--sim", path.join(REPO, "build", "phoenix-sim")));
const outDir = path.resolve(opt("--out", path.join(REPO, "build", "signin-card-tests")));
const QML_DIR = opt("--qml-dir", path.join(REPO, "shell", "qml"));
const DEBUG_PORT = 9300 + Math.floor(Math.random() * 500);
const platformMock = require(path.join(REPO, "tools/platform-mock/server.cjs"));

let failures = 0;
function check(cond, what) {
    console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
    if (!cond) failures++;
    return cond;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
    for (let t = 0; t < (ms || 15000); t += 250) {
        const v = await fn().catch(() => null);
        if (v) return v;
        await sleep(250);
    }
    return null;
}

// ---- The DevTools protocol, by hand (Node's WebSocket) ----------------------------

async function targets() {
    const r = await fetch("http://127.0.0.1:" + DEBUG_PORT + "/json");
    return (await r.json()).filter((t) => t.type === "page");
}
async function connect(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const waiting = {};
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && waiting[m.id]) { waiting[m.id](m); delete waiting[m.id]; }
    };
    // A page that goes away (the card's window.close()) can take its
    // socket with it before it answers: settle what is waiting then, or
    // the evaluate never returns and the job hangs to its timeout (CI's
    // simulator job on #130, 29 Nov 2026).
    let closed = false;
    ws.onclose = () => {
        closed = true;
        for (const n of Object.keys(waiting)) { waiting[n]({}); delete waiting[n]; }
    };
    return {
        url: target.url,
        evaluate(expression) {
            return new Promise((resolve) => {
                if (closed) return resolve(undefined);
                const n = ++id;
                waiting[n] = (m) => resolve(m.result && m.result.result ? m.result.result.value : undefined);
                ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
            });
        },
        close() { ws.close(); }
    };
}
async function pageMatching(re, ms) {
    const t = await until(async () => (await targets()).find((x) => re.test(x.url)), ms);
    return t ? connect(t) : null;
}
// The simulator's window (Xvfb has no window manager: it is the one window shown).
function screenshot(name) {
    const file = path.join(outDir, name);
    const id = execFileSync("xdotool", ["search", "--onlyvisible", "--pid", String(simPid)]).toString().trim().split("\n").pop();
    execFileSync("import", ["-window", id, file]);
    return file;
}
let simPid = 0;

async function main() {
    if (!fs.existsSync(SIM)) { console.error(SIM + " is missing: build phoenix-sim first"); process.exit(2); }
    if (!process.env.DISPLAY) { console.error("No display: run under xvfb-run"); process.exit(2); }
    fs.mkdirSync(outDir, { recursive: true });
    const mock = await platformMock.start({ signInPage: true });
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-signin-sim-"));
    // --no-marketplace, as every other simulator test: without it the
    // simulator starts the Marketplace's catalog service (shell/sim/main.cpp,
    // serve.sh), which writes into this HOME's .local/share/phoenix/catalog
    // and outlives a killed simulator, so removing HOME raced it (ENOTEMPTY,
    // CI on #115, 29 Nov 2026).
    const sim = spawn(SIM, ["--" + form, "--stay-awake", "--no-boot-animation", "--quiet", "--no-marketplace", "--qml-dir", QML_DIR, "--repo-dir", REPO, "--launch", "org.webosphoenix.settings"], {
        env: Object.assign({}, process.env, { HOME: home, QTWEBENGINE_REMOTE_DEBUGGING: String(DEBUG_PORT), QTWEBENGINE_DISABLE_SANDBOX: "1" }),
        stdio: ["ignore", "pipe", "pipe"]
    });
    simPid = sim.pid;
    let simLog = "";
    sim.stdout.on("data", (d) => { simLog += d; });
    sim.stderr.on("data", (d) => { simLog += d; });
    try {
        // The sim's window sits at the display's corner (Xvfb has no window manager).
        const settings = await pageMatching(/org\.webosphoenix\.settings/, 60000);
        if (!check(!!settings, form + ": phoenix-sim runs, Settings' page is up")) throw new Error("no Settings page");
        // The system UI up and listening for its events (it hosts the shell's
        // services), as tools/test-activities-sim.cjs waits for it.
        const sys = await pageMatching(/com\.palm\.systemui\/index\.html/, 30000);
        if (!check(!!sys && !!(await until(() => sys.evaluate("Date.now() - JSON.parse(localStorage.getItem('phoenix:systemui:listening') || '0') < 30000"), 30000)),
                   form + ": the system UI is up")) throw new Error("no system UI");
        // Developer Mode on, and its override: the mock platform (what Settings >
        // Developer Mode > Platform Servers does; tools/test-platform-client.cjs).
        await settings.evaluate(`localStorage.setItem("phoenix:devMode", "true");
            localStorage.setItem("phoenix:platform:servers", ${JSON.stringify(JSON.stringify(mock.servers()))});
            __phoenixRuntime.oauthUseCard(true), true`);
        // Settings' own calls to the account service (phoenixAccount in
        // apps/shared/luna): signIn waits for the whole sign-in.
        const account = (method, p) => settings.evaluate(`new Promise((resolve) => { var b = new PalmServiceBridge(); b.onservicecallback = (t) => resolve(JSON.parse(t));
                                             b.call("luna://org.webosphoenix.service.account/${method}", ${JSON.stringify(JSON.stringify(p || {}))}); })`);
        const start = () => settings.evaluate(`(function () { window.__signin = null; var b = new PalmServiceBridge(); window.__signinBridge = b;
            b.onservicecallback = function (t) { window.__signin = JSON.parse(t); };
            b.call("luna://org.webosphoenix.service.account/signIn", ${JSON.stringify(JSON.stringify({ method: "browser" }))}); return true; })()`);
        const st0 = await account("getStatus");
        check(st0 && st0.state === "signedOut", form + ": the mock platform is the device's, signed out (" + JSON.stringify(st0 && (st0.state || st0.errorText)) + ")");
        const authorizePage = new RegExp("^" + mock.api.replace(/[.:\/]/g, "\\$&") + "oauth/authorize");

        // 1. Allow.
        await start();
        const card = await pageMatching(authorizePage, 20000);
        if (!check(!!card, form + ": the Sign In card opens the platform's page")) throw new Error("no card");
        const redirect = new URL(card.url).searchParams.get("redirect_uri") || "";
        check(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/.test(redirect), form + ": with the card, the redirect is the loopback address (" + redirect + ")");
        check(await card.evaluate("typeof PalmSystem === 'undefined' && typeof PalmServiceBridge === 'undefined' && typeof __phoenixRuntime === 'undefined'"),
              form + ": the platform's page has no Phoenix runtime in it");
        await sleep(1500);
        console.log("     " + screenshot("signin-card-sim-" + form + ".png"));
        await card.evaluate("document.getElementById('allow').click(), true");
        const r = await until(() => settings.evaluate("window.__signin"), 20000);
        check(r && r.returnValue === true && r.state === "signedIn", form + ": signed in through the card (" + JSON.stringify(r && (r.state || r)) + ")");
        check(!!(await until(async () => !(await targets()).some((t) => authorizePage.test(t.url) || /org\.webosphoenix\.signin/.test(t.url)), 10000)),
              form + ": the card has closed");
        const st1 = await account("getStatus");
        check(st1 && st1.state === "signedIn" && st1.account && /@/.test(st1.account.email || ""),
              form + ": the account service has the account (" + JSON.stringify(st1 && st1.account && st1.account.email) + ")");
        await sleep(800);
        console.log("     " + screenshot("signin-card-sim-" + form + "-after.png"));

        // 2. The card closed: CANCELED.
        const out = await account("signOut");
        check(out && out.returnValue && out.state === "signedOut", form + ": signed out (" + JSON.stringify(out && (out.state || out.errorText)) + ")");
        await start();
        const card2 = await pageMatching(authorizePage, 20000);
        check(!!card2, form + ": a second sign-in opens the card again");
        await card2.evaluate("window.close(), true");
        const r2 = await until(() => settings.evaluate("window.__signin"), 15000);
        check(r2 && r2.errorCode === "CANCELED", form + ": the card closed: CANCELED (" + JSON.stringify(r2) + ")");

        // 3. The sheet is still the default: its redirect, the sheet app's page.
        await settings.evaluate("__phoenixRuntime.oauthUseCard(false), true");
        const asked = mock.state.log.length;
        await start();
        const sheetAsk = await until(async () => mock.state.log.slice(asked).find((l) => /\/oauth\/authorize\?/.test(l)), 20000);
        const sheetRedirect = sheetAsk ? new URL(sheetAsk.split(" ")[1], mock.url).searchParams.get("redirect_uri") || "" : "";
        check(/signed-in\.html$/.test(sheetRedirect), form + ": without the card, the sheet's redirect again (" + sheetRedirect + ")");
        await account("cancelSignIn");
    } catch (e) {
        failures++;
        console.log("FAIL " + (e && e.stack || e));
        console.log(simLog.split("\n").filter((l) => /oauth|signin|Error|error/i.test(l)).slice(-30).join("\n"));
    } finally {
        // Its own way out first, so its web engine's processes go with it:
        // killed at once, phoenix-sim leaves them running, writing to the
        // HOME being removed (ENOTEMPTY on .cache); then forced, and its
        // exit seen (not assumed after a pause) before its HOME is removed.
        // As tools/test-useragent-sim.cjs.
        const exited = sim.exitCode !== null || sim.signalCode !== null
            ? Promise.resolve() : new Promise((r) => sim.once("exit", r));
        sim.kill("SIGTERM");
        if (!await Promise.race([exited.then(() => true), sleep(10000).then(() => false)])) {
            try { sim.kill("SIGKILL"); } catch (e) { /* gone */ }
            await exited;
        }
        await mock.close();
        fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
    }
    console.log(failures ? failures + " failed" : "all passed");
    process.exit(failures ? 1 : 0);
}

main();
