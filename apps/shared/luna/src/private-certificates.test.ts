// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Trust Always in a Private Browsing card (runtime/phoenix-runtime.js,
// BrowserAdapter's sendDialogResponse, on a phoenix:// page as phoenix-sim
// shows one): the certificate is let through for the private profile's
// life, as Trust Once is, and the site is not kept in the certificate
// store (localStorage). A normal card's Trust Always keeps it there. jsdom
// cannot have a phoenix: page, so the runtime runs with a global whose
// location says phoenix: and is otherwise the window (pagebridge.test.ts).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type PageView = HTMLObjectElement & {
    eventListener: Record<string, (...a: unknown[]) => void>;
    connectBrowserServer(): void;
    setPrivateBrowsing(on: boolean): void;
    sendDialogResponse(response: string): void;
};
type Runtime = { webViewEvent(id: string, name: string, args: unknown[]): void };
const rt = () => (window as unknown as { __phoenixRuntime: Runtime }).__phoenixRuntime;

// A self-signed certificate for private.example (made for this test).
const PEM = `-----BEGIN CERTIFICATE-----
MIIBiTCCAS+gAwIBAgIUfIg1KoHAt8faX+lZfpiCn3QjBrcwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPcHJpdmF0ZS5leGFtcGxlMB4XDTI2MTEzMDAwNDg1NloXDTM2
MTEyNzAwNDg1NlowGjEYMBYGA1UEAwwPcHJpdmF0ZS5leGFtcGxlMFkwEwYHKoZI
zj0CAQYIKoZIzj0DAQcDQgAEL3mJAFPXvGEJs/tNbs0Nmpmw26roB3pKtHQAmBq6
tKy2ux/XF2non7ab+FlvvhUObEFoJ7Z9UEL8UvICT0nenaNTMFEwHQYDVR0OBBYE
FJmttUOVKLW9pi0bd2t+Y6lNw7LhMB8GA1UdIwQYMBaAFJmttUOVKLW9pi0bd2t+
Y6lNw7LhMA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhALTO4ALR
epaj8YBpF8pGvijykvxU0PUTvtgwPTCwK38+AiBrtH2XGiGlTd5dgD5S7+AaqV81
WEi4Hwn+peH3QIve2A==
-----END CERTIFICATE-----`;
const SHA256 = "331A5517BA8AEC3CE6C5C4D9D0ED27E09F2D11B22EF071C272487DB3AFEEFDD9";

beforeAll(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const src = readFileSync(resolve(__dirname, "../../../../runtime/phoenix-runtime.js"), "utf8");
    const location = { protocol: "phoenix:", href: "phoenix://rootfs/usr/palm/applications/com.palm.app.browser/index.html",
                       pathname: "/usr/palm/applications/com.palm.app.browser/index.html", host: "rootfs", hostname: "rootfs",
                       origin: "phoenix://rootfs", search: "", hash: "" };
    const global = new Proxy(window, {
        get(target, key) {
            if (key === "location") return location;
            const v = Reflect.get(target, key);
            return typeof v === "function" && typeof key === "string" && !/^[A-Z]/.test(key) ? v.bind(target) : v;
        },
        set(target, key, value) { return Reflect.set(target, key, value); },
    });
    new Function(src).call(global);
});
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function hostMessages(fn: () => void): { type: string; payload: Record<string, unknown> }[] {
    const out: { type: string; payload: Record<string, unknown> }[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((m: unknown) => {
        const s = String(m);
        if (s.startsWith("__phoenix__")) out.push(JSON.parse(s.slice(11)));
    });
    fn();
    spy.mockRestore();
    return out;
}

/** A page view that met host's self-signed certificate and was answered response. */
function answer(host: string, priv: boolean, response: string) {
    const node = document.createElement("object") as PageView;
    node.setAttribute("type", "application/x-palm-browser");
    document.body.append(node);
    let asked = "";
    node.eventListener = { serverConnected: () => {}, dialogSSLConfirm: (h: unknown) => { asked = String(h); } };
    const id = hostMessages(() => node.connectBrowserServer()).find((m) => m.payload.op === "create")!.payload.id as string;
    hostMessages(() => node.setPrivateBrowsing(priv));
    rt().webViewEvent(id, "phoenixCertificateError", [host, 1, PEM, SHA256]);
    expect(asked).toBe(host);
    return hostMessages(() => node.sendDialogResponse(response)).find((m) => m.payload.op === "dialogResponse")!.payload;
}

describe("Trust Always (the browser's SSL dialog)", () => {
    it("in a private card lets the certificate through for the private profile only: nothing in the store", () => {
        const sent = answer("secret-host.private.example", true, "1");
        expect(sent.response).toBe("2");
        expect(JSON.stringify({ ...localStorage })).not.toContain("secret-host");
    });

    it("in a normal card keeps the site in the certificate store", () => {
        const sent = answer("kept-host.private.example", false, "1");
        expect(sent.response).toBe("1");
        expect(JSON.stringify({ ...localStorage })).toContain("kept-host.private.example");
    });
});
