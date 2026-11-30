// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.oauth as a device runs it (device.js): the
// loopback listener on 127.0.0.1 for real, the sealed key store in a
// temporary folder, a fake provider (test/fake-provider.cjs) over HTTP,
// and a Sign In card played by a "browser" that asks pending for the
// address, loads the provider's page, presses Allow (or Deny) and follows
// the redirect to the listener. PKCE and state, the listener's rules,
// cancel, timeout, a second sign-in, refresh, revocation, encryption at
// rest, the old plain file moved in, wipe.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as http from "node:http";
import * as net from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(__filename);
const { createDeviceOAuth, FIXED_PORT, SIGNIN_APP } = require("./device.js");
const { createFakeProvider } = require("./test/fake-provider.cjs");
const { freeFixedPort } = require("./test/fixed-port.cjs");
const { createLoopback, isLoopback } = require("./loopback.js");
const { createFileKeyStore } = require("./keystore.js");
const synckit = require("../../apps/shared/synckit/src/index.js");

const OWNER = "org.webosphoenix.service.test";

function get(url: string, opts: { method?: string; body?: string } = {}): Promise<{ status: number; headers: any; body: string }> {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || "GET",
                                   headers: opts.body ? { "content-type": "application/x-www-form-urlencoded" } : {} }, (res) => {
            let b = "";
            res.on("data", (d) => { b += d; });
            res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: b }));
        });
        req.on("error", reject);
        req.end(opts.body || "");
    });
}

function portOpen(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const s = net.connect(port, "127.0.0.1");
        s.on("connect", () => { s.destroy(); resolve(true); });
        s.on("error", () => resolve(false));
    });
}

// The user in the card: the provider's page, Allow or Deny, the redirect.
async function press(url: string, decision: "allow" | "deny") {
    const page = await get(url);
    expect(page.status, page.body).toBe(200);
    const fields: Record<string, string> = {};
    for (const m of page.body.matchAll(/name="([^"]+)" value="([^"]*)"/g)) fields[m[1]] = m[2].replace(/&amp;/g, "&").replace(/&quot;/g, "\"");
    fields.decision = decision;
    const r = await get(new URL("/authorize", url).toString(), { method: "POST", body: new URLSearchParams(fields).toString() });
    expect(r.status).toBe(302);
    return r.headers.location as string;
}

let dir = "";
let provider: any;
let world: any;

function makeWorld(opts: any = {}) {
    const launches: any[] = [];
    const closes: number[] = [];
    const bars: any[] = [];
    const w: any = { launches, closes, bars, now: 1_000_000, decision: "allow", auto: true, seen: [] as string[] };
    w.device = createDeviceOAuth({
        request: synckit.createRequest({ userAgent: "test" }),
        fs, path, crypto, http, dir,
        launchCard: async (params: any) => {
            launches.push(params);
            if (!w.auto) return { returnValue: true };
            // The card's page: the address, then the provider's page.
            setTimeout(async () => {
                const r = await w.device.methods.pending({ session: params.session }, SIGNIN_APP);
                if (!r.returnValue) return;
                w.seen.push(r.url);
                const back = await press(r.url, w.decision);
                w.lastRedirect = back;
                const answer = await get(back);
                w.answer = answer;
            }, 0);
            return { returnValue: true };
        },
        closeCard: async () => { closes.push(Date.now()); },
        bar: (info: any) => bars.push(info),
        mayWipe: (c: string) => c === "com.palm.systemmanager",
        now: () => w.now,
        timeoutMs: opts.timeoutMs,
        fixedPort: opts.fixedPort,
        relay: opts.relay
    });
    w.m = w.device.methods;
    return w;
}

function authorizeParams(extra: any = {}) {
    return Object.assign({ authorizationEndpoint: provider.authorizationEndpoint, tokenEndpoint: provider.tokenEndpoint,
                           revocationEndpoint: provider.revocationEndpoint, clientId: provider.clientId, scope: "files.read",
                           redirectUri: "http://127.0.0.1/oauth/callback" }, extra);
}

beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-oauth-"));
    provider = await createFakeProvider({ redirectUris: ["http://127.0.0.1/oauth/callback"] }).start(0);
    world = makeWorld();
});
afterEach(async () => {
    await provider.stop();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("the sign-in through the Sign In card", () => {
    it("signs in with PKCE S256 and state, on an ephemeral loopback port, and keeps the token sealed", async () => {
        const r = await world.m.authorize(authorizeParams(), OWNER);
        expect(r.returnValue, JSON.stringify(r)).toBe(true);
        expect(r.keyId).toMatch(/^[A-Za-z0-9_-]{20,}$/);
        // The card: launched with the session only; the address came from pending.
        expect(world.launches).toHaveLength(1);
        expect(Object.keys(world.launches[0])).toEqual(["session"]);
        const auth = new URL(world.seen[0]);
        const redirect = auth.searchParams.get("redirect_uri")!;
        expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
        expect(Number(new URL(redirect).port)).toBeGreaterThan(0);
        expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
        expect(auth.searchParams.get("state")!.length).toBeGreaterThanOrEqual(20);
        // The exchange carried the verifier whose S256 the challenge was (the provider checked it).
        const tr = provider.state().tokenRequests[0];
        expect(tr.grant_type).toBe("authorization_code");
        expect(tr.redirect_uri).toBe(redirect);
        expect(tr.code_verifier.length).toBeGreaterThanOrEqual(43);
        // The listener answered the card, then closed; the card was closed; the bar went.
        expect(world.answer.status).toBe(200);
        expect(world.answer.body).toContain("Signed in");
        expect(world.answer.body).not.toMatch(/code-|at-/);
        expect(await portOpen(Number(new URL(redirect).port))).toBe(false);
        expect(world.closes.length).toBe(1);
        expect(world.bars[0]).toMatchObject({ appId: SIGNIN_APP, host: "127.0.0.1:" + new URL(provider.base).port, secure: false });
        expect(world.bars[world.bars.length - 1]).toBeNull();
        // The token: to its owner only; not on disk in the clear.
        const t = await world.m.token({ keyId: r.keyId }, OWNER);
        expect(t.accessToken).toMatch(/^at-/);
        expect((await world.m.token({ keyId: r.keyId }, "org.webosphoenix.someoneelse")).errorCode).toBe("PERMISSION_DENIED");
        expect((await world.m.token({ keyId: r.keyId }, SIGNIN_APP)).errorCode).toBe("PERMISSION_DENIED");
        const sealed = fs.readFileSync(path.join(dir, "keys.enc"), "utf8");
        expect(sealed).not.toContain(t.accessToken);
        expect(sealed).not.toContain("rt-");
        expect(JSON.parse(sealed)).toMatchObject({ v: 1, alg: "A256GCM", key: "file" });
        expect(fs.statSync(path.join(dir, "keys.enc")).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.join(dir, "master.key")).mode & 0o777).toBe(0o600);
        expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    });

    it("listens on the fixed port when the redirect names it (providers that match exactly)", async () => {
        await provider.stop();
        const port = await freeFixedPort(net);
        provider = await createFakeProvider({ redirectUris: ["http://127.0.0.1:" + port + "/oauth/callback"], exactRedirect: true }).start(0);
        world = makeWorld({ fixedPort: port });
        const ru = await world.m.redirectUri({}, OWNER);
        expect(ru).toMatchObject({ redirectUri: "http://127.0.0.1/oauth/callback", fixedRedirectUri: "http://127.0.0.1:" + port + "/oauth/callback" });
        const r = await world.m.authorize(authorizeParams({ redirectUri: ru.fixedRedirectUri }), OWNER);
        expect(r.returnValue, JSON.stringify(r)).toBe(true);
        expect(new URL(world.seen[0]).searchParams.get("redirect_uri")).toBe("http://127.0.0.1:" + port + "/oauth/callback");
        expect(FIXED_PORT).toBeGreaterThan(1024);
    });

    it("refuses a redirect the device cannot receive", async () => {
        for (const bad of ["https://example.org/callback", "http://localhost/oauth/callback", "http://127.0.0.1/other", "http://10.0.0.2/oauth/callback"]) {
            const r = await world.m.authorize(authorizeParams({ redirectUri: bad }), OWNER);
            expect(r.errorCode, bad).toBe("BAD_PARAMS");
        }
        expect(world.launches).toHaveLength(0);
    });

    it("ACCESS_DENIED when the user denies on the provider's page", async () => {
        world.decision = "deny";
        const r = await world.m.authorize(authorizeParams(), OWNER);
        expect(r.errorCode).toBe("ACCESS_DENIED");
        expect(provider.state().tokenRequests).toHaveLength(0);
    });

    it("CANCELED when the user closes the card, and the listener goes", async () => {
        world.auto = false;
        const p = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        const pending = await world.m.pending({ session: world.launches[0].session }, SIGNIN_APP);
        const port = Number(new URL(new URL(pending.url).searchParams.get("redirect_uri")!).port);
        expect(await portOpen(port)).toBe(true);
        world.device.card.appClosed();
        const r = await p;
        expect(r.errorCode).toBe("CANCELED");
        expect(await portOpen(port)).toBe(false);
        // Closed by the user: the service does not close it again.
        expect(world.closes).toHaveLength(0);
        // The session is over: the card's page gets nothing.
        expect((await world.m.pending({ session: world.launches[0].session }, SIGNIN_APP)).errorCode).toBe("NOT_FOUND");
    });

    // Settings' Cancel while the card is open (the Phoenix Account's browser
    // sign-in: accountservice.js cancelSignIn): it ends now, the card closes,
    // and an Allow pressed in it afterwards reaches nothing.
    it("cancel ends the caller's sign-in as CANCELED and closes its card; another caller's is not touched", async () => {
        world.auto = false;
        const p = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        expect(await world.m.cancel({}, "org.webosphoenix.someoneelse")).toEqual({ returnValue: true, canceled: false });
        const pending = await world.m.pending({ session: world.launches[0].session }, SIGNIN_APP);
        expect(pending.returnValue).toBe(true);
        expect(await world.m.cancel({}, OWNER)).toEqual({ returnValue: true, canceled: true });
        const r = await p;
        expect(r.errorCode).toBe("CANCELED");
        expect(world.closes).toHaveLength(1);
        const port = Number(new URL(new URL(pending.url).searchParams.get("redirect_uri")!).port);
        expect(await portOpen(port)).toBe(false);
        expect((await world.m.pending({ session: world.launches[0].session }, SIGNIN_APP)).errorCode).toBe("NOT_FOUND");
        expect(provider.state().tokenRequests).toHaveLength(0);
        expect(await world.m.cancel({}, OWNER)).toEqual({ returnValue: true, canceled: false });
    });

    // Codex on #117: a cancel while authorize was still opening its
    // listener or computing the PKCE digest found nothing to cancel, and the
    // card launched afterwards all the same.
    it("cancel during the sign-in's set-up ends it before any card opens", async () => {
        world.auto = false;
        const p = world.m.authorize(authorizeParams(), OWNER);
        const c = world.m.cancel({}, OWNER);
        expect(await c).toEqual({ returnValue: true, canceled: true });
        expect((await p).errorCode).toBe("CANCELED");
        await new Promise((r) => setTimeout(r, 40));
        expect(world.launches).toHaveLength(0);
        expect(world.device.card.current()).toBeNull();
        expect(await world.m.cancel({}, OWNER)).toEqual({ returnValue: true, canceled: false });
    });

    // The network gone when the code is exchanged: said as such, not as an
    // unknown error with a socket's words.
    it("CONNECTION_FAILED when the token endpoint cannot be reached", async () => {
        const tokenEndpoint = provider.tokenEndpoint;
        world = makeWorld();
        const real = world.device.methods;
        await provider.stop();
        provider = await createFakeProvider({ redirectUris: ["http://127.0.0.1/oauth/callback"] }).start(0);
        const r = await real.authorize(authorizeParams({ tokenEndpoint }), OWNER);
        expect(r).toMatchObject({ returnValue: false, errorCode: "CONNECTION_FAILED" });
        expect(r.errorText).toMatch(/^Cannot reach 127\.0\.0\.1:\d+/);
    });

    it("TIMEOUT when nothing comes back, and the card is closed", async () => {
        world = makeWorld({ timeoutMs: 60 });
        world.auto = false;
        const r = await world.m.authorize(authorizeParams(), OWNER);
        expect(r.errorCode).toBe("TIMEOUT");
        expect(world.closes).toHaveLength(1);
    });

    it("pending answers the Sign In card only, for its own session", async () => {
        world.auto = false;
        const p = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        const session = world.launches[0].session;
        expect((await world.m.pending({ session }, "com.example.app")).errorCode).toBe("PERMISSION_DENIED");
        expect((await world.m.pending({ session: "guess" }, SIGNIN_APP)).errorCode).toBe("NOT_FOUND");
        const ok = await world.m.pending({ session }, SIGNIN_APP);
        expect(ok).toMatchObject({ returnValue: true, secure: false });
        expect(ok.url.indexOf(provider.authorizationEndpoint)).toBe(0);
        world.device.card.appClosed();
        await p;
    });

    it("a second sign-in replaces the open one once its card has gone", async () => {
        world.auto = false;
        const first = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        world.auto = true;
        const second = world.m.authorize(authorizeParams(), OWNER);
        expect((await first).errorCode).toBe("CANCELED");
        // The first card's close event: the second card is launched after it.
        await new Promise((r) => setTimeout(r, 20));
        expect(world.launches).toHaveLength(1);
        world.device.card.appClosed();
        const r = await second;
        expect(r.returnValue, JSON.stringify(r)).toBe(true);
        expect(world.launches).toHaveLength(2);
    });

    // Codex on #117: a sign-in cancelled while it waited for the previous
    // card to close still launched its card once that one had gone.
    it("a sign-in cancelled while it waits for the previous card never opens", async () => {
        world.auto = false;
        const first = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        const second = world.m.authorize(authorizeParams(), OWNER);
        expect((await first).errorCode).toBe("CANCELED");
        await new Promise((r) => setTimeout(r, 20));
        expect(world.launches).toHaveLength(1);
        expect(await world.m.cancel({}, OWNER)).toMatchObject({ returnValue: true });
        world.device.card.appClosed();
        expect((await second).errorCode).toBe("CANCELED");
        await new Promise((r) => setTimeout(r, 30));
        expect(world.launches).toHaveLength(1);
        expect(world.device.card.current()).toBeNull();
    });

    it("a 401_UNAUTHORIZED when the code is not accepted", async () => {
        // The provider's answer reaches the listener, but the exchange fails (the code used up).
        world.auto = false;
        const p = world.m.authorize(authorizeParams(), OWNER);
        await new Promise((r) => setTimeout(r, 30));
        const pend = await world.m.pending({ session: world.launches[0].session }, SIGNIN_APP);
        const back = await press(pend.url, "allow");
        const u = new URL(back);
        u.searchParams.set("code", "code-forged");
        await get(u.toString());
        expect((await p).errorCode).toBe("401_UNAUTHORIZED");
    });
});

describe("the loopback listener", () => {
    it("binds 127.0.0.1 only, ignores other paths and other states, answers once", async () => {
        const lb = createLoopback({ http });
        const l = await lb.open({ state: "s1" });
        expect(l.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
        expect((await get("http://127.0.0.1:" + l.port + "/favicon.ico")).status).toBe(404);
        expect((await get(l.redirectUri + "?code=x&state=other")).status).toBe(400);
        const ok = await get(l.redirectUri + "?code=abc&state=s1");
        expect(ok.status).toBe(200);
        expect(ok.headers["cache-control"]).toBe("no-store");
        expect(await l.result).toBe("/oauth/callback?code=abc&state=s1");
        await new Promise((r) => setTimeout(r, 20));
        expect(await portOpen(l.port)).toBe(false);
    });

    it("an error from the provider (RFC 6749 4.1.2.1) ends the wait too, and the page does not say signed in", async () => {
        const lb = createLoopback({ http });
        const l = await lb.open({ state: "s2" });
        const answer = await get(l.redirectUri + "?error=unauthorized_client&error_description=No&state=s2");
        expect(answer.status).toBe(200);
        expect(answer.body).not.toContain("Signed in");
        expect(answer.body).toContain("did not finish");
        expect(await l.result).toBe("/oauth/callback?error=unauthorized_client&error_description=No&state=s2");
    });

    it("close() ends it with null; a busy fixed port is BUSY", async () => {
        const lb = createLoopback({ http });
        const a = await lb.open({ state: "s" });
        await expect(lb.open({ port: a.port, state: "t" })).rejects.toMatchObject({ errorCode: "BUSY" });
        a.close();
        expect(await a.result).toBeNull();
    });

    it("knows its addresses", () => {
        expect(isLoopback("http://127.0.0.1/oauth/callback")).toBe(true);
        expect(isLoopback("http://127.0.0.1:5000/oauth/callback")).toBe(true);
        expect(isLoopback("https://127.0.0.1/oauth/callback")).toBe(false);
        expect(isLoopback("http://127.0.0.1.evil.example/oauth/callback")).toBe(false);
        expect(isLoopback("http://user@127.0.0.1/oauth/callback")).toBe(false);
    });
});

describe("tokens", () => {
    it("refreshes an expired token with the refresh token", async () => {
        await provider.stop();
        provider = await createFakeProvider({ expiresIn: 120 }).start(0);
        const r = await world.m.authorize(authorizeParams(), OWNER);
        const first = await world.m.token({ keyId: r.keyId }, OWNER);
        world.now += 3600 * 1000;
        const second = await world.m.token({ keyId: r.keyId }, OWNER);
        expect(second.returnValue).toBe(true);
        expect(second.accessToken).not.toBe(first.accessToken);
        expect(provider.state().refreshed).toBe(1);
        expect(provider.state().tokenRequests[1].grant_type).toBe("refresh_token");
        // A refresh token the provider no longer takes: 401_UNAUTHORIZED (sign in again).
        provider.dropRefreshTokens();
        world.now += 3600 * 1000;
        expect((await world.m.token({ keyId: r.keyId }, OWNER)).errorCode).toBe("401_UNAUTHORIZED");
    });

    it("renews a token before it expires when asked (refresh: the provider refused the one kept)", async () => {
        const r = await world.m.authorize(authorizeParams(), OWNER);
        const first = await world.m.token({ keyId: r.keyId }, OWNER);
        const same = await world.m.token({ keyId: r.keyId }, OWNER);
        expect(same.accessToken).toBe(first.accessToken);
        const renewed = await world.m.token({ keyId: r.keyId, refresh: true }, OWNER);
        expect(renewed.returnValue).toBe(true);
        expect(renewed.accessToken).not.toBe(first.accessToken);
        expect(provider.state().tokenRequests.at(-1).grant_type).toBe("refresh_token");
        // Only its owner.
        expect((await world.m.token({ keyId: r.keyId, refresh: true }, "org.webosphoenix.someoneelse")).errorCode).toBe("PERMISSION_DENIED");
    });

    it("forget revokes the token at the provider and deletes the key", async () => {
        const r = await world.m.authorize(authorizeParams(), OWNER);
        const t = await world.m.token({ keyId: r.keyId }, OWNER);
        expect((await world.m.forget({ keyId: r.keyId }, "org.webosphoenix.someoneelse")).errorCode).toBe("PERMISSION_DENIED");
        expect((await world.m.forget({ keyId: r.keyId }, OWNER)).returnValue).toBe(true);
        expect(provider.state().revoked).toContain(t.accessToken);
        expect(provider.state().revoked.some((x: string) => /^rt-/.test(x))).toBe(true);
        expect(provider.tokenLive(t.accessToken)).toBe(false);
        expect((await world.m.token({ keyId: r.keyId }, OWNER)).errorCode).toBe("NOT_FOUND");
    });

    it("forget with revoke: false deletes the key and leaves the token valid at the provider (Google ends the whole grant)", async () => {
        const r = await world.m.authorize(authorizeParams(), OWNER);
        const t = await world.m.token({ keyId: r.keyId }, OWNER);
        const before = provider.state().revoked.length;
        expect((await world.m.forget({ keyId: r.keyId, revoke: false }, OWNER)).returnValue).toBe(true);
        expect(provider.state().revoked.length).toBe(before);
        expect(provider.tokenLive(t.accessToken)).toBe(true);
        expect((await world.m.token({ keyId: r.keyId }, OWNER)).errorCode).toBe("NOT_FOUND");
    });

    it("client registrations are sealed too, and only their owner reads them", async () => {
        await world.m.client({ name: "mastodon.example", value: { clientId: "cid", clientSecret: "very-secret-value" } }, OWNER);
        expect((await world.m.client({ name: "mastodon.example" }, OWNER)).value.clientSecret).toBe("very-secret-value");
        expect((await world.m.client({ name: "mastodon.example", owner: OWNER }, "com.example.page")).errorCode).toBe("PERMISSION_DENIED");
        expect(fs.readFileSync(path.join(dir, "keys.enc"), "utf8")).not.toContain("very-secret-value");
    });
});

describe("Phoenix's token relay", () => {
    // The relay as the account service and the server do it: the code and
    // verifier from the device, the client secret added there.
    const SECRET = "box-secret-only-on-the-server";
    function relayTo(calls: any[]) {
        return async (p: any) => {
            calls.push(p);
            const form = p.step === "exchange"
                ? { grant_type: "authorization_code", code: p.code, code_verifier: p.codeVerifier, redirect_uri: p.redirectUri }
                : { grant_type: "refresh_token", refresh_token: p.refreshToken };
            const res = await get(provider.tokenEndpoint, { method: "POST", body: new URLSearchParams({ ...form, client_id: provider.clientId, client_secret: SECRET }).toString() });
            const b = JSON.parse(res.body);
            if (res.status !== 200) return { returnValue: false, errorCode: "PROVIDER_REFUSED", errorText: "The provider refused the grant." };
            return { returnValue: true, accessToken: b.access_token, refreshToken: b.refresh_token || null, tokenType: b.token_type, expiresIn: b.expires_in, scope: b.scope };
        };
    }

    it("signs in with the device's PKCE and loopback redirect, the secret only on the relay, and refreshes there", async () => {
        await provider.stop();
        provider = await createFakeProvider({ clientSecret: SECRET, expiresIn: 120 }).start(0);
        const calls: any[] = [];
        world = makeWorld({ relay: relayTo(calls) });
        expect((await world.m.redirectUri({}, OWNER)).relay).toBe(true);
        const r = await world.m.authorize(authorizeParams({ tokenEndpoint: undefined, relay: "box" }), OWNER);
        expect(r).toMatchObject({ returnValue: true, keyId: expect.any(String) });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ provider: "box", step: "exchange", code: expect.stringMatching(/^code-/),
                                         codeVerifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), redirectUri: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/) });
        // The challenge the page was given is the verifier the relay was handed.
        const challenge = provider.state().authorizeRequests[0].code_challenge;
        expect(crypto.createHash("sha256").update(calls[0].codeVerifier).digest("base64url")).toBe(challenge);
        expect(JSON.stringify(calls)).not.toContain(SECRET);
        const first = await world.m.token({ keyId: r.keyId }, OWNER);
        world.now += 3600 * 1000;
        const second = await world.m.token({ keyId: r.keyId }, OWNER);
        expect(second.accessToken).not.toBe(first.accessToken);
        expect(calls[1]).toMatchObject({ provider: "box", step: "refresh", refreshToken: expect.stringMatching(/^rt-/) });
        expect(provider.state().refreshed).toBe(1);
        // Nothing to revoke without the secret: the key goes, the provider is not asked.
        expect((await world.m.forget({ keyId: r.keyId }, OWNER)).returnValue).toBe(true);
        expect(provider.state().revoked).toEqual([]);
    });

    it("a refusal there is 401_UNAUTHORIZED; no relay in this build is NOT_AVAILABLE; no secret is sent from the device", async () => {
        await provider.stop();
        provider = await createFakeProvider({ clientSecret: SECRET }).start(0);
        const refused = makeWorld({ relay: async () => ({ returnValue: false, errorCode: "PROVIDER_REFUSED", errorText: "The provider refused the grant." }) });
        expect((await refused.m.authorize(authorizeParams({ relay: "box" }), OWNER)).errorCode).toBe("401_UNAUTHORIZED");
        const unknown = makeWorld({ relay: async () => ({ returnValue: false, errorCode: "UNKNOWN_PROVIDER", errorText: "no" }) });
        expect((await unknown.m.authorize(authorizeParams({ relay: "box" }), OWNER)).errorCode).toBe("NOT_AVAILABLE");
        const none = makeWorld();
        expect((await none.m.redirectUri({}, OWNER)).relay).toBe(false);
        expect((await none.m.authorize(authorizeParams({ relay: "box" }), OWNER)).errorCode).toBe("NOT_AVAILABLE");
        expect((await none.m.authorize(authorizeParams({ relay: "https://evil.example/" }), OWNER)).errorCode).toBe("BAD_PARAMS");
        // Without the relay the provider refuses the device's own exchange (it has no secret).
        expect((await none.m.authorize(authorizeParams(), OWNER)).errorCode).toBe("401_UNAUTHORIZED");
    });
});

