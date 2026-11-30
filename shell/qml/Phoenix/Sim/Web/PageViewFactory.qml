// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The page views (enyo.WebView's BrowserAdapter stand-in: a native
// WebEngineView over the app's page, WebAppWindow.qml) are made here, not
// in the window that shows them.
//
// A page another page opens (a link with a target, window.open) opens in a
// view of its own that moves to a new card (PageViews.js, WebAppWindow
// _webView "create"), and the card that opened it can close first. A view
// made from a component of that window would still be the window's: its
// QObject parent (createObject's) and its QML context (the component's
// creation context, a child of the window's) go with the window, so
// closing the opener took the view, or left it without its bindings and
// handlers, under the new card. This singleton's context lasts as long as
// the engine, and the views are its children: a view lives until the
// window it is in destroys it (_webView "destroy", the window closing:
// WebAppWindow._dropViews), whichever window made it. The window it is in
// is page.owner, its visual parent; everything the view does goes through
// it (page.send, page.owner._...).
//
// It is a module of its own (Phoenix.Sim.Web), which only WebAppWindow.qml
// imports, not a singleton of Phoenix.Sim: a document that imports a module
// loads every composite singleton its qmldir lists, used or not
// (QQmlTypeData::resolveTypes, QQmlImports::resolvedCompositeSingletons in
// qtdeclarative), so every QML test that imports Phoenix.Sim would load
// QtWebEngine, on the type loader's thread. On Qt 6.8 loading Qt WebEngine
// Core runs its Q_CONSTRUCTOR_FUNCTION, which (the application being there
// already) calls QtWebEngineCore::initialize() at once, on that thread, and
// ensureShareContext() aborts: "QtWebEngineQuick::initialize() must be
// called from the Qt gui thread" (src/core/api/qtwebenginecoreglobal.cpp,
// 6.8.1; gone by 6.11). phoenix-sim initializes Qt WebEngine before its
// application (shell/sim/main.cpp) and loads WebAppWindow.qml only when it
// shows a web app (SimWindowSource).

pragma Singleton

import QtQuick
import QtWebEngine
import "../Links.js" as Links
import "../PageBridge.js" as PageBridge
import "../PageViews.js" as PageViews

