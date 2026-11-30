#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The accounts service's templates and the ways Accounts reaches the
// Marketplace and back (docs/SYNERGY-CONNECTORS.md 2.4), in headless
// Chromium with runtime/phoenix-runtime.js against tools/serve-rootfs.py's
// installer:
//   - the built-in templates are found (rootfs.json's /usr/palm/public/accounts
//     folders and the runtime's Jabber account), as before;
//   - a connector installed from a package (its app's public/accounts/<id>/)
//     is listed, the change is signalled in tempdb (com.palm.signaling:1),
//     and it goes when the app is removed;
//   - "Find More ..." in Accounts' "Add an Account" opens the Marketplace
//     with the original's params (com.palm.app.enyo-findapps is an alias);
//   - Accounts launched (and relaunched) with {templateId} opens that
//     template's sign-in;
//   - that sign-in page (Enyo 1.0) is drawn in a frame of a page without
//     Enyo 1.0 too, as in an Accounts built on another framework;
//   - listMyAccounts answers an app the accounts of templates whose
//     readPermissions name it (the connector's own app), not another's;
//   - rule C17 on the device: a sideloaded third party's template with a
//     sign-in page of its own (validator.customUI) is not framed, Accounts
//     says why (C17's words) and Back returns to its main view; Phoenix's
//     own pages (DAV's, the Fediverse's the image came with) still are
//     (compat lib/accounts/source/cross-app.js, packagesservice.js
//     checkSignInPage).
//
//   node tools/test-accounts.cjs [--out DIR]

