// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The sync engine at every point a request can fail, table-driven, against
// Radicale (skipped without it). Each case: a synced device, a change on it
// (or on the server), one sync with one kind of request failing one way,
// then good syncs. For a contact and for an event, each request the sync
// makes (discovery, the collections' listing, the changes' listing,
// multiget, PUT, DELETE) fails with a network error, HTTP 500, 412, 403 or
// a lost answer (carried out, the answer never back), with the device's
// object new, edited, deleted, edited then deleted, or deleted on the
// server. Every case checks:
// - a reply, always, and the sync states agreeing with it;
// - nothing lost or brought back, and the change still pending after a
//   failed sync (but where the rules say the server wins: a 412 on a
//   change, a 403 on a read-only collection; docs/SYNERGY.md);
// - the next good sync converging: the device and the server hold the
//   same objects, once each, with the same ids, and a sync after it has
//   nothing to do; every contact in one person.

import { join } from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as synckit from "@phoenix/synckit";
import * as memdb from "@phoenix/synckit/src/test/memdb.js";
import { loadCommonJs } from "../../shared/connector-kit/src/test-support";

const require = createRequire(import.meta.url);
const load = (file: string) => loadCommonJs(join(__dirname, file));
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const { createDavService } = load("davservice.js") as Any;
const { createRequest } = synckit as Any;
const vcard = synckit.vcard as Any;
const ical = synckit.ical as Any;
const { createMemDb, createFakeBus, KIND_PARENTS } = memdb as Any;
const radicale = require("./test/radicale.cjs") as Any;

const TZ = "America/New_York";
const ACCOUNT = "dav-account-1";
const CONTACT = "com.palm.contact.dav:1";
const EVENT = "com.palm.calendarevent.dav:1";

type Kind = "contact" | "event";
type Point = "discovery" | "collections" | "listing" | "multiget" | "PUT" | "DELETE";
type Fault = "network" | "500" | "412" | "403" | "lost";
type State = "new" | "edited" | "deleted" | "edited then deleted" | "deleted on the server";

const vcf = (uid: string, name: string, note?: string) => ["BEGIN:VCARD", "VERSION:3.0", "UID:" + uid, "N:Test;" + name + ";;;",
    "FN:" + name + " Test", ...(note ? ["NOTE:" + note] : []), "END:VCARD", ""].join("\r\n");
const ics = (uid: string, name: string, location?: string) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", "BEGIN:VEVENT",
    "UID:" + uid, "DTSTAMP:20260101T000000Z", "DTSTART:20261201T150000Z", "DTEND:20261201T160000Z", "SUMMARY:" + name,
    ...(location ? ["LOCATION:" + location] : []), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

function connReset(): Error {
    const e: Any = new Error("socket hang up");
    e.code = "ECONNRESET";
    return e;
}