QtObject {
    id: factory

    // A view in owner (its visual parent and the window it reports to),
    // with props (viewId, profile, privateMode, ...).
    function create(owner, props) {
        const o = { parent: owner, owner: owner };
        for (const k in props || {})
            o[k] = props[k];
        return factory._view.createObject(factory, o);
    }

    property Component _view: Component {
        WebEngineView {
            id: page
            property string viewId
            // The window the view is in: the one that made it, or the card a
            // page it opened (window.open, a link with a target) went to
            // (_webView "create" with its identifier). Only its visual
            // parent and where its events go: the view itself is this
            // factory's, not the window's (above).
            property Item owner: null
            // A page another page opened, waiting for its card (PageViews.park):
            // what it does waits for the card (queued, PageViews.queue), which
            // is told once it takes the view (WebAppWindow _webView "create").
            property bool parked: false
            property var queued: []
            // A page another page opened (window.open, a link with a
            // target), in its own card once taken: window.close() closes it.
            property bool opened: false
            // An event for the app's adapter of this view (enyo WebView's
            // BrowserAdapter callbacks), through the window it is in; while
            // the view is parked, for the card that takes it (in order, at
            // most PageViews.QUEUE_MAX, the page's state coalesced).
            function send(name, args) {
                if (page.parked)
                    PageViews.queue(page, name, args);
                else if (page.owner)
                    page.owner._webViewEvent(page.viewId, name, args);
            }
            // A certificate error the user is asked about (the browser's
            // SSL dialog), and whether they said Don't Trust.
            property var pendingCert: null
            property bool certRefused: false
            // The page shown has loaded (since the last load started): only
            // then does the view know whether it is secure.
            property bool pageLoaded: false
            // The browser's Block Popups (BasicWebView.blockPopups, on by
            // default: BasicWebView.js:41): a script opens a window only
            // from a tap, as WebKit's JavaScriptCanOpenWindowsAutomatically
            // off did. Qt WebEngine's javascriptCanOpenWindows is exactly
            // that setting ("without user interaction").
            property bool blockPopups: true
            property bool privateMode: false
            // Hiding once its picture is taken (geometry above).
            property bool phoenixHide: false
            // The page's redirects (BrowserAdapter addUrlRedirect, from the
            // runtime): links matching one go back to the page as
            // urlRedirected(url, cookie) instead of loading.
            property var redirects: []
            // The app's script and its secret ({origin, nonce, script}: _setBridge).
            property var bridge: null
            function redirected(url) {
                const cookie = Links.redirectFor(url, redirects);
                if (cookie === null)
                    return false;
                page.send("urlRedirected", [String(url), cookie]);
                return true;
            }
            z: 1
            zoomFactor: page.owner ? page.owner.zoom : 1
            settings.javascriptCanOpenWindows: !page.blockPopups
            settings.javascriptCanAccessClipboard: true
            settings.javascriptCanPaste: true
            settings.playbackRequiresUserGesture: false
            // Links to other schemes never reach the computer's own apps.
            settings.unknownUrlSchemePolicy: WebEngineSettings.DisallowUnknownUrlSchemes
            Component.onCompleted: {
                page.owner._addLinkScript(page);
                if (page.bridge)
                    page.owner._installBridge(page);
            }
            touchHandleDelegate: page.owner ? page.owner.selectionHandleDelegate : null
            onContextMenuRequested: (request) => page.owner && page.owner._contextMenu(page, request)
            onTouchSelectionMenuRequested: (request) => page.owner && page.owner._touchMenu(page, request)
            // Never this computer's disk (Files, above).
            onFileDialogRequested: (request) => page.owner && page.owner._fileDialog(page, request)
            onFileSystemAccessRequested: (request) => page.owner && page.owner._fileSystemAccess(request)

            function report() {
                // Whether the page is secure, before the address the
                // browser's padlock shows for (phoenix-browser.js): null
                // until it has loaded (a page still loading, or one whose
                // certificate the browser is asking about, is not yet).
                page.send("phoenixSecurity", [page.url.toString(), page.pageLoaded ? PageViews.secure(page.url, page.privateMode) : null]);
                page.send("urlTitleChanged", [page.url.toString(), page.title, page.canGoBack, page.canGoForward]);
            }
            onUrlChanged: report()
            onTitleChanged: report()
            onLoadProgressChanged: page.send("loadProgressChanged", [loadProgress])
            onFindTextFinished: (result) => page.send("phoenixFindResult", [result.activeMatch, result.numberOfMatches])
            onLoadingChanged: (info) => {
                switch (info.status) {
                case WebEngineView.LoadStartedStatus:
                    page.pageLoaded = false;
                    report();
                    page.send("loadStarted", []);
                    break;
                case WebEngineView.LoadSucceededStatus:
                    page.pageLoaded = true;
                    report();
                    page.send("loadStopped", []);
                    page.send("documentLoadFinished", []);
                    break;
                case WebEngineView.LoadFailedStatus:
                    // An error status with the server's own page (404 Not
                    // Found, 500...) is a page shown, as WebKit under
                    // BrowserAdapter loaded it (no mainDocumentLoadFailed):
                    // the browser said "Unable to Load Page" over a page it
                    // was showing. Qt WebEngine calls it a failure in the
                    // domain of HTTP status codes (tools/test-browser-sim.cjs).
                    if (info.errorDomain === WebEngineLoadingInfo.HttpStatusCodeDomain) {
                        page.pageLoaded = true;
                        report();
                        page.send("loadStopped", []);
                        page.send("documentLoadFinished", []);
                        break;
                    }
                    // The user said Don't Trust: the load stops, and the
                    // browser has said why already (its SSL dialog).
                    // Chromium's error page in its place goes too: the view
                    // goes back to the page it showed, or to none, as
                    // BrowserServer's load was cancelled.
                    if (info.errorDomain === WebEngineLoadingInfo.CertificateErrorDomain && page.certRefused) {
                        page.certRefused = false;
                        page.send("loadStopped", []);
                        Qt.callLater(() => {
                            if (page.canGoBack)
                                page.goBack();
                            else
                                page.loadHtml("<!doctype html><html></html>");
                        });
                        break;
                    }
                    page.send("mainDocumentLoadFailed", ["", info.errorCode, info.url.toString(), info.errorString]);
                    page.send("loadStopped", []);
                    break;
                default:
                    page.send("loadStopped", []);
                }
            }
            // What the page follows (not what the app loads in it,
            // openURL / setHTML, or history) is checked against the redirects.
            onNavigationRequested: (request) => {
                if (!page.owner)
                    return;
                if (page.owner._certificateGate(page, request.url, request.isMainFrame)) {
                    request.reject();
                    return;
                }
                const kind = page.owner._kind(request.navigationType);
                if (request.isMainFrame && kind !== "typed" && kind !== "backforward" && kind !== "reload"
                        && !Links.isLocal(request.url) && page.redirected(request.url))
                    request.reject();
            }
            onJavaScriptConsoleMessage: (level, message) => {
                if (message.indexOf(Links.LINK_PREFIX) === 0)
                    page.redirected(message.substring(Links.LINK_PREFIX.length));
                else if (PageBridge.isBridgeMessage(message))
                    page.owner && page.owner._bridgeMessage(page, message);
            }
            // A link with a target or window.open: a new card, as
            // BrowserAdapter asked the app for one (createPage, which the
            // browser opens with the page's identifier: Browser.js:331),
            // unless the app takes the link (its redirects). The page opens
            // at once in a view of its own, parked here (its opener and
            // window.opener intact) until the new card's page view connects
            // with the identifier and takes it (_webView "create"). A
            // script's window.open without a tap never gets here while
            // popups are blocked (blockPopups).
            onNewWindowRequested: (request) => {
                if (!page.owner || page.redirected(request.requestedUrl))
                    return;
                const parked = page.owner._makeView("", page.privateMode, { redirects: page.redirects, parked: true, opened: true });
                request.openIn(parked);
                parked.viewId = PageViews.park(parked);
                page.send("createPage", [parked.viewId]);
            }
            // A certificate Chromium does not accept (a self-signed or
            // expired one, another host's): the browser asks (its SSL
            // dialog, Browser.js:248-280) unless the user trusts it always
            // for this host (the runtime's certificate store).
            // window.close() in the page, or its opener closing it: a page
            // another page opened closes its card, as the app's own page
            // closes its window (WebAppWindow's view), or goes before a
            // card took it (_pageCloseRequested).
            onWindowCloseRequested: page.owner && page.owner._pageCloseRequested(page)
            // Location, notifications, camera, microphone, screen sharing:
            // the browser has no question to ask for a site (isis-browser
            // has no such dialog, nor BrowserAdapter a callback for one),
            // so the page hears no at once rather than waiting for ever.
            // The apps' own pages get camera and microphone (WebAppWindow).
            onFeaturePermissionRequested: (securityOrigin, feature) => page.grantFeaturePermission(securityOrigin, feature, false)
            onCertificateError: (error) => page.owner ? page.owner._certificateError(page, error) : error.rejectCertificate()

            // A file the view does not show (a PDF, a zip, a link with
            // "download"): Chromium would download it itself. BrowserAdapter
            // handed such a load back to the app instead
            // (BasicWebView.mimeNotSupported -> onFileLoad), and the browser
            // asks the application manager who opens the type and has the
            // download manager fetch it (BrowserApp.gotResourceInfo).
            Connections {
                target: page.profile
                function onDownloadRequested(download) {
                    if (download.view !== page)
                        return;
                    const mime = download.mimeType || "application/octet-stream";
                    const url = download.url.toString();
                    download.cancel();
                    page.send("mimeNotSupported", [mime, url]);
                }
            }
        }
    }
}
