// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Where the password may go (lib/davclient.js call(), lib/presets.js
// checkUrl()), against stub servers: never over plain HTTP from an HTTPS
// account (a redirect, a home set, a principal), never to a host outside a
// preset's, without the Authorization header to another host a server the
// user entered redirects to, and never in a log line or an error.

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as memdb from "@phoenix/synckit/src/test/memdb.js";
import { loadCommonJs } from "../../shared/connector-kit/src/test-support";

const load = (file: string) => loadCommonJs(join(__dirname, file));
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const { createDavService } = load("davservice.js") as Any;
const { createMemDb, createFakeBus, KIND_PARENTS } = memdb as Any;

const USER = "ada@icloud.com";
const PASSWORD = "abcd-efgh-ijkl-mnop";
const BASIC = Buffer.from(USER + ":" + PASSWORD).toString("base64");

const multistatus = (href: string, props: string) => "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\" " +
    "xmlns:card=\"urn:ietf:params:xml:ns:carddav\" xmlns:cal=\"urn:ietf:params:xml:ns:caldav\"><d:response><d:href>" + href +
    "</d:href><d:propstat><d:prop>" + props + "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>";
const principalAt = (p: string) => multistatus("/", "<d:current-user-principal><d:href>" + p + "</d:href></d:current-user-principal>");
const homes = (card: string, cal: string) => multistatus("/p/", "<card:addressbook-home-set><d:href>" + card +
    "</d:href></card:addressbook-home-set><cal:calendar-home-set><d:href>" + cal + "</d:href></cal:calendar-home-set>");

type Route = (url: URL, req: Any) => Any;
const res = (status: number, body = "", headers: Any = {}) => ({ status, headers, body });
const redirect = (to: string) => res(301, "", { location: to });

function stub(route: Route) {
    const seen: { url: string; auth: boolean }[] = [];
    const request = (req: Any) => {
        seen.push({ url: req.url, auth: !!(req.headers && req.headers.Authorization) });
        return Promise.resolve(route(new URL(req.url), req) || res(404));
    };
    return { seen, request };
}

function service(request: Any, presetHosts: Any = null) {
    const db = createMemDb(KIND_PARENTS);
    const bus = createFakeBus({ db, tempdb: createMemDb(), accounts: {}, credentials: {} });
    const logs: string[] = [];
    const svc = createDavService({ luna: bus, request, localTz: "UTC", periodicSync: false, presetHosts: () => presetHosts,
                                   log: (m: string) => logs.push(m), http: { sleep: () => Promise.resolve() } });
    return { svc, logs };
}

async function signIn(route: Route, o: { templateId: string; serverUrl?: string; presetHosts?: Any }) {
    const s = stub(route);
    const { svc, logs } = service(s.request, o.presetHosts);
    const r = await svc.checkCredentials({ templateId: o.templateId, username: USER, password: PASSWORD,
                                           config: o.serverUrl ? { serverUrl: o.serverUrl } : {} });
    // Never the password, in any form, outside the Authorization header.
    // (but the reply's credentials, which the accounts service keeps)
    const said = JSON.stringify(Object.assign({}, r, { credentials: undefined })) + "\n" + logs.join("\n") + "\n" + s.seen.map((x) => x.url).join("\n");
    expect(said).not.toContain(PASSWORD);
    expect(said).not.toContain(BASIC);
    expect(said).not.toContain(encodeURIComponent(PASSWORD));
    // Never over plain HTTP from an HTTPS start.
    return { r, seen: s.seen, logs };
}