// Codex on #122: in the simulator's default sheet the redirect is the share
// sheet's signed-in.html, which the relay refuses (it takes only
// http://127.0.0.1[:port]/oauth/callback). A relay sign-in must come back to
// the loopback address wherever the environment offers one.
describe("a relay sign-in's redirect", () => {
    it("is the environment's relay redirect, and the environment is told it is a relay sign-in", async () => {
        const { createOAuthService } = require("./oauthservice.js");
        const seen: any[] = [];
        const env: any = {
            redirectUri: "/usr/palm/applications/org.webosphoenix.sharesheet/signed-in.html",
            relayRedirectUri: "http://127.0.0.1/oauth/callback",
            redirect: (requested: string, opts: any) => { seen.push({ requested, relay: opts && opts.relay }); return Promise.resolve({ redirectUri: "http://127.0.0.1:50000/oauth/callback" }); },
            sheet: () => Promise.resolve(null),
            relay: async () => ({ returnValue: true }),
            keystore: { get: async () => undefined, put: async () => {}, del: async () => {} },
            crypto: { randomBytes: (n: number) => crypto.randomBytes(n), sha256: async (b: Uint8Array) => crypto.createHash("sha256").update(b).digest() },
            request: async () => ({ status: 500, body: "" }),
        };
        const m = createOAuthService(env);
        await m.authorize(authorizeParams({ tokenEndpoint: undefined, relay: "box", redirectUri: undefined }), OWNER);
        expect(seen[0]).toEqual({ requested: "http://127.0.0.1/oauth/callback", relay: true });
        // Without the relay, the environment's own redirect, as before.
        await m.authorize(authorizeParams({ redirectUri: undefined }), OWNER);
        expect(seen[1]).toEqual({ requested: env.redirectUri, relay: false });
    });
});

