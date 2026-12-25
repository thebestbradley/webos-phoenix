#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// An alarm going off in the original Clock (com.palm.app.clock), in headless
// Chromium with the simulator's runtime:
//
//   1. an alarm is due; its activity (the one the Clock schedules,
//      utility/activitymanager.js) fires while the Clock is running;
//   2. the Clock is relaunched in place (Mojo.relaunch, as LunaSysMgr did)
//      and rings: it opens its alarm popup alert (enyo.windows.openPopup),
//      tagged for the shell with its type, height and window name;
//   3. Dismiss closes the alert;
//   4. an alarm that came due while no page ran rings when the Clock is
//      next opened, after the Clock's own launch has opened its card (the
//      runtime holds a relaunch until the page has taken its launch).
//
// And the system sounds the alarm and the ringtone picker draw on: Open
// webOS's /usr/palm/sounds are served, the ringtone list starts with them;
// the Clock's default alarm, Flurry.mp3, and Email's emailreceived.mp3 are
// Phoenix's own (tools/make-feedback-sounds.py; the originals were never
// released or cannot be shipped, docs/LEGAL.md), and they play.
//
//   node tools/test-alarm.cjs [--out DIR]

"use strict";
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// A response read to its end: one left unread, its socket closed under it,
// aborts Node's fetch (undici: assert(!this.paused), seen in CI).
async function drained(pending) {
    const r = await pending;
    try { await r.arrayBuffer(); } catch (e) { /* the status is what counts */ }
    return r;
}

function loadPlaywright() {
    try { return require("playwright"); } catch (e) { /* global install */ }
    return require(path.join(execSync("npm root -g").toString().trim(), "playwright"));
}

const REPO = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(REPO, "build", "alarm-tests");
const port = 8700 + Math.floor(Math.random() * 90);
const origin = `http://127.0.0.1:${port}`;
const clock = `${origin}/usr/palm/applications/com.palm.app.clock/index.html`;
const KEY = "clockAlarmTest";

