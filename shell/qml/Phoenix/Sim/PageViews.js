// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the page views (enyo.WebView's BrowserAdapter stand-in,
// WebAppWindow.qml) share across the simulator's windows, and the rules
// the tests (tst_pageviews.qml) check:
//
//   - pages a page opened (a link with a target, window.open) that wait
//     for their card: BrowserAdapter asked the app for a new card
//     (createPage(identifier), enyo BasicWebView.js:459 -> isis-browser
//     Browser.js:331 openNewCardWithIdentifier), whose page view then
//     connected with that identifier (Browser.js:121 setIdentifier,
//     BasicWebView.js:158 setPageIdentifier) and showed the new page;
//   - what such a page does while it waits (PageViews.queue): told to its
//     card's adapter once the card takes it (flush), as BrowserAdapter's
//     callbacks reached the page view that connected with the identifier;
//   - the hosts whose certificate the user let through (Trust Once, Trust
//     Always): Chromium keeps the exception for the profile's life and
//     asks no more, and their pages are not secure (no padlock);
//   - BrowserServer's certificate error codes for the browser's dialog.

.pragma library

// identifier -> the parked view (a WebEngineView the new page was opened in).
var _parked = {};
var _next = 1;

function park(view) {
    var id = "phoenix-page-" + (_next++);
    _parked[id] = view;
    return id;
}

// ---- What a parked page does, for its card ----
// A parked view's events (view.send: enyo BasicWebView's BrowserAdapter
// callbacks) have no adapter to go to yet: the opener's app has no view of
// that identifier. They wait on the view (view.queued, [{name, args}]) in
// order and go to the card's adapter when the card takes the view
// (WebAppWindow _webView "create"), once. So a page whose first act is a
// download (a target=_blank link to an attachment) still reaches the new
// card's browser as mimeNotSupported, a page it opens as createPage.
//
//   - the card replays the page's state itself first (the view's report():
//     phoenixSecurity and urlTitleChanged, with what it shows then), so the
//     queue keeps none of those (SNAPSHOT); nor the certificate question,
//     which waits as the view's pendingCert and the card asks itself;
//   - the load's state is coalesced: the last progress, and a new load
//     (loadStarted) makes the one before it history (LOAD), as the browser
//     only shows the page it has now;
//   - the rest are one-shot (mimeNotSupported, createPage, urlRedirected,
//     pageMessage, phoenixFindResult, ...): each delivered once, in order;
//   - at most QUEUE_MAX wait: past that the oldest one-shot goes, so a page
//     no card takes cannot grow it without bound;
//   - the queue goes with the view when it is dropped or released.
var QUEUE_MAX = 100;
var SNAPSHOT = { phoenixSecurity: true, urlTitleChanged: true, phoenixCertificateError: true };
var LOAD = { loadStarted: true, loadProgressChanged: true, loadStopped: true, documentLoadFinished: true, mainDocumentLoadFailed: true };

function queue(view, name, args) {
    if (SNAPSHOT[name])
        return;
    var q = (view.queued || []).filter(function (e) {
        if (name === "loadStarted")
            return !LOAD[e.name];
        return name !== "loadProgressChanged" || e.name !== name;
    });
    q.push({ name: name, args: args || [] });
    while (q.length > QUEUE_MAX) {
        var i = 0;
        while (i < q.length && LOAD[q[i].name])
            ++i;
        q.splice(i < q.length ? i : 0, 1);
    }
    view.queued = q;
}

// What waited, for the card's adapter, once.
function flush(view) {
    var q = view.queued || [];
    view.queued = [];
    return q;
}

// Whether the events have the page's load state (the card replays a
// finished load itself only when they have none).
function hasLoadEvent(events) {
    return (events || []).some(function (e) { return LOAD[e.name] === true; });
}

// The parked view for identifier, once; null when there is none (or the
// card that parked it is gone, and the view with it: release).
function take(id) {
    var v = _parked[id];
    delete _parked[id];
    try {
        return v && v.viewId !== undefined ? v : null;
    } catch (e) {
        return null;
    }
}

// A parked page that closed itself, or that its opener closed
// (window.close()), before its card took it: it goes, and the card that
// connects with its identifier closes (closed(id), once).
var _closed = {};

function drop(view) {
    for (var id in _parked) {
        if (_parked[id] === view) {
            delete _parked[id];
            _closed[id] = true;
            view.queued = [];
            return true;
        }
    }
    return false;
}

function closed(id) {
    var was = _closed[id] === true;
    delete _closed[id];
    return was;
}

// The views owner parked that no card took: they go with it (the window
// closing: WebAppWindow._dropViews). A view a card took is that card's.
function release(owner) {
    var out = [];
    for (var id in _parked) {
        var v = _parked[id];
        var mine = false;
        try {
            mine = !!v && v.owner === owner;
        } catch (e) { /* gone already */ }
        if (mine) {
            delete _parked[id];
            v.queued = [];
            out.push(v);
        }
    }
    return out;
}