describe("Phoenix's token relay when it fails", () => {
    const SECRET = "box-secret-only-on-the-server";
    // A relay that answers as the account service does, once signed in: `next` decides each refresh.
    async function signedIn(next: { reply?: any; wait?: Promise<any> }) {
        await provider.stop();
        provider = await createFakeProvider({ clientSecret: SECRET, expiresIn: 120 }).start(0);
        const calls: any[] = [];
        const w = makeWorld({ relay: async (p: any) => {
            calls.push(p);
            if (p.step === "exchange") return { returnValue: true, accessToken: "at-1", refreshToken: "rt-1", tokenType: "Bearer", expiresIn: 120, scope: "files.read" };
            if (next.wait) await next.wait;
            return next.reply;
        } });
        const r = await w.m.authorize(authorizeParams({ tokenEndpoint: undefined, relay: "box" }), OWNER);
        expect(r.returnValue, JSON.stringify(r)).toBe(true);
        w.now += 3600 * 1000;
        return { w, keyId: r.keyId as string, calls };
    }

    it("a busy relay (429) is 503_SERVICE_UNAVAILABLE with the time to try again, and the key is kept", async () => {
        const { w, keyId } = await signedIn({ reply: { returnValue: false, errorCode: "RATE_LIMITED", errorText: "Too Many Requests", retryAfter: 42 } });
        const r = await w.m.token({ keyId }, OWNER);
        expect(r).toMatchObject({ returnValue: false, errorCode: "503_SERVICE_UNAVAILABLE", retryAt: w.now + 42000 });
        expect(r.errorText).toMatch(/busy.*try(ing)? again/i);
        // Without a Retry-After: a minute.
        const { w: w2, keyId: k2 } = await signedIn({ reply: { returnValue: false, errorCode: "RATE_LIMITED", errorText: "Too Many Requests" } });
        expect(await w2.m.token({ keyId: k2 }, OWNER)).toMatchObject({ errorCode: "503_SERVICE_UNAVAILABLE", retryAt: w2.now + 60000 });
        // The server away for maintenance (503 with Retry-After): the same.
        const { w: w3, keyId: k3 } = await signedIn({ reply: { returnValue: false, errorCode: "UNAVAILABLE", errorText: "Service Unavailable", retryAfter: 300 } });
        expect(await w3.m.token({ keyId: k3 }, OWNER)).toMatchObject({ errorCode: "503_SERVICE_UNAVAILABLE", retryAt: w3.now + 300000 });
        // The key is still there with its refresh token: the next try can refresh.
        expect(await w.device.keystore.get("key:" + keyId)).toMatchObject({ relay: "box", refreshToken: "rt-1", accessToken: "at-1" });
    });

    it("a refused refresh flags the account (401_UNAUTHORIZED); an unreachable relay or provider, or Phoenix signed out, does not", async () => {
        const cases: [any, string][] = [
            [{ returnValue: false, errorCode: "PROVIDER_REFUSED", errorText: "The provider refused the grant." }, "401_UNAUTHORIZED"],
            [{ returnValue: false, errorCode: "CONNECTION_FAILED", errorText: "Cannot reach api.example (ECONNREFUSED)" }, "CONNECTION_FAILED"],
            [{ returnValue: false, errorCode: "CONNECTION_TIMEOUT", errorText: "Phoenix's token relay did not answer" }, "CONNECTION_TIMEOUT"],
            [{ returnValue: false, errorCode: "PROVIDER_UNAVAILABLE", errorText: "The provider could not be reached." }, "500_SERVER_ERROR"],
            [{ returnValue: false, errorCode: "SERVER_ERROR", errorText: "Internal Server Error" }, "500_SERVER_ERROR"],
            [{ returnValue: false, errorCode: "SIGNED_OUT", errorText: "Sign in to your Phoenix account first" }, "SIGNED_OUT"],
            [{ returnValue: false, errorCode: "DEVICE_REQUIRED", errorText: "Only a registered device signs in through the relay." }, "DEVICE_REQUIRED"],
            [{ returnValue: true }, "500_SERVER_ERROR"]
        ];
        for (const [reply, code] of cases) {
            const { w, keyId, calls } = await signedIn({ reply });
            const r = await w.m.token({ keyId }, OWNER);
            expect(r, JSON.stringify(reply)).toMatchObject({ returnValue: false, errorCode: code });
            expect(r.errorText).toContain("Phoenix's token relay");
            // Kept, to try again (or to sign in again over).
            const again = await w.m.token({ keyId }, OWNER);
            expect(again.errorCode).toBe(code);
            expect(calls.filter((c) => c.step === "refresh")).toHaveLength(2);
        }
    });

    it("an account removed while its refresh is in flight stays removed", async () => {
        let release: (v?: unknown) => void = () => {};
        const wait = new Promise((r) => { release = r; });
        const { w, keyId } = await signedIn({ wait, reply: { returnValue: true, accessToken: "at-2", refreshToken: "rt-2", tokenType: "Bearer", expiresIn: 120 } });
        const pending = w.m.token({ keyId }, OWNER);
        await new Promise((r) => setTimeout(r, 10));
        expect((await w.m.forget({ keyId }, OWNER)).returnValue).toBe(true);
        release();
        expect(await pending).toMatchObject({ returnValue: false, errorCode: "NOT_FOUND" });
        // Not written back: the tokens of the removed account are not on the device.
        expect(await w.m.token({ keyId }, OWNER)).toMatchObject({ returnValue: false, errorCode: "NOT_FOUND" });
        expect(await w.device.keystore.get("key:" + keyId)).toBeFalsy();
    });
});