let failures = 0;
function check(cond, what) {
    console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
    if (!cond) failures++;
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
    const { chromium } = loadPlaywright();
    fs.mkdirSync(outDir, { recursive: true });
    const server = spawn("python3", [path.join(__dirname, "serve-rootfs.py"), "--port", String(port)], { stdio: "ignore" });
    try {
        await waitForServer(`${origin}/apps.json`, 10000);
        const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
        const context = await browser.newContext({ viewport: { width: 320, height: 452 } });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));

        await page.goto(clock);
        await page.waitForFunction(() => window.enyo && enyo.application && enyo.application.utilities, null, { timeout: 15000 });

        // An alarm a minute from now, and the activity the Clock schedules
        // for it (ActivityManager.setAlarmTimeout), with the Clock's default
        // sound (alarmdbmanager.js:100): Phoenix's Flurry.mp3 on the drive.
        const FLURRY = "/media/internal/ringtones/Flurry.mp3";
        const EMAIL = "/usr/palm/applications/com.palm.app.email/sounds/emailreceived.mp3";
        for (const [p, want] of [["/usr/palm/sounds/ringtone.mp3", 200], ["/usr/palm/sounds/alert.wav", 200],
                                 ["/usr/share/phoenix/sounds/feedback/key.wav", 200],
                                 ["/usr/share/phoenix/sounds/feedback/birdappclose.wav", 200],
                                 [FLURRY, 200], [EMAIL, 200]]) {
            const r = await drained(fetch(origin + p));
            check(r.status === want, `${p}: ${r.status}`);
        }
        // Email's is Phoenix's own, not the original (whose ID3 tags name
        // another copyright holder): no tags at all.
        const mail = Buffer.from(await (await fetch(origin + EMAIL)).arrayBuffer());
        check(mail.slice(0, 3).toString() !== "ID3" && !mail.includes(Buffer.from("Steinbach")), "emailreceived.mp3 is Phoenix's (no ID3 tags)");
        const tones = await page.evaluate(() => new Promise((resolve) => __phoenixRuntime.dispatch(
            "luna://com.webos.service.systemservice/ringtone/listRingtones", {}, resolve, { cancelled: () => false })));
        check(tones.ringtones.slice(0, 2).map((t) => t.fullPath).join() === "/usr/palm/sounds/ringtone.mp3,/usr/palm/sounds/phone.wav",
              "the ringtones start with Open webOS's ringtone.mp3 and phone.wav");
        check(tones.ringtones.some((t) => t.fullPath === FLURRY && t.name === "Flurry"), "the user's ringtones have Flurry");
        // Both decode and play in the page (Chromium's MP3 decoder).
        const played = await page.evaluate((files) => Promise.all(files.map((f) => new Promise((resolve) => {
            const a = new Audio(f);
            a.muted = true;
            a.addEventListener("playing", () => { a.pause(); resolve(a.duration); }, { once: true });
            a.addEventListener("error", () => resolve(-1), { once: true });
            a.play().catch(() => resolve(-2));
        }))), [FLURRY, EMAIL]);
        check(played[0] > 6 && played[0] < 7, `Flurry.mp3 plays (${played[0]} s)`);
        check(played[1] > 1 && played[1] < 1.5, `emailreceived.mp3 plays (${played[1]} s)`);
        const due = await page.evaluate(([key, flurry]) => new Promise((resolve) => {
            const at = new Date(Date.now() + 120000); // a whole minute ahead, rounded down: never due already at a minute boundary
            at.setSeconds(0, 0);
            const call = (url, params) => new Promise((r) => __phoenixRuntime.dispatch(url, params, r, { cancelled: () => false }));
            const when = enyo.application.utilities.getActivityDateString(at);
            call("palm://com.palm.db/put", { objects: [{ _kind: "com.palm.clock.alarm:1", key, title: "Wake up",
                occurs: "daily", hour: at.getHours(), minute: at.getMinutes(), niceTime: "", niceDay: "--", enabled: true,
                alarmSoundFile: flurry, alarmSoundTitle: "Flurry", snoozed: false, hideSnoozeTime: false }] })
                .then(() => call("palm://com.palm.activitymanager/create", { start: true, replace: true, activity: {
                    name: key, description: "com.palm.app.clock alarm: Wake up", type: { foreground: true, persist: true },
                    callback: { method: "palm://com.palm.applicationManager/launch",
                                params: { id: "com.palm.app.clock", params: { action: "ring", key, setTime: when } } },
                    schedule: { start: when, local: true } } }))
                .then(() => resolve(at.getTime()));
        }), [KEY, FLURRY]);

        // Time passes: the activity fires on the Clock's own page.
        const popupPromise = context.waitForEvent("page", { timeout: 15000 });
        const fired = await page.evaluate((at) => __phoenixRuntime.activities.fireDue(at + 1000), due);
        check(fired === 1, "the alarm's activity fires");
        const popup = await popupPromise;
        await popup.waitForLoadState();
        const url = popup.url();
        check(/dashAlarm\.html/.test(url), "the Clock rings: its alarm window opens");
        check(/phoenixWindow=popupalert/.test(url) && /phoenixHeight=110/.test(url), "as a 110 px popup alert");
        check(url.includes("phoenixName=" + encodeURIComponent("com.palm.app.clock.alarm." + KEY)),
              "named for the alarm, so the shell ranks it (notificationPolicy.conf \"ring\")");
        await popup.setViewportSize({ width: 320, height: 110 });
        await popup.waitForFunction(() => /Wake up/.test(document.body.innerText), null, { timeout: 10000 });
        const text = (await popup.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
        check(/Wake up/.test(text) && /Snooze/.test(text) && /Dismiss/.test(text), `it shows the alarm with Snooze and Dismiss (${text.trim()})`);
        await popup.screenshot({ path: path.join(outDir, "alarm.png") });

        const closed = popup.waitForEvent("close", { timeout: 10000 }).then(() => true, () => false);
        await popup.getByText("Dismiss", { exact: true }).click();
        check(await closed, "Dismiss closes the alert");

        // 4. The alarm comes due while the Clock is not running (no page of
        // it, nor any other, to fire it), and then the user opens the Clock:
        // its page fires the alarm as it starts, as a relaunch after its own
        // launch, which opens the Clock's card; then it rings. (The
        // relaunch once rewrote the launch params before the Clock read its
        // own: only the alarm opened.)
        const soon = await page.evaluate((key) => new Promise((resolve) => {
            const at = new Date(Date.now() + 2000);
            const when = enyo.application.utilities.getActivityDateString(at);
            __phoenixRuntime.dispatch("palm://com.palm.activitymanager/create", { start: true, replace: true, activity: {
                name: key, description: "com.palm.app.clock alarm: Wake up", type: { foreground: true, persist: true },
                callback: { method: "palm://com.palm.applicationManager/launch",
                            params: { id: "com.palm.app.clock", params: { action: "ring", key, setTime: when } } },
                schedule: { start: when, local: true } } }, () => resolve(at.getTime()), { cancelled: () => false });
        }), KEY);
        for (const p of context.pages()) await p.close();
        await new Promise((r) => setTimeout(r, Math.max(0, soon - Date.now()) + 1500));
        const opened = [];
        context.on("page", (p) => opened.push(p));
        const again = await context.newPage();
        again.on("pageerror", (e) => errors.push(e.message));
        await again.goto(clock);
        const both = async () => opened.some((p) => /main\.html/.test(p.url())) && opened.some((p) => /dashAlarm\.html/.test(p.url()));
        for (let t = 0; t < 15000 && !(await both()); t += 250) await new Promise((r) => setTimeout(r, 250));
        check(opened.some((p) => /main\.html/.test(p.url())), "opened with an alarm due, the Clock opens its card (its own launch)");
        const ring = opened.find((p) => /dashAlarm\.html/.test(p.url()));
        check(!!ring, "... and rings the alarm that came due (a relaunch after it)");
        const lp = await again.evaluate(() => JSON.parse(PalmSystem.launchParams));
        check(lp.action === "ring" && lp.$activity && lp.$activity.name === KEY && !("trigger" in lp.$activity),
              `the relaunch carried the activity, without a trigger's reply (${JSON.stringify(lp)})`);
        if (ring) {
            await ring.waitForFunction(() => /Wake up/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => null);
            const closedAgain = ring.waitForEvent("close", { timeout: 10000 }).then(() => true, () => false);
            await ring.getByText("Dismiss", { exact: true }).click();
            check(await closedAgain, "Dismiss closes it");
        }
        // Preferences (the app menu's, main.js:285): its header's icon is
        // drawn. The original named the Calendar's picture a level up
        // (prefs.js:27, copied from the Calendar, whose window is
        // app/calendar.html: PreferencesView.js:150), which from the
        // Clock's main.html is outside the app, and a 404.
        const main = opened.find((p) => /main\.html/.test(p.url()));
        if (main) {
            const missing = [];
            main.on("response", (r) => { if (r.status() >= 400) missing.push(`${r.status()} ${r.url()}`); });
            await main.evaluate(() => Object.values(enyo.$).find((c) => c && typeof c.onclick_prefs === "function").onclick_prefs());
            const icon = await main.waitForFunction(() => {
                const i = document.querySelector(".prefsIcon");
                return i && i.complete && i.getBoundingClientRect().width > 0 ? { src: i.getAttribute("src"), w: i.naturalWidth, h: i.naturalHeight } : null;
            }, null, { timeout: 10000 }).then((h) => h.jsonValue(), () => null);
            check(!!icon && icon.w === 48 && icon.h === 48, `Preferences' header icon is drawn (${JSON.stringify(icon)})`);
            check(!missing.length, "nothing it asks for is missing" + (missing.length ? ": " + missing.join(", ") : ""));
        }
        check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join("; ") : ""));
        await browser.close();
    } finally {
        server.kill();
    }
    console.log(failures ? `\n${failures} check(s) failed` : "\nall passed");
    process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
