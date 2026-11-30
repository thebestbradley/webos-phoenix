#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Settings > Device Info > Reset end to end: the page (apps/settings, built
// into dist/) in headless Chromium with runtime/phoenix-runtime.js answering
// org.webosphoenix.service.reset as the device's service does
// (services/reset), the bus permissions enforced as on a device. Each of
// iOS's resets through the page, what it clears and what it keeps; the
// passcode asked when one is set; an erase asked twice; and another app,
// without phoenix.reset.management, refused by the bus.
//
//   node tools/test-reset.cjs [--tablet] [--out DIR]
//
// Build the apps first (cd apps && npm ci && npm run build).

"use strict";
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

function loadPlaywright() {
    try { return require("playwright"); } catch (e) { /* global install */ }
    return require(path.join(execSync("npm root -g").toString().trim(), "playwright"));
}

const REPO = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const tablet = args.includes("--tablet");
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(REPO, "build", "reset-tests", tablet ? "tablet" : "phone");
const viewport = tablet ? { width: 1024, height: 740 } : { width: 320, height: 452 };
const port = 8700 + Math.floor(Math.random() * 90);
const origin = `http://127.0.0.1:${port}`;
const SETTINGS = `${origin}/usr/palm/applications/org.webosphoenix.settings/index.html?launchParams=` +
    encodeURIComponent(JSON.stringify({ page: "deviceinfo", section: "reset" }));
const OTHER = `${origin}/usr/palm/applications/org.webosphoenix.tasks/index.html`;
const SYS = "luna://com.webos.service.systemservice/";
const R = "luna://org.webosphoenix.service.reset/";

let failures = 0;
function check(cond, what) {
    console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
    if (!cond) failures++;
    return cond;
}

async function drained(pending) {
    const r = await pending;
    try { await r.arrayBuffer(); } catch (e) { /* the status is what counts */ }
    return r;
}
async function waitForServer(url, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { if ((await drained(fetch(url))).ok) return; } catch (e) { /* retry */ }
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("server did not start");
}

