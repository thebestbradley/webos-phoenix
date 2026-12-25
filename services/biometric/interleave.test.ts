// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// com.webosphoenix.biometric under every interleaving: the service and the
// fprintd backend driven against a fake fprintd whose every D-Bus call (and
// the device lock service's every answer) waits until the test lets it go,
// in any order, and may fail. Seeded sequences of enrolments, reads,
// cancels, removals, passcode events, revocations, service restarts and
// the reader unplugged and plugged back; after each, everything still out
// is let go and what is still live checked to be really running (invariant
// 6, before anything is cancelled), then every request cancelled, and the
// invariants at the top of
// biometric.js checked, then the service must still enrol and read a
// finger. A failure prints its seed and the shortest sequence that still
// fails (BIO_SEED=<seed> runs that seed alone; BIO_SEQUENCES=<n> more).
//
// Codex on #162 found about ten of these one at a time (a cancel during
// the set-up, a passcode change, the reader's release, a pending removal);
// this is meant to find the rest of the class at once.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const backends = require("./backends.js") as Any;
const bio = require("./biometric.js") as Any;

const FPRINT = "net.reactivated.Fprint";
const CODE = "2580";

// mulberry32: a small seeded PRNG.
function prng(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const OPS = ["enroll", "verify:unlock", "verify:prompt", "cancelEnroll", "cancelVerify:unlock", "cancelVerify:prompt", "remove",
             "passcodeSet", "passcodeChange", "passcodeRemove", "passcodeEntered", "revoke:lockdown", "revoke:unlockOff",
             "revoke:unlockOn", "revoke:tokens", "restart", "unplug", "replug"];
const WEIGHTS: Record<string, number> = { enroll: 4, "verify:unlock": 3, "verify:prompt": 2, remove: 3, restart: 2, unplug: 1, replug: 2 };

function makeOps(seed: number): string[] {
    const r = prng(seed);
    const bag: string[] = [];
    OPS.forEach((o) => { for (let i = 0; i < (WEIGHTS[o] || 1); i++) bag.push(o); });
    const n = 5 + Math.floor(r() * 11);
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(bag[Math.floor(r() * bag.length)]);
    return out;
}

const err = (name: string, ns = FPRINT + ".Error.") => Object.assign(new Error(name), { type: ns + name });
const flush = () => new Promise((r) => setImmediate(r));

type Pending = { conn: number; label: string; run: () => void; apply: () => void };
type Stream = { kind: "enroll" | "verify"; label: string; core: number; items: Any[]; terminals: number; late: number; purpose?: string };

// One run: a fake fprintd, the device lock service, the service (and its
// restarts), and the model the invariants are checked against.
function world(seed: number) {
    const rand = prng((seed ^ 0x9e3779b9) >>> 0);
    // The failures added later (a refused Stop, the device lock service
    // failing) draw from their own stream, so the seeds kept below still
    // replay the interleavings they were found with.
    const rand2 = prng((seed ^ 0x85ebca6b) >>> 0);
    const violations: string[] = [];
    const trace: string[] = [];
    const v = (what: string) => { violations.push(what); };

    // ---- fprintd ----
    const fp = {
        prints: [] as string[], path: "/net/reactivated/Fprint/Device/0" as string | null, n: 0, dead: new Set<string>(),
        claim: null as null | number, operation: "", finished: false, matched: "" as string, failRate: 0.08
    };
    const pending: Pending[] = [];
    const conns = new Map<number, { alive: boolean; listeners: Map<string, ((...a: Any[]) => void)[]> }>();
    let connId = 0;

    function deviceCall(conn: number, path: string, method: string, args: Any[]): Promise<Any> {
        return new Promise((resolve, reject) => {
            const c = conns.get(conn)!;
            // fprintd's answer, worked out when it is let go (any order).
            const answer = (): [boolean, Any] => {
                if (fp.dead.has(path) || fp.path !== path) return [false, err("UnknownObject", "org.freedesktop.DBus.Error.")];
                const mine = fp.claim === conn;
                const fail = () => rand() < fp.failRate;
                switch (method) {
                case "Claim":
                    if (fp.claim !== null) {
                        if (mine) v("claimed the reader it already held (" + method + ")");
                        return [false, err("AlreadyInUse")];
                    }
                    if (fail()) return [false, err("Internal")];
                    fp.claim = conn;
                    return [true, undefined];
                case "Release":
                    if (!mine) { v("released a claim it did not hold"); return [false, err("ClaimDevice")]; }
                    fp.claim = null;
                    fp.operation = "";
                    return [true, undefined];
                case "ListEnrolledFingers":
                    if (fail()) return [false, err("Internal")];
                    return fp.prints.length ? [true, fp.prints.slice()] : [false, err("NoEnrolledPrints")];
                case "EnrollStart":
                case "VerifyStart":
                    if (!mine) { v(method + " without the claim"); return [false, err("ClaimDevice")]; }
                    if (fp.operation) { v(method + " while " + fp.operation + " runs"); return [false, err("AlreadyInUse")]; }
                    if (method === "VerifyStart" && !fp.prints.length) return [false, err("NoEnrolledPrints")];
                    if (fail()) return [false, err("Internal")];
                    fp.operation = method === "EnrollStart" ? "enroll:" + args[0] : "verify";
                    fp.finished = false;
                    return [true, undefined];
                case "EnrollStop":
                case "VerifyStop":
                    if (!mine) { v(method + " without the claim"); return [false, err("ClaimDevice")]; }
                    if (!fp.operation.startsWith(method === "EnrollStop" ? "enroll" : "verify")) return [false, err("NoActionInProgress")];
                    // Refused at any point (a no-match's restart included): nothing changes.
                    if (rand2() < fp.failRate) return [false, err("Internal")];
                    fp.operation = "";
                    return [true, undefined];
                case "DeleteEnrolledFinger": {
                    if (!mine) { v("DeleteEnrolledFinger without the claim"); return [false, err("ClaimDevice")]; }
                    if (fp.operation) { v("DeleteEnrolledFinger while " + fp.operation + " runs"); return [false, err("AlreadyInUse")]; }
                    if (fail()) return [false, err("PrintsNotDeleted")];
                    const i = fp.prints.indexOf(String(args[0]));
                    if (i < 0) return [false, err("NoEnrolledPrints")];
                    fp.prints.splice(i, 1);
                    return [true, undefined];
                }
                case "get:num-enroll-stages":
                    return [true, 2];
                }
                return [false, new Error("unknown method " + method)];
            };
            pending.push({
                conn, label: method + (args.length ? "(" + args.join(",") + ")" : ""),
                run: () => { if (!c.alive) return; const [good, value] = answer(); if (good) resolve(value); else reject(value); },
                apply: () => { answer(); }
            });
        });
    }
    function bus(conn: number) {
        const c = conns.get(conn)!;
        return {
            proxy(service: string, path: string, iface: string) {
                expect(service).toBe(FPRINT);
                if (iface === FPRINT + ".Manager") {
                    return Promise.resolve({
                        call: (method: string) => new Promise((resolve, reject) => {
                            pending.push({ conn, label: "Manager." + method, apply: () => {},
                                           run: () => { if (!c.alive) return; if (fp.path) resolve(fp.path); else reject(err("NoSuchDevice")); } });
                        }),
                        on() {}, off() {}, get: () => Promise.reject(new Error("none"))
                    });
                }
                return Promise.resolve({
                    call: (method: string, ...args: Any[]) => deviceCall(conn, path, method, args),
                    get: (prop: string) => deviceCall(conn, path, "get:" + prop, []),
                    on(signal: string, fn: Any) { const k = path + " " + signal; c.listeners.set(k, [...(c.listeners.get(k) || []), fn]); },
                    off(signal: string, fn: Any) { const k = path + " " + signal; c.listeners.set(k, (c.listeners.get(k) || []).filter((f) => f !== fn)); }
                });
            }
        };
    }
    function signal(name: string, result: string, done: boolean) {
        if (fp.claim === null || !fp.path) return;
        const c = conns.get(fp.claim)!;
        (c.listeners.get(fp.path + " " + name) || []).slice().forEach((f) => f(result, done));
    }
    // A finger on the sensor, or the reader's own end, during an operation.
    function touch() {
        if (!fp.operation || fp.finished || fp.claim === null) return false;
        const x = rand();
        trace.push("  (finger: " + fp.operation + " " + x.toFixed(2) + ")");
        if (fp.operation.startsWith("enroll:")) {
            if (x < 0.45) signal("EnrollStatus", "enroll-stage-passed", false);
            else if (x < 0.75) {
                fp.prints.push(fp.operation.slice("enroll:".length));
                fp.finished = true;
                signal("EnrollStatus", "enroll-completed", true);
            } else if (x < 0.9) signal("EnrollStatus", "enroll-swipe-too-short", false);
            else { fp.finished = true; signal("EnrollStatus", "enroll-failed", true); }
        } else {
            if (x < 0.4) {
                fp.matched = fp.prints[Math.floor(rand() * fp.prints.length)] || "";
                fp.finished = true;
                signal("VerifyStatus", "verify-match", true);
            } else if (x < 0.8) { fp.finished = true; signal("VerifyStatus", "verify-no-match", true); }
            else if (x < 0.95) signal("VerifyStatus", "verify-retry-scan", false);
            else { fp.finished = true; signal("VerifyStatus", "verify-unknown-error", true); }
        }
        return true;
    }

    // ---- the device lock service and the service ----
    let saved: string | null = null;
    let now = 1_000_000;
    let mode = "pin";
    let coreId = 0;
    let core: Any = null;
    let conn = 0;
    // The model: whether a finger may count now, and the passcode's epoch.
    const model = { fingerOK: true, unlockOn: true, epoch: 0 };
    const streams: Stream[] = [];
    let ending = false;
    let inSequence = Infinity;   // the streams the sequence itself opened
    const calls: { label: string; core: number; settled: boolean }[] = [];

    function passcodeEvent(ev: string) {
        trace.push("passcode " + ev);
        if (ev === "matched") model.fingerOK = mode !== "none";
        else { model.fingerOK = false; model.epoch++; }
        return core.passcodeEvent(ev);
    }
    function start() {
        conn = ++connId;
        conns.set(conn, { alive: true, listeners: new Map() });
        const id = ++coreId;
        const myConn = conn;
        const later = <T>(label: string, value: () => T) => new Promise<T>((resolve, reject) => {
            pending.push({ conn: myConn, label, apply: () => {}, run: () => {
                if (!conns.get(myConn)!.alive) return;
                try { resolve(value()); } catch (e) { reject(e); }
            } });
        });
        core = bio.createBiometric({
            state: {
                load: () => (saved ? JSON.parse(saved) : null),
                // A stopped service saves nothing more.
                save: (o: Any) => { if (conns.get(myConn)!.alive) saved = JSON.stringify(o); }
            },
            reader: backends.createFprintdBackend({ bus: bus(myConn), user: "root" }),
            passcode: {
                verify: (p: string) => later("passcode.verify", () => {
                    // The device lock service failing outright.
                    if (fp.failRate && rand2() < 0.05) throw new Error("matchDevicePasscode failed");
                    const good = p === CODE && mode !== "none";
                    if (good && coreId === id) passcodeEvent("matched");
                    return good;
                }),
                lockMode: () => later("passcode.lockMode", () => mode),
                policy: () => later("passcode.policy", () => "none")
            },
            now: () => now,
            bootId: () => "boot-1",
            random: (() => { let k = 0; return () => "token-" + id + "-" + ++k; })(),
            isShell: (s: string) => s === "shell",
            isSystemManager: (s: string) => s === "sm",
            appOf: (s: string) => s
        });
        return id;
    }
    function call(label: string, p: Promise<Any>) {
        const rec = { label, core: coreId, settled: false };
        calls.push(rec);
        p.then(() => { rec.settled = true; }, (e) => { rec.settled = true; v(label + " rejected: " + String(e && e.message || e)); });
        return p;
    }
    function terminal(kind: string, r: Any) {
        if (!r || r.returnValue === false) return true;
        return kind === "enroll" ? r.stage === "done" : r.event === "match" || (r.event === "nomatch" && r.failuresLeft === 0);
    }
    function stream(kind: "enroll" | "verify", label: string, purpose?: string): Stream {
        const s: Stream = { kind, label, core: coreId, items: [], terminals: 0, late: 0, purpose };
        streams.push(s);
        return s;
    }
    function hear(s: Stream, r: Any, authEpoch?: number) {
        if (s.core !== coreId) return;   // a stopped service's caller is gone too
        s.items.push(r);
        if (s.terminals) s.late++;
        if (!terminal(s.kind, r)) return;
        s.terminals++;
        if (s.kind === "enroll" && r.stage === "done") {
            if (authEpoch !== model.epoch) v("an enrolment outlived a passcode change (" + s.label + ")");
            if (mode === "none") v("enrolled with no passcode");
        }
        if (s.kind === "verify" && r.event === "match") {
            if (!model.fingerOK) v("a finger counted when the passcode was needed (" + s.label + ")");
            if (s.purpose === "unlock" && !model.unlockOn) v("unlocked with fingerprint unlock off");
            const st = saved ? JSON.parse(saved) : { fingers: [], pendingRemoval: [] };
            if (!st.fingers.some((f: Any) => f.ref === fp.matched) || st.pendingRemoval.includes(fp.matched))
                v("a print that is not one of the user's fingers matched (" + fp.matched + ")");
        }
        if (s.kind === "verify" && r.event === "nomatch" && r.failuresLeft === 0) model.fingerOK = false;
    }

    function enroll() {
        const s = stream("enroll", "enroll#" + streams.length);
        const epoch = model.epoch;
        const c = core;
        call("authorize", c.methods.authorize({ passCode: CODE }, "settings")).then((a: Any) => {
            if (c !== core) return;
            if (!a.token) { hear(s, a); return; }
            // Settings went away meanwhile (the sequence's end): it does not enrol.
            if (ending) { hear(s, { returnValue: false, errorCode: "GONE" }); return; }
            call("enroll", c.methods.enroll({ token: a.token, subscribe: true }, "settings", (r: Any) => hear(s, r, epoch)))
                .then((r: Any) => hear(s, r, epoch));
        });
        return s;
    }
    function verify(purpose: string) {
        const s = stream("verify", "verify:" + purpose + "#" + streams.length, purpose);
        call("verify", core.methods["phoenix/verify"]({ session: purpose, purpose, subscribe: true }, "shell", (r: Any) => hear(s, r)))
            .then((r: Any) => hear(s, r));
        return s;
    }

    function op(name: string) {
        trace.push(name);
        switch (name) {
        case "enroll": enroll(); break;
        case "verify:unlock": verify("unlock"); break;
        case "verify:prompt": verify("prompt"); break;
        case "cancelEnroll": call("cancelEnroll", core.methods.cancelEnroll({}, "settings")); break;
        case "cancelVerify:unlock": call("cancelVerify", core.methods["phoenix/cancelVerify"]({ session: "unlock" }, "shell")); break;
        case "cancelVerify:prompt": call("cancelVerify", core.methods["phoenix/cancelVerify"]({ session: "prompt" }, "shell")); break;
        case "remove": {
            const st = saved ? JSON.parse(saved) : { fingers: [] };
            const f = st.fingers[Math.floor(rand() * st.fingers.length)];
            call("remove", core.methods.remove({ id: f ? f.id : "f1" }, "settings"));
            break;
        }
        case "passcodeSet": mode = "pin"; call("passcode", passcodeEvent("changed")); break;
        case "passcodeChange": if (mode !== "none") { mode = rand() < 0.5 ? "pin" : "password"; call("passcode", passcodeEvent("changed")); } break;
        case "passcodeRemove": mode = "none"; call("passcode", passcodeEvent("removed")); break;
        case "passcodeEntered": if (mode !== "none") call("passcode", passcodeEvent("matched")); break;
        case "revoke:lockdown": model.fingerOK = false; call("lockdown", core.methods["phoenix/lockdown"]({}, "shell")); break;
        case "revoke:unlockOff": model.unlockOn = false; call("unlock", core.methods.setUnlockEnabled({ enabled: false }, "settings")); break;
        case "revoke:unlockOn": model.unlockOn = true; call("unlock", core.methods.setUnlockEnabled({ enabled: true }, "settings")); break;
        case "revoke:tokens": now += bio.TOKEN_MS + 1; break;
        case "restart": {
            // The process ends: its connection closes, fprintd lets its claim
            // go, and whatever it had asked fprintd may or may not have been
            // done. A new one starts from the saved state.
            conns.get(conn)!.alive = false;
            for (let i = pending.length - 1; i >= 0; i--) {
                if (pending[i].conn !== conn) continue;
                if (rand() < 0.5) pending[i].apply();
                pending.splice(i, 1);
            }
            if (fp.claim === conn) { fp.claim = null; fp.operation = ""; }
            start();
            break;
        }
        case "unplug":
            if (!fp.path) break;
            if (fp.operation && !fp.finished) signal(fp.operation === "verify" ? "VerifyStatus" : "EnrollStatus",
                                                     fp.operation === "verify" ? "verify-disconnected" : "enroll-disconnected", true);
            fp.dead.add(fp.path);
            fp.path = null;
            fp.claim = null;
            fp.operation = "";
            break;
        case "replug":
            if (fp.path) break;
            fp.path = "/net/reactivated/Fprint/Device/" + ++fp.n;
            break;
        }
    }
    // One step: an answer let go (most), or a finger on the sensor.
    async function step(touches = true) {
        if (touches && rand() < (fp.operation ? 0.4 : 0.1) && touch()) { await flush(); return true; }
        if (!pending.length) return false;
        const p = pending.splice(Math.floor(rand() * pending.length), 1)[0];
        trace.push("  " + p.label);
        p.run();
        await flush();
        return true;
    }
    // Everything still out, let go.
    async function drain(what: string) {
        await flush();
        for (let i = 0; pending.length; i++) {
            if (i > 5000) { v("never settled while " + what + ": " + pending.map((p) => p.label).join(", ")); return; }
            await step(false);
        }
        await flush();
    }
    function state() { return saved ? JSON.parse(saved) : bio.emptyState(); }

    // With nothing left to answer (every call let go, no finger down), every
    // reader request still live is reading or enrolling on the reader right
    // now: fprintd's operation runs for it, not finished. Anything else is
    // a request stuck live with nothing that could end it (Codex on #162,
    // 4735306654: a no-match's restart failed, the read stayed live and
    // claimed, reading nothing). And the reader runs nothing nobody asked.
    function checkLive(when: string) {
        const live = (typeof core.requests === "function" ? core.requests() : [])
            .filter((k: string) => k === "enroll" || k.startsWith("verify:"));
        if (live.length > 1) v(when + ": two reader requests live: " + live.join(", "));
        const running = fp.claim === conn && fp.operation && !fp.finished ? fp.operation : "";
        live.forEach((k: string) => {
            const want = k === "enroll" ? running.startsWith("enroll:") : running === "verify";
            if (!want) v(when + ": " + k + " is live but the reader is " + (fp.operation ? fp.operation + (fp.finished ? ", finished" : "") : "idle"));
        });
        if (running && !live.length) v(when + ": the reader runs " + running + " for no request");
        streams.filter((x) => x.core === coreId && !x.terminals && x.items.length).forEach((x) => {
            const k = x.kind === "enroll" ? "enroll" : "verify:" + x.purpose;
            if (!live.includes(k)) v(when + ": " + x.label + " is open but its request is gone");
        });
    }

    function checkIdle(when: string, strict = false) {
        if (fp.claim !== null) v(when + ": the reader is still claimed");
        if (fp.operation) v(when + ": the reader is still " + fp.operation);
        const left = typeof core.requests === "function" ? core.requests() : [];
        if (left.length) v(when + ": requests left: " + left.join(", "));
        calls.filter((c) => c.core === coreId && !c.settled).forEach((c) => v(when + ": " + c.label + " never answered"));
        streams.filter((s) => s.core === coreId).forEach((s) => {
            if (s.terminals !== 1) v(when + ": " + s.label + " ended " + s.terminals + " times: " + JSON.stringify(s.items.map((x) => x.errorCode || x.stage || x.event)));
            if (s.late) v(when + ": " + s.label + " answered after its end");
        });
        const st = state();
        const refs = st.fingers.map((f: Any) => f.ref);
        if (new Set(refs).size !== refs.length) v(when + ": two fingers share a print: " + refs.join(","));
        st.pendingRemoval.forEach((r: string) => {
            // Checked once the reader answers everything (after enrolling
            // and reading): until then a removal the reader could not answer
            // for (unplugged, failing) stays pending, failing closed.
            if (strict && !fp.prints.includes(r)) v(when + ": pendingRemoval holds " + r + ", which the reader no longer has");
            if (refs.includes(r)) v(when + ": pendingRemoval holds " + r + ", a finger's own print");
        });
    }

    async function run(ops: string[]) {
        // Up to two fingers enrolled already.
        const k = Math.floor(rand() * 3);
        if (k) {
            const st = bio.emptyState();
            for (let i = 0; i < k; i++) {
                st.fingers.push({ id: "f" + st.nextId++, name: "Finger " + (i + 1), ref: backends.FINGERS[i] });
                fp.prints.push(backends.FINGERS[i]);
            }
            saved = JSON.stringify(st);
        }
        start();
        passcodeEvent("matched");
        await flush();
        for (const o of ops) {
            op(o);
            await flush();
            const n = Math.floor(rand() * 13);
            for (let i = 0; i < n; i++) await step();
        }
        // Everything let go, nothing cancelled: what is live must be running.
        trace.push("-- quiet");
        ending = true;
        await drain("quieting");
        checkLive("before cancelling");
        // Every request ended, everything let go.
        trace.push("-- cancel all");
        ending = true;
        call("cancelEnroll", core.methods.cancelEnroll({}, "settings"));
        call("cancelVerify", core.methods["phoenix/cancelVerify"]({ session: "unlock" }, "shell"));
        call("cancelVerify", core.methods["phoenix/cancelVerify"]({ session: "prompt" }, "shell"));
        await drain("ending");
        checkIdle("after the sequence");
        if (violations.length) return;

        // And it still works: plugged in, a passcode entered, a finger
        // enrolled and read, with no failures thrown in.
        trace.push("-- still works");
        inSequence = streams.length;
        ending = false;
        fp.failRate = 0;
        if (!fp.path) op("replug");
        mode = "pin";
        call("passcode", passcodeEvent("matched"));
        call("unlock", core.methods.setUnlockEnabled({ enabled: true }, "settings"));
        model.unlockOn = true;
        await drain("setting up");
        if (state().fingers.length >= bio.MAX_FINGERS) {
            call("remove", core.methods.remove({ id: state().fingers[0].id }, "settings"));
            await drain("removing");
        }
        const e = enroll();
        await flush();
        for (let i = 0; i < 100 && !e.terminals; i++) {
            if (fp.operation.startsWith("enroll:") && !fp.finished) {
                fp.prints.push(fp.operation.slice("enroll:".length));
                fp.finished = true;
                signal("EnrollStatus", "enroll-completed", true);
                await flush();
            } else if (!(await step(false))) break;
        }
        await drain("enrolling");
        if (!e.items.some((x) => x.stage === "done")) { v("could not enrol afterwards: " + JSON.stringify(e.items)); return; }
        const r = verify("prompt");
        await flush();
        for (let i = 0; i < 100 && !r.terminals; i++) {
            if (fp.operation === "verify" && !fp.finished) {
                const st = state();
                fp.matched = st.fingers[st.fingers.length - 1].ref;
                fp.finished = true;
                signal("VerifyStatus", "verify-match", true);
                await flush();
            } else if (!(await step(false))) break;
        }
        await drain("reading");
        if (!r.items.some((x) => x.event === "match")) { v("could not read a finger afterwards: " + JSON.stringify(r.items)); return; }
        checkIdle("after enrolling and reading", true);
    }
    // What the sequence reached (BIO_TALLY's coverage).
    function reached() {
        const out: string[] = [];
        const ended = streams.slice(0, inSequence).filter((x) => x.items.length);
        if (ended.some((x) => x.kind === "enroll" && x.items.some((y) => y.stage === "done"))) out.push("enrolled");
        if (ended.some((x) => x.kind === "verify" && x.items.some((y) => y.event === "match"))) out.push("matched");
        if (ended.some((x) => x.items.some((y) => y.errorCode === "CANCELLED"))) out.push("cancelled");
        if (ended.some((x) => x.items.some((y) => y.errorCode === "PASSCODE_REQUIRED"))) out.push("passcode required");
        if (ended.some((x) => x.items.some((y) => y.errorCode === "FAILED"))) out.push("reader failed");
        if (ended.some((x) => x.items.some((y) => y.errorCode === "NOT_AUTHORIZED"))) out.push("not authorized");
        if (ended.some((x) => x.items.some((y) => /removed fingerprint/.test(y.errorText || "")))) out.push("reader not clean");
        if (ended.some((x) => x.items.some((y) => y.event === "nomatch"))) out.push("no match");
        if (calls.some((c) => c.label === "remove")) out.push("removed");
        if (coreId > 1) out.push("restarted");
        return out;
    }
    return { run, violations, trace, reached };
}

async function attempt(seed: number, ops: string[]) {
    const w = world(seed);
    await w.run(ops);
    return w;
}
// A violation's kind: its words without the names in it.
const kind = (x: string) => x.replace(/\(.*?\)|[a-z]+-[a-z-]*finger|#\d+|"[^"]*"|\[.*\]/g, "…");
// The shortest sequence (by removing one operation at a time) that still
// fails the same way.
async function shrink(seed: number, ops: string[], what: string) {
    let best = ops;
    for (let changed = true; changed;) {
        changed = false;
        for (let i = 0; i < best.length; i++) {
            const shorter = best.slice(0, i).concat(best.slice(i + 1));
            if ((await attempt(seed, shorter)).violations.some((x) => kind(x) === what)) { best = shorter; changed = true; break; }
        }
    }
    return best;
}
async function check(seed: number, ops: string[]) {
    const w = await attempt(seed, ops);
    if (!w.violations.length) return null;
    const what = kind(process.env.BIO_KIND ? w.violations.find((x) => kind(x).includes(process.env.BIO_KIND!)) || w.violations[0] : w.violations[0]);
    const min = await shrink(seed, ops, what);
    const m = await attempt(seed, min);
    return "seed " + seed + ": " + (m.violations.find((x) => kind(x) === what) || w.violations[0]) + "\n  sequence: " + JSON.stringify(min) +
           "\n  trace:\n    " + m.trace.join("\n    ");
}

// Found by the sequences below on 203a2e69, each fixed in biometric.js or
// backends.js; kept so they stay fixed: [seed, shortest sequence, what went
// wrong].
const REGRESSIONS: [number, string[], string][] = [
    // Two sessions' reads at once: the second claimed the reader the first held.
    [3, ["revoke:unlockOn", "verify:prompt", "verify:unlock", "enroll"], "claimed the reader it already held"],
    // A removal during a read claimed the reader the read held.
    [22, ["verify:unlock", "remove"], "claimed the reader it already held"],
    // A removal during an enrolment claimed the reader the enrolment held.
    [416, ["enroll", "remove"], "claimed the reader it already held"],
    // A read replaced by a newer one of the same session never heard its end.
    [22, ["verify:unlock", "verify:unlock"], "ended 0 times"],
    // Codex 4735156599: a removal overlapping the passcode's removal left a
    // print that was gone in pendingRemoval.
    [104, ["replug", "verify:unlock", "remove", "passcodeRemove"], "which the reader no longer has"],
    // Codex 4735156592's class: cancelled while VerifyStart or EnrollStart
    // was out, the clean-up released the claim before the start answered.
    [106, ["passcodeEntered", "enroll", "revoke:tokens", "verify:unlock"], "VerifyStart without the claim"],
    [273, ["cancelEnroll", "passcodeSet", "enroll", "enroll", "passcodeChange", "passcodeSet", "remove", "enroll"], "EnrollStart without the claim"],
    // A no-match's restart (VerifyStop, VerifyStart) out while a cancel
    // stopped and released: its VerifyStart landed on the next claim, its
    // VerifyStop after the release.
    [1283, ["verify:prompt", "enroll", "passcodeEntered"], "EnrollStart while verify runs"],
    [1309, ["verify:prompt", "verify:unlock", "revoke:unlockOff", "revoke:tokens", "replug"], "VerifyStop without the claim"],
    // The fifth no-match ended the read inside fprintd's signal, and the
    // backend then restarted it all the same, after the clean-up had begun:
    // its VerifyStop came after the Release (found in this change's own
    // first version of the fix, not on 203a2e69).
    [15293, ["verify:unlock", "revoke:unlockOn", "replug", "revoke:unlockOn"], "VerifyStop without the claim"],
    // A restart between the reader's delete and the save kept a finger
    // whose print was gone; enrolling then reused its handle.
    [610, ["enroll", "cancelVerify:prompt", "remove", "restart"], "two fingers share a print"],
    // Unplugged and plugged back: the cached device was gone for good.
    [5, ["enroll", "unplug"], "could not enrol afterwards"],
    // Found on 64f2d854 with the liveness check (checkLive) and refused
    // Stops. Codex 4735306654: a no-match's restart failed (its VerifyStart,
    // or its VerifyStop) and was only logged; the read stayed live and
    // claimed, reading nothing, and its caller never heard it end.
    [84, ["passcodeChange", "restart", "passcodeSet", "revoke:tokens", "enroll", "remove", "verify:prompt"], "verify:prompt is live but the reader is idle"],
    [1130, ["cancelVerify:prompt", "passcodeEntered", "verify:unlock", "remove", "replug", "verify:unlock"], "verify:unlock is live but the reader is verify, finished"],
    // The device lock service failing outright: authorize rejected, so the
    // bus never answered it (service.js answers what a method resolves).
    [16, ["cancelEnroll", "enroll", "verify:unlock", "remove", "enroll"], "authorize rejected"]
];

describe("every interleaving keeps the service's invariants", () => {
    it.each(REGRESSIONS)("seed %i %j (it was: %s)", async (seed, ops) => {
        const w = await attempt(seed, ops);
        expect(w.violations, w.violations.join("; ") + "\n" + w.trace.join("\n")).toEqual([]);
    });

    it("seeded sequences", async () => {
        const one = process.env.BIO_SEED;
        const count = Number(process.env.BIO_SEQUENCES || 2000);
        const seeds = one ? [Number(one)] : Array.from({ length: count }, (_, i) => i + 1);
        const failures: string[] = [];
        // BIO_TALLY=1: every seed run, the kinds of violation counted.
        if (process.env.BIO_TALLY) {
            const kinds = new Map<string, number[]>();
            const cover = new Map<string, number>();
            for (const seed of seeds) {
                const w = await attempt(seed, makeOps(seed));
                w.reached().forEach((k: string) => cover.set(k, (cover.get(k) || 0) + 1));
                new Set(w.violations.map(kind)).forEach((k) => {
                    kinds.set(k, [...(kinds.get(k) || []), seed]);
                });
            }
            console.log("reached: " + [...cover].map(([k, n]) => k + " " + n).join(", "));
            console.log([...kinds].map(([k, s]) => s.length + "  " + k + "  e.g. seeds " + s.slice(0, 5).join(",")).join("\n"));
        }
        for (const seed of seeds) {
            const r = await check(seed, makeOps(seed));
            if (r) failures.push(r);
            if (failures.length >= 3) break;
        }
        expect(failures.length, failures.join("\n\n")).toBe(0);
    }, 600_000);
});
