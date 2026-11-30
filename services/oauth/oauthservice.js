// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.oauth: OAuth 2.0 sign-ins for Synergy
// connectors (docs/SYNERGY-CONNECTORS.md 4.1, docs/SYNERGY-MODERN.md 4.4),
// the part the Fediverse connector needs (phase C2): the authorization
// code flow with PKCE (RFC 7636, S256) in a system browser sheet, tokens
// kept in the key store, never handed to a page.
//
//   authorize {authorizationEndpoint, tokenEndpoint, clientId, clientSecret?,
//              scope, redirectUri?, revocationEndpoint?, owner?, relay?}
//       shows the provider's sign-in page in the browser sheet (its address
//       bar visible; the caller cannot read the page), waits for the
//       redirect, checks `state`, exchanges the code with the PKCE
//       verifier, and keeps the tokens under a new key:
//       -> {keyId, scope, tokenType} or errorCode "CANCELED" (the user
//       closed the sheet or the card), "ACCESS_DENIED" (refused on the
//       provider's page), "401_UNAUTHORIZED" (the code was not accepted),
//       "TIMEOUT" (nothing came back for ten minutes), "BAD_PARAMS" (a
//       redirect this device cannot receive), "CONNECTION_FAILED" (the token
//       endpoint could not be reached), "500_SERVER_ERROR"
//       relay: a provider's name on Phoenix's token relay (Phoenix-Web-
//       Services POST /v1/oauth-broker/<relay>/exchange and /refresh,
//       docs/SYNERGY-CONNECTORS.md "The token relay"), for a provider whose
//       token endpoint asks for the client secret, which stays on the
//       server: this device still shows the page, receives the redirect and
//       keeps the PKCE verifier; the code, the verifier and the redirect go
//       to the relay through the account service (env.relay), which adds
//       the device's Phoenix token; tokenEndpoint is then not used and no
//       clientSecret is sent or kept. Refreshes go the same way. Without a
//       relay here: errorCode "NOT_AVAILABLE"; the relay busy (429, 503):
//       "503_SERVICE_UNAVAILABLE" with retryAt (ms since the epoch), on
//       authorize and token alike (viaRelay below)
//   cancel {owner?}         ends the caller's sign-in that is waiting in the
//                           sheet or card: its authorize answers CANCELED and
//                           the card closes (Settings' Cancel; the account
//                           service forgets what a sign-in canceled brings)
//   token {keyId, refresh?} -> {accessToken, tokenType, expiresAt} (refreshed
//                              when it has expired and a refresh token is kept;
//                              refresh: true renews it now, when the provider
//                              refused the one kept before it expired here: a
//                              clock that differs, a token revoked; Home
//                              Assistant's frontend asks so, getExternalAuth
//                              {force})
//   forget {keyId, revoke?} revokes the token (RFC 7009, when the provider
//                           has an endpoint) and deletes the key; revoke:
//                           false only deletes it (Google ends the app's
//                           whole grant on a revocation, every token of it:
//                           a sign-in again keeps the new one)
//   client {name, value?}   a client registration the caller keeps here
//                           (Mastodon's per-server client id and secret,
//                           SYNERGY-MODERN.md 4.4: "the per-device client
//                           secret goes into the key store"); value null
//                           deletes it
//   redirectUri {}          -> {redirectUri, fixedRedirectUri, relay}: where this
//                              device's sign-ins come back to, for a client
//                              registration. On a device redirectUri is the
//                              RFC 8252 loopback address without a port
//                              (http://127.0.0.1/oauth/callback: each sign-in
//                              listens on an ephemeral port, for providers
//                              that match loopback redirects on any port),
//                              fixedRedirectUri the same with the service's
//                              fixed port (for providers that match exactly:
//                              docs/DEVELOPER-APPS.md); in the simulator's
//                              sheet both are its signed-in.html; relay:
//                              whether authorize takes `relay` here;
//                              relayRedirectUri, relayFixedRedirectUri: the
//                              same two for a relay sign-in, which always
//                              comes back to a loopback address (in the
//                              simulator's sheet mode too: Box's registration
//                              takes only the fixed port's, #122)
//   pending {session}       the Sign In card's page only: the address of
//                           the sign-in it was launched for (signincard.js)
//   wipe {}                 the system only (Erase): every key and client
//                           registration, and the store's own key
//
// Keys belong to their owner: the service that asked (owner defaults to
// the caller; a connector's sign-in page may name the service its template
// names, mayActFor). Only the owner reads, refreshes or forgets them.
//
// Written against injected pieces, so the same file runs on a device
// (service.js, device.js) and in the simulator (runtime/phoenix-runtime.js,
// "OAuth"):
//   request({method, url, headers, body}) -> {status, headers, body}
//   keystore {get(id), put(id, record), del(id), wipe?()} -> Promise
//   redirect(requested, {state}) -> Promise<{redirectUri, result?, close()}>
//       optional: where this sign-in's redirect comes back to, made for it
//       (device.js: the loopback listener, loopback.js); without it the
//       requested address is used as it is
//   sheet(url, redirectUri, pending) -> Promise<the redirect address | null>
//       shows the provider's page (the simulator's sheet; on a device the
//       Sign In card, signincard.js, which also ends on pending.result);
//       may reject with errorCode "TIMEOUT"
//   closeSheet(url)  optional: closes the sheet or card shown for the
//       sign-in whose provider address is url (cancel)
//   card {pending(p, caller)}  optional: the Sign In card's question
//   crypto {randomBytes(n) -> Uint8Array, sha256(bytes) -> Promise<Uint8Array>}
//   redirectUri, fixedRedirectUri  the addresses above
//   relay({provider, step: "exchange", code, codeVerifier, redirectUri} |
//         {provider, step: "refresh", refreshToken}) -> Promise<the account
//       service's tokenRelay reply: {returnValue, accessToken, refreshToken,
//       tokenType, expiresIn, scope} or {returnValue: false, errorCode}>
//       optional: Phoenix's token relay (above)
//   mayActFor(caller, owner) -> bool, mayWipe(caller) -> bool, now(), log()