// The host of an http(s) address, lower case, with its port; "" otherwise.
function hostOf(url) {
    var m = /^https?:\/\/(?:[^@\/?#]*@)?([^\/?#]+)/i.exec(String(url));
    return m ? m[1].toLowerCase() : "";
}

// The host name of an address or a "host[:port]", lower case, without the
// port (an IPv6 address keeps its brackets); "" when there is none. What
// Chromium keys a certificate exception by: request_url().host()
// (content/browser/ssl/ssl_manager.cc), so a certificate let through on one
// port of a host is let through on every port of it, and the bookkeeping
// here (allow, except, secure, the store's sites) is by host name too.
function hostnameOf(urlOrHost) {
    var h = String(urlOrHost || "");
    // An address has a scheme ("https:", "about:"); "host:8443" a port.
    h = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(h) ? hostOf(h) : h.toLowerCase();
    var m = /^(\[[^\]]*\]|[^:]*)/.exec(h);
    return m ? m[1] : "";
}

// Host names let through, per profile (the private one apart).
var _allowed = { normal: {}, "private": {} };

function allow(privateMode, host) {
    host = hostnameOf(host);
    if (host)
        _allowed[privateMode ? "private" : "normal"][host] = true;
}

function allowed(privateMode, host) {
    host = hostnameOf(host);
    return !!host && _allowed[privateMode ? "private" : "normal"][host] === true;
}

// The certificates Chromium was told to accept, per profile, host name and
// certificate ({sha256, code, pem, kind}). Chromium keeps such an exception
// for the profile's life (Qt WebEngine's SSLHostStateDelegateQt, which no
// Qt API clears: clearHttpCache does not), and asks no more about that
// certificate on that host. So Phoenix decides, not the exception: kind is
//   "once"     Trust Once: for the profile's life, as BrowserServer's
//   "always"   Trust Always (or the store's Trust Always let it through):
//              while the certificate store trusts it for the host
//   "revoked"  the store no longer does (Settings > Certificate Manager
//              deleted or distrusted it): the next visit asks again
//              (WebAppWindow._certificateGate), as a new error would.
var _exceptions = { normal: {}, "private": {} };

function _fp(sha256) { return String(sha256 || "").toUpperCase(); }

function except(privateMode, host, cert, kind) {
    host = hostnameOf(host);
    if (!host || !cert)
        return;
    var list = _exceptions[privateMode ? "private" : "normal"];
    list[host] = list[host] || {};
    list[host][_fp(cert.sha256)] = { sha256: _fp(cert.sha256), code: cert.code, pem: cert.pem, kind: kind };
}

function exception(privateMode, host, sha256) {
    var certs = _exceptions[privateMode ? "private" : "normal"][hostnameOf(host)];
    return (certs && certs[_fp(sha256)]) || null;
}

// A certificate of host's that Chromium lets through and Phoenix no longer
// does, or null. The gate cannot see which certificate a visit will meet
// before it connects; one the store revoked is enough to ask (a host name
// serves one certificate on all its ports, as a rule).
function revoked(privateMode, host) {
    var certs = _exceptions[privateMode ? "private" : "normal"][hostnameOf(host)] || {};
    for (var fp in certs) {
        if (certs[fp].kind === "revoked")
            return certs[fp];
    }
    return null;
}

// The sites the certificate store trusts now ([{host, sha256}], the
// runtime's certificateSites after each change): Trust Always exceptions
// it no longer has are revoked, and those it has again are not.
function sitesChanged(sites) {
    var trusted = {};
    (sites || []).forEach(function (s) { trusted[hostnameOf(s.host) + " " + _fp(s.sha256)] = true; });
    ["normal", "private"].forEach(function (mode) {
        var list = _exceptions[mode];
        for (var host in list) {
            for (var fp in list[host]) {
                var e = list[host][fp], has = trusted[host + " " + fp] === true;
                if (e.kind === "always" && !has)
                    e.kind = "revoked";
                else if (e.kind === "revoked" && has)
                    e.kind = "always";
            }
        }
    });
}

// A new private profile has no exceptions, and lets nothing through yet.
function forget(privateMode) {
    var mode = privateMode ? "private" : "normal";
    _exceptions[mode] = {};
    _allowed[mode] = {};
}

// A page is secure: https, and no certificate was let through for its host
// name (on any port: Chromium's exception covers them all).
function secure(url, privateMode) {
    return /^https:/i.test(String(url)) && !allowed(privateMode, hostnameOf(url));
}

// What a page view carries when it starts again in another profile
// (Private Browsing on or off: WebAppWindow _webView "private"): where it
// is and whether it is shown, the app's redirects and script, Block
// Popups, and whether another page opened it (its card). The rest is the profile's (cookies, cache, the user agent) or
// the window's (zoom).
var CARRIED = ["x", "y", "width", "height", "visible", "redirects", "bridge", "blockPopups", "opened"];

function carried(view) {
    var o = {};
    CARRIED.forEach(function (k) { o[k] = view[k]; });
    return o;
}

// Qt WebEngine's certificate error type (WebEngineCertificateError.type)
// as the code BrowserServer gave the browser's SSL dialog, OpenSSL's
// X509_V_ERR_* (x509_vfy.h), whose ranges isis-browser words
// (Browser.js:252-268): 0 its own "expired", 2-4 "didn't send a
// certificate", 5-9 "could not be read completely", 10-17 "invalid
// information", 18-23 "questionable signatures", 24-29 "invalid", 30, 31
// and 50 "inconsistent information".
//   CommonNameInvalid (-200)    50 X509_V_ERR_APPLICATION_VERIFICATION (the
//                                  host is not the certificate's)
//   DateInvalid (-201)           0 expired (or not yet valid)
//   AuthorityInvalid (-202)     18 X509_V_ERR_DEPTH_ZERO_SELF_SIGNED_CERT
//   NoRevocationMechanism,
//   UnableToCheckRevocation,
//   Revoked (-204..-206)        23 X509_V_ERR_CERT_REVOKED
//   ContainsErrors (-203),
//   Invalid (-207), and others  24 X509_V_ERR_INVALID_CA
function sslCode(type) {
    switch (type) {
    case -200: return 50;
    case -201: return 0;
    case -202: return 18;
    case -204: case -205: case -206: return 23;
    default: return 24;
    }
}
