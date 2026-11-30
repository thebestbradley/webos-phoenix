#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Marketplace end to end: the app (apps/marketplace, built into dist/) in
// headless Chromium, with runtime/phoenix-runtime.js running the device's
// packages service and the simulated installer (com.webos.appInstallService),
// against the real catalog service (server/marketplace with PHP's built-in
// server and SQLite), a web app site, and an App Museum stand-in
// (apps/marketplace/service/test/servers.cjs). Covers trusting a catalog by
// its key, browsing, a web app and a developer's package installed (and
// served, and listed), an update, removing, the Classics with a Mojo app
// refused, search, the update notification's launch, an app's update log
// (What's New, the Version History, an update's notes in Installed Apps), device classes and
// kinds (an app the admin offers on the other class is not listed and says why; the user hides
// the classic apps), and in the simulator
// (its host.json) the offline card's Start Local Catalog, its own catalog trusted without the
// fingerprint step, and connector packages: Connections installs a third-party one in Developer
// Mode only, adds its account, and removes and installs again the pre-installed Fediverse.
//
//   node tools/test-marketplace.cjs [--tablet] [--out DIR]
//
// Needs PHP 8 with sodium and pdo_sqlite, and the apps built.

"use strict";
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

function loadPlaywright() {
    try { return require("playwright"); } catch (e) { /* global install */ }
    return require(path.join(execSync("npm root -g").toString().trim(), "playwright"));
}

const REPO = path.resolve(__dirname, "..");
// The bus permissions (docs/SIM-PARITY.md): from the Marketplace's page it turns Developer Mode on, as Settings would,
// launches the Developer Mode Enabler, as Just Type's Konami code does (the launcher's com.palm.applicationManager
// launch), asks OSE's installer to remove an app, as the shell does when it is deleted in the launcher, and puts an
// account in db8, as Accounts would (an account type already added): calls that are the test's,
// not the app's, so the app gets those groups for them here. The page standing in for phoenix-sim's has them too
// (its host.json).
const BUS_GRANTS = {busGrants: {"org.webosphoenix.marketplace": ["phoenix.devmode.management", "phoenix.appmanager.launch", "applicationinstall.management", "database.operation"]}};
const servers = require(path.join(REPO, "apps/marketplace/service/test/servers.cjs"));

// A response read to its end: one left unread, its socket closed under it,
// aborts Node's fetch (undici: assert(!this.paused), seen in CI).
async function drained(pending) {
    const r = await pending;
    try { await r.arrayBuffer(); } catch (e) { /* the status is what counts */ }
    return r;
}
const args = process.argv.slice(2);
const tablet = args.includes("--tablet");
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(REPO, "build", "marketplace-tests", tablet ? "tablet" : "phone");
const viewport = tablet ? { width: 1024, height: 740 } : { width: 320, height: 452 };
const P = "luna://org.webosphoenix.service.packages/";

let failures = 0;
function check(cond, what) {
    console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
    if (!cond) failures++;
    return cond;
}