async function main() {
    if (!fs.existsSync(path.join(REPO, "apps/settings/dist/index.html"))) {
        console.error("apps/settings/dist is missing: run `npm ci && npm run build` in apps/ first");
        process.exit(2);
    }
    const { chromium } = loadPlaywright();
    fs.mkdirSync(outDir, { recursive: true });
    // The test plants what the user set from the page: its own calls, so
    // Settings gets those groups for them (docs/SIM-PARITY.md).
    const grants = { busPermissions: "enforce", busGrants: { "org.webosphoenix.settings": ["database.operation"] } };
    const server = spawn("python3", [path.join(__dirname, "serve-rootfs.py"), "--port", String(port), "--host-json", JSON.stringify(grants)], { stdio: "ignore" });
    let browser;
    try {
        await waitForServer(`${origin}/apps.json`, 10000);
        browser = await chromium.launch();
        const context = await browser.newContext({ viewport });
        const errors = [], host = [];
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => {
            const t = m.text();
            if (t.startsWith("__phoenix__")) host.push(JSON.parse(t.slice(11)));
            else if (m.type() === "error" && !/Failed to load resource/.test(t)) errors.push(t);
        });
        const shot = (name) => page.screenshot({ path: path.join(outDir, name + ".png"), fullPage: true });
        // A call as the page's app makes it (through the bus's checks).
        const luna = (p, uri, params) => p.evaluate(([u, q]) => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => res(JSON.parse(s));
            b.call(u, JSON.stringify(q || {}));
        }), [uri, params]);
        const prefs = async (keys) => luna(page, SYS + "getPreferences", { keys });
        const wifi = async () => ((await luna(page, "luna://com.webos.service.wifi/getprofilelist", {})).profileList || [])
            .map((p) => p.wifiProfile.ssid);
        // The fingers com.webosphoenix.biometric lists, asked as Settings.
        const fingers = async () => ((await page.evaluate(() => new Promise((res) => {
            window.__phoenixRuntime.dispatch("luna://com.webosphoenix.biometric/getStatus", {}, res,
                                              { cancelled: () => false, caller: "org.webosphoenix.settings" });
        }))).fingers || []);
        // The prints the simulator's reader holds ("biometric:reader").
        const readerPrints = () => page.evaluate(() => (JSON.parse(localStorage.getItem("phoenix:biometric:reader") || "{}").templates || []));
        // One finger enrolled, as the reader and the service store it after
        // an enrolment (runtime/phoenix-runtime.js "Fingerprint";
        // services/biometric/biometric.js enroll).
        const plantFinger = () => page.evaluate(() => {
            localStorage.setItem("phoenix:biometric:reader", JSON.stringify({ templates: ["t1"], next: 2 }));
            const s = JSON.parse(localStorage.getItem("phoenix:biometric:state") || "null")
                || { nextId: 1, unlockEnabled: true, failures: 0, required: null, passcodeBoot: "", lastPasscodeAt: 0, pendingRemoval: [] };
            s.fingers = [{ id: "f" + s.nextId, name: "Finger 1", ref: "t1" }];
            s.nextId++;
            localStorage.setItem("phoenix:biometric:state", JSON.stringify(s));
        });
        const open = async () => {
            await page.goto(SETTINGS);
            await page.waitForSelector("[data-testid='reset-resetSettings']");
            await page.waitForTimeout(300);
        };
        // A level through the page: its row, its sheet, the passcode if asked, confirm.
        const run = async (method, code) => {
            host.length = 0;
            await page.click(`[data-testid='reset-${method}']`);
            await page.waitForSelector("[data-testid='reset-dialog']");
            if (code !== undefined) await page.fill("[data-testid='reset-passcode']", code);
            await page.click("[data-testid='reset-confirm']");
        };

        await page.goto(SETTINGS);
        await page.evaluate(() => localStorage.clear());
        await open();
        await shot("1-levels");
        const rows = await page.$$eval("[data-testid^='reset-reset'], [data-testid^='erase-']", (els) => els.map((e) => e.dataset.testid));
        check(rows.join() === "reset-resetSettings,reset-resetNetworkSettings,reset-resetKeyboardDictionary,reset-resetHomeScreen," +
              "reset-resetLocationPrivacy,erase-eraseUserData,erase-fullErase", "Device Info > Reset: iOS's five resets, then the two erases (" + rows.join() + ")");

        // What the user set.
        await luna(page, SYS + "setPreferences", { screenTimeout: 300, region: { countryCode: "fr" },
            x_palm_textinput: { spellChecking: "off", shortcuts: [{ shortcut: "omw", text: "on my way" }], userWords: ["Zorp"] } });
        await luna(page, "luna://com.webos.service.wifi/connect", { ssid: "Sunnyvale Cafe" });
        await luna(page, "luna://com.palm.wan/set", { roamguard: "disable" });

        // Reset Keyboard Dictionary.
        await run("resetKeyboardDictionary");
        await page.waitForSelector("[data-testid='reset-done']");
        let p = await prefs(["x_palm_textinput", "x_palm_virtualkeyboard_prefs", "screenTimeout"]);
        const forgot = JSON.parse(p.x_palm_virtualkeyboard_prefs).ForgetWords;
        check(p.x_palm_textinput.userWords.length === 0 && forgot > 0 && p.x_palm_textinput.shortcuts.length === 1
              && p.screenTimeout === 300, "Reset Keyboard Dictionary: the words go, the shortcuts and the other settings stay");
        check(host.some((m) => m.type === "systemStatus" && m.payload.textAssist && m.payload.textAssist.forgetWords === forgot),
              "... and the shell's keyboard hears it (textAssist forgetWords)");
        await shot("2-keyboard-done");

        // Reset Network Settings.
        check((await wifi()).includes("Sunnyvale Cafe"), "a Wi-Fi network known");
        await run("resetNetworkSettings");
        await page.waitForSelector("[data-testid='reset-done']");
        const wan = await luna(page, "luna://com.palm.wan/getstatus", {});
        check((await wifi()).length === 0 && wan.roamguard === "enable" && (await prefs(["screenTimeout"])).screenTimeout === 300,
              "Reset Network Settings: Wi-Fi networks forgotten, data roaming off again; the other settings stay");

        // Reset Home Screen Layout: the shell builds the launcher afresh.
        await run("resetHomeScreen");
        await page.waitForSelector("[data-testid='reset-done']");
        check(host.some((m) => m.type === "launcherLayout" && m.payload.json === "null"), "Reset Home Screen Layout: the shell's launcher, afresh");

        // Reset Location & Privacy.
        await luna(page, "luna://org.webosphoenix.service.location/setPermission", { appId: "org.webosphoenix.weather", allowed: true });
        await run("resetLocationPrivacy");
        await page.waitForSelector("[data-testid='reset-done']");
        check(((await luna(page, "luna://org.webosphoenix.service.location/getPermissions", {})).permissions || []).length === 0,
              "Reset Location & Privacy: no app's answer kept");

        // With a PIN: asked, and only the right one resets everything.
        await luna(page, "luna://com.palm.systemmanager/setDevicePasscode", { lockMode: "pin", passCode: "2468" });
        // A finger enrolled: what the simulator's reader (the stand-in for
        // the sensor's own storage) and the fingerprint service keep.
        await plantFinger();
        check((await fingers()).length === 1, "a fingerprint enrolled");
        // Do Not Disturb on, then the Communicator's kill switch on, holding
        // it (the shell's keysAndSwitch.held; its prior "on").
        await luna(page, "luna://com.webos.service.audio/master/muteVolume", { soundOutput: "alsa", mute: true });
        await page.evaluate(() => window.__phoenixRuntime.applyHostStatus({ keysAndSwitch: { killSwitch: true, held: "dnd" } }));
        await open();
        await run("resetSettings", "1111");
        await page.waitForSelector("text=That PIN is not correct.");
        check((await prefs(["screenTimeout"])).screenTimeout === 300, "Reset All Settings: a wrong PIN resets nothing");
        await shot("3-pin");
        await page.fill("[data-testid='reset-passcode']", "2468");
        await page.click("[data-testid='reset-confirm']");
        await page.waitForSelector("[data-testid='reset-done']");
        p = await prefs(["screenTimeout", "region", "x_palm_textinput"]);
        check(p.screenTimeout === 60 && p.region.countryCode === "fr" && p.x_palm_textinput.spellChecking === "autoCorrect"
              && p.x_palm_textinput.shortcuts.length === 1,
              "Reset All Settings with the PIN: the settings' defaults; the region and the shortcuts kept (" + JSON.stringify(p) + ")");
        const lock = await luna(page, "luna://com.palm.systemmanager/getDeviceLockMode", {});
        check(lock.lockMode === "pin", "... and the PIN kept, as iOS keeps the passcode");
        check((await fingers()).length === 1 && (await readerPrints()).length === 1,
              "... and the fingerprint kept, as iOS keeps Touch ID's");
        // The switch holding Do Not Disturb: the reset gives the shell Do Not
        // Disturb's default, off, as what the switch puts back when it goes
        // off (killSwitchPrior; services/reset/reset.js the same), and Do
        // Not Disturb stays on while the switch is on.
        const priors = host.filter((m) => m.type === "preferences" && "killSwitchPrior" in m.payload).map((m) => m.payload.killSwitchPrior);
        check(priors.join() === "off", "... the kill switch on: Do Not Disturb's default (off) is what it puts back (" + priors.join() + ")");
        const vol = await luna(page, "luna://com.webos.service.audio/master/getVolume", {});
        check(vol.volumeStatus && vol.volumeStatus.muted === true, "... and Do Not Disturb held while it is on (" + JSON.stringify(vol.volumeStatus) + ")");
        await page.evaluate(() => window.__phoenixRuntime.applyHostStatus({ keysAndSwitch: { killSwitch: true, held: "" } }));
        await shot("4-settings-done");

        // An erase asks twice; Cancel at the second leaves everything.
        await page.click("[data-testid='erase-eraseUserData']");
        await page.waitForSelector("[data-testid='reset-dialog']");
        await page.fill("[data-testid='reset-passcode']", "2468");
        await page.click("[data-testid='reset-confirm']");
        await page.waitForSelector("text=Are you really sure? You cannot undo this.");
        await shot("5-erase-sure");
        await page.click("[data-testid='reset-cancel']");
        await page.waitForTimeout(400);
        check((await prefs(["region"])).region.countryCode === "fr", "Erase Apps & Data cancelled at \"Are you really sure?\": nothing erased");

        // Another app holds no phoenix.reset.management: the bus refuses it.
        const other = await context.newPage();
        await other.goto(OTHER);
        await other.waitForTimeout(500);
        const refused = await luna(other, R + "fullErase", {});
        check(refused.returnValue === false && !refused.token, "another app is refused by the bus, not even given a token (" + JSON.stringify(refused) + ")");
        const levels = await luna(other, R + "levels", {});
        check(levels.returnValue === false, "... and cannot list the levels either (phoenix.reset.query)");
        await other.close();

        // Both erases remove the fingerprints, as an erase removes Touch
        // ID's: the service's fingers and the reader's prints. Each
        // confirmed on the bus as Settings does (the page's two questions
        // are above); in a browser the restart is the next page load.
        for (const level of ["eraseUserData", "fullErase"]) {
            await open();
            await plantFinger();
            check((await fingers()).length === 1, level + ": a fingerprint enrolled before it");
            const ask = await luna(page, R + level, {});
            const done = await luna(page, R + level, { token: ask.token });
            check(done.returnValue === true && done.restarting === true, level + ": done, restarting (" + JSON.stringify(done) + ")");
            await open();
            const left = await fingers(), prints = await readerPrints();
            check(left.length === 0 && prints.length === 0,
                  level + ": no enrolled finger left, in the service or the reader (" + JSON.stringify({ left, prints }) + ")");
        }

        check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
    } finally {
        if (browser) await browser.close();
        server.kill();
    }
    console.log(failures ? `\n${failures} check(s) failed` : `\nAll checks passed. Screenshots in ${outDir}`);
    process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