describe("the password's way", () => {
    describe("iCloud (its hosts over HTTPS only)", () => {
        const T = { templateId: "com.webosphoenix.icloud" };

        it("a redirect to http:// on an iCloud host is refused before anything is sent there", async () => {
            const { r, seen } = await signIn((u) => u.pathname.startsWith("/.well-known/") ? redirect("http://" + u.host + "/") : null, T);
            expect(r).toMatchObject({ returnValue: false });
            expect(r.errorText).toMatch(/not over HTTPS|plain HTTP/);
            expect(seen.filter((x) => x.url.startsWith("http:"))).toEqual([]);
        });

        it("a home set on http:// is refused before anything is sent there", async () => {
            const { r, seen } = await signIn((u) => {
                if (u.pathname.startsWith("/.well-known/")) return redirect("/");
                if (u.pathname === "/") return res(207, principalAt("/p/"));
                if (u.pathname === "/p/") return res(207, homes("http://p01-contacts.icloud.com/1/carddavhome/", "http://p01-caldav.icloud.com/1/calendars/"));
                return null;
            }, T);
            expect(r).toMatchObject({ returnValue: false });
            expect(seen.filter((x) => x.url.startsWith("http:"))).toEqual([]);
            expect(seen.filter((x) => x.auth && !/^https:\/\/[a-z0-9-]+\.icloud\.com\//.test(x.url))).toEqual([]);
        });

        it("hosts the image names over plain HTTP (a stand-in): only those; iCloud's own still HTTPS only", async () => {
            const presetHosts = { "com.webosphoenix.icloud": { carddav: "http://127.0.0.1:8001/", caldav: "http://127.0.0.1:8002/" } };
            const { r, seen } = await signIn((u) => {
                if (u.pathname.startsWith("/.well-known/")) return redirect("/");
                if (u.pathname === "/") return res(207, principalAt("/p/"));
                if (u.pathname === "/p/") return res(207, homes("http://p01-contacts.icloud.com/1/carddavhome/", "http://p01-caldav.icloud.com/1/calendars/"));
                return null;
            }, { ...T, presetHosts });
            expect(r).toMatchObject({ returnValue: false });
            expect(r.errorText).toMatch(/not over HTTPS/);
            expect(seen.filter((x) => x.url.includes("icloud.com"))).toEqual([]);
            expect(seen.length).toBeGreaterThan(0);
        });

        it("a redirect to another domain is refused before anything is sent there", async () => {
            const { r, seen } = await signIn((u) => u.pathname.startsWith("/.well-known/") ? redirect("https://evil.example/") : null, T);
            expect(r).toMatchObject({ returnValue: false });
            expect(seen.filter((x) => !x.url.includes(".icloud.com/"))).toEqual([]);
        });
    });

    describe("a server the user entered", () => {
        const T = { templateId: "com.webosphoenix.dav", serverUrl: "https://dav.example.com/" };
        const working = (u: URL) => {
            if (u.pathname.startsWith("/.well-known/")) return redirect("/dav/");
            if (u.pathname === "/dav/") return res(207, principalAt("/p/"));
            if (u.pathname === "/p/") return res(207, homes("/card/", "/cal/"));
            if (u.pathname === "/card/" || u.pathname === "/cal/") return res(207, "<d:multistatus xmlns:d=\"DAV:\"/>");
            return null;
        };

        it("a redirect on the same host keeps the password (and signing in works)", async () => {
            const { r, seen } = await signIn((u) => working(u) || null, T);
            expect(r).toMatchObject({ returnValue: true });
            expect(seen.every((x) => x.auth && x.url.startsWith("https://dav.example.com/"))).toBe(true);
        });

        it("https: to http: on the same host: refused", async () => {
            const { r, seen } = await signIn((u) => u.pathname.startsWith("/.well-known/") || u.pathname === "/" ? redirect("http://dav.example.com/dav/") : null, T);
            expect(r).toMatchObject({ returnValue: false });
            expect(r.errorText).toMatch(/plain HTTP/);
            expect(seen.filter((x) => x.url.startsWith("http:"))).toEqual([]);
        });

        it("a principal or home set on http:: refused", async () => {
            const { r, seen } = await signIn((u) => {
                if (u.pathname.startsWith("/.well-known/")) return redirect("/dav/");
                if (u.pathname === "/dav/") return res(207, principalAt("http://dav.example.com/p/"));
                return null;
            }, T);
            expect(r).toMatchObject({ returnValue: false });
            expect(seen.filter((x) => x.url.startsWith("http:"))).toEqual([]);
        });

        it("a redirect to another host is followed without the password, and a 401 there says what to enter", async () => {
            const { r, seen } = await signIn((u) => {
                if (u.host === "dav.example.com") return redirect("https://other.example.net/dav/");
                return res(401, "", { "www-authenticate": "Basic" });
            }, T);
            expect(r).toMatchObject({ returnValue: false, errorCode: "401_UNAUTHORIZED" });
            expect(r.errorText).toMatch(/enter https:\/\/other\.example\.net\/ as the server/);
            const other = seen.filter((x) => x.url.startsWith("https://other.example.net/"));
            expect(other.length).toBeGreaterThan(0);
            expect(other.filter((x) => x.auth)).toEqual([]);
        });

        it("over plain HTTP, a redirect to another host is not followed", async () => {
            const { r, seen } = await signIn((u) => u.host === "dav.local" ? redirect("http://other.local/dav/") : res(207, principalAt("/p/")),
                                             { templateId: "com.webosphoenix.dav", serverUrl: "http://dav.local/" });
            expect(r).toMatchObject({ returnValue: false });
            expect(seen.filter((x) => x.url.startsWith("http://other.local/"))).toEqual([]);
        });

        it("a password in the address entered goes nowhere but the header", async () => {
            const { r, seen } = await signIn((u) => working(u) || null,
                                             { templateId: "com.webosphoenix.dav", serverUrl: "https://ada:" + PASSWORD + "@dav.example.com/" });
            expect(r).toMatchObject({ returnValue: true });
            expect(r.config.serverUrl).toBe("https://dav.example.com/");
            expect(seen.every((x) => !x.url.includes("@"))).toBe(true);
        });

        it("a server's error or redirect naming a password in a URL: not in the logs or the reply", async () => {
            await signIn((u) => u.pathname.startsWith("/.well-known/") ? redirect("https://ada:" + PASSWORD + "@dav.example.com/dav/") : res(500), T);
        });
    });
});