async function main() {
    if (!fs.existsSync(path.join(REPO, "apps/marketplace/dist/index.html"))) {
        console.error("apps/marketplace/dist is missing: run `npm ci && npm run build` in apps/ first");
        process.exit(2);
    }
    if (!servers.phpAvailable()) {
        console.error("PHP 8 with sodium and pdo_sqlite is needed");
        process.exit(2);
    }
    const { chromium } = loadPlaywright();
    fs.mkdirSync(outDir, { recursive: true });
    const site = await servers.startSite();
    const catalog = await servers.startCatalog({
        curated: [{ id: "org.webosphoenix.pwa.tides", title: "Tides", developer: "Tide Co", summary: "Tide tables for sailors", categories: ["Travel"],
                    featured: true, manifest: site.manifestUrl, origin: site.url, icon: site.url + "/app/icon-192.png" }]
    });
    const museum = await servers.startMuseum();
    const feed = await servers.startFeed();
    const port = await servers.freePort();
    const origin = `http://127.0.0.1:${port}`;
    const installedDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "phoenix-installed-"));
    // The catalog the device ships with ("phoenix"): its address is servers.json's feeds
    // (docs/PLATFORM-CLIENT.md), here a free port of this test's, not the development
    // file's 127.0.0.1:8088, where another catalog on this computer (bin/serve.sh) would
    // answer and the offline card below would not show. Nothing runs there until the
    // update of a built-in app, which only that catalog may offer (packagesservice.js BUILT_IN).
    const phoenixPort = await servers.freePort();
    let phoenixCatalog = null;
    const device = fs.mkdtempSync(path.join(require("os").tmpdir(), "phoenix-device-"));
    const serversJson = JSON.parse(fs.readFileSync(path.join(REPO, "services/account/etc/palm/phoenix/servers.json"), "utf8"));
    serversJson.feeds = `http://127.0.0.1:${phoenixPort}/`;
    fs.mkdirSync(path.join(device, "etc/palm/phoenix"), { recursive: true });
    fs.writeFileSync(path.join(device, "etc/palm/phoenix/servers.json"), JSON.stringify(serversJson));
    const rootfs = spawn("python3", [path.join(__dirname, "serve-rootfs.py"), "--port", String(port), "--host-json", JSON.stringify(BUS_GRANTS), "--installed-dir", installedDir,
                                     "--extra-rootfs", device], { stdio: "ignore" });
    const appUrl = (id, params) => `${origin}/usr/palm/applications/${id}/index.html` + (params ? "?launchParams=" + encodeURIComponent(JSON.stringify(params)) : "");
    let browser;
    try {
        for (let i = 0; ; i++) {
            try { if ((await drained(fetch(origin + "/apps.json"))).ok) break; } catch (e) { /* not up */ }
            if (i > 100) throw new Error("serve-rootfs did not start");
            await new Promise((r) => setTimeout(r, 100));
        }
        browser = await chromium.launch();
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const errors = [], host = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => {
            const t = m.text();
            if (t.startsWith("__phoenix__")) host.push(JSON.parse(t.slice(11)));
            else if (m.type() === "error" && !/Failed to load resource/.test(t)) errors.push(t);
        });
        const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(outDir, name + ".png") }); };
        const luna = (uri, params) => page.evaluate(([u, p]) => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => res(JSON.parse(s));
            b.call(u, JSON.stringify(p || {}));
        }), [uri, params]);
        const apps = async () => (await (await fetch(origin + "/usr/share/phoenix/apps.json")).json());

        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.evaluate(() => localStorage.clear());
        await page.goto(appUrl("org.webosphoenix.marketplace"));

        // ---- Nothing at the default address yet ------------------------------------------------
        await page.waitForSelector("[data-testid=catalog-offline]", { timeout: 15000 });
        check(/bin\/serve\.sh/.test(await page.textContent("[data-testid=catalog-offline]")), "the default catalog is not running: it says how to start it");
        check(await page.locator("[data-testid=catalog-start]").count() === 0, "... and, not in the simulator, offers no Start Local Catalog");
        await shot("1-offline");

        // ---- Add the catalog: its key is checked first ----------------------------------------------
        await page.click("[data-testid=nav-settings]");
        await page.fill("[data-testid=source-url]", catalog.catalogUrl);
        await page.click("[data-testid=source-add]");
        await page.waitForSelector("[data-testid=source-dialog] [data-testid=trust-fingerprint]");
        check((await page.textContent("[data-testid=trust-fingerprint]")).trim() === catalog.fingerprint, "adding a catalog shows its key's fingerprint");
        await shot("2-trust");
        await page.click("[data-testid=trust-confirm]");
        await page.waitForSelector("[data-testid=source-dialog]", { state: "detached" });
        await page.click("[data-testid=source-toggle-phoenix]");   // the default one, which is not there
        await page.click("[data-testid=back]");
        await page.waitForSelector("[data-testid='app-org.webosphoenix.pwa.tides']", { timeout: 15000 });
        check(await page.locator("[data-testid^='app-org.webosphoenix.pwa.']").count() >= 20, "Featured: the curated web apps");
        // Their icons come from the catalog (its copy of the site's), and are drawn.
        const tidesIcon = page.locator("[data-testid='app-org.webosphoenix.pwa.tides'] img");
        await tidesIcon.waitFor({ timeout: 10000 });
        await page.waitForFunction((sel) => { const i = document.querySelector(sel); return i && i.complete; },
                                   "[data-testid='app-org.webosphoenix.pwa.tides'] img", { timeout: 10000 });
        const drawn = await tidesIcon.evaluate((i) => ({ src: i.src, w: i.naturalWidth }));
        check(drawn.src.startsWith(catalog.catalogUrl + "icons/copy/org.webosphoenix.pwa.tides-") && drawn.w > 0,
              `a curated web app's icon is the catalog's copy, and shows (${drawn.src}, ${drawn.w} px)`);
        await shot("3-featured");
        // The five tabs each on one line, and inside their bar (a phone's
        // 320 px wrapped "Web Apps" onto two).
        const tabs = await page.$$eval("[role=tablist] [role=tab]", (bs) => bs.map((b) => {
            const r = document.createRange();
            r.selectNodeContents(b);
            const lines = new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size;
            const bar = b.parentElement.getBoundingClientRect(), box = b.getBoundingClientRect();
            return { label: b.textContent, lines, inside: box.right <= bar.right + 0.5 && b.scrollWidth <= b.clientWidth };
        }));
        check(tabs.length === 5 && tabs.every((t) => t.lines === 1 && t.inside), `the tabs are one line each (${JSON.stringify(tabs)})`);

        // ---- A web app ----------------------------------------------------------------------------------
        await page.click("[data-testid=tab-web]");
        await page.click("[data-testid='cat-Travel']");
        await page.waitForSelector("[data-testid='app-org.webosphoenix.pwa.tides']");
        await page.click("[data-testid='app-org.webosphoenix.pwa.tides']");
        await page.waitForSelector("[data-testid=install-app]");
        check((await page.textContent("[data-testid=install-app]")).includes("Add to Launcher"), "a web app is added to the launcher");
        await shot("4-webapp");
        host.length = 0;
        await page.click("[data-testid=install-app]");
        await page.waitForSelector("[data-testid=open-app]", { timeout: 20000 });
        const tides = (await apps()).find((a) => a.id === "org.webosphoenix.pwa.tides");
        const info = JSON.parse(fs.readFileSync(path.join(installedDir, "usr/palm/applications/org.webosphoenix.pwa.tides/appinfo.json"), "utf8"));
        check(!!tides && tides.removable && info.main === site.url + "/app/?source=pwa" && info.title === "Tides"
              && fs.existsSync(path.join(installedDir, "usr/palm/applications/org.webosphoenix.pwa.tides/icon.png")),
              "installed: an app in the launcher that opens the site, with the site's icon");
        await shot("5-installed");
        // The launcher's pending icon followed it: the Marketplace's progress
        // (downloading, checking, installing), then installed; a tap on it
        // meanwhile opens the app's page here.
        const pending = host.filter((m) => m.type === "installStatus" && m.payload.appId === "org.webosphoenix.pwa.tides").map((m) => m.payload);
        const steps = pending.filter((s) => s.state === "installing").map((s) => s.progress);
        check(steps.length >= 3 && steps.every((p, i) => i === 0 || p >= steps[i - 1]) && pending[0].title === "Tides"
              && pending[0].open && pending[0].open.id === "org.webosphoenix.marketplace" && pending[0].retry
              && pending[pending.length - 1].state === "installed",
              "the launcher hears the install as it goes (its progress only rising), then installed");
        host.length = 0;
        await page.click("[data-testid=open-app]");
        await page.waitForTimeout(300);
        check(host.some((m) => m.type === "launch" && m.payload.id === "org.webosphoenix.pwa.tides"), "Open launches it");

        // ---- A developer's package, then an update -------------------------------------------------------
        // Each with its update log (changelog.json beside appinfo.json; docs/APP-STORE.md "Update logs").
        const v100 = { version: "1.0.0", date: "2026-10-12", summary: "Notes for your day.", new: ["Write a note.", "Pin a note to the top."] };
        const v110 = { version: "1.1.0", date: "2026-11-02", summary: "Reminders on notes.", new: ["Set a reminder on a note."],
                       improved: ["Long notes scroll smoothly."], fixed: ["A pinned note stays pinned after a restart."], known: ["Reminders do not repeat yet."] };
        const withLog = (...versions) => ({ title: "Example Notes", files: [{ path: "usr/palm/applications/com.example.notes/changelog.json",
                                                                               data: JSON.stringify({ format: 1, versions }) }] });
        const dev = await catalog.api("POST", "/api/accounts", { name: "Dana", email: "dana@example.com", role: "developer" });
        const up = await catalog.api("POST", "/api/apps/packages", await servers.webApp("com.example.notes", "1.0.0", withLog(v100)), dev.token);
        await catalog.api("POST", `/api/admin/releases/${up.release.id}/approve`, {}, catalog.admin);
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-apps]");
        await page.waitForSelector("[data-testid='app-com.example.notes']", { timeout: 15000 });
        await page.click("[data-testid='app-com.example.notes']");
        await page.waitForSelector('[data-testid="version-history-1.0.0"]', { timeout: 15000 });
        check(/Notes for your day\./.test(await page.textContent("[data-testid=whats-new]")) && /Pin a note/.test(await page.textContent("[data-testid=whats-new]")),
              "an app's page: What's New, from its update log");
        await shot("5b-whats-new");
        await page.click("[data-testid=install-app]");
        await page.waitForSelector("[data-testid=open-app]", { timeout: 20000 });
        const served = await fetch(origin + "/usr/palm/applications/com.example.notes/index.html");
        check(served.status === 200 && (await served.text()).includes("com.example.notes 1.0.0"), "a package installed: its app is served");
        const v2 = await catalog.api("POST", "/api/apps/packages", await servers.webApp("com.example.notes", "1.1.0", withLog(v110, v100)), dev.token);
        await catalog.api("POST", `/api/admin/releases/${v2.release.id}/approve`, {}, catalog.admin);
        await luna(P + "refresh", {});
        await page.goto(appUrl("org.webosphoenix.marketplace", { section: "updates" }));
        await page.waitForSelector("[data-testid=update-all]", { timeout: 15000 });
        check(/1\.0\.0 → 1\.1\.0/.test(await page.textContent("[data-testid='installed-com.example.notes']")), "the update notification opens the installed apps, with the update");
        const upNotes = await page.textContent("[data-testid='update-notes-com.example.notes']");
        check(/Version 1\.1\.0/.test(upNotes) && /Reminders on notes\./.test(upNotes) && /Set a reminder on a note/.test(upNotes),
              "... and what the update brings (its What's New)");
        await shot("6-updates");
        await page.click("[data-testid=update-all]");
        await page.waitForFunction(() => /Updated 1 app/.test(document.body.innerText), null, { timeout: 20000 });
        check((await (await fetch(origin + "/usr/palm/applications/com.example.notes/index.html")).text()).includes("1.1.0"), "Update All installs it");

        // ---- Remove -------------------------------------------------------------------------------------------
        await page.click("[data-testid='installed-com.example.notes']");
        await page.waitForSelector('[data-testid="version-history-1.0.0"]', { timeout: 15000 });
        await page.click('[data-testid="version-history-1.0.0"]');
        check(/Pin a note to the top/.test(await page.textContent('[data-testid="version-history-1.0.0-notes"]'))
              && await page.locator('[data-testid="version-history-1.1.0"]').count() === 1,
              "its page: the Version History, each version opening its notes");
        await page.click("[data-testid=remove-app]");
        await page.click("[data-testid=remove-confirm]");
        await page.waitForSelector("[data-testid=install-app]", { timeout: 15000 });
        check(!(await apps()).some((a) => a.id === "com.example.notes"), "Remove takes it off the device");

        // ---- An update of a built-in app (docs/APP-STORE.md 3.14) -------------------------------------------------
        // Newer than the built-in Flashlight: offered as an update, installed in its
        // place and removable; removed, the built-in one is back. Only from the
        // Phoenix catalog the device ships with: the one the user added offers it
        // as built in (BUILT_IN, packagesservice.js install), as Android and iOS
        // take an update only from the installed app's publisher.
        const builtinBefore = (await apps()).find((a) => a.id === "org.webosphoenix.flashlight");
        const fromAdded = await catalog.api("POST", "/api/apps/packages", await servers.webApp("org.webosphoenix.flashlight", "9.0.0", { title: "Flashlight" }), catalog.admin);
        await catalog.api("POST", `/api/admin/releases/${fromAdded.release.id}/approve`, {}, catalog.admin);
        await luna(P + "refresh", {});
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-apps]");
        await page.waitForSelector("[data-testid='app-org.webosphoenix.flashlight']", { timeout: 15000 });
        check(/Built In/.test(await page.textContent("[data-testid='app-org.webosphoenix.flashlight']")),
              "a built-in app's newer version from a catalog the user added is not an update: it stays built in");
        phoenixCatalog = await servers.startCatalog({ port: phoenixPort });
        const own = await phoenixCatalog.api("POST", "/api/apps/packages", await servers.webApp("org.webosphoenix.flashlight", "9.0.0", { title: "Flashlight" }), phoenixCatalog.admin);
        await phoenixCatalog.api("POST", `/api/admin/releases/${own.release.id}/approve`, {}, phoenixCatalog.admin);
        // The device's own catalog with its key (as an image ships it), switched on again.
        await luna(P + "trustSource", { url: phoenixCatalog.catalogUrl, key: phoenixCatalog.key });
        // The added catalog switched off meanwhile: one Flashlight 9.0.0 listed, the Phoenix catalog's.
        const added = (await luna(P + "getSources", {})).sources.find((x) => x.kind === "phoenix" && !x.builtin);
        await luna(P + "setSource", { id: added.id, enabled: false });
        await luna(P + "refresh", {});
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-apps]");
        await page.waitForSelector("[data-testid='app-org.webosphoenix.flashlight']", { timeout: 15000 });
        check(/Update/.test(await page.textContent("[data-testid='app-org.webosphoenix.flashlight']")), "a built-in app's newer version is listed as an update");
        await page.click("[data-testid='app-org.webosphoenix.flashlight']");
        await page.waitForSelector("[data-testid=builtin-note]", { timeout: 15000 });
        check((await page.textContent("[data-testid=install-app]")).includes("Update to 9.0.0")
              && (await page.textContent("[data-testid=builtin-note]")).includes("came with Flashlight " + builtinBefore.version),
              "... its page offers the update, saying which version the device came with");
        await shot("5b-builtin-update");
        await page.click("[data-testid=install-app]");
        await page.waitForSelector("[data-testid=open-app]", { timeout: 20000 });
        const updated = (await apps()).find((a) => a.id === "org.webosphoenix.flashlight");
        check(updated.removable && updated.version === "9.0.0" && updated.builtinVersion === builtinBefore.version
              && (await (await fetch(origin + "/usr/palm/applications/org.webosphoenix.flashlight/index.html")).text()).includes("9.0.0"),
              "installed in the built-in app's place: removable, served from the update");
        check((await page.textContent("[data-testid=remove-app]")).includes("Remove Update"), "... and the Marketplace offers to remove the update");
        await page.click("[data-testid=remove-app]");
        check((await page.textContent("[data-testid=remove-dialog]")).includes("goes back to " + builtinBefore.version), "... saying the built-in version comes back");
        await page.click("[data-testid=remove-confirm]");
        await page.waitForSelector("[data-testid=install-app]", { timeout: 15000 });
        const back = (await apps()).find((a) => a.id === "org.webosphoenix.flashlight");
        check(back && !back.removable && back.version === builtinBefore.version, "removing the update brings the built-in app back");
        // As before: the added catalog on, the device's own off again.
        await luna(P + "setSource", { id: added.id, enabled: true });
        await luna(P + "setSource", { id: "phoenix", enabled: false });

        // ---- An app's page opened by a launch before the catalogs are read again ----------------------------------
        // (a link to an app published since the device last read its catalog): the first look finds
        // nothing; once the Marketplace has read the catalogs the page shows the app, not that error.
        const late = await catalog.api("POST", "/api/apps/packages", await servers.webApp("com.example.late", "1.0.0", { title: "Late Arrival" }), catalog.admin);
        await catalog.api("POST", `/api/admin/releases/${late.release.id}/approve`, {}, catalog.admin);
        const lateSource = (await luna(P + "getSources", {})).sources.find((s) => s.kind === "phoenix" && !s.builtin);
        await page.goto(appUrl("org.webosphoenix.marketplace", { sourceId: lateSource.id, id: "com.example.late" }));
        await page.waitForSelector("[data-testid=app-title]", { timeout: 15000 });
        await page.waitForSelector("[data-testid=install-app]", { timeout: 15000 });
        check((await page.textContent("[data-testid=app-title]")) === "Late Arrival" && await page.locator("[data-testid=install-error]").count() === 0,
              "a page opened by a launch shows an app published since the last read once the catalogs are read, without the first look's error");
        await shot("5c-late-app");

        // ---- Search -------------------------------------------------------------------------------------------------
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.fill("[data-testid=search]", "tide tables");
        await page.press("[data-testid=search]", "Enter");
        await page.waitForSelector("[data-testid='app-org.webosphoenix.pwa.tides']");
        check(/Installed/.test(await page.textContent("[data-testid='app-org.webosphoenix.pwa.tides']")), "search finds it, installed");

        // ---- Connections: the account types of the catalog's index (its "accounts") -------------------
        const index = JSON.parse(fs.readFileSync(catalog.indexFile, "utf8"));
        check(Array.isArray(index.accounts) && index.accounts.some((a) => a.templateId === "com.webosphoenix.dav"),
              "the catalog's signed index lists account types (accounts)");
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-connections]");
        await page.waitForSelector("[data-testid=connections]", { timeout: 15000 });
        const groups = await page.$$eval("[data-testid^=group-]", (l) => l.map((g) => g.getAttribute("data-testid")));
        check(groups[0] === "group-featured" && groups.includes("group-contacts") && groups.includes("group-mail"),
              `Connections: Featured, then by capability (${groups.join(", ")})`);
        const davIcon = page.locator("[data-testid=group-contacts] [data-testid='account-com.webosphoenix.dav'] img");
        await page.waitForFunction((sel) => { const i = document.querySelector(sel); return i && i.complete && i.naturalWidth > 0; },
                                   "[data-testid=group-contacts] [data-testid='account-com.webosphoenix.dav'] img", { timeout: 10000 }).catch(() => {});
        const davSrc = await davIcon.evaluate((i) => ({ src: i.src, w: i.naturalWidth })).catch(() => ({ src: "", w: 0 }));
        check(davSrc.src.startsWith(catalog.catalogUrl + "icons/accounts/") && davSrc.w > 0, `an account type's icon, resolved against the index, shows (${davSrc.src})`);
        await shot("5b-connections");
        await page.click("[data-testid=group-contacts] [data-testid='account-com.webosphoenix.dav']");
        await page.waitForSelector("[data-testid=account-page]");
        const davPage = await page.textContent("[data-testid=account-page]");
        check(/Contacts/.test(await page.textContent("[data-testid=capability-chips]")) && /two-way/.test(await page.textContent("[data-testid=capability-chips]"))
              && /Your data goes to the server you enter/.test(await page.textContent("[data-testid=privacy]"))
              && /Phoenix's servers: none/.test(davPage) && /Checks for new data every few minutes/.test(davPage) && /App password/.test(davPage),
              "an account type's page: capabilities, where the data goes, the sign-in, polling");
        await shot("5c-connection-page");
        host.length = 0;
        await page.click("[data-testid=set-up]");
        await page.waitForTimeout(300);
        const setUp = host.find((m) => m.type === "launch" && m.payload.id === "com.palm.app.accounts");
        check(!!setUp && setUp.payload.params && setUp.payload.params.templateId === "com.webosphoenix.dav",
              "Set up launches Accounts at the template (" + JSON.stringify(setUp && setUp.payload.params) + ")");
        // Added as an account: Open in Accounts instead.
        await luna("luna://com.palm.db/put", { objects: [{ _kind: "com.palm.account:1", templateId: "com.palm.othermail", username: "dana@example.com",
                                                             beingDeleted: false, capabilityProviders: [{ id: "com.palm.othermail.mail", capability: "MAIL" }] }] });
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-connections]");
        await page.waitForSelector("[data-testid='account-com.palm.othermail']", { timeout: 15000 });
        check(/Added/.test(await page.textContent("[data-testid='account-com.palm.othermail']")), "an account type already added says so");
        await page.click("[data-testid='account-com.palm.othermail']");
        await page.waitForSelector("[data-testid=open-accounts]");
        check(await page.locator("[data-testid=set-up]").count() === 0, "... and its page opens Accounts instead of Set up");

        // The Accounts app's "Find More..." (add-account.js:85-92), aliased here.
        const findMore = { common: { sceneType: "search", params: { type: "connector", connectorInfo: {
            searchBarTitle: "Email Accounts", searchBarIcon: "/usr/palm/frameworks/enyo/1.0/framework/lib/accounts/images/acounts-48x48.png", types: ["MAIL"] } } } };
        await page.goto(appUrl("org.webosphoenix.marketplace", findMore));
        await page.waitForSelector("[data-testid=connections-filtered] [data-testid='account-com.palm.othermail']", { timeout: 15000 });
        check((await page.textContent("[data-testid=filter-title]")) === "Email Accounts"
              && await page.locator("[data-testid=connections-filtered] [data-testid='account-com.webosphoenix.dav']").count() === 0,
              "Find More opens Connections with the capabilities it asked for, under its title");
        await shot("5d-find-more");
        await page.click("[data-testid=show-all-connections]");
        await page.waitForSelector("[data-testid=connections] [data-testid='account-com.webosphoenix.dav']");
        check(await page.locator("[data-testid=tab-connections].on").count() === 1, "... and All Connections shows every one");
        // A relaunch with other capabilities (Accounts still open): those.
        await page.evaluate((p) => document.dispatchEvent(new CustomEvent("webOSRelaunch", { detail: p })),
                            { common: { sceneType: "search", params: { type: "connector", connectorInfo: { searchBarTitle: "Contacts", types: ["CONTACTS"] } } } });
        await page.waitForSelector("[data-testid=connections-filtered] [data-testid='account-com.webosphoenix.dav']");
        check((await page.textContent("[data-testid=filter-title]")) === "Contacts"
              && await page.locator("[data-testid=connections-filtered] [data-testid='account-com.palm.othermail']").count() === 0,
              "relaunched from Find More: the new capabilities");

        // Search finds account types by protocol, in their own group.
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.fill("[data-testid=search]", "caldav");
        await page.press("[data-testid=search]", "Enter");
        await page.waitForSelector("[data-testid=search-connections] [data-testid='account-com.webosphoenix.dav']", { timeout: 15000 });
        await shot("5e-search-connections");
        await page.click("[data-testid=search-connections] [data-testid='account-com.webosphoenix.dav']");
        await page.waitForSelector("[data-testid=account-page]");
        check(/CardDAV/.test(await page.textContent("[data-testid=account-title]")), "search finds an account type by protocol, and opens its page");

        // ---- Classics (an App Museum stand-in) --------------------------------------------------------------
        await page.evaluate((u) => {
            const st = JSON.parse(localStorage.getItem("phoenix:marketplace:state"));
            st.sources.find((s) => s.id === "appmuseum").url = u;
            localStorage.setItem("phoenix:marketplace:state", JSON.stringify(st));
        }, museum.url + "/");
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-classics]");
        await page.waitForSelector("[data-testid=classics-on]");
        await shot("7-classics-off");
        await page.click("[data-testid=classics-on]");
        await page.waitForSelector("[data-testid='app-appmuseum.9001']", { timeout: 15000 });
        await shot("8-classics");
        await page.click("[data-testid='app-appmuseum.9001']");

        // ---- Screenshots: full screen, swiped through; a missing one left out -----------------------
        await page.waitForSelector("[data-testid=screenshot-1]");
        await page.waitForTimeout(500);
        check(await page.locator("[data-testid=screenshots] img").count() === 2, "screenshots: the one the archive lacks is left out");
        await page.click("[data-testid=screenshot-0]");
        await page.waitForSelector("[data-testid=screenshot-viewer]");
        const viewer = await page.locator("[data-testid=screenshot-viewer]").boundingBox();
        check(viewer.width === viewport.width && viewer.height === viewport.height, "a tapped screenshot opens full screen");
        const trackAt = () => page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=viewer-track]")).transform);
        const startT = await trackAt();
        await page.mouse.move(viewport.width * 0.8, viewport.height / 2);
        await page.mouse.down();
        for (let i = 1; i <= 8; ++i) await page.mouse.move(viewport.width * (0.8 - i * 0.07), viewport.height / 2);
        await page.mouse.up();
        await page.waitForTimeout(400);
        check(await trackAt() !== startT && await page.locator("[data-testid=viewer-next]").count() === 0,
              "swiping shows the next screenshot");
        await shot("8b-screenshot-viewer");
        await page.click("[data-testid=viewer-prev]");
        await page.waitForTimeout(400);
        check(await trackAt() === startT, "the arrow goes back to the first");
        await page.keyboard.press("Escape");
        await page.waitForSelector("[data-testid=screenshot-viewer]", { state: "detached" });
        check(await page.locator("[data-testid=install-app]").count() === 1, "the back gesture closes it, on the app's page");

        await page.click("[data-testid=install-app]");
        await page.waitForSelector("[data-testid=open-app]", { timeout: 20000 });
        check((await apps()).some((a) => a.id === "com.example.classicnotes"), "a Classic from the App Museum installs");
        // Installed, it shows its own icon (the App Museum's details name none): the one the launcher shows.
        await page.goto(appUrl("org.webosphoenix.marketplace", { section: "updates" }));
        const classicRow = "[data-testid='installed-com.example.classicnotes']";
        await page.waitForSelector(classicRow, { timeout: 15000 });
        const drawnIcon = await page.waitForFunction((sel) => {
            const i = document.querySelector(sel + " img");
            return i && i.complete && i.naturalWidth > 0 ? i.getAttribute("src") : null;
        }, classicRow, { timeout: 10000 }).then((h) => h.jsonValue(), () => null);
        const launcherIcon = ((await apps()).find((a) => a.id === "com.example.classicnotes") || {}).icon;
        check(!!drawnIcon && drawnIcon === launcherIcon, `an installed Classic's row shows its own icon, as the launcher does (${drawnIcon})`);
        await shot("8c-installed-classic");
        await page.goto(appUrl("org.webosphoenix.marketplace"));
        await page.click("[data-testid=tab-classics]");
        await page.waitForSelector("[data-testid='app-appmuseum.9002']", { timeout: 15000 });
        await page.click("[data-testid='app-appmuseum.9002']");
        await page.click("[data-testid=install-app]");
        await page.waitForSelector("[data-testid=install-error]", { timeout: 20000 });
        check(/Mojo/.test(await page.textContent("[data-testid=install-error]")), "a Mojo app is refused, saying why");
        await shot("9-mojo");

        // ---- Install scripts and services need Developer Mode -------------------------------------------------
        await page.evaluate((u) => {
            const st = JSON.parse(localStorage.getItem("phoenix:marketplace:state"));
            Object.assign(st.sources.find((s) => s.id === "precentral"), { url: u, enabled: true });
            localStorage.setItem("phoenix:marketplace:state", JSON.stringify(st));
        }, feed.feedUrl);
        await luna(P + "refresh", { id: "precentral" });
        const hooked = { sourceId: "precentral", id: "org.example.hooked" };
        await page.goto(appUrl("org.webosphoenix.marketplace", hooked));
        await page.click("[data-testid=install-app]", { timeout: 15000 });
        await page.waitForSelector("[data-testid=install-error]", { timeout: 20000 });
        check(/Developer Mode/.test(await page.textContent("[data-testid=install-error]")) && await page.locator("[data-testid=open-devmode]").count() === 0
              && /Konami code/.test(await page.textContent("[data-testid=devmode-hint]")),
              "a package with install scripts needs Developer Mode, and says how to find it while it is hidden");
        check(!(await apps()).some((a) => a.id === "org.example.hooked"), "... and is not installed");
        // Revealed (Just Type's Konami code): a link to it.
        await luna("luna://com.palm.applicationManager/launch", { id: "com.palm.app.devmodeswitcher", params: {} });
        await page.goto(appUrl("org.webosphoenix.marketplace", hooked));
        await page.click("[data-testid=install-app]", { timeout: 15000 });
        await page.waitForSelector("[data-testid=open-devmode]", { timeout: 20000 });
        check(await page.locator("[data-testid=devmode-hint]").count() === 0, "once revealed, it links to Developer Mode");
        await shot("9b-needs-devmode");
        await luna("luna://com.webos.service.devmode/setDevMode", { status: "enabled" });
        await page.goto(appUrl("org.webosphoenix.marketplace", hooked));
        await page.click("[data-testid=install-app]", { timeout: 15000 });
        await page.waitForSelector("[data-testid=install-skipped]", { timeout: 20000 });
        const skippedText = await page.textContent("[data-testid=install-skipped]");
        check(/install scripts \(postinst\)/.test(skippedText) && /services \(org\.example\.hooked\.service\)/.test(skippedText),
              "in Developer Mode it installs; the simulator says it left out the scripts and the service (" + skippedText + ")");
        check((await apps()).some((a) => a.id === "org.example.hooked"), "... and the app is on the device");
        await shot("9c-devmode-installed");
        await luna("luna://com.webos.service.devmode/setDevMode", { status: "disabled" });

        // ---- Deleting an installed app in the launcher (the shell asks the installer) ---------------------------
        const removed = await luna("luna://com.webos.appInstallService/remove", { id: "com.example.classicnotes" });
        await page.waitForTimeout(500);
        check(removed.returnValue && !(await apps()).some((a) => a.id === "com.example.classicnotes"), "com.webos.appInstallService remove");
        const nope = await luna("luna://com.webos.appInstallService/remove", { id: "org.webosphoenix.settings" });
        check(nope.returnValue === false && nope.errorText === "No such id", "built-in apps are not removable");

        // ---- Device classes and kinds (docs/APP-STORE.md 3.17) ------------------------------------------
        // The shell says its layout (this test's viewport: a phone, or --tablet a tablet); the catalog's
        // admin offers Tides only on the other class; the user hides the classic apps here.
        {
            const cls = tablet ? "tablet" : "phone", other = tablet ? "phone" : "tablet";
            await page.evaluate((c) => window.__phoenixRuntime.applyHostStatus({ formFactor: c }, { writer: false }), cls);
            const added = (await luna(P + "getSources", {})).sources.find((x) => x.url === catalog.catalogUrl);
            await catalog.api("POST", "/api/admin/apps/org.webosphoenix.pwa.tides/availability", { deviceClasses: [other] }, catalog.admin);
            await luna(P + "refresh", {});
            await page.goto(appUrl("org.webosphoenix.marketplace"));
            await page.waitForSelector("[data-testid=device-line]", { timeout: 15000 });
            check((await page.textContent("[data-testid=device-line]")).includes(`Apps for this ${cls}`), `the lists say they are for this ${cls}`);
            await page.click("[data-testid=tab-web]");
            await page.waitForSelector("[data-testid^='app-']", { timeout: 15000 });
            check(await page.locator("[data-testid='app-org.webosphoenix.pwa.tides']").count() === 0,
                  `the admin offers Tides on ${other}s only: not listed on this ${cls}`);
            await page.goto(appUrl("org.webosphoenix.marketplace", { sourceId: added.id, id: "org.webosphoenix.pwa.tides" }));
            await page.waitForSelector("[data-testid=off-here]", { timeout: 15000 });
            // Tides was installed above: it stays, and opens.
            const offText = await page.textContent("[data-testid=off-here]");
            check(offText.startsWith(`Not offered on ${cls}s: made for ${other}s`) && offText.includes("It stays installed on this device")
                  && await page.locator("[data-testid=open-app]").count() === 1,
                  "opened anyway, its page says why; installed already, it stays and opens");
            await page.goto(appUrl("org.webosphoenix.marketplace"));
            await page.click("[data-testid=nav-installed]", { timeout: 15000 });
            check(/not offered on this /.test(await page.textContent("[data-testid='installed-org.webosphoenix.pwa.tides']", { timeout: 15000 })),
                  "Installed Apps says it is not offered on this device now");
            await luna(P + "remove", { id: (await luna(P + "listInstalled", {})).apps.find((a) => a.catalogId === "org.webosphoenix.pwa.tides").id });
            await page.goto(appUrl("org.webosphoenix.marketplace", { sourceId: added.id, id: "org.webosphoenix.pwa.tides" }));
            await page.waitForSelector("[data-testid=install-app]", { timeout: 15000 });
            check(await page.locator("[data-testid=install-app]").isDisabled(), "removed, it does not download again on this device");
            await shot("10-off-here");
            await catalog.api("POST", "/api/admin/apps/org.webosphoenix.pwa.tides/availability", { deviceClasses: null }, catalog.admin);
            await luna(P + "refresh", {});
            // The user hides the classic webOS apps on this device.
            await page.goto(appUrl("org.webosphoenix.marketplace"));
            await page.click("[data-testid=device-settings]", { timeout: 15000 });
            await page.waitForSelector("[data-testid=kind-toggle-legacy]");
            check((await page.textContent("[data-testid=device-class]")).includes(tablet ? "Tablet" : "Phone"), "Catalogs says this device's class");
            await page.click("[data-testid=kind-toggle-legacy]");
            await page.waitForSelector("[data-testid=kind-toggle-legacy][aria-checked=false]");
            await shot("10b-kinds");
            await page.click("[data-testid=back]");
            check((await page.textContent("[data-testid=device-line]")).includes("Classic webOS apps hidden"), "the line under the tabs says which kinds are hidden");
            await page.click("[data-testid=tab-classics]");
            await page.waitForSelector("[data-testid=classics-off-here]", { timeout: 15000 });
            check(/You hid classic webOS apps on this device/.test(await page.textContent("[data-testid=classics-off-here]")),
                  "Classics says they are hidden here");
            await shot("10c-classics-hidden");
            await page.click("[data-testid=classics-show]");
            await page.waitForSelector("[data-testid='app-appmuseum.9001']", { timeout: 15000 });
            check(true, "... and shows them again");
        }

        // ---- In the simulator: Start Local Catalog --------------------------------------------------------
        // phoenix-sim's host.json says it can start the catalog
        // (org.webosphoenix.simulator); this test is the shell: it hears
        // the "simulator" message, passes the states on (applyHostStatus
        // {marketplaceCatalog}), and starts a catalog where the built-in
        // source looks (a free port in place of 8088).
        {
            const simPort = await servers.freePort();
            const sim = await browser.newContext({ viewport });
            // As phoenix-sim's host.json (shell/sim/main.cpp hostInfo): the bus permissions as
            // PHOENIX_BUS_PERMISSIONS says, and this test's grants, as serve-rootfs.py's has them.
            const busMode = ["enforce", "log", "off"].includes(process.env.PHOENIX_BUS_PERMISSIONS) ? { busPermissions: process.env.PHOENIX_BUS_PERMISSIONS } : {};
            const simHost = Object.assign({ marketplaceCatalog: true }, busMode, BUS_GRANTS, process.env.PHOENIX_BUS_LOG ? { busPermissionsReport: true } : {});
            await sim.route("**/usr/share/phoenix/host.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(simHost) }));
            // The device's servers.json, its feeds at that port (where the built-in
            // Phoenix catalog looks: docs/PLATFORM-CLIENT.md).
            await sim.route("**/etc/palm/phoenix/servers.json", async (r) => {
                const res = await r.fetch();
                const json = await res.json();
                json.feeds = `http://127.0.0.1:${simPort}/`;
                await r.fulfill({ response: res, body: JSON.stringify(json) });
            });
            const sp = await sim.newPage();
            const asks = [];
            sp.on("pageerror", (e) => errors.push(e.message));
            sp.on("console", (m) => {
                const t = m.text();
                if (t.startsWith("__phoenix__")) {
                    const msg = JSON.parse(t.slice(11));
                    if (msg.type === "simulator") asks.push(msg.payload);
                }
            });
            const shellSays = (c) => sp.evaluate((st) => window.__phoenixRuntime.applyHostStatus({ marketplaceCatalog: st }, { writer: false }),
                Object.assign({ url: `http://127.0.0.1:${simPort}/`, error: "", settingUp: false }, c));
            // The Marketplace opened again (a reload waits on the page's load, which its connections can keep open).
            const reopen = () => sp.goto(appUrl("org.webosphoenix.marketplace"), { waitUntil: "domcontentloaded" });
            const simShot = async (name) => { await sp.waitForTimeout(350); await sp.screenshot({ path: path.join(outDir, name + ".png") }); };
            await sp.goto(appUrl("org.webosphoenix.marketplace"));
            await sp.waitForSelector("[data-testid=catalog-start]", { timeout: 15000 });
            check(!/bin\/serve\.sh/.test(await sp.textContent("[data-testid=catalog-offline]")) && /Start Local Catalog/.test(await sp.textContent("[data-testid=catalog-start]")),
                  "in the simulator the offline card offers Start Local Catalog");
            await simShot("10-sim-start-local");

            // It fails: the reason, and the button again.
            await sp.click("[data-testid=catalog-start]");
            await sp.waitForFunction(() => document.querySelector("[data-testid=catalog-start]").disabled);
            check(asks.length === 1 && asks[0].op === "startMarketplaceCatalog", "the button asks the simulator to start it");
            await shellSays({ state: "starting" });
            await shellSays({ state: "failed", error: "PHP 8 with sodium and pdo_sqlite is needed: sudo apt install php-cli php-sqlite3 (./phoenix installs it)" });
            await sp.waitForSelector("[data-testid=local-catalog-error]");
            check(/PHP 8/.test(await sp.textContent("[data-testid=local-catalog-error]"))
                  && !(await sp.locator("[data-testid=catalog-start]").isDisabled()), "it failed: the reason, and Start Local Catalog again");
            await simShot("11-sim-start-failed");

            // It starts (setting itself up), then the catalog is read: its key to trust.
            await sp.click("[data-testid=catalog-start]");
            await sp.waitForFunction(() => document.querySelector("[data-testid=catalog-start]").disabled);
            check(asks.length === 2, "asked again");
            await shellSays({ state: "starting", settingUp: true });
            await sp.waitForSelector("[data-testid=catalog-setting-up]");
            check(/Setting Up/.test(await sp.textContent("[data-testid=catalog-start]")), "starting the first time: it says it is setting up");
            await simShot("12-sim-setting-up");
            const local = await servers.startCatalog({ port: simPort });
            try {
                // A catalog whose key phoenix-sim did not read (another data folder): checked by its fingerprint.
                await shellSays({ state: "running" });
                await sp.waitForSelector("[data-testid=trust-card]", { timeout: 15000 });
                check((await sp.textContent("[data-testid=trust-fingerprint]")).trim() === local.fingerprint && await sp.locator("[data-testid=catalog-offline]").count() === 0,
                      "once it runs the Marketplace reads it; a catalog whose key the simulator did not read: its key to trust");
                await simShot("13-sim-running");
                // phoenix-sim's own catalog: the key it read from the catalog's data folder comes with the state
                // (SimMarketplace::key), and the Marketplace trusts it without the fingerprint step.
                await reopen();
                await sp.waitForSelector("[data-testid=tab-connections]");
                await shellSays({ state: "running", key: local.key });
                const srcs = await sp.evaluate(() => new Promise((res) => {
                    const b = new PalmServiceBridge();
                    b.onservicecallback = (x) => res(JSON.parse(x));
                    b.call("luna://org.webosphoenix.service.packages/refresh", "{}");
                }));
                const ph = srcs.sources.find((x) => x.id === "phoenix");
                await reopen();
                await sp.waitForSelector("[data-testid=tab-connections]");
                await shellSays({ state: "running", key: local.key });
                await sp.waitForTimeout(1500);
                check(ph.trusted && ph.fingerprint === local.fingerprint && !ph.error && await sp.locator("[data-testid=trust-card]").count() === 0,
                      "the simulator's own local catalog is trusted without the fingerprint step");
                await simShot("14-sim-trusted");
                await simConnectors(sp, local, simShot, shellSays, reopen);
            } finally {
                await local.stop();
                await sim.close();
            }
        }

        check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
    } finally {
        if (browser) await browser.close();
        rootfs.kill();
        await Promise.all([catalog.stop(), site.close(), museum.close(), feed.close(), phoenixCatalog && phoenixCatalog.stop()]);
        fs.rmSync(installedDir, { recursive: true, force: true });
        fs.rmSync(device, { recursive: true, force: true });
    }
    console.log(failures ? `\n${failures} check(s) failed` : `\nAll checks passed. Screenshots in ${outDir}`);
    process.exit(failures ? 1 : 0);
}

