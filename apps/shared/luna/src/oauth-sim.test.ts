// @vitest-environment jsdom
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The simulator's OAuth service (runtime/phoenix-runtime.js, block
// "OAuth"): the same oauthservice.js and signincard.js as a device's, with
// the simulator's ways in: the browser sheet (the default), the Sign In
// card (oauthUseCard(true)), and the card a relay sign-in takes whatever
// the flag (its redirect is the loopback address). cancel {} closes the
// one this sign-in opened, whichever it is (Codex on #117: with the sheet,
// and with a relay sign-in's card, it answered CANCELED and left the
// provider's page open).

/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { webcrypto } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../../../..");
const SERVICE_DIR = "/usr/palm/services/org.webosphoenix.service.oauth/";
const OWNER = "org.webosphoenix.settings";
const CARD_APP = "org.webosphoenix.signin";
const host: { type: string; payload: any }[] = [];
let rt: any;

beforeAll(() => {
    const w = window as any;
    if (!w.crypto || !w.crypto.subtle) Object.defineProperty(w, "crypto", { configurable: true, value: webcrypto });
    w.phoenixHost = { postToHost: (type: string, payload: any) => host.push({ type, payload }) };
    new Function(readFileSync(resolve(REPO, "runtime/phoenix-runtime.js"), "utf8")).call(window);
    const ps = w.PalmSystem;
    const own = ps.getResource.bind(ps);
    ps.getResource = (p: string) => {
        if (p.indexOf(SERVICE_DIR) === 0) {
            const f = resolve(REPO, "services/oauth", p.slice(SERVICE_DIR.length));
            return existsSync(f) ? readFileSync(f, "utf8") : undefined;
        }
        return own(p);
    };
    ps.appIdentifier = OWNER;
    rt = w.__phoenixRuntime;
});

beforeEach(() => {
    host.length = 0;
    rt.oauthUseCard(false);
});

function call(method: string, params: any): Promise<any> {
    return new Promise((done) => {
        const b = new (window as any).PalmServiceBridge();
        b.onservicecallback = (json: string) => done(JSON.parse(json));
        b.call("luna://org.webosphoenix.service.oauth/" + method, JSON.stringify(params));
    });
}
const until = async (fn: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 10));
    }
};
const sheet = () => document.querySelector("iframe[data-phoenix-sheet=signin]");
const launches = () => host.filter((m) => m.type === "launch" && m.payload.id === CARD_APP);
const cardPending = () => JSON.parse(localStorage.getItem("phoenix:oauth:cardPending") || "null");
const SIGN_IN = { authorizationEndpoint: "https://id.example/authorize", tokenEndpoint: "https://id.example/token", clientId: "phoenix" };

describe("the simulator's sign-in, cancelled", () => {
    it("the browser sheet (the default) closes on cancel {}", async () => {
        const a = call("authorize", SIGN_IN);
        await until(() => !!sheet());
        expect(rt.sheetOpen()).toBe(true);
        expect(await call("cancel", {})).toMatchObject({ returnValue: true, canceled: true });
        expect(await a).toMatchObject({ returnValue: false, errorCode: "CANCELED" });
        expect(sheet()).toBeNull();
        expect(rt.sheetOpen()).toBe(false);
        expect(launches()).toHaveLength(0);
    });

    it("a relay sign-in's card closes on cancel {} although the card is not the default", async () => {
        const a = call("authorize", { authorizationEndpoint: "https://id.example/authorize", clientId: "phoenix", relay: "example" });
        await until(() => launches().length === 1);
        expect(sheet()).toBeNull();
        expect(cardPending()).not.toBeNull();
        expect(await call("cancel", {})).toMatchObject({ canceled: true });
        expect(await a).toMatchObject({ returnValue: false, errorCode: "CANCELED" });
        expect(cardPending()).toBeNull();                       // the card's close: its address gone
    });

    it("the card (oauthUseCard) still closes on cancel {}", async () => {
        rt.oauthUseCard(true);
        const a = call("authorize", SIGN_IN);
        await until(() => launches().length === 1);
        expect(await call("cancel", {})).toMatchObject({ canceled: true });
        expect(await a).toMatchObject({ errorCode: "CANCELED" });
        expect(cardPending()).toBeNull();
    });

    it("cancelling one caller's sign-in on the sheet leaves another's card open", async () => {
        const ps = (window as any).PalmSystem;
        ps.appIdentifier = "com.example.other";
        const relay = call("authorize", { authorizationEndpoint: "https://id.example/authorize", clientId: "phoenix", relay: "example" });
        ps.appIdentifier = OWNER;
        await until(() => launches().length === 1);
        const mine = call("authorize", SIGN_IN);
        await until(() => !!sheet());
        expect(await call("cancel", {})).toMatchObject({ canceled: true });
        expect(await mine).toMatchObject({ errorCode: "CANCELED" });
        expect(sheet()).toBeNull();
        expect(cardPending()).not.toBeNull();                   // the other's card is still there
        rt.oauthCardEvent({ type: "closed" });
        expect(await relay).toMatchObject({ errorCode: "CANCELED" });
    });

    it("the sheet closed by the user ends the sign-in as CANCELED, and cancel {} then finds nothing", async () => {
        const a = call("authorize", SIGN_IN);
        await until(() => !!sheet());
        const frame = sheet() as HTMLIFrameElement;
        // The sheet's own Cancel ("done" without a redirect).
        const id = JSON.parse(decodeURIComponent(/launchParams=([^&]*)/.exec(frame.getAttribute("src") || "")![1])).id;
        window.dispatchEvent(new MessageEvent("message", { data: { phoenixSheet: id, type: "done", result: { action: "cancel" } } }));
        expect(await a).toMatchObject({ errorCode: "CANCELED" });
        expect(sheet()).toBeNull();
        expect(await call("cancel", {})).toMatchObject({ canceled: false });
    });
});
