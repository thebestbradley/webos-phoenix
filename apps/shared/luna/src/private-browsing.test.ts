// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Private Browsing leaves nothing on disk (runtime/phoenix-runtime.js,
// BrowserAdapter's iframe engine and the download manager): a page a
// private card opens in a new card is handed over in memory, never through
// localStorage, and a private card's downloads are kept out of the stored
// download list. A normal card's handoff is in the store only until the new
// card takes it, or a minute.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call } from "./bridge";
import type { LunaReply } from "./types";

type PageView = HTMLObjectElement & {
    eventListener: Record<string, (...a: unknown[]) => void>;
    connectBrowserServer(): void;
    disconnectBrowserServer(): void;
    openURL(url: string): void;
    setPageIdentifier(id: string): void;
    setPrivateBrowsing(on: boolean): void;
};

beforeAll(() => {
    const w = window as unknown as Record<string, unknown>;
    w.phoenixHost = { postToHost: () => {} };
    new Function(readFileSync(resolve(__dirname, "../../../../runtime/phoenix-runtime.js"), "utf8")).call(window);
});
beforeEach(() => localStorage.clear());
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.textContent = "";
});

const disk = () => JSON.stringify(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));

function pageView(listener: Record<string, (...a: unknown[]) => void> = {}): PageView {
    const node = document.createElement("object") as PageView;
    node.setAttribute("type", "application/x-palm-browser");
    document.body.append(node);
    node.eventListener = listener;
    return node;
}
const frameOf = (node: PageView) => node.querySelector("iframe") as HTMLIFrameElement;
const until = async (what: () => boolean) => {
    for (let i = 0; i < 100 && !what(); i++) await new Promise((r) => setTimeout(r, 10));
    return what();
};

/** A card showing a page with a target=_blank link to url; tapping it gives the handoff's identifier. */
async function tapBlankLink(url: string, priv: boolean): Promise<string> {
    let identifier = "";
    let loaded = false;
    const node = pageView({ createPage: (id: unknown) => { identifier = String(id); }, documentLoadFinished: () => { loaded = true; } });
    node.setPrivateBrowsing(priv);
    node.connectBrowserServer();
    node.openURL("about:blank");
    expect(await until(() => loaded)).toBe(true);
    const doc = frameOf(node).contentDocument!;
    const a = doc.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.textContent = "a new card";
    doc.body.append(a);
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(identifier).toMatch(/^phoenix-frame-/);
    return identifier;
}

/** The new card's page view, connecting with the identifier: the address it goes to. */
async function newCard(identifier: string): Promise<string> {
    let connected = false;
    const node = pageView({ serverConnected: () => { connected = true; } });
    node.setPageIdentifier(identifier);
    node.connectBrowserServer();
    expect(await until(() => connected)).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    return frameOf(node).getAttribute("src") || "";
}

describe("a page opened in a new card (the iframe engine's createPage)", () => {
    it("from a private card is handed over in memory: never in localStorage", async () => {
        const url = "http://private.example/secret-page";
        const id = await tapBlankLink(url, true);
        expect(disk()).not.toContain("secret-page");
        expect(await newCard(id)).toBe(url);
        expect(disk()).not.toContain("secret-page");
        // Enyo renders the card's view again (a new <object>): it still has its page.
        expect(await newCard(id)).toBe(url);
        expect(disk()).not.toContain("secret-page");
    });

    it("from a normal card leaves the store once the new card has it", async () => {
        const url = "http://normal.example/taken-page";
        const id = await tapBlankLink(url, false);
        expect(await newCard(id)).toBe(url);
        expect(disk()).not.toContain("taken-page");
        expect(await newCard(id)).toBe(url);
    });

    it("that no card takes is gone after a minute, normal or private", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const normal = await tapBlankLink("http://normal.example/untaken-page", false);
        const priv = await tapBlankLink("http://private.example/untaken-private", true);
        expect(disk()).toContain("untaken-page");
        vi.advanceTimersByTime(60001);
        expect(disk()).not.toContain("untaken-page");
        expect(await newCard(normal)).toBe("");
        expect(await newCard(priv)).toBe("");
    });
});

describe("a private card's downloads", () => {
    it("are not in the stored download list, and are in this page's", async () => {
        vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
        const r = await call("luna://com.palm.downloadmanager/download",
                             { target: "http://private.example/private-file.pdf", phoenixPrivate: true }) as LunaReply & { ticket: number };
        expect(r.ticket).toBeGreaterThan(0);
        await new Promise((res) => setTimeout(res, 50));
        expect(disk()).not.toContain("private-file");
        const h = await call("luna://com.palm.downloadmanager/getAllHistory", {}) as LunaReply & { items: { url: string; state: string }[] };
        expect(h.items.map((i) => i.url)).toContain("http://private.example/private-file.pdf");

        await call("luna://com.palm.downloadmanager/download", { target: "http://normal.example/normal-file.pdf" });
        await new Promise((res) => setTimeout(res, 50));
        expect(disk()).toContain("normal-file");

        await call("luna://com.palm.downloadmanager/clearHistory", {});
        const after = await call("luna://com.palm.downloadmanager/getAllHistory", {}) as LunaReply & { items: unknown[] };
        expect(after.items).toEqual([]);
    });
});