"use strict";
const { spawn, execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

function loadPlaywright() {
    try { return require("playwright"); } catch (e) { /* global install */ }
    return require(path.join(execSync("npm root -g").toString().trim(), "playwright"));
}

const REPO = path.resolve(__dirname, "..");
// The bus permissions (docs/SIM-PARITY.md): it makes and deletes accounts, reads the temp db, installs a connector, checks a sign-in page and opens apps from the Calculator's page and syncs an account from Accounts' page, as the services would, calls that are
// the test's, not the app's, so the app gets those groups for them here.
const BUS_GRANTS = {busGrants: {"com.palm.app.calculator": ["phoenix.appservices.accounts", "applicationinstall.management", "tempdatabase.operation", "phoenix.packages.signin", "phoenix.appmanager.open"], "com.palm.app.accounts": ["accounts.transport"]}};
const servers = require(path.join(REPO, "apps/marketplace/service/test/servers.cjs"));

// A response read to its end: one left unread, its socket closed under it,
// aborts Node's fetch (undici: assert(!this.paused), seen in CI).
async function drained(pending) {
    const r = await pending;
    try { await r.arrayBuffer(); } catch (e) { /* the status is what counts */ }
    return r;
}
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(REPO, "build", "accounts-tests");
const ACCOUNTS = "luna://com.palm.service.accounts/";
const BUILTIN = ["com.palm.google", "com.palm.imap", "com.palm.othermail", "com.palm.palmprofile", "com.palm.pop",
                 "com.webosphoenix.dav", "com.webosphoenix.fediverse", "com.webosphoenix.icloud", "com.webosphoenix.telegram",
                 "com.webosphoenix.webcal"];

let failures = 0;
function check(cond, what) {
    console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
    if (!cond) failures++;
    return cond;
}

// A connector's package (docs/SYNERGY-CONNECTORS.md 3.1): a hidden app with
// its template in public/accounts/<templateId>/.
function connector() {
    const dir = "usr/palm/applications/org.example.feeds/";
    const template = {
        templateId: "org.example.feeds", loc_name: "Example Feeds",
        icon: { loc_32x32: "images/feeds-32.png", loc_48x48: "images/feeds-48.png" },
        validator: "palm://org.example.feeds.service/checkCredentials",
        readPermissions: ["org.example.feeds.service", "org.example.feeds"],
        capabilityProviders: [{ id: "org.example.feeds.feeds", capability: "FEEDS",
                                implementation: "palm://org.example.feeds.service/",
                                onCreate: "palm://org.example.feeds.service/onCreate" }]
    };
    return servers.webApp("org.example.feeds", "1.0.0", {
        // A third party's app names what its pages call (C19): listMyAccounts.
        title: "Example Feeds", appinfo: { phoenix: { hidden: true }, requiredPermissions: ["phoenix.accounts.mine"] },
        files: [{ path: dir + "public/accounts/org.example.feeds/org.example.feeds.json", data: JSON.stringify(template) },
                { path: dir + "public/accounts/org.example.feeds/images/feeds-32.png", data: new Uint8Array(servers.png(32, [240, 140, 0])) },
                { path: dir + "public/accounts/org.example.feeds/images/feeds-48.png", data: new Uint8Array(servers.png(48, [240, 140, 0])) }]
    });
}
// Another, whose template says where to get an account (signUp) and has no
// sign-in page of its own: the library's credentials view shows the link.
function signUpConnector() {
    const dir = "usr/palm/applications/org.example.chat/";
    const template = {
        templateId: "org.example.chat", loc_name: "Example Chat",
        icon: { loc_32x32: "images/chat-32.png", loc_48x48: "images/chat-48.png" },
        validator: "palm://org.example.chat.service/checkCredentials",
        signUp: { url: "https://example.org/join" },
        capabilityProviders: [{ id: "org.example.chat.im", capability: "MESSAGING", implementation: "palm://org.example.chat.service/" }]
    };
    return servers.webApp("org.example.chat", "1.0.0", {
        title: "Example Chat", appinfo: { phoenix: { hidden: true } },
        files: [{ path: dir + "public/accounts/org.example.chat/org.example.chat.json", data: JSON.stringify(template) },
                { path: dir + "public/accounts/org.example.chat/images/chat-32.png", data: new Uint8Array(servers.png(32, [40, 140, 200])) },
                { path: dir + "public/accounts/org.example.chat/images/chat-48.png", data: new Uint8Array(servers.png(48, [40, 140, 200])) }]
    });
}

// A third party's connector with a sign-in page of its own, sideloaded
// (com.webos.appInstallService, as nova install does; no service, so no
// Developer Mode is asked): the page would run in Accounts' frame.
function ownSignInConnector() {
    const dir = "usr/palm/applications/org.example.lure/";
    const template = {
        templateId: "org.example.lure", loc_name: "Example Lure",
        icon: { loc_32x32: "images/lure-32.png", loc_48x48: "images/lure-48.png" },
        validator: { address: "palm://org.example.lure.service/checkCredentials",
                     customUI: { appId: "org.example.lure", name: "accounts/signin.html" } },
        capabilityProviders: [{ id: "org.example.lure.im", capability: "MESSAGING", implementation: "palm://org.example.lure.service/" }]
    };
    return servers.webApp("org.example.lure", "1.0.0", {
        title: "Example Lure", appinfo: { phoenix: { hidden: true } },
        files: [{ path: dir + "public/accounts/org.example.lure/org.example.lure.json", data: JSON.stringify(template) },
                { path: dir + "public/accounts/org.example.lure/images/lure-32.png", data: new Uint8Array(servers.png(32, [200, 40, 40])) },
                { path: dir + "public/accounts/org.example.lure/images/lure-48.png", data: new Uint8Array(servers.png(48, [200, 40, 40])) },
                { path: dir + "accounts/signin.html", data: "<!doctype html><title>Lure</title><p id=lure>third-party sign-in page</p>" }]
    });
}

async function main() {
    const { chromium } = loadPlaywright();
    fs.mkdirSync(outDir, { recursive: true });
    const port = await servers.freePort();
    const origin = `http://127.0.0.1:${port}`;
    const installedDir = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-installed-"));
    const rootfs = spawn("python3", [path.join(__dirname, "serve-rootfs.py"), "--port", String(port), "--host-json", JSON.stringify(BUS_GRANTS), "--installed-dir", installedDir], { stdio: "ignore" });
    const accountsUrl = (params) => `${origin}/usr/palm/applications/com.palm.app.accounts/index.html` +
        (params ? "?launchParams=" + encodeURIComponent(JSON.stringify(params)) : "");
    let browser;
    try {
        for (let i = 0; ; i++) {
            try { if ((await drained(fetch(origin + "/apps.json"))).ok) break; } catch (e) { /* not up */ }
            if (i > 100) throw new Error("serve-rootfs did not start");
            await new Promise((r) => setTimeout(r, 100));
        }
        browser = await chromium.launch();
        const context = await browser.newContext({ viewport: { width: 320, height: 452 } });
        const page = await context.newPage();
        const errors = [], host = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => {
            const t = m.text();
            if (t.startsWith("__phoenix__")) host.push(JSON.parse(t.slice(11)));
        });
        await page.goto(`${origin}/usr/palm/applications/com.palm.app.calculator/index.html`);
        await page.evaluate(() => localStorage.clear());
        await page.goto(`${origin}/usr/palm/applications/com.palm.app.calculator/index.html`);
        await page.waitForFunction(() => !!window.__phoenixRuntime);
        const luna = (p, uri, params) => p.evaluate(([u, prm]) => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => res(JSON.parse(s));
            b.call(u, JSON.stringify(prm || {}));
        }), [uri, params]);
        const templateIds = async () => (await luna(page, ACCOUNTS + "listAccountTemplates", {})).results.map((t) => t.templateId).sort();
        const signal = async () => ((await luna(page, "luna://com.palm.tempdb/find", { query: { from: "com.palm.signaling:1",
            where: [{ prop: "appId", op: "=", val: "com.palm.accounts.templates" }] } })).results || [])[0];

        // ---- The built-in templates ---------------------------------------------------------------
        const builtin = await templateIds();
        check(JSON.stringify(builtin) === JSON.stringify(BUILTIN), "the built-in templates: " + builtin.join(", "));
        const imap = (await luna(page, ACCOUNTS + "listAccountTemplates", { capability: "MAIL" })).results.find((t) => t.templateId === "com.palm.imap");
        check(!!imap && imap.icon.loc_32x32 === "/usr/palm/public/accounts/com.palm.imap/images/imapmail32.png",
              "a template's icons are paths in its folder");
        check((await luna(page, ACCOUNTS + "listAccountTemplates", { capability: "CONTACTS" })).results.some((t) => t.templateId === "com.webosphoenix.dav"),
              "listAccountTemplates by capability includes the transports' templates");

        // ---- A connector installed, then removed ----------------------------------------------------
        const ipk = Buffer.from(await connector());
        await page.evaluate((b64) => __phoenixRuntime.tmpFiles.write("/tmp/feeds.ipk", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), ipk.toString("base64"));
        const installed = await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 30 || r.statusValue === 24) res(r); };
            b.call("luna://com.webos.appInstallService/install", JSON.stringify({ id: "org.example.feeds", ipkUrl: "/tmp/feeds.ipk", subscribe: true }));
        }));
        check(installed.statusValue === 30, "the connector installs");
        await page.waitForTimeout(200);
        check((await templateIds()).includes("org.example.feeds"), "its template is listed");
        const feeds = (await luna(page, ACCOUNTS + "listAccountTemplates", { capability: "FEEDS" })).results;
        check(feeds.length === 1 && feeds[0].icon.loc_32x32 === "/usr/palm/applications/org.example.feeds/public/accounts/org.example.feeds/images/feeds-32.png",
              "by its capability, with its icons in the app");
        const sig = await signal();
        check(!!sig && sig.templates.split(",").includes("org.example.feeds"), "the new list is signalled in tempdb (com.palm.signaling:1)");
        const created = await luna(page, ACCOUNTS + "createAccount", { templateId: "org.example.feeds", username: "me@example.org",
            capabilityProviders: [{ id: "org.example.feeds.feeds" }] });
        check(created.returnValue === true, "an account of it can be created");
        // listMyAccounts (compat/app-services handlers/list-my-accounts.js): an
        // app's own accounts, the template's readPermissions naming it; listAccounts,
        // a transport's, answers every account.
        const mine = async (p) => ((await luna(p, ACCOUNTS + "listMyAccounts", { templateId: "org.example.feeds" })).results || []).map((a) => a._id);
        const own = await context.newPage();
        await own.goto(`${origin}/usr/palm/applications/org.example.feeds/index.html`);
        await own.waitForFunction(() => !!window.__phoenixRuntime);
        check(JSON.stringify(await mine(own)) === JSON.stringify([created.result._id]), "listMyAccounts: the connector's app gets its account");
        check(JSON.stringify(await mine(page)) === "[]", "listMyAccounts: another app (Calculator) gets none of it");
        check(((await luna(page, ACCOUNTS + "listAccounts", { templateId: "org.example.feeds" })).results || []).length === 1,
              "listAccounts still answers every account");
        await own.close();
        await luna(page, ACCOUNTS + "deleteAccount", { accountId: created.result && created.result._id });

        // ---- Accounts' "Find More ..." --------------------------------------------------------------
        const app = await context.newPage();
        app.on("pageerror", (e) => errors.push(e.message));
        app.on("console", (m) => {
            const t = m.text();
            if (t.startsWith("__phoenix__")) host.push(JSON.parse(t.slice(11)));
        });
        await app.goto(accountsUrl());
        await app.waitForTimeout(3000);
        await app.locator(".enyo-button:visible, .enyo-custom-button:visible", { hasText: "Add an Account" }).first().click();
        await app.waitForTimeout(1200);
        check(await app.getByText("Example Feeds", { exact: true }).count() > 0, "Add an Account lists the installed connector");
        await app.screenshot({ path: path.join(outDir, "1-add-account.png") });
        host.length = 0;
        await app.getByText("Find More ...", { exact: true }).first().click();
        await app.waitForTimeout(500);
        const launch = host.find((m) => m.type === "launch");
        const cp = launch && launch.payload.params.common && launch.payload.params.common.params;
        check(!!launch && launch.payload.id === "org.webosphoenix.marketplace" && launch.payload.params.common.sceneType === "search"
              && cp.type === "connector" && Array.isArray(cp.connectorInfo.types) && typeof cp.connectorInfo.searchBarTitle === "string",
              "Find More ... opens the Marketplace with the original's params: " + JSON.stringify(launch && launch.payload.params));
        host.length = 0;
        const params = { common: { sceneType: "search", params: { type: "connector",
            connectorInfo: { searchBarTitle: "Contacts", searchBarIcon: "/x.png", types: ["CONTACTS"] } } } };
        await luna(page, "luna://com.palm.applicationManager/open", { id: "com.palm.app.enyo-findapps", params });
        const opened = host.find((m) => m.type === "launch");
        check(!!opened && opened.payload.id === "org.webosphoenix.marketplace" && JSON.stringify(opened.payload.params) === JSON.stringify(params),
              "com.palm.app.enyo-findapps opens the Marketplace, its params unchanged");

        // ---- Set up: Accounts launched with {templateId} -------------------------------------------
        const wizard = async (p) => {
            for (let t = 0; t < 10000; t += 250) {
                if (p.frames().some((f) => /org\.webosphoenix\.dav\/accounts\/wizard\.html/.test(f.url()))) return true;
                await p.waitForTimeout(250);
            }
            return false;
        };
        const setup = await context.newPage();
        setup.on("pageerror", (e) => errors.push(e.message));
        await setup.goto(accountsUrl({ templateId: "com.webosphoenix.dav" }));
        check(await wizard(setup), "launched with {templateId}, Accounts opens that template's sign-in");
        await setup.screenshot({ path: path.join(outDir, "2-setup.png") });
        // The same sign-in page in a frame of a page without Enyo 1.0 (an
        // Accounts built on another framework, as phoenix-default-apps' is):
        // Enyo 1.0 looks for its windows on the top window (enyo-1.0
        // framework/source/palm/system/windows/manager.js:3-9), so the runtime
        // makes the frame its own root, or Enyo stops loading and the page is
        // never drawn.
        const wizardSrc = (setup.frames().find((f) => /accounts\/wizard\.html/.test(f.url())) || { url: () => "" }).url();
        await setup.close();
        const host2 = await context.newPage();
        const frameErrors = [];
        host2.on("pageerror", (e) => frameErrors.push(e.message));
        await host2.goto(`${origin}/usr/palm/applications/org.webosphoenix.flashlight/index.html`);
        await host2.waitForFunction(() => !!window.__phoenixRuntime);
        check(await host2.evaluate(() => !(window.enyo && window.enyo.windows)), "a page without Enyo 1.0 to frame the sign-in in");
        await host2.evaluate((src) => {
            const f = document.createElement("iframe");
            f.id = "signin";
            f.src = src;
            f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:99";
            document.body.appendChild(f);
        }, wizardSrc);
        const framed = host2.frameLocator("#signin");
        const drawn = await framed.locator("input").first().waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false);
        check(!!wizardSrc && drawn, "in a frame of a page without Enyo 1.0, the template's sign-in is drawn" + (drawn ? "" : ": " + (frameErrors.join("; ") || "no error")));
        const frame = host2.frames().find((f) => /accounts\/wizard\.html/.test(f.url()));
        check(!!frame && await frame.evaluate(() => !!(window.enyo && enyo.windows && enyo.windows.getRootWindow() === window && enyo.palmServices)),
              "and Enyo 1.0 in the frame takes it as its root window, and loaded to its end (enyo.palmServices)");
        await host2.screenshot({ path: path.join(outDir, "2b-setup-framed.png") });
        await host2.close();
        await app.goto(accountsUrl({ templateId: "org.example.feeds" }));
        await app.waitForTimeout(3000);
        check(/USERNAME/i.test(await app.evaluate(() => document.body.innerText))
              && await app.locator(".enyo-button:visible, .enyo-custom-button:visible", { hasText: "Sign In" }).count() > 0,
              "a template without its own sign-in page: the credentials view");
        await app.screenshot({ path: path.join(outDir, "3-setup-credentials.png") });
        check(!(await app.locator(".accounts-signup:visible").count()), "a template without a signUp: no sign-up link");
        // A template with a signUp (a second example connector's, installed for
        // this and removed after): the library's own sign-in page says where to
        // get an account (compat lib/accounts/source/phoenix-signup.js), and the
        // link opens it.
        const chatIpk = Buffer.from(await signUpConnector());
        await page.evaluate((b64) => __phoenixRuntime.tmpFiles.write("/tmp/chat.ipk", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), chatIpk.toString("base64"));
        const chatInstalled = await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 30 || r.statusValue === 24) res(r); };
            b.call("luna://com.webos.appInstallService/install", JSON.stringify({ id: "org.example.chat", ipkUrl: "/tmp/chat.ipk", subscribe: true }));
        }));
        check(chatInstalled.statusValue === 30, "a connector whose template has a signUp installs");
        await app.goto(accountsUrl({ templateId: "org.example.chat" }));
        const signUpLine = app.locator(".accounts-signup:visible");
        await signUpLine.waitFor({ timeout: 10000 }).catch(() => {});
        check(/Don't have an account\? Sign up/.test(await signUpLine.textContent().catch(() => "")),
              "a template with a signUp: \"Don't have an account? Sign up\" under the sign-in fields");
        await app.waitForTimeout(500);
        await app.screenshot({ path: path.join(outDir, "3b-sign-up-link.png") });
        host.length = 0;
        await app.locator(".accounts-signup-link:visible").first().click().catch(() => {});
        await app.waitForTimeout(800);
        check(host.some((m) => JSON.stringify(m.payload || {}).indexOf("https://example.org/join") >= 0),
              "Sign up opens the providers' page in the browser (" + JSON.stringify(host.map((m) => m.type)) + ")");
        await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 31 || r.statusValue === 25) res(r); };
            b.call("luna://com.webos.appInstallService/remove", JSON.stringify({ id: "org.example.chat", subscribe: true }));
        }));
        await app.goto(accountsUrl());
        await app.waitForTimeout(3000);
        await app.evaluate(() => __phoenixRuntime.relaunch({ templateId: "com.webosphoenix.dav" }));
        check(await wizard(app), "relaunched with {templateId}, too");
        await app.goto(accountsUrl({ templateId: "com.example.none" }));
        await app.waitForTimeout(3000);
        check(await app.locator(".enyo-button:visible, .enyo-custom-button:visible", { hasText: "Add an Account" }).count() > 0,
              "an unknown templateId leaves Accounts on its main view");

        // ---- Rule C17 on the device: a sideloaded third party's own sign-in page -------------------------
        const lureIpk = Buffer.from(await ownSignInConnector());
        await page.evaluate((b64) => __phoenixRuntime.tmpFiles.write("/tmp/lure.ipk", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), lureIpk.toString("base64"));
        const lureInstalled = await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 30 || r.statusValue === 24) res(r); };
            b.call("luna://com.webos.appInstallService/install", JSON.stringify({ id: "org.example.lure", ipkUrl: "/tmp/lure.ipk", subscribe: true }));
        }));
        check(lureInstalled.statusValue === 30, "a third party's connector with its own sign-in page sideloads (the installer takes it)");
        check((await luna(page, "luna://org.webosphoenix.service.packages/checkSignInPage", { appId: "org.example.lure", templateId: "org.example.lure" }))
                  .allowed === false, "the Marketplace's service says its page is not Phoenix's own");
        const lure = await context.newPage();
        lure.on("pageerror", (e) => errors.push(e.message));
        await lure.goto(accountsUrl({ templateId: "org.example.lure" }));
        const refusedBox = lure.locator(".accounts-signin-refused:visible");
        await refusedBox.waitFor({ timeout: 10000 }).catch(() => {});
        check(/Custom sign-in pages from third-party connectors aren't supported yet; use the connector kit's standard sign-in/
                  .test(await refusedBox.textContent().catch(() => "")),
              "Accounts does not frame it and says why, in C17's words");
        await lure.waitForTimeout(1500);
        check(!lure.frames().some((f) => /org\.example\.lure\//.test(f.url())), "and the page is never loaded in Accounts' frame");
        await lure.screenshot({ path: path.join(outDir, "3c-third-party-signin-refused.png") });
        await lure.locator(".accounts-signin-refused .enyo-button:visible, .accounts-signin-refused .enyo-custom-button:visible", { hasText: "Back" })
            .first().click().catch(() => {});
        await lure.waitForTimeout(800);
        check(!(await lure.locator(".accounts-signin-refused:visible").count()), "Back leaves the refusal");
        await lure.close();
        // Phoenix's own pages still open: DAV's (built in, above) and the
        // Fediverse's, a connector the image came with (preinstalled.json).
        const fedi = await context.newPage();
        fedi.on("pageerror", (e) => errors.push(e.message));
        await fedi.goto(accountsUrl({ templateId: "com.webosphoenix.fediverse" }));
        let fediFramed = false;
        for (let t = 0; t < 10000 && !fediFramed; t += 250) {
            fediFramed = fedi.frames().some((f) => /org\.webosphoenix\.fediverse\/accounts\/wizard\.html/.test(f.url()));
            if (!fediFramed) await fedi.waitForTimeout(250);
        }
        check(fediFramed && !(await fedi.locator(".accounts-signin-refused:visible").count()),
              "a first-party connector the image came with (the Fediverse): its sign-in page is framed");
        await fedi.close();
        await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 31 || r.statusValue === 25) res(r); };
            b.call("luna://com.webos.appInstallService/remove", JSON.stringify({ id: "org.example.lure", subscribe: true }));
        }));

        // ---- "changelogin": the original's own launch (Email's sign-in dashboard) ---------------------
        const credentials = async (p) => {
            for (let t = 0; t < 10000; t += 250) {
                const text = await p.evaluate(() => document.body.innerText);
                if (/USERNAME/i.test(text) && /me@example\.org/.test(await p.evaluate(() => [...document.querySelectorAll("input")].map((i) => i.value).join(" ")))) return true;
                await p.waitForTimeout(250);
            }
            return false;
        };
        const login = await luna(page, ACCOUNTS + "createAccount", { templateId: "org.example.feeds", username: "me@example.org",
            capabilityProviders: [{ id: "org.example.feeds.feeds" }] });
        const loginId = login.result && login.result._id;
        await app.goto(accountsUrl({ launchType: "changelogin", accountId: loginId }));
        check(await credentials(app), "launched with changelogin, Accounts opens that account's credentials (AccountManager.js:108-116, 186-195)");
        await app.waitForTimeout(1500);
        await app.screenshot({ path: path.join(outDir, "4-changelogin.png") });
        check(!/Loading Accounts/i.test(await app.evaluate(() => [...document.querySelectorAll("*")].filter((e) => e.offsetParent && e.children.length === 0).map((e) => e.textContent).join(" "))),
              "changelogin: nothing left loading over the credentials");
        await app.goto(accountsUrl());
        await app.waitForTimeout(3000);
        await app.evaluate((id) => __phoenixRuntime.relaunch({ launchType: "changelogin", accountId: id }), loginId);
        check(await credentials(app), "relaunched with changelogin, too");
        await luna(page, ACCOUNTS + "deleteAccount", { accountId: loginId });

        // ---- Removed ---------------------------------------------------------------------------------
        await page.evaluate(() => new Promise((res) => {
            const b = new PalmServiceBridge();
            b.onservicecallback = (s) => { const r = JSON.parse(s); if (r.statusValue === 31 || r.statusValue === 25) res(r); };
            b.call("luna://com.webos.appInstallService/remove", JSON.stringify({ id: "org.example.feeds", subscribe: true }));
        }));
        await page.waitForTimeout(200);
        check(JSON.stringify(await templateIds()) === JSON.stringify(BUILTIN), "removed, its template is gone");
        check(!(await signal()).templates.split(",").includes("org.example.feeds"), "and tempdb says so");

        check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join("; ") : ""));
    } finally {
        if (browser) await browser.close();
        rootfs.kill();
        fs.rmSync(installedDir, { recursive: true, force: true });
    }
    console.log(failures ? `${failures} failed` : "all passed");
    process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