describe.skipIf(!radicale.available())("the sync at each point of failure", () => {
    let server: Any;
    let round = 0;
    beforeAll(async () => { server = await radicale.start(); }, 30000);
    afterAll(() => server && server.stop());

    // What a request is, for the fault: point and collection.
    function pointOf(req: Any, colPath: string): Point | null {
        const path = new URL(req.url).pathname;
        const body = req.body || "";
        const inCol = path.indexOf(colPath) === 0;
        if (req.method === "PROPFIND" && /current-user-principal|addressbook-home-set/.test(body)) return "discovery";
        if (req.method === "PROPFIND" && /addressbook-description/.test(body)) return "collections";
        if (!inCol) return null;
        if (req.method === "REPORT" && /sync-collection/.test(body)) return "listing";
        if (req.method === "PROPFIND" && /getetag|getctag/.test(body)) return "listing";
        if (req.method === "REPORT" && /multiget/.test(body)) return "multiget";
        if (req.method === "PUT") return "PUT";
        if (req.method === "DELETE") return "DELETE";
        return null;
    }

    async function run(kind: Kind, point: Point, fault: Fault, state: State) {
        round++;
        const book = "/alice/book" + round + "/", cal = "/alice/cal" + round + "/";
        try { return await runIn(book, cal, kind, point, fault, state); } finally {
            await server.dav("DELETE", book);
            await server.dav("DELETE", cal);
        }
    }

    async function runIn(book: string, cal: string, kind: Kind, point: Point, fault: Fault, state: State) {
        await server.mkAddressbook("book" + round, "Book " + round);
        await server.mkCalendar("cal" + round, "Cal " + round);
        const colPath = kind === "contact" ? book : cal;
        const ext = kind === "contact" ? ".vcf" : ".ics";
        const make = kind === "contact" ? vcf : ics;
        await server.put(colPath + "keep" + ext, make("keep", "Keep"));
        await server.put(colPath + "target" + ext, make("target", "Target"));
        // The other kind's collection, synced all along.
        if (kind === "contact") await server.put(cal + "other.ics", ics("other", "Other"));
        else await server.put(book + "other.vcf", vcf("other", "Other"));

        const inner = createRequest();
        let active = false;
        let fired = 0;
        const request = (req: Any) => {
            if (active && pointOf(req, colPath) === point) {
                fired++;
                if (fault === "network") return Promise.reject(connReset());
                if (fault === "lost") return inner(req).then(() => { throw connReset(); });
                return Promise.resolve({ status: Number(fault), headers: {}, body: "" });
            }
            return inner(req);
        };
        const db = createMemDb(KIND_PARENTS);
        const tempdb = createMemDb();
        const bus = createFakeBus({
            db, tempdb,
            accounts: { [ACCOUNT]: { _id: ACCOUNT, templateId: "com.webosphoenix.dav", username: server.user,
                capabilityProviders: [{ id: "com.webosphoenix.dav.contacts", capability: "CONTACTS" },
                                      { id: "com.webosphoenix.dav.calendar", capability: "CALENDAR" }] } },
            credentials: { [ACCOUNT]: { common: { password: server.password, serverUrl: server.url } } }
        });
        const svc = createDavService({ luna: bus, request, localTz: TZ, periodicSync: false, log: () => {},
                                       http: { sleep: () => Promise.resolve() } });
        const live = (k: string) => Object.values(db.objects as Record<string, Any>).filter((o: Any) => !o._del && o._kind === k);
        const objKind = kind === "contact" ? CONTACT : EVENT;
        const nameOf = (o: Any) => kind === "contact" ? o.name && o.name.givenName : o.subject;
        const fieldOf = (o: Any) => (kind === "contact" ? o.note : o.location) || "";
        const mine = () => live(objKind).filter((o: Any) => kind === "event" || o.accountId === ACCOUNT);
        const byName = (n: string) => mine().filter((o: Any) => nameOf(o) === n);
        const states = () => Object.values(tempdb.objects as Record<string, Any>)
            .filter((o: Any) => !o._del && o._kind === "com.palm.account.syncstate:1");

        expect(await svc.onCreate({ accountId: ACCOUNT, config: { serverUrl: server.url } })).toMatchObject({ returnValue: true });
        const first = await svc.sync({ accountId: ACCOUNT });
        expect(first).toMatchObject({ returnValue: true, stats: { errors: [] } });
        const keepId = byName("Keep")[0]._id;
        const targetId = byName("Target")[0]._id;
        let freshId: string | null = null;

        // The change.
        const calendar = live("com.palm.calendar.dav:1").find((c: Any) => c.name === "Cal " + round);
        if (state === "new") {
            const o = kind === "contact"
                ? { _kind: CONTACT, accountId: ACCOUNT, name: { givenName: "Fresh", familyName: "Test" } }
                : { _kind: EVENT, accountId: ACCOUNT, calendarId: calendar._id, subject: "Fresh", allDay: false, tzId: TZ,
                    dtstart: Date.UTC(2026, 11, 2, 15), dtend: Date.UTC(2026, 11, 2, 16) };
            freshId = (await db.put([o]))[0].id;
        }
        if (state === "edited" || state === "edited then deleted")
            await db.merge([kind === "contact" ? { _id: targetId, note: "edited" } : { _id: targetId, location: "edited" }]);
        if (state === "deleted" || state === "edited then deleted") await db.del([targetId]);
        if (state === "deleted on the server") await server.del(colPath + "target" + ext);
        // And a change on the server, so that the pull has something to fetch.
        await server.put(colPath + "remote" + ext, make("remote", "Remote"));

        // The sync with the fault.
        active = true;
        const r = await svc.sync({ accountId: ACCOUNT });
        active = false;
        const label = kind + " / " + point + " / " + fault + " / " + state + " (fired " + fired + ")";
        expect(typeof r.returnValue, label).toBe("boolean");
        const st = states();
        expect(st.length, label).toBe(2);
        if (r.returnValue) st.forEach((s: Any) => expect(s.syncState, label).toBe("IDLE"));
        else expect(st.some((s: Any) => s.syncState === "ERROR"), label).toBe(true);
        // The server wins: a 412 or a 403 on the change itself.
        // (A 412 on a new one's create is no change of the server's: sent again.)
        const serverWins = fired > 0 && (point === "PUT" || point === "DELETE") &&
            (fault === "403" || (fault === "412" && state !== "new"));
        // Nothing lost or brought back.
        expect(byName("Keep").map((o: Any) => o._id), label).toEqual([keepId]);
        if (!serverWins) {
            if (state === "new") expect(byName("Fresh").map((o: Any) => o._id), label).toEqual([freshId]);
            if (state === "edited") expect(byName("Target").map((o: Any) => [o._id, fieldOf(o)]), label).toEqual([[targetId, "edited"]]);
            if (state === "deleted" || state === "edited then deleted") expect(byName("Target"), label).toEqual([]);
        }

        // Good syncs: converged, and then nothing to do.
        const second = await svc.sync({ accountId: ACCOUNT });
        expect(second, label).toMatchObject({ returnValue: true, stats: { errors: [] } });
        const third = await svc.sync({ accountId: ACCOUNT });
        expect(third.stats, label).toMatchObject({ errors: [], conflicts: 0, contactsChanged: 0, contactsRemoved: 0, eventsChanged: 0,
                                                   eventsRemoved: 0, uploaded: { created: 0, modified: 0, deleted: 0 } });
        states().forEach((s: Any) => expect(s.syncState, label).toBe("IDLE"));

        const expected: Record<string, string> = { Keep: "", Remote: "", Target: "" };
        const restored = serverWins;
        if (state === "new" && !restored) expected.Fresh = "";
        if (state === "edited" && !restored) expected.Target = "edited";
        if (state === "deleted on the server" || ((state === "deleted" || state === "edited then deleted") && !restored)) delete expected.Target;
        const onDevice = mine().filter((o: Any) => kind === "contact" || o.calendarId === calendar._id)
            .map((o: Any) => nameOf(o) + "=" + fieldOf(o)).sort();
        const hrefs = await server.list(colPath);
        const onServer = (await Promise.all(hrefs.map(async (h: string) => {
            const body = (await server.get(h)).body;
            if (kind === "contact") { const c = vcard.toContact(body).contact; return c.name.givenName + "=" + (c.note || ""); }
            const m = ical.toEvents(body, { localTz: TZ }).master; return m.subject + "=" + (m.location || "");
        }))).sort();
        const want = Object.keys(expected).map((k) => k + "=" + expected[k]).sort();
        expect(onDevice, label).toEqual(want);
        expect(onServer, label).toEqual(want);
        // The same objects, not copies under new ids.
        expect(byName("Keep").map((o: Any) => o._id), label).toEqual([keepId]);
        if (expected.Fresh !== undefined) expect(byName("Fresh").map((o: Any) => o._id), label).toEqual([freshId]);
        if (state === "edited" && !restored) expect(byName("Target").map((o: Any) => o._id), label).toEqual([targetId]);
        // Every contact in one person.
        if (kind === "contact") {
            const persons = live("com.palm.person:1");
            const contacts = live(CONTACT);
            contacts.forEach((c: Any) => expect(persons.filter((p: Any) => (p.contactIds || []).includes(c._id)), label).toHaveLength(1));
            persons.forEach((p: Any) => expect(p.contactIds.every((id: string) => contacts.some((c: Any) => c._id === id)), label).toBe(true));
        }
        return { fired, ok: r.returnValue };
    }

    const kinds: Kind[] = ["contact", "event"];
    const readPoints: Point[] = ["discovery", "collections", "listing", "multiget"];
    const states: State[] = ["new", "edited", "deleted", "edited then deleted", "deleted on the server"];
    const cases: [Kind, Point, Fault, State][] = [];
    for (const kind of kinds) {
        for (const point of readPoints)
            for (const fault of ["network", "500", "403", "lost"] as Fault[])
                for (const state of states) cases.push([kind, point, fault, state]);
        for (const fault of ["network", "500", "412", "403", "lost"] as Fault[]) {
            for (const state of ["new", "edited"] as State[]) cases.push([kind, "PUT", fault, state]);
            for (const state of ["deleted", "edited then deleted"] as State[]) cases.push([kind, "DELETE", fault, state]);
        }
    }
    const tally = { cases: 0, fired: 0, failedSyncs: 0 };
    afterAll(() => { console.log("failure table: " + JSON.stringify(tally)); });

    it.each(cases)("%s: %s fails (%s), the object %s", async (kind, point, fault, state) => {
        const r = await run(kind, point, fault, state);
        tally.cases++;
        if (r.fired) tally.fired++;
        if (!r.ok) tally.failedSyncs++;
        // Each case's fault is met.
        expect(r.fired, kind + " " + point + " " + fault + " " + state).toBeGreaterThan(0);
    }, 30000);
});

