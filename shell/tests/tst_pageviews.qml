// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the browser's page views share (PageViews.js, WebAppWindow.qml):
// a page another page opened waits for its card's view by identifier; a
// host whose certificate the user let through has no padlock; Qt's
// certificate errors become the codes isis-browser's SSL dialog words
// (Browser.js:252-268).

import QtQuick
import QtTest
import "../qml/Phoenix/Sim/PageViews.js" as PageViews

Item {
    id: root

    Component { id: fakeView; QtObject { property string viewId: ""; property QtObject owner: null; property var queued: [] } }

    TestCase {
        name: "PageViews"

        function test_park() {
            const a = fakeView.createObject(root), b = fakeView.createObject(root);
            const ia = PageViews.park(a), ib = PageViews.park(b);
            verify(ia !== ib);
            verify(/^phoenix-page-\d+$/.test(ia));
            compare(PageViews.take(ib), b);
            compare(PageViews.take(ib), null, "taken once");
            compare(PageViews.take("phoenix-page-nope"), null);
            compare(PageViews.take(""), null);
            compare(PageViews.take(ia), a);
        }

        // A parked page that closed before its card came: it goes, and the
        // card that connects with its identifier closes, once.
        function test_drop() {
            const v = fakeView.createObject(root), w = fakeView.createObject(root);
            const iv = PageViews.park(v);
            verify(PageViews.drop(v));
            verify(!PageViews.drop(w), "not parked");
            compare(PageViews.take(iv), null);
            verify(PageViews.closed(iv));
            verify(!PageViews.closed(iv), "once");
            verify(!PageViews.closed("phoenix-page-nope"));
        }

        // What a parked page does waits for its card (PageViews.queue), in
        // order; the card's adapter gets it once (flush), after the state
        // the card replays itself (report(): the address, the title, the
        // padlock).
        function test_queueOrder() {
            const v = fakeView.createObject(root);
            PageViews.queue(v, "loadStarted", []);
            PageViews.queue(v, "mimeNotSupported", ["application/zip", "http://x/a.zip"]);
            PageViews.queue(v, "createPage", ["phoenix-page-9"]);
            PageViews.queue(v, "urlRedirected", ["sms:1", "c"]);
            PageViews.queue(v, "loadStopped", []);
            const out = PageViews.flush(v);
            compare(out.map((e) => e.name), ["loadStarted", "mimeNotSupported", "createPage", "urlRedirected", "loadStopped"]);
            compare(out[1].args, ["application/zip", "http://x/a.zip"]);
            compare(PageViews.flush(v), [], "delivered once");
            compare(v.queued.length, 0);
        }

        // The page's state is coalesced (the last of each); a new load
        // makes the one before it history; one-shot events all stay.
        function test_queueCoalesce() {
            const v = fakeView.createObject(root);
            PageViews.queue(v, "loadStarted", []);
            PageViews.queue(v, "loadProgressChanged", [10]);
            PageViews.queue(v, "mimeNotSupported", ["application/pdf", "http://x/a.pdf"]);
            PageViews.queue(v, "loadProgressChanged", [100]);
            PageViews.queue(v, "mainDocumentLoadFailed", ["", -3, "http://x/a.pdf", "aborted"]);
            PageViews.queue(v, "loadStopped", []);
            PageViews.queue(v, "loadStarted", []);
            PageViews.queue(v, "loadProgressChanged", [40]);
            PageViews.queue(v, "loadProgressChanged", [80]);
            PageViews.queue(v, "loadStopped", []);
            PageViews.queue(v, "documentLoadFinished", []);
            const out = PageViews.flush(v);
            compare(out.map((e) => e.name), ["mimeNotSupported", "loadStarted", "loadProgressChanged", "loadStopped", "documentLoadFinished"]);
            compare(out[2].args, [80], "the last progress");
            verify(PageViews.hasLoadEvent(out));
            verify(!PageViews.hasLoadEvent([{ name: "mimeNotSupported", args: [] }]));
        }

        // What the card replays as a snapshot is not delivered again: the
        // address and title (report()), and a certificate question (the
        // view's pendingCert, which the card asks itself).
        function test_queueSnapshot() {
            const v = fakeView.createObject(root);
            PageViews.queue(v, "phoenixSecurity", ["http://x/", null]);
            PageViews.queue(v, "urlTitleChanged", ["http://x/", "A", false, false]);
            PageViews.queue(v, "phoenixCertificateError", ["x", 18, "pem", "AB"]);
            PageViews.queue(v, "urlTitleChanged", ["http://x/b", "B", true, false]);
            PageViews.queue(v, "phoenixFindResult", [1, 3]);
            compare(PageViews.flush(v).map((e) => e.name), ["phoenixFindResult"], "the card's snapshot has the rest");
        }

        // A page that never gets its card cannot grow its queue without
        // bound: the oldest one-shot events go first, the state stays.
        function test_queueCap() {
            const v = fakeView.createObject(root);
            PageViews.queue(v, "loadStarted", []);
            for (let i = 0; i < PageViews.QUEUE_MAX + 10; ++i)
                PageViews.queue(v, "urlRedirected", ["sms:" + i, "c"]);
            PageViews.queue(v, "loadStopped", []);
            compare(v.queued.length, PageViews.QUEUE_MAX);
            const out = PageViews.flush(v);
            compare(out[0].name, "loadStarted", "the load's state stays");
            compare(out[1].args[0], "sms:12", "the oldest went");
            compare(out[out.length - 2].args[0], "sms:" + (PageViews.QUEUE_MAX + 9));
            compare(out[out.length - 1].name, "loadStopped");
        }

        // A parked page that goes (closed before its card came, or with the
        // window that parked it) takes its queue with it.
        function test_queueDrop() {
            const opener = fakeView.createObject(root);
            const v = fakeView.createObject(root), w = fakeView.createObject(root, { owner: opener });
            PageViews.park(v);
            PageViews.park(w);
            PageViews.queue(v, "mimeNotSupported", ["a", "b"]);
            PageViews.queue(w, "createPage", ["phoenix-page-1"]);
            verify(PageViews.drop(v));
            compare(v.queued.length, 0, "dropped");
            compare(PageViews.flush(v), []);
            compare(PageViews.release(opener), [w]);
            compare(w.queued.length, 0, "released");
        }

        // A window closing takes the pages it parked that no card took,
        // not those another card has (WebAppWindow._dropViews).
        function test_release() {
            const opener = fakeView.createObject(root), other = fakeView.createObject(root);
            const a = fakeView.createObject(root, { owner: opener }), b = fakeView.createObject(root, { owner: opener });
            const c = fakeView.createObject(root, { owner: other });
            const ia = PageViews.park(a), ib = PageViews.park(b), ic = PageViews.park(c);
            compare(PageViews.take(ia), a, "a card took it");
            compare(PageViews.release(opener), [b]);
            compare(PageViews.take(ib), null, "released: no card takes it");
            compare(PageViews.release(opener), []);
            compare(PageViews.take(ic), c, "another window's");
        }

        // Chromium keeps an accepted certificate for the profile's life:
        // what Phoenix lets through is recorded, and a Trust Always the
        // store no longer has is revoked (WebAppWindow._certificateGate).
        function test_exceptions() {
            const cert = { sha256: "AB:CD", code: 18, pem: "pem" };
            PageViews.except(false, "always.example:4443", cert, "always");
            PageViews.except(false, "once.example", { sha256: "11:22", code: 18, pem: "p" }, "once");
            PageViews.except(true, "always.example", cert, "always");
            compare(PageViews.exception(false, "always.example", "ab:cd").kind, "always", "by host name, without the port");
            compare(PageViews.exception(false, "always.example:8443", "AB:CD").kind, "always", "any port of it");
            compare(PageViews.exception(false, "always.example", "EF:00"), null, "another certificate");
            compare(PageViews.exception(false, "nope.example", "AB:CD"), null);
            compare(PageViews.revoked(false, "always.example"), null);
            PageViews.sitesChanged([{ host: "always.example", sha256: "ab:cd" }]);
            compare(PageViews.revoked(false, "always.example"), null, "still trusted");
            PageViews.sitesChanged([{ host: "always.example:4443", sha256: "AB:CD" }]);
            compare(PageViews.revoked(false, "always.example"), null, "a site kept with its port is its host's");
            PageViews.sitesChanged([{ host: "always.example", sha256: "EF:00" }]);
            compare(PageViews.revoked(false, "https://always.example:9443/x").sha256, "AB:CD", "revoked, on every port");
            compare(PageViews.exception(true, "always.example", "AB:CD").kind, "revoked", "the private profile's too");
            compare(PageViews.exception(false, "once.example", "11:22").kind, "once", "Trust Once is not the store's");
            PageViews.sitesChanged([{ host: "always.example", sha256: "AB:CD" }]);
            compare(PageViews.revoked(false, "always.example"), null, "trusted again");
            PageViews.forget(true);
            compare(PageViews.exception(true, "always.example", "AB:CD"), null, "a new private profile has none");
            compare(PageViews.exception(false, "always.example", "AB:CD").kind, "always");
        }

        // A page view started again in the other profile (Private
        // Browsing) keeps its place, the app's redirects and script, and
        // Block Popups.
        function test_carried() {
            const v = { x: 1, y: 2, width: 3, height: 4, visible: true, redirects: [{ regex: "x" }], bridge: { origin: "o" },
                        blockPopups: false, opened: true, url: "https://example.com/", privateMode: false };
            const c = PageViews.carried(v);
            compare(c.blockPopups, false);
            compare(c.opened, true, "a page another page opened keeps closing its card");
            compare(c.redirects, v.redirects);
            compare(c.bridge, v.bridge);
            compare([c.x, c.y, c.width, c.height, c.visible], [1, 2, 3, 4, true]);
            verify(!("privateMode" in c) && !("url" in c), "the profile and the page are the new view's");
        }

        function test_hostOf() {
            compare(PageViews.hostnameOf("https://Example.COM:8443/a"), "example.com");
            compare(PageViews.hostnameOf("example.com:8443"), "example.com");
            compare(PageViews.hostnameOf("https://[::1]:8443/"), "[::1]");
            compare(PageViews.hostnameOf("about:blank"), "");
            compare(PageViews.hostOf("https://Example.COM:8443/a?b#c"), "example.com:8443");
            compare(PageViews.hostOf("http://user@example.com/"), "example.com");
            compare(PageViews.hostOf("file:///usr/palm"), "");
            compare(PageViews.hostOf("about:blank"), "");
        }

        function test_secure() {
            verify(PageViews.secure("https://bank.example/", false));
            verify(!PageViews.secure("http://bank.example/", false));
            PageViews.allow(false, "selfsigned.example:4443");
            verify(!PageViews.secure("https://selfsigned.example:4443/page", false), "let through: no padlock");
            verify(PageViews.secure("https://selfsigned.example:4443/page", true), "the private profile asks for itself");
            verify(!PageViews.secure("https://selfsigned.example/", false), "another port is the same host to Chromium's exception");
            verify(PageViews.secure("https://other.example:4443/", false));
        }

        function test_sslCode() {
            // Expired (BrowserServer's 0, "is expired").
            compare(PageViews.sslCode(-201), 0);
            // Self-signed or an unknown authority: "questionable signatures" (18-23).
            compare(PageViews.sslCode(-202), 18);
            // Another host's: "inconsistent information" (50).
            compare(PageViews.sslCode(-200), 50);
            compare(PageViews.sslCode(-206), 23);
            // The rest: "invalid" (24-29).
            compare(PageViews.sslCode(-207), 24);
            compare(PageViews.sslCode(-208), 24);
        }
    }
}