describe("the key store", () => {
    it("moves the old plain keys.json in, and leaves no plain copy", async () => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "keys.json"), JSON.stringify({ "key:old": { owner: OWNER, accessToken: "plain-old-token", tokenType: "Bearer", expiresAt: 0 } }));
        const t = await world.m.token({ keyId: "old" }, OWNER);
        expect(t.accessToken).toBe("plain-old-token");
        expect(fs.existsSync(path.join(dir, "keys.json"))).toBe(false);
        expect(fs.readFileSync(path.join(dir, "keys.enc"), "utf8")).not.toContain("plain-old-token");
    });

    it("refuses a damaged or foreign store rather than overwrite it", async () => {
        const ks = createFileKeyStore({ fs, crypto, path, dir });
        await ks.put("a", { secret: "s" });
        const sealed = JSON.parse(fs.readFileSync(path.join(dir, "keys.enc"), "utf8"));
        sealed.data = Buffer.from("tampered").toString("base64");
        fs.writeFileSync(path.join(dir, "keys.enc"), JSON.stringify(sealed));
        await expect(ks.get("a")).rejects.toMatchObject({ errorCode: "KEYSTORE_DAMAGED" });
        await expect(ks.put("b", 1)).rejects.toMatchObject({ errorCode: "KEYSTORE_DAMAGED" });
        // Another device's key: the same.
        await ks.wipe();
        await ks.put("a", { secret: "s" });
        fs.writeFileSync(path.join(dir, "master.key"), crypto.randomBytes(32));
        await expect(ks.get("a")).rejects.toMatchObject({ errorCode: "KEYSTORE_DAMAGED" });
    });

    it("wipe: the system only; the store and its key are gone", async () => {
        const r = await world.m.authorize(authorizeParams(), OWNER);
        expect((await world.m.wipe({}, OWNER)).errorCode).toBe("PERMISSION_DENIED");
        expect((await world.m.wipe({}, "com.palm.systemmanager")).returnValue).toBe(true);
        expect(fs.existsSync(path.join(dir, "keys.enc"))).toBe(false);
        expect(fs.existsSync(path.join(dir, "master.key"))).toBe(false);
        expect((await world.m.token({ keyId: r.keyId }, OWNER)).errorCode).toBe("NOT_FOUND");
    });
});
