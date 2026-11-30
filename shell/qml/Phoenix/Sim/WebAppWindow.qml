// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// One web app window (a card, or a headless app's hidden main page) in the
// simulator. Pages come from the virtual webOS filesystem (phoenix://rootfs)
// with runtime/phoenix-runtime.js loaded first, which provides PalmSystem and
// the simulated service bus.
//
// On a device WebAppMgr plays this role; each window it creates is a
// separate compositor surface.

import QtQuick
import QtWebEngine
import Phoenix.Shell
import Phoenix.Native
import Phoenix.Sim.Web
import "Links.js" as Links
import "PageBridge.js" as PageBridge
import "PageViews.js" as PageViews

Item {
    id: win

    property string appId
    property url url
    // Legacy pixels: the page is laid out at the original 320px phone /
    // 1024px tablet width and scaled up, like the rest of the shell.
    property real zoom: Theme.u
    // Alerts and dashboards draw on the system's dark background, not white.
    property bool transparent: false

    // A message from the page for the shell (see phoenixHost in the runtime).
    signal hostMessage(string type, var payload)
    // The page opened a window (window.open / enyo.windows.activate).
    signal windowRequested(var request)
    // A link (or a window, or a navigation) the page should not show
    // itself: the app for it opens it (applicationManager open {target};
    // Links.js).
    signal linkRequested(string url)
    // The page asked to close its window (window.close()).
    signal closeRequested
    // The page finished loading (the runtime and the app's scripts ran).
    signal loaded
    // The window is going away, with its page: what the page held (its
    // calls to the services) ends with it, as when a process leaves the bus.
    signal gone
    Component.onDestruction: { _dropViews(); gone(); }
    // The window's page starts loading (again: a reload): what the old
    // document held goes (the light's indicators, SimWindowSource).
    signal loadStarted
    // Until then the card shows the loading card (CardLoading).
    property bool ready: false
    onLoaded: { ready = true; _sendOrientation(); }

    readonly property alias view: view

    // How the window is turned (the card sets it: Card.windowOrientation),
    // as WebAppMgr told the page on an orientation change: the page is
    // resized to the turned card and reads it from PalmSystem.screenOrientation;
    // Mojo apps also get Mojo.screenOrientationChanged
    // (see screenOrientationChanged in runtime/phoenix-runtime.js).
    property string orientation: "up"
    // Once the turn has settled (the card's bindings update one by one).
    onOrientationChanged: Qt.callLater(_sendOrientation)
    function _sendOrientation() {
        view.runJavaScript("window.__phoenixRuntime && __phoenixRuntime.screenOrientationChanged && __phoenixRuntime.screenOrientationChanged("
                           + JSON.stringify(orientation) + ")");
    }

    // A site (an installed web app whose main is an https:// address): the
    // page is the site, without the runtime; the shell gives it navigation
    // (the back gesture goes back in its history; SiteMenu).
    readonly property bool site: /^https?:/.test(String(url))
    // The part of the web the site covers (its manifest's scope; the
    // window's start page's origin when it has none): links out of it go
    // to the browser or the web app whose site it is.
    property string scope: ""
    readonly property string _scope: Links.scopeOf(url, scope)

    // The back gesture went unhandled by the app's page (it did not stop
    // the key; back() answers false at once for a site at its first page).
    // The shell minimizes the card (SystemUiController::slotKeyEventRejected).
    signal backUnhandled

    function back() {
        if (site) {
            if (!view.canGoBack)
                return false;
            view.goBack();
            return true;
        }
        view.runJavaScript("window.__phoenixRuntime ? __phoenixRuntime.back() : false", function (handled) {
            if (handled === false)
                win.backUnhandled();
        });
        return true;
    }

    // Give the page the keyboard.
    function focusPage() {
        view.forceActiveFocus();
    }

    // Run a snippet in the page (the shell talking to the runtime).
    // done(result), if given, gets what the script's last expression was.
    function runScript(js, done) {
        if (done)
            view.runJavaScript(js, done);
        else
            view.runJavaScript(js);
    }

    // A touch the system UI passes on to the page, at x, y in the window's
    // pixels (a dashboard row: DashboardItem.pointer, as LunaSysMgr sent
    // pen events to a dashboard window, DashboardWindow::inputEvent). The
    // page gets mouse events at that point, as WebKit made them of pen
    // events: "down", "move", "up" go to the element first pressed (the
    // mouse's capture), "tapup" also clicks it, "cancel" lets go without a
    // click, "tap" is a down, an up and a click.
    function pointer(type, x, y) {
        view.runJavaScript("(function (t, x, y) {"
            + " var d = document, w = window, st = w.__phoenixPointer || (w.__phoenixPointer = {});"
            + " if (t === 'down' || t === 'tap' || !st.target) st.target = d.elementFromPoint(x, y) || d.body;"
            + " var el = st.target;"
            + " function fire(n) { el.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true, view: w,"
            + "   clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: n === 'mousedown' || n === 'mousemove' ? 1 : 0 })); }"
            + " if (t === 'down' || t === 'tap') fire('mousedown');"
            + " if (t === 'move') fire('mousemove');"
            + " if (t === 'up' || t === 'tapup' || t === 'tap' || t === 'cancel') fire('mouseup');"
            + " if (t === 'tapup' || t === 'tap') fire('click');"
            + " if (t !== 'down' && t !== 'move') st.target = null;"
            + "})(" + JSON.stringify(String(type)) + ", " + (x / zoom) + ", " + (y / zoom) + ")");
    }

    // Relaunch with new launch params (webOSRelaunch event in the page).
    // refresh (Settings > Apps > Opening a running app: Refresh): the page
    // also reloads its data ("phoenixRefresh"); a site reloads.
    function relaunch(params, refresh) {
        // A site launched with a page of its own ({target}, a link to it
        // from another app) goes there.
        if (site) {
            if (params && typeof params.target === "string" && Links.inScope(params.target, _scope))
                view.url = params.target;
            else if (refresh)
                view.reload();
            return;
        }
        runScript("window.__phoenixRuntime && __phoenixRuntime.relaunch && __phoenixRuntime.relaunch("
                  + JSON.stringify(params || {}) + ", " + (refresh ? "true" : "false") + ")");
    }

    // ---- Links: where the page's navigations go (Links.js) ---------------------------

    function _kind(type) {
        switch (type) {
        case WebEngineNavigationRequest.LinkClickedNavigation: return "link";
        case WebEngineNavigationRequest.TypedNavigation: return "typed";
        case WebEngineNavigationRequest.FormSubmittedNavigation: return "form";
        case WebEngineNavigationRequest.BackForwardNavigation: return "backforward";
        case WebEngineNavigationRequest.ReloadNavigation: return "reload";
        case WebEngineNavigationRequest.RedirectNavigation: return "redirect";
        default: return "other";
        }
    }
    // ---- The Sign In card (org.webosphoenix.signin; services/oauth/signincard.js) ----
    // Its page replaces itself with the provider's sign-in page, which
    // the card shows as it is (no routing to the browser), under the bar
    // the shell draws (SignInBar: the page's host as it loads, the lock,
    // Cancel). The redirect to the OAuth service's loopback address is
    // where a device's listener answers (services/oauth/loopback.js); here
    // the card stops there and hands the address to the runtime
    // ("signInRedirect"), the simulator's stand-in for the listener.
    readonly property bool signInCard: appId === "org.webosphoenix.signin"
    readonly property bool _remotePage: !/^(phoenix|file|qrc):/i.test(String(view.url))
    function _signInRedirect(url) {
        return /^http:\/\/127\.0\.0\.1(?::\d{1,5})?\/oauth\/callback(?:[?#]|$)/.test(String(url));
    }

    function _navigation(request) {
        if (signInCard) {
            if (request.isMainFrame && _signInRedirect(request.url)) {
                request.reject();
                hostMessage("signInRedirect", { url: String(request.url) });
            }
            return;
        }
        if (Links.navigation(request.url, _kind(request.navigationType), request.isMainFrame, site, _scope) === "route") {
            request.reject();
            linkRequested(String(request.url));
        }
    }
    function _newWindow(request) {
        const url = String(request.requestedUrl);
        if (Links.newWindow(url, request.destination === WebEngineNewWindowRequest.InNewDialog, site, _scope) === "route")
            linkRequested(url);
        else
            windowRequested(request);
    }
    // The script that reports links to other schemes (Links.linkScript), in
    // pages without the runtime: sites and page views.
    function _addLinkScript(target) {
        const script = WebEngine.script();
        script.name = "phoenix-links";
        script.worldId = WebEngineScript.ApplicationWorld;
        script.injectionPoint = WebEngineScript.DocumentCreation;
        script.runsOnSubFrames = true;
        script.sourceCode = Links.linkScript;
        target.userScripts.insert(script);
    }

    // ---- A script of the app's in its page view (PageBridge.js) ----------------------
    // The runtime's setPageBridge (BrowserAdapter, Phoenix's): the app's
    // script in the pages of one origin the view shows, and messages both
    // ways ("pageMessage" to the app; "bridgePost" to the page). Home
    // Assistant's external bus and external authentication run on it.
    function _setBridge(v, p) {
        if (!PageBridge.validOrigin(p.origin) || !PageBridge.validNonce(p.nonce) || typeof p.script !== "string")
            return;
        v.bridge = { origin: p.origin, nonce: p.nonce, script: p.script };
        _installBridge(v);
    }
    function _installBridge(v) {
        const old = v.userScripts.find("phoenix-bridge");
        for (let i = 0; i < old.length; ++i)
            v.userScripts.remove(old[i]);
        if (!v.bridge)
            return;
        const script = WebEngine.script();
        script.name = "phoenix-bridge";
        script.worldId = WebEngineScript.MainWorld;
        script.injectionPoint = WebEngineScript.DocumentCreation;
        script.runsOnSubFrames = false;
        script.sourceCode = PageBridge.wrap(v.bridge.script, v.bridge.origin, v.bridge.nonce);
        v.userScripts.insert(script);
    }
    function _bridgeShown(v) {
        return !!v.bridge && PageBridge.originOf(v.url) === v.bridge.origin;
    }
    function _bridgeMessage(v, text) {
        const json = v.bridge ? PageBridge.message(text, v.bridge.nonce) : null;
        if (json !== null && _bridgeShown(v))
            v.send("pageMessage", [json]);
    }
    function _bridgePost(v, json) {
        const js = PageBridge.deliverScript(json);
        if (js && _bridgeShown(v))
            v.runJavaScript(js);
    }

    // Let a window opened by another page load into this view.
    function adopt(request) {
        request.openIn(view);
    }

    // ---- Files: file pickers and downloads ------------------------------------------
    // A page that asks for a file (an <input type=file>, showOpenFilePicker,
    // showSaveFilePicker) or saves one by downloading it gets Phoenix's
    // pickers from its runtime before Chromium sees anything
    // (runtime/phoenix-runtime.js, "A web page's own files"). What still
    // reaches Chromium never gets Qt WebEngine's own dialogs, which show this
    // computer's disk:
    //   - a file chooser (from a page without the runtime: a site, a page
    //     view, a frame of another origin; or for a click the runtime could
    //     not stop, whose picker is up already) is refused, and unless the
    //     runtime's picker is up the shell says so, as OSE's app runtime
    //     refuses it with a toast (webosose/chromium120 src/neva/app_runtime/
    //     browser/app_runtime_web_contents_delegate.cc:43-57);
    //   - access to a path of this computer (File System Access) is refused:
    //     Phoenix's pickers never hand Chromium one;
    //   - a download Chromium starts (a navigation to a blob: URL, an
    //     attachment) is taken from it and handed to the runtime
    //     (webDownload: the save picker for the page's own files, the
    //     download manager into Downloads for the web's), as WebAppMgr
    //     handed what a page could not show to the application manager,
    //     which had the download manager fetch a remote file
    //     (WebAppManager::mimeHandoffUrl, webappmanager Src/webbase/
    //     WebAppManager.cpp:1747-1773; ApplicationManagerService.cpp:1343-1393).
    //     A site's (no runtime) goes to the download manager through the
    //     system UI's page ("webDownload", SimWindowSource); its own Blobs
    //     cannot be saved, and OSE's toast says so ("Download is not
    //     supported.", app_runtime_download_manager_delegate.cc:39-57).
    // tools/test-webfiles.cjs covers the runtime's side.
    readonly property string _noFileSelection: "File selection is not supported."
    readonly property string _noDownload: "Download is not supported."
    readonly property bool _runtimePage: !site && !(signInCard && _remotePage)

    function _fileDialog(page, request) {
        request.accepted = true;
        request.dialogReject();
        if (page !== view || !_runtimePage) {
            hostMessage("banner", { message: _noFileSelection });
            return;
        }
        view.runJavaScript("!!(window.__phoenixRuntime && __phoenixRuntime.webFiles && __phoenixRuntime.webFiles.busy())", (busy) => {
            if (busy !== true)
                win.hostMessage("banner", { message: win._noFileSelection });
        });
    }

    function _fileSystemAccess(request) {
        request.reject();
    }

    function _download(download) {
        const d = { url: download.url.toString(), name: download.suggestedFileName || "", mimeType: download.mimeType || "" };
        download.cancel();
        if (!_runtimePage) {
            if (Links.isWeb(d.url))
                hostMessage("webDownload", d);
            else
                hostMessage("banner", { message: _noDownload });
            return;
        }
        view.runJavaScript("!!(window.__phoenixRuntime && __phoenixRuntime.webDownload && __phoenixRuntime.webDownload("
                           + JSON.stringify(d) + "))", (handled) => {
            if (handled !== true)
                win.hostMessage("banner", { message: win._noDownload });
        });
    }

    Connections {
        target: view.profile
        function onDownloadRequested(download) {
            if (download.view === view)
                win._download(download);
        }
    }

    // ---- Editing: Cut, Copy, Paste, Select All ----------------------------------------
    // The page's Edit commands run in Chromium (as WebAppMgr ran PalmSystem's
    // paste on webOS), on the system clipboard every app shares. The edit
    // popup (Phoenix.Shell EditPopup) opens over a selection: on a touch
    // long press (Chromium selects the word and asks for its menu), a right
    // click, or a press and hold with a mouse (the runtime selects the word
    // and sends "editMenu").

    readonly property var _webActions: ({
        selectAll: WebEngineView.SelectAll, cut: WebEngineView.Cut,
        copy: WebEngineView.Copy, paste: WebEngineView.Paste
    })

    function edit(action, target) {
        const v = target || view;
        if (_webActions[action] === undefined)
            return;
        // Copy and Cut in a password field: Chromium refuses them, the
        // runtime copies the selection itself and records it as a sensitive
        // clip (runtime/phoenix-runtime.js "Clipboard history").
        if ((action === "copy" || action === "cut") && v === view) {
            view.runJavaScript("!!(window.__phoenixRuntime && __phoenixRuntime.clipboard && __phoenixRuntime.clipboard.passwordCopy("
                               + JSON.stringify(action) + "))", (done) => {
                if (!done)
                    v.triggerWebAction(_webActions[action]);
            });
            return;
        }
        v.triggerWebAction(_webActions[action]);
    }

    // The popup for a page (view or a page inside it) at rect, in the page's
    // own coordinates.
    function _openEditPopup(page, rect, list) {
        const p = page.mapToItem(win, rect.x, rect.y);
        editPopup.page = page;
        editPopup.open(Qt.rect(p.x, p.y, rect.width, rect.height), list);
    }

    function _contextMenu(page, request) {
        // webOS had no context menu; only text gets the edit popup.
        request.accepted = true;
        if (!request.isContentEditable && !request.selectedText)
            return;
        const f = request.editFlags;
        const list = [];
        if (f & ContextMenuRequest.CanSelectAll && request.isContentEditable) list.push("selectAll");
        if (f & ContextMenuRequest.CanCut) list.push("cut");
        if (f & ContextMenuRequest.CanCopy) list.push("copy");
        if (f & ContextMenuRequest.CanPaste) list.push("paste");
        _openEditPopup(page, Qt.rect(request.position.x, request.position.y, 0, 0), list);
    }

    function _touchMenu(page, request) {
        request.accepted = true;
        const f = request.touchSelectionCommandFlags;
        const list = [];
        // Paste means a field: Select All then selects its text.
        if (f & TouchSelectionMenuRequest.Paste) list.push("selectAll");
        if (f & TouchSelectionMenuRequest.Cut) list.push("cut");
        if (f & TouchSelectionMenuRequest.Copy) list.push("copy");
        if (f & TouchSelectionMenuRequest.Paste) list.push("paste");
        _openEditPopup(page, request.selectionBounds, list);
    }

    // Chromium's touch selection handles, as round webOS-blue grips (the
    // page views' too: PageViewFactory).
    readonly property Component selectionHandleDelegate: selectionHandle
    Component {
        id: selectionHandle
        Rectangle {
            width: 18 * Theme.u
            height: width
            radius: width / 2
            color: Theme.highlight
            border.color: "white"
            border.width: Math.max(1, 2 * Theme.u)
        }
    }

    EditPopup {
        id: editPopup
        // The page the popup acts on (the app's, or a page shown inside it).
        property Item page: view
        anchors.fill: parent
        onTriggered: (action) => win.edit(action, page)
    }

    // ---- Pages inside the page (enyo.WebView) ------------------------------------
    // The runtime's BrowserAdapter stand-in (see "BrowserAdapter" in
    // runtime/phoenix-runtime.js) asks for a Chromium view over each
    // <object type="application/x-palm-browser">, as BrowserServer drew into
    // the plugin on webOS. The views sit above the page, at the object's
    // rectangle, and report back what the plugin reported.

    property var _webViews: ({})

    // A print job (com.palm.printmgr in the runtime, "Save as PDF"): the
    // page view's page (the browser's Print) or this window's own document
    // (PalmSystem.printFrame) as a PDF, which Chromium makes, handed back to
    // the page's print manager as base64. p: {jobID, pageSize: "A4" |
    // "Letter" | "Legal", landscape}.
    function _print(target, p) {
        const sizes = { A4: WebEngineView.A4, Letter: WebEngineView.Letter, Legal: WebEngineView.Legal };
        target.printToPdf((data) => {
            const bytes = data ? new Uint8Array(data) : new Uint8Array(0);
            view.runJavaScript("window.__phoenixRuntime && __phoenixRuntime.print && __phoenixRuntime.print.rendered("
                               + JSON.stringify(p.jobID) + "," + (bytes.length ? JSON.stringify(_base64(bytes)) : "null") + ","
                               + JSON.stringify(bytes.length ? {} : { error: "The page could not be printed" }) + ")");
        }, sizes[p.pageSize] !== undefined ? sizes[p.pageSize] : WebEngineView.Letter,
           p.landscape ? WebEngineView.Landscape : WebEngineView.Portrait);
    }
    function _base64(bytes) {
        const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        const out = [];
        let i = 0;
        for (; i + 2 < bytes.length; i += 3) {
            const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
            out.push(abc[n >> 18] + abc[(n >> 12) & 63] + abc[(n >> 6) & 63] + abc[n & 63]);
        }
        if (i < bytes.length) {
            const n = (bytes[i] << 16) | ((i + 1 < bytes.length ? bytes[i + 1] : 0) << 8);
            out.push(abc[n >> 18] + abc[(n >> 12) & 63] + (i + 1 < bytes.length ? abc[(n >> 6) & 63] : "=") + "=");
        }
        return out.join("");
    }

    // ---- Certificates the page views' pages send ---------------------------------------
    // Chromium refuses a certificate it does not trust; on webOS
    // BrowserServer asked the browser (dialogSSLConfirm(host, code,
    // certFile), BasicWebView.js:421), whose dialog offers View
    // Certificate, Trust Always, Trust Once and Don't Trust
    // (isis-browser Browser.js:95-104, 248-280) and answers with
    // sendDialogResponse. Trust Always is kept by host and certificate
    // (the runtime's certificate store, which Settings > Certificate
    // Manager shows and forgets); a page let through has no padlock
    // (PageViews.secure).
    //
    // A page another page opened can be refused before its card's view
    // takes it (PageViews.park): nobody is asked then (the opener's app
    // has no view of that identifier), and the error waits, with what the
    // dialog shows, until the card takes the view (_webView "create"),
    // whose browser asks.
    function _certificateError(v, error) {
        // By host name, without the port: Chromium keeps the exception
        // by it (PageViews.hostnameOf), and so does the store (its sites).
        const host = PageViews.hostnameOf(error.url);
        if (!error.overridable || !error.isMainFrame || !host || !_hasSimBrowser) {
            error.rejectCertificate();
            return;
        }
        const cert = simBrowser.certificate(error);
        if (!cert.pem) {
            error.rejectCertificate();
            return;
        }
        error.defer();
        _dropPendingCert(v);
        v.pendingCert = { error: error, host: host, code: PageViews.sslCode(error.type), pem: cert.pem, sha256: cert.sha256 };
        if (!v.parked)
            _askCertificate(v);
    }
    // Let through what the user trusts always for the host (the runtime's
    // certificate store), else ask (the browser's SSL dialog).
    function _askCertificate(v) {
        const c = v.pendingCert;
        view.runJavaScript("!!(window.__phoenixRuntime && __phoenixRuntime.certificates && __phoenixRuntime.certificates.siteTrusted("
                           + JSON.stringify(c.host) + "," + JSON.stringify(c.sha256) + "))", (trusted) => {
            // Answered, replaced, or the view gone meanwhile.
            if (v.pendingCert !== c)
                return;
            if (trusted === true) {
                v.pendingCert = null;
                _letThrough(v, c, "always");
                return;
            }
            v.send("phoenixCertificateError", [c.host, c.code, c.pem, c.sha256]);
        });
    }
    function _certificateAnswer(v, response) {
        const c = v.pendingCert;
        if (!c)
            return;
        v.pendingCert = null;
        if (response === "1" || response === "2") {
            _letThrough(v, c, response === "1" ? "always" : "once");
        } else if (c.error) {
            v.certRefused = true;
            c.error.rejectCertificate();
        } else {
            // Asked before the load (_certificateGate): nothing started.
            v.send("loadStopped", []);
        }
    }
    // Chromium accepts the certificate, and keeps that for the profile's
    // life; what Phoenix lets through, and for how long, it records
    // (PageViews.except). A load the gate held goes on now.
    function _letThrough(v, c, kind) {
        PageViews.allow(v.privateMode, c.host);
        PageViews.except(v.privateMode, c.host, c, kind);
        if (c.error)
            c.error.acceptCertificate();
        else
            v.url = c.url;
    }
    function _dropPendingCert(v) {
        if (v.pendingCert && v.pendingCert.error)
            v.pendingCert.error.rejectCertificate();
        v.pendingCert = null;
    }
    // A visit to a host whose certificate Chromium accepted, and Phoenix no
    // longer lets through (Trust Always, then deleted or distrusted in
    // Settings > Certificate Manager: PageViews.sitesChanged). Chromium
    // raises no error for a certificate it has accepted, and Qt WebEngine
    // cannot make it forget one, so the view holds the load (true: the
    // navigation is refused) and the browser asks as for a new error; a
    // frame is refused, as _certificateError refuses a frame's error.
    // Trust Once or Trust Always loads it (_letThrough).
    function _certificateGate(v, url, mainFrame) {
        const host = PageViews.hostnameOf(url);
        const e = /^https:/i.test(String(url)) ? PageViews.revoked(v.privateMode, host) : null;
        if (!e)
            return false;
        if (!mainFrame)
            return true;
        _dropPendingCert(v);
        v.pendingCert = { error: null, url: String(url), host: host, code: e.code, pem: e.pem, sha256: e.sha256 };
        // The store again first (it may trust it again by now); a page
        // waiting for its card asks there (_webView "create").
        if (!v.parked)
            _askCertificate(v);
        return true;
    }

    function _webViewEvent(id, name, args) {
        view.runJavaScript("window.__phoenixRuntime && __phoenixRuntime.webViewEvent && __phoenixRuntime.webViewEvent("
                           + JSON.stringify(id) + "," + JSON.stringify(name) + "," + JSON.stringify(args || []) + ")");
    }

    // The page views' profile (simBrowser: the web's own, apart from the
    // apps' pages, as BrowserServer's was), or the browser's Private
    // Browsing one; without simBrowser (tests) the apps'.
    readonly property bool _hasSimBrowser: typeof simBrowser !== "undefined" && simBrowser !== null
    function _viewProfile(privateMode) {
        if (!_hasSimBrowser)
            return phoenixWebProfile;
        // A new private profile starts with no certificate exceptions.
        if (privateMode && !simBrowser.hasPrivateProfile())
            PageViews.forget(true);
        return privateMode ? simBrowser.privateProfile() : simBrowser.profile;
    }
    // A page view in this window. It is made by PageViewFactory, not from
    // a component of this window, so that it can outlive the window: a page
    // this one opens moves to another card (_webView "create").
    function _makeView(id, privateMode, props) {
        const o = { viewId: id, visible: false, privateMode: !!privateMode, profile: _viewProfile(privateMode) };
        for (const k in props || {})
            o[k] = props[k];
        const v = PageViewFactory.create(win, o);
        if (privateMode && _hasSimBrowser)
            simBrowser.trackPrivateView(v);
        return v;
    }

    // A page view's window.close() (or its opener's close() of it).
    // Chromium asks only for a window a script may close. A page another
    // page opened closes its card, as the app's own page closes its window
    // (view.onWindowCloseRequested); one no card has taken yet just goes,
    // and the card that comes for it closes (PageViews.drop). The other
    // page views are part of their app's window (the browser's page,
    // Email's message): the app decides about its window, not the page.
    function _pageCloseRequested(v) {
        if (v.parked) {
            if (PageViews.drop(v))
                v.destroy();
            return;
        }
        if (v.opened && _webViews[v.viewId] === v)
            closeRequested();
    }

    // The window closing: its page views go with it, and the pages it
    // opened that no card has taken yet (PageViews.release). A view it
    // opened that another card took is that card's.
    function _dropViews() {
        for (const id in _webViews) {
            if (_webViews[id])
                _webViews[id].destroy();
        }
        _webViews = {};
        PageViews.release(win).forEach((v) => v.destroy());
    }

    function _webView(p) {
        var v = _webViews[p.id];
        if (p.op === "create") {
            if (v)
                return;
            // A page another page opened that closed before this card
            // came: the card goes too.
            if (p.identifier && PageViews.closed(p.identifier)) {
                Qt.callLater(win.closeRequested);
                return;
            }
            // A page another page opened (createPage), waiting for this
            // card's view: it moves here and reports what it shows, then
            // what it did meanwhile (PageViews.queue: a download, a page it
            // opened, its load), each once.
            const opened = p.identifier ? PageViews.take(p.identifier) : null;
            if (opened) {
                opened.parent = win;
                opened.owner = win;
                opened.viewId = p.id;
                opened.parked = false;
                _webViews[p.id] = opened;
                const waited = PageViews.flush(opened);
                opened.report();
                // A page that loaded without a load to tell (none queued).
                if (!opened.loading && !PageViews.hasLoadEvent(waited)) {
                    opened.send("loadStopped", []);
                    opened.send("documentLoadFinished", []);
                }
                waited.forEach((e) => opened.send(e.name, e.args));
                // Its certificate, refused before it came here: this
                // card's browser asks (_certificateError; never queued).
                if (opened.pendingCert)
                    _askCertificate(opened);
                return;
            }
            _webViews[p.id] = _makeView(p.id, p.private, {});
            return;
        }
        if (!v)
            return;
        switch (p.op) {
        case "geometry":
            // Stepping aside for something drawn in the page over it (an
            // Enyo popup, the share sheet: nothing in the page can draw over
            // a native view): a picture of it goes to the page first, in its
            // place under them, so the page stays seen (dimmed) rather than
            // the white of an empty rectangle, as BrowserServer's page,
            // drawn in the app, did.
            if (v.visible && !p.visible && v.width > 0 && v.height > 0 && p.width > 0 && p.height > 0) {
                const id = p.id;
                v.grabToImage(function (result) {
                    win._webViewEvent(id, "phoenixSnapshot", ["data:image/png;base64," + ImageTools.pngBase64(result.image)]);
                    if (win._webViews[id] === v && v.phoenixHide)
                        v.visible = false;
                });
                v.phoenixHide = true;
            } else {
                v.phoenixHide = false;
                v.visible = p.visible;
            }
            v.x = p.x * win.zoom;
            v.y = p.y * win.zoom;
            v.width = p.width * win.zoom;
            v.height = p.height * win.zoom;
            break;
        case "open": v.url = p.url; break;
        case "redirects": v.redirects = p.list || []; break;
        case "html": v.loadHtml(p.html, p.url); break;
        case "back": v.goBack(); break;
        case "forward": v.goForward(); break;
        case "reload": v.reload(); break;
        case "stop": v.stop(); break;
        // Find on Page: the next match (or the one before), and the count
        // back ("phoenixFindResult": active match, matches).
        case "find":
            v.findText(p.text || "", p.backward ? WebEngineView.FindBackward : 0);
            break;
        // Private Browsing on or off (the browser's app menu): the page
        // starts again in a view of the other profile, at the same place.
        case "private":
            if (!!p.on === v.privateMode)
                break;
            // What the view carries across (PageViews.carried: its place,
            // the app's redirects and script, Block Popups).
            _webViews[p.id] = _makeView(p.id, p.on, PageViews.carried(v));
            if (p.url)
                _webViews[p.id].url = p.url;
            v.destroy();
            break;
        case "blockPopups": v.blockPopups = p.on !== false; break;
        // The browser's SSL dialog answered (sendDialogResponse): "1" Trust
        // Always (the runtime keeps the certificate for the host), "2"
        // Trust Once, "0" Don't Trust.
        case "dialogResponse": _certificateAnswer(v, String(p.response)); break;
        case "bridge": _setBridge(v, p); break;
        case "bridgePost": _bridgePost(v, p.message); break;
        case "edit": edit(p.action, v); break;
        case "print": _print(v, p); break;
        case "destroy":
            delete _webViews[p.id];
            v.destroy();
            break;
        }
    }

    SignInBar {
        id: signInBar
        visible: win.signInCard
        anchors { left: parent.left; right: parent.right; top: parent.top }
        height: win.signInCard ? Theme.px(40) : 0
        hostName: { var m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@\/?#]*@)?([^\/?#]+)/i.exec(String(view.url)); return m && win._remotePage ? m[1] : ""; }
        secure: /^https:/i.test(String(view.url))
        loading: view.loading
        onCancel: win.closeRequested()
    }

    WebEngineView {
        id: view
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom; top: signInBar.bottom }
        profile: phoenixWebProfile
        url: win.url
        zoomFactor: win.zoom
        backgroundColor: win.transparent ? "transparent" : "white"

        settings.localContentCanAccessRemoteUrls: true
        settings.javascriptCanOpenWindows: true
        settings.javascriptCanAccessClipboard: true
        // PalmSystem.paste() and Enyo's Input paste (document.execCommand).
        settings.javascriptCanPaste: true
        settings.showScrollBars: false
        // Apps start and continue media themselves (Music's next song), as under WebAppMgr.
        settings.playbackRequiresUserGesture: false

        // Links to other schemes never reach the computer's own apps: the
        // runtime hands them to the application manager, and in a site the
        // link script reports them (linkRequested).
        settings.unknownUrlSchemePolicy: WebEngineSettings.DisallowUnknownUrlSchemes
        Component.onCompleted: {
            if (win.site)
                win._addLinkScript(view);
        }
        onNavigationRequested: (request) => win._navigation(request)

        onJavaScriptConsoleMessage: (level, message, lineNumber, sourceID) => {
            if (message.indexOf(Links.LINK_PREFIX) === 0) {
                if (win.site)
                    win.linkRequested(message.substring(Links.LINK_PREFIX.length));
                return;
            }
            // A site has no runtime: it does not talk to the shell; nor does
            // the provider's page in the Sign In card.
            if (message.indexOf("__phoenix__") === 0 && (win.site || (win.signInCard && win._remotePage)))
                return;
            if (message.indexOf("__phoenix__") === 0) {
                try {
                    const m = JSON.parse(message.substring(11));
                    if (m.type === "webView")
                        win._webView(m.payload);
                    else if (m.type === "print")
                        win._print(view, m.payload);
                    else if (m.type === "editAction")
                        win.edit(m.payload.action);
                    else if (m.type === "editMenu")
                        win._openEditPopup(view, Qt.rect(m.payload.x * win.zoom, m.payload.y * win.zoom,
                                                         m.payload.width * win.zoom, m.payload.height * win.zoom),
                                           ["selectAll", "cut", "copy", "paste"].filter(
                                               (a) => m.payload["can" + a.charAt(0).toUpperCase() + a.slice(1)]));
                    else
                        win.hostMessage(m.type, m.payload);
                } catch (e) {
                    console.warn("phoenix-sim: bad host message", message);
                }
                return;
            }
            if (level === WebEngineView.ErrorMessageLevel)
                console.warn("[" + win.appId + "] " + message + " (" + sourceID + ":" + lineNumber + ")");
        }

        onLoadingChanged: (info) => {
            if (info.status === WebEngineView.LoadStartedStatus)
                win.loadStarted();
            else if (info.status === WebEngineView.LoadSucceededStatus)
                win.loaded();
        }
        onNewWindowRequested: (request) => win._newWindow(request)
        onWindowCloseRequested: win.closeRequested()
        touchHandleDelegate: selectionHandle
        onContextMenuRequested: (request) => win._contextMenu(view, request)
        onTouchSelectionMenuRequested: (request) => win._touchMenu(view, request)
        // Phoenix's pickers, never this computer's disk (Files, above).
        onFileDialogRequested: (request) => win._fileDialog(view, request)
        onFileSystemAccessRequested: (request) => win._fileSystemAccess(request)
        // Camera and microphone for the Camera app, as an app's
        // requiredPermissions would grant them on a device. Nothing else.
        onFeaturePermissionRequested: (securityOrigin, feature) => {
            const media = feature === WebEngineView.MediaVideoCapture
                || feature === WebEngineView.MediaAudioCapture
                || feature === WebEngineView.MediaAudioVideoCapture;
            view.grantFeaturePermission(securityOrigin, feature, media);
        }
    }
}