// The same with iCloud's partition move (pNN- to pMM-, the same paths:
// test/icloud.cjs) between a lost upload and the next sync.
const icloud = require("./test/icloud.cjs") as Any;

describe.skipIf(!icloud.available())("a partition move after a lost upload", () => {
    let ic: Any;
    beforeAll(async () => { ic = await icloud.start(); }, 30000);
    afterAll(() => ic && ic.stop());
    const TEMPLATE = "com.webosphoenix.icloud";

    const cases: [Kind, "kept" | "deleted"][] = [["contact", "kept"], ["contact", "deleted"], ["event", "kept"], ["event", "deleted"]];
    it.each(cases)("%s sent, its answer lost, then the account moved; the object %s on the device", async (kind, then) => {
        const db = createMemDb(KIND_PARENTS);
        const tempdb = createMemDb();
        const accounts: Record<string, Any> = {};
        const credentials: Record<string, Any> = {};
        const bus = createFakeBus({ db, tempdb, accounts, credentials });
        const svc = createDavService({ luna: bus, request: createRequest(), localTz: TZ, periodicSync: false, log: () => {},
                                       presetHosts: () => ic.presetHosts, http: { sleep: () => Promise.resolve() } });
        const id = "acct-" + kind + "-" + then;
        accounts[id] = { _id: id, templateId: TEMPLATE, username: ic.user, capabilityProviders: [
            { id: "com.webosphoenix.icloud.contacts", capability: "CONTACTS" }, { id: "com.webosphoenix.icloud.calendar", capability: "CALENDAR" }] };
        const c = await svc.checkCredentials({ templateId: TEMPLATE, username: ic.user, password: ic.appPassword, config: {} });
        expect(c.returnValue).toBe(true);
        credentials[id] = c.credentials;
        expect((await svc.onCreate({ accountId: id, config: c.config })).returnValue).toBe(true);
        expect((await svc.sync({ accountId: id })).returnValue).toBe(true);
        const live = (k: string) => Object.values(db.objects as Record<string, Any>).filter((o: Any) => !o._del && o._kind === k);
        const name = "Moved-" + kind + "-" + then;
        const colPath = kind === "contact" ? ic.cardBook : ic.calHome;
        const home = live("com.palm.calendar.dav:1").find((x: Any) => x.name === "Home");
        const before = (await (kind === "contact" ? ic.card : ic.cal).list(colPath)).length;
        const [{ id: objId }] = await db.put([kind === "contact"
            ? { _kind: CONTACT, accountId: id, name: { givenName: name, familyName: "Test" } }
            : { _kind: EVENT, accountId: id, calendarId: home._id, subject: name, allDay: false, tzId: TZ,
                dtstart: Date.UTC(2026, 11, 3, 15), dtend: Date.UTC(2026, 11, 3, 16) }]);
        ic.faults.push({ host: kind === "contact" ? "contacts-partition" : "caldav-partition", method: "PUT", drop: "after", times: 5 });
        const lost = await svc.sync({ accountId: id });
        ic.faults.length = 0;
        expect(lost.returnValue).toBe(false);
        const server = kind === "contact" ? ic.card : ic.cal;
        expect(await server.list(colPath)).toHaveLength(before + 1);
        await ic.movePartition();
        if (then === "deleted") await db.del([objId]);
        const r = await svc.sync({ accountId: id });
        expect(r).toMatchObject({ returnValue: true, stats: { errors: [] } });
        const mineNow = kind === "contact" ? live(CONTACT).filter((o: Any) => o.name && o.name.givenName === name)
                                           : live(EVENT).filter((o: Any) => o.subject === name);
        if (then === "kept") {
            expect(mineNow.map((o: Any) => o._id)).toEqual([objId]);
            expect(await server.list(colPath)).toHaveLength(before + 1);
            expect(r.stats.uploaded).toMatchObject({ created: 0, deleted: 0 });
        } else {
            expect(mineNow).toEqual([]);
            expect(await server.list(colPath)).toHaveLength(before);
            expect(r.stats.uploaded).toMatchObject({ created: 0, deleted: 1 });
        }
        const again = await svc.sync({ accountId: id });
        expect(again.stats).toMatchObject({ errors: [], contactsChanged: 0, eventsChanged: 0, uploaded: { created: 0, modified: 0, deleted: 0 } });
        if (kind === "contact") {
            const persons = live("com.palm.person:1");
            live(CONTACT).filter((o: Any) => o.accountId === id)
                .forEach((o: Any) => expect(persons.filter((p: Any) => (p.contactIds || []).includes(o._id))).toHaveLength(1));
        }
        await svc.onDelete({ accountId: id });
    }, 60000);
});