// ---- Connector packages in the simulator (docs/SYNERGY-CONNECTORS.md C4) ----------------------------
// The News Feed example published to the catalog (as `phoenix-connector publish` does: packed by the
// kit, uploaded through the developer API, approved), and the Fediverse as Phoenix's own (an admin's).
// Connections lists them; the News Feed installs only in Developer Mode, then Accounts finds its
// template and the account is added. The Fediverse comes pre-installed (serve-rootfs.py puts it in
// the installed apps): removing it takes its account after a confirmation that says so, and it
// installs again from the catalog without Developer Mode.
async function simConnectors(sp, local, simShot, shellSays, reopen) {
    const { pack } = require(path.join(REPO, "apps/shared/connector-kit/lib/tools/package.js"));
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "phoenix-connectors-"));
    const luna = (uri, params) => sp.evaluate(([u, p]) => new Promise((res) => {
        const b = new PalmServiceBridge();
        b.onservicecallback = (x) => res(JSON.parse(x));
        b.call(u, JSON.stringify(p || {}));
    }), [uri, params]);
    try {
        const feeds = pack(path.join(REPO, "apps/shared/connector-kit/examples/feeds"), out, { vendor: false });
        const fedi = pack(path.join(REPO, "apps/fediverse"), out, { vendor: false, namespaces: ["org.webosphoenix", "com.webosphoenix"] });
        const dev = await local.api("POST", "/api/accounts", { name: "Fay", email: "fay@example.com", role: "developer" });
        const up = await local.api("POST", "/api/apps/packages", new Uint8Array(fs.readFileSync(feeds.file)), dev.token);
        check(up.status === 200 && up.app.kind === "connector", "the News Feed connector is taken by the catalog (" + (up.error || up.app.kind) + ")");
        await local.api("POST", `/api/admin/releases/${up.release.id}/approve`, {}, local.admin);
        const own = await local.api("POST", "/api/apps/packages", new Uint8Array(fs.readFileSync(fedi.file)), local.admin);
        check(own.status === 200 && own.app.kind === "connector", "the Fediverse, Phoenix's own, is taken (" + (own.error || own.app.kind) + ")");
        await local.api("POST", `/api/admin/releases/${own.release.id}/approve`, {}, local.admin);
        await luna("luna://org.webosphoenix.service.packages/refresh", {});

        // Connections: the third-party connector, and the Fediverse installed.
        await reopen();
        await shellSays({ state: "running", key: local.key });
        await sp.click("[data-testid=tab-connections]");
        await sp.waitForSelector("[data-testid='account-org.example.feeds']", { timeout: 15000 });
        const fediRow = sp.locator("[data-testid='group-social'] [data-testid='account-com.webosphoenix.fediverse']");
        await sp.waitForFunction(() => /Installed/.test(document.querySelector("[data-testid='group-social'] [data-testid='account-com.webosphoenix.fediverse']").textContent));
        check(/Installed/.test(await fediRow.textContent()) && !/Installed/.test(await sp.textContent("[data-testid='account-org.example.feeds']")),
              "Connections: the Fediverse Installed (pre-installed), the News Feed not");
        await sp.locator("[data-testid='group-social']").scrollIntoViewIfNeeded();
        await simShot("15-connections-connectors");

        // The News Feed: Developer Mode first.
        await sp.click("[data-testid='group-social'] [data-testid='account-org.example.feeds']");
        await sp.waitForSelector("[data-testid=connector-install]");
        check(/third-party connector/.test(await sp.textContent("[data-testid=connector-third-party]")), "its page says it is a third-party connector");
        await simShot("16-feeds-page");
        await sp.click("[data-testid=connector-install]");
        await sp.waitForSelector("[data-testid=devmode-needed]");
        check(/Konami code/.test(await sp.textContent("[data-testid=devmode-hint]")), "while Developer Mode is hidden, how to find it");
        // Revealed (Just Type's Konami code): the way to it.
        await luna("luna://com.palm.applicationManager/launch", { id: "com.palm.app.devmodeswitcher", params: {} });
        await sp.waitForSelector("[data-testid=open-devmode]", { timeout: 10000 });
        check(/install only in Developer Mode/.test(await sp.textContent("[data-testid=devmode-needed]")) && await sp.locator("[data-testid=open-devmode]").count() === 1,
              "without Developer Mode, Install explains and links to Settings > Developer Mode");
        check(!(await luna("luna://org.webosphoenix.service.packages/listInstalled", {})).apps.some((a) => a.id === "org.example.feeds"), "... and nothing is installed");
        await simShot("17-feeds-needs-devmode");
        await luna("luna://com.webos.service.devmode/setDevMode", { status: "enabled" });
        await sp.click("[data-testid=connector-install]");
        await sp.waitForSelector("[data-testid=set-up]", { timeout: 30000 });
        const tpl = await luna("luna://com.palm.service.accounts/listAccountTemplates", {});
        check(tpl.results.some((t) => t.templateId === "org.example.feeds"), "installed in Developer Mode: the Accounts app's add flow finds its template");
        await simShot("18-feeds-installed");
        const acct = await luna("luna://com.palm.service.accounts/createAccount", { templateId: "org.example.feeds", username: "News",
            config: { url: "https://news.example.org/feed.xml" }, capabilityProviders: [{ id: "org.example.feeds.entries" }] });
        check(acct.returnValue === true, "the News Feed account is added");
        await luna("luna://com.webos.service.devmode/setDevMode", { status: "disabled" });

        // The Fediverse: an account, then Remove takes it after saying so.
        await sp.click("[data-testid=back]");
        await sp.click("[data-testid='group-social'] [data-testid='account-com.webosphoenix.fediverse']");
        await sp.waitForSelector("[data-testid=connector-remove]");
        check(/comes with Phoenix/.test(await sp.textContent("[data-testid=connector-installed]")), "the Fediverse: installed, it comes with Phoenix, removable");
        const fa = await luna("luna://com.palm.service.accounts/createAccount", { templateId: "com.webosphoenix.fediverse", username: "@jordan@social.example",
            alias: "@jordan@social.example", capabilityProviders: [{ id: "com.webosphoenix.fediverse.contacts" }] });
        check(fa.returnValue === true, "a Fediverse account");
        await reopen();
        await shellSays({ state: "running", key: local.key });
        await sp.click("[data-testid=tab-connections]");
        await sp.click("[data-testid='group-social'] [data-testid='account-com.webosphoenix.fediverse']");
        await sp.waitForSelector("[data-testid=open-accounts]");
        await sp.click("[data-testid=connector-remove]");
        await sp.waitForSelector("[data-testid=connector-remove-dialog]");
        check(/Its account on this device \(@jordan@social\.example\) is removed with it/.test(await sp.textContent("[data-testid=connector-remove-dialog]")),
              "Remove asks first, saying its account goes with it");
        await simShot("19-fediverse-remove");
        await sp.click("[data-testid=connector-remove-confirm]");
        await sp.waitForSelector("[data-testid=connector-install]", { timeout: 20000 });
        const left = (await luna("luna://com.palm.service.accounts/listAccounts", {})).results.map((a) => a.templateId);
        const tpl2 = (await luna("luna://com.palm.service.accounts/listAccountTemplates", {})).results.map((t) => t.templateId);
        check(!left.includes("com.webosphoenix.fediverse") && left.includes("org.example.feeds") && !tpl2.includes("com.webosphoenix.fediverse"),
              "removed: its account and its template are gone, the other accounts stay");
        await simShot("20-fediverse-removed");

        // Installed again from the catalog, without Developer Mode (Phoenix's own, from the catalog the device ships with).
        await sp.click("[data-testid=connector-install]");
        await sp.waitForSelector("[data-testid=set-up]", { timeout: 30000 });
        const tpl3 = (await luna("luna://com.palm.service.accounts/listAccountTemplates", {})).results.map((t) => t.templateId);
        check(tpl3.includes("com.webosphoenix.fediverse") && await sp.locator("[data-testid=devmode-needed]").count() === 0,
              "the Fediverse installs again without Developer Mode, and Accounts has its template again");
        const again = await luna("luna://com.palm.service.accounts/createAccount", { templateId: "com.webosphoenix.fediverse", username: "@jordan@social.example",
            capabilityProviders: [{ id: "com.webosphoenix.fediverse.contacts" }] });
        check(again.returnValue === true, "... and the account can be added again");
        await simShot("21-fediverse-reinstalled");
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