"use strict";

function b64url(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    var b = typeof btoa === "function" ? btoa(s) : Buffer.from(s, "latin1").toString("base64");
    return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function utf8(s) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
    return new Uint8Array(Buffer.from(s, "utf8"));
}

function form(o) {
    return Object.keys(o).filter(function (k) { return o[k] !== undefined && o[k] !== null && o[k] !== ""; })
        .map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(o[k]); }).join("&");
}

function queryOf(url) {
    var out = {};
    var q = String(url).replace(/#.*$/, "").split("?")[1] || "";
    q.split("&").forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf("=");
        var k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, " "));
        out[k] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " "));
    });
    return out;
}

function fail(code, text) { return { returnValue: false, errorCode: code, errorText: text }; }
function ok(extra) { return Object.assign({ returnValue: true }, extra || {}); }

var METHODS = ["authorize", "token", "forget", "client", "redirectUri", "pending", "wipe", "cancel"];

function createOAuthService(env) {
    var log = env.log || function () {};
    var now = env.now || function () { return Date.now(); };
    var mayActFor = env.mayActFor || function (caller, owner) { return caller === owner; };
    var waiting = {};   // owner -> cancel(): the sign-in each owner has in the sheet

    function ownerOf(p, caller) {
        var owner = p.owner || caller;
        if (!owner) throw Object.assign(new Error("Who is asking is not known"), { errorCode: "PERMISSION_DENIED" });
        if (owner !== caller && !mayActFor(caller, owner)) throw Object.assign(new Error(caller + " may not sign in for " + owner), { errorCode: "PERMISSION_DENIED" });
        return owner;
    }

    function postToken(endpoint, params) {
        return Promise.resolve(env.request({
            method: "POST", url: endpoint,
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body: form(params)
        })).then(null, function (e) {
            throw Object.assign(new Error("Cannot reach " + String(endpoint).replace(/^[a-z]+:\/\/([^\/?#]*).*$/i, "$1") + " (" + (e && e.message) + ")"),
                                { errorCode: "CONNECTION_FAILED" });
        }).then(function (res) {
            var body = null;
            try { body = JSON.parse(res.body || "null"); } catch (e) { body = null; }
            if (res.status !== 200 || !body || !body.access_token) {
                var e = new Error("The token endpoint answered " + res.status + (body && body.error ? " (" + body.error + ")" : ""));
                e.errorCode = res.status === 400 || res.status === 401 ? "401_UNAUTHORIZED" : res.status >= 500 ? "500_SERVER_ERROR" : "UNKNOWN_ERROR";
                throw e;
            }
            return body;
        });
    }

    // The relay's answer as a token endpoint's body; its refusals as
    // postToken's (PROVIDER_REFUSED: the code or refresh token was not
    // accepted, which puts the warning on the account; UNKNOWN_PROVIDER:
    // the server holds no secret for it). A busy or resting server (429,
    // 503) is 503_SERVICE_UNAVAILABLE with retryAt, the time its
    // Retry-After names (a minute without one), as synckit's http.js does
    // for a provider; nothing else flags the account (the relay or the
    // provider away, Phoenix's own sign-in ended), and the key is kept.
    function viaRelay(provider, params) {
        return Promise.resolve(env.relay(Object.assign({ provider: provider }, params))).then(function (r) {
            if (!r || r.returnValue === false || typeof r.accessToken !== "string" || !r.accessToken) {
                var code = r && r.returnValue === false ? r.errorCode : "SERVER_ERROR";
                var e = new Error("Phoenix's token relay: " + ((r && r.returnValue === false && r.errorText) || "no access token in its answer"));
                if (code === "RATE_LIMITED" || code === "UNAVAILABLE") {
                    e.retryAt = now() + Math.max(1, Number(r.retryAfter) || 60) * 1000;
                    e.errorCode = "503_SERVICE_UNAVAILABLE";
                    e.message = "Phoenix's token relay is busy; trying again after " + new Date(e.retryAt).toISOString();
                    throw e;
                }
                e.errorCode = code === "PROVIDER_REFUSED" || code === "BAD_REQUEST" ? "401_UNAUTHORIZED"
                    : code === "UNKNOWN_PROVIDER" || code === "NOT_FOUND" ? "NOT_AVAILABLE"
                    : code === "PROVIDER_UNAVAILABLE" || code === "SERVER_ERROR" || code === "BAD_SERVER" ? "500_SERVER_ERROR"
                    : typeof code === "string" && code ? code : "UNKNOWN_ERROR";
                throw e;
            }
            return { access_token: r.accessToken, refresh_token: r.refreshToken || undefined, token_type: r.tokenType || "Bearer",
                     expires_in: r.expiresIn || undefined, scope: r.scope || "" };
        });
    }

    function keep(rec, body) {
        rec.accessToken = String(body.access_token);
        rec.tokenType = String(body.token_type || "Bearer");
        if (body.refresh_token) rec.refreshToken = String(body.refresh_token);
        rec.scope = String(body.scope || rec.scope || "");
        rec.expiresAt = body.expires_in ? now() + Number(body.expires_in) * 1000 : 0;
        return rec;
    }

    function owned(p, caller) {
        if (!p.keyId) return Promise.reject(Object.assign(new Error("keyId is required"), { errorCode: "BAD_PARAMS" }));
        return Promise.resolve(env.keystore.get("key:" + p.keyId)).then(function (rec) {
            if (!rec) throw Object.assign(new Error("No such key"), { errorCode: "NOT_FOUND" });
            if (rec.owner !== caller) throw Object.assign(new Error("Not this caller's key"), { errorCode: "PERMISSION_DENIED" });
            return rec;
        });
    }

    function wrap(promise) {
        return promise.then(function (r) { return r; }, function (e) {
            var r = fail(e.errorCode || "UNKNOWN_ERROR", String(e && e.message || e));
            if (e && e.retryAt) r.retryAt = e.retryAt;
            return r;
        });
    }

    // The keys forgotten while this service runs: a refresh that was in
    // flight when its key was forgotten (the account removed) does not
    // write the key back. Checked and set synchronously, so no write can
    // come between.
    var forgotten = {};

    return {
        redirectUri: function () {
            return Promise.resolve(ok({ redirectUri: env.redirectUri, fixedRedirectUri: env.fixedRedirectUri || env.redirectUri, relay: !!env.relay,
                                        relayRedirectUri: env.relayRedirectUri || env.redirectUri,
                                        relayFixedRedirectUri: env.relayFixedRedirectUri || env.fixedRedirectUri || env.redirectUri }));
        },

        pending: function (p, caller) {
            if (!env.card) return Promise.resolve(fail("UNSUPPORTED", "No Sign In card here"));
            return wrap(Promise.resolve(env.card.pending(p || {}, caller)));
        },

        wipe: function (p, caller) {
            return wrap(Promise.resolve().then(function () {
                if (!env.mayWipe || !env.mayWipe(caller)) throw Object.assign(new Error("Only the system erases the key store"), { errorCode: "PERMISSION_DENIED" });
                if (!env.keystore.wipe) throw Object.assign(new Error("This key store cannot be wiped"), { errorCode: "UNSUPPORTED" });
                log("wiping the key store");
                return Promise.resolve(env.keystore.wipe()).then(function () { return ok(); });
            }));
        },

        authorize: function (p, caller) {
            return wrap(Promise.resolve().then(function () {
                var owner = ownerOf(p, caller);
                var relay = p.relay === undefined || p.relay === null || p.relay === "" ? null : p.relay;
                if (relay !== null && (typeof relay !== "string" || !/^[a-z0-9-]{1,40}$/.test(relay)))
                    throw Object.assign(new Error("relay: a provider's name"), { errorCode: "BAD_PARAMS" });
                if (relay && !env.relay) throw Object.assign(new Error("Phoenix's token relay is not available in this build"), { errorCode: "NOT_AVAILABLE" });
                (relay ? ["authorizationEndpoint", "clientId"] : ["authorizationEndpoint", "tokenEndpoint", "clientId"]).forEach(function (k) {
                    if (!/^https?:\/\//.test(String(p[k] || "")) && k !== "clientId") throw Object.assign(new Error(k + " must be an http(s) address"), { errorCode: "BAD_PARAMS" });
                    if (!p[k]) throw Object.assign(new Error(k + " is required"), { errorCode: "BAD_PARAMS" });
                });
                // The relay takes only a loopback redirect: where the way in
                // is otherwise another page (the simulator's sheet), a relay
                // sign-in comes back to the environment's loopback (Codex on #122).
                var redirectUri = p.redirectUri || (relay && env.relayRedirectUri) || env.redirectUri;
                var verifier = b64url(env.crypto.randomBytes(32));
                var state = b64url(env.crypto.randomBytes(16));
                var pending = null;
                // cancel {} ends it as a closed sheet does, from now on: a
                // cancel while the listener opens or the digest is computed
                // ends it before any sheet opens (Codex on #117: it found
                // nothing to cancel then, and the card opened all the same).
                var cancelled = false, sheetOpen = false, shownUrl = null, endCancelled;
                var canceled = new Promise(function (resolve) { endCancelled = resolve; });
                var me = function () {
                    cancelled = true;
                    endCancelled(null);
                    if (sheetOpen && env.closeSheet) env.closeSheet(shownUrl);
                };
                waiting[owner] = me;
                var done = function () {
                    if (waiting[owner] === me) delete waiting[owner];
                    if (pending && pending.close) pending.close();
                };
                return Promise.resolve(env.redirect ? env.redirect(redirectUri, { state: state, relay: !!relay }) : { redirectUri: redirectUri }).then(function (pd) {
                    pending = pd;
                    redirectUri = pd.redirectUri;
                    if (cancelled) return null;
                    return env.crypto.sha256(utf8(verifier));
                }).then(function (digest) {
                    if (cancelled) return null;
                    var url = p.authorizationEndpoint + (p.authorizationEndpoint.indexOf("?") < 0 ? "?" : "&") + form(Object.assign({
                        response_type: "code", client_id: p.clientId, redirect_uri: redirectUri, scope: p.scope || "",
                        state: state, code_challenge: b64url(digest), code_challenge_method: "S256"
                    }, p.params || {}));
                    log("sign-in for " + owner + " at " + url.replace(/\?.*$/, ""));
                    sheetOpen = true;
                    shownUrl = url;
                    return Promise.race([env.sheet(url, redirectUri, pending), canceled]);
                }).then(function (back) { done(); return back; }, function (e) { done(); throw e; }).then(function (back) {
                    if (!back) throw Object.assign(new Error("The sign-in was closed"), { errorCode: "CANCELED" });
                    var q = queryOf(back);
                    if (q.state !== state) throw Object.assign(new Error("The answer is not of this sign-in (state)"), { errorCode: "401_UNAUTHORIZED" });
                    if (q.error) throw Object.assign(new Error(q.error_description || q.error), { errorCode: q.error === "access_denied" ? "ACCESS_DENIED" : "401_UNAUTHORIZED" });
                    if (!q.code) throw Object.assign(new Error("No code in the answer"), { errorCode: "401_UNAUTHORIZED" });
                    if (relay) return viaRelay(relay, { step: "exchange", code: q.code, codeVerifier: verifier, redirectUri: redirectUri });
                    return postToken(p.tokenEndpoint, {
                        grant_type: "authorization_code", code: q.code, redirect_uri: redirectUri, client_id: p.clientId,
                        client_secret: p.clientSecret, code_verifier: verifier
                    });
                }).then(function (body) {
                    var keyId = b64url(env.crypto.randomBytes(18));
                    // Through the relay: no secret here, and no revocation
                    // (the provider asks for the secret there too).
                    var rec = keep(relay ? { owner: owner, relay: relay, tokenEndpoint: "", revocationEndpoint: "", clientId: p.clientId, clientSecret: "", created: now() }
                                         : { owner: owner, tokenEndpoint: p.tokenEndpoint, revocationEndpoint: p.revocationEndpoint || "",
                                             clientId: p.clientId, clientSecret: p.clientSecret || "", created: now() }, body);
                    return Promise.resolve(env.keystore.put("key:" + keyId, rec)).then(function () {
                        return ok({ keyId: keyId, scope: rec.scope, tokenType: rec.tokenType });
                    });
                });
            }));
        },

        token: function (p, caller) {
            return wrap(owned(p, caller).then(function (rec) {
                var fresh = !rec.expiresAt || rec.expiresAt - 60000 > now();
                if (!rec.refreshToken || (fresh && p.refresh !== true))
                    return ok({ accessToken: rec.accessToken, tokenType: rec.tokenType, expiresAt: rec.expiresAt });
                return (rec.relay ? viaRelay(rec.relay, { step: "refresh", refreshToken: rec.refreshToken })
                    : postToken(rec.tokenEndpoint, { grant_type: "refresh_token", refresh_token: rec.refreshToken,
                                                     client_id: rec.clientId, client_secret: rec.clientSecret })).then(function (body) {
                    if (forgotten[p.keyId]) throw Object.assign(new Error("No such key (forgotten while it was refreshed)"), { errorCode: "NOT_FOUND" });
                    keep(rec, body);
                    return Promise.resolve(env.keystore.put("key:" + p.keyId, rec)).then(function () {
                        return ok({ accessToken: rec.accessToken, tokenType: rec.tokenType, expiresAt: rec.expiresAt });
                    });
                });
            }));
        },

        cancel: function (p, caller) {
            return wrap(Promise.resolve().then(function () {
                var owner = ownerOf(p || {}, caller);
                if (!waiting[owner]) return ok({ canceled: false });
                log("sign-in for " + owner + " canceled");
                waiting[owner]();
                return ok({ canceled: true });
            }));
        },

        forget: function (p, caller) {
            return wrap(owned(p, caller).then(function (rec) {
                forgotten[p.keyId] = true;
                // RFC 7009 2.1: the refresh token too, which a provider may
                // otherwise keep valid (revoking it revokes its access tokens
                // at most providers; the access token is revoked as well).
                function revokeOne(token, hint) {
                    return Promise.resolve(env.request({ method: "POST", url: rec.revocationEndpoint,
                                                         headers: { "Content-Type": "application/x-www-form-urlencoded" },
                                                         body: form({ token: token, token_type_hint: hint, client_id: rec.clientId, client_secret: rec.clientSecret }) }))
                        .catch(function (e) { log("token not revoked: " + e.message); });
                }
                var revoke = !rec.revocationEndpoint || p.revoke === false ? Promise.resolve()
                    : (rec.refreshToken ? revokeOne(rec.refreshToken, "refresh_token") : Promise.resolve()).then(function () {
                        return revokeOne(rec.accessToken, "access_token");
                    });
                return revoke.then(function () { return env.keystore.del("key:" + p.keyId); }).then(function () { return ok(); });
            }));
        },

        client: function (p, caller) {
            return wrap(Promise.resolve().then(function () {
                if (!p.name) throw Object.assign(new Error("name is required"), { errorCode: "BAD_PARAMS" });
                var owner = ownerOf(p, caller);
                var id = "client:" + owner + ":" + p.name;
                if (p.value === null) return Promise.resolve(env.keystore.del(id)).then(function () { return ok(); });
                if (p.value !== undefined) return Promise.resolve(env.keystore.put(id, p.value)).then(function () { return ok(); });
                return Promise.resolve(env.keystore.get(id)).then(function (v) { return ok({ value: v === undefined ? null : v }); });
            }));
        }
    };
}

module.exports = { createOAuthService: createOAuthService, METHODS: METHODS, SERVICE: "org.webosphoenix.service.oauth",
                   b64url: b64url, queryOf: queryOf };
