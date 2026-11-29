// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// org.webosphoenix.service.dav: the methods com.palm.service.accounts and
// the apps call on a Synergy transport, for the CardDAV / CalDAV account
// template com.webosphoenix.dav
// (apps/dav/public/accounts/com.webosphoenix.dav/com.webosphoenix.dav.json).
// The names and parameters are the ones app-services uses:
//
//   checkCredentials {username, password, templateId, config: {serverUrl}, accountId?}
//       the template's validator (enyo lib/accounts login-utils.js
//       createValidatorParams; accounts service handlers/create.js
//       checkPassword). -> {credentials: {common: {password, serverUrl}},
//       config: {serverUrl, principalUrl, ...}} or errorCode
//       ("401_UNAUTHORIZED", "HOST_NOT_FOUND", ... from enyo lib/accounts/source/errors.js)
//   onCreate {accountId, config}           handlers/notify-created.js
//   onEnabled {accountId, capabilityProviderId, enabled}
//                                          notify-created.js, handlers/modify.js
//   onCredentialsChanged {accountId}       handlers/credentials.js, modify.js
//   onDelete {accountId}                   handlers/notify-deleted.js
//   sync {accountId, capability?}          the capability's "sync" method, which
//       the apps' "Sync now" and the periodic activity call through
//       com.palm.activitymanager (core-apps Contacts app/Prefs.js,
//       Calendar app/shared/CalendarsManager.js syncAccount)
//   accountSettings {accountId}            Phoenix: the server address, for
//       the account wizard (apps/dav/accounts/) when a password is changed
//
// The same service is the transport of the Subscribed Calendar account
// (template com.webosphoenix.webcal; lib/webcal.js): a public .ics address
// read one way into a read-only calendar, every 30 minutes. Its validator
// is checkCredentials {templateId: "com.webosphoenix.webcal", config:
// {url}}, which reads the file; the address is the account's credentials
// (common.url).
//
// And of the account presets (lib/presets.js): a provider's own account
// type whose servers are fixed, iCloud (template com.webosphoenix.icloud,
// contacts.icloud.com and caldav.icloud.com). Its validator is
// checkCredentials {templateId: "com.webosphoenix.icloud", username (the
// Apple Account's email), password (an app-specific password)}; the hosts
// come from the preset, never from the page, and its sync is this one.
//
// It is written against a luna.call(uri, params) -> Promise<reply>
// function so it runs unchanged on a device (service.js, webos-service),
// in the simulator (runtime/phoenix-runtime.js) and in tests.

"use strict";

var synckit = require("@phoenix/synckit");
var syncLib = require("./lib/sync");
var davclient = require("./lib/davclient");
var webcalLib = require("./lib/webcal");
var presets = require("./lib/presets");

var SERVICE = "org.webosphoenix.service.dav";
var PROVIDER_CAPABILITY = {
    "com.webosphoenix.dav.contacts": "CONTACTS",
    "com.webosphoenix.dav.calendar": "CALENDAR",
    "com.webosphoenix.webcal.calendar": "CALENDAR"
};
Object.assign(PROVIDER_CAPABILITY, presets.providerCapabilities());
var WEBCAL = "com.webosphoenix.webcal";
// A subscribed calendar is read again this often (WebCal Sync's 30 minutes).
var WEBCAL_INTERVAL = "30m";

// A thrown error -> an error code the Accounts app can show (@phoenix/synckit errors.js).
var errorCodeOf = synckit.errorCodeOf;
var fail = synckit.fail;

// Every request goes through @phoenix/synckit's createHttp (http.js): a
// timeout, retries of dropped connections and 502 / 504, and 429 / 503
// with Retry-After waited out when short, otherwise ending the sync with
// "503_SERVICE_UNAVAILABLE" and a retryAt before which nothing more is sent
// for that account (kept per account while the service runs).
//
// options: { luna: {call(uri, params) -> Promise<reply>}, request, log?, localTz?,
//            savePhoto?, linkPersons?, periodicSync? ("1h"; false for none),
//            http? (createHttp's options for tests: sleep, now, maxWaitMs, retries, timeoutMs),
//            presetHosts?() -> {"<templateId>": {carddav, caldav}} | null (the image's
//            /etc/palm/dav/presets.json; lib/presets.js) }
function createDavService(options) {
    var log = options.log || function () {};
    // Luna, db8 and the accounts service, the scheduler and the "one sync
    // at a time per account" rule come from the shared sync layer.
    var luna = options.luna;
    var bus = synckit.createLuna(luna);
    var db = bus.db;
    var tempdb = bus.tempdb;
    var credentials = bus.credentials;
    var accountInfo = bus.accountInfo;
    var scheduler = synckit.createScheduler({ call: bus.call, service: SERVICE, log: log });
    var serialize = synckit.createSerializer();
    // One thing at a time per account: a sync, then the removal of its data
    // asked for meanwhile (it must not run under a sync that would write
    // the data back), or the other way round. serialize() above only joins
    // a second sync to the one running.
    var lanes = {};
    function exclusive(accountId, fn) {
        var job = (lanes[accountId] || Promise.resolve()).then(fn);
        var tail = job.then(function () {}, function () {});
        lanes[accountId] = tail;
        tail.then(function () { if (lanes[accountId] === tail) delete lanes[accountId]; });
        return job;
    }

    // Per account: until when the server asked us to wait (http.js backoff).
    var backoffs = {};
    function requestFor(accountId) {
        var backoff = accountId ? (backoffs[accountId] = backoffs[accountId] || { retryAt: 0 }) : { retryAt: 0 };
        return synckit.createHttp(Object.assign({ log: log }, options.http || {}, { request: options.request, backoff: backoff })).request;
    }

    function presetOf(templateId) {
        var hosts = null;
        try { hosts = options.presetHosts ? options.presetHosts() : null; } catch (e) { log("preset hosts: " + e.message); }
        return presets.presetFor(templateId, hosts);
    }

    function engine(accountId, creds, username, preset) {
        return syncLib.createEngine({
            db: db, tempdb: tempdb, request: requestFor(accountId), accountId: accountId,
            username: username, password: creds.password, localTz: options.localTz, log: log,
            linkPersons: options.linkPersons, savePhoto: options.savePhoto,
            services: preset ? preset.services : undefined, providers: preset ? preset.providers : undefined,
            checkUrl: preset ? preset.checkUrl : undefined, passwordRefused: preset ? preset.passwordRefused : undefined
        });
    }

    function enabledCapabilities(account) {
        return (account.capabilityProviders || []).map(function (c) { return PROVIDER_CAPABILITY[c.id]; }).filter(Boolean);
    }

    function isWebcal(accountId) {
        return accountInfo(accountId).then(function (a) { return a && a.templateId === WEBCAL; }, function () { return false; });
    }

    function schedulePeriodic(accountId) {
        if (options.periodicSync === false) return Promise.resolve();
        return isWebcal(accountId).then(function (webcal) {
            return scheduler.schedule(accountId, {
                every: webcal ? WEBCAL_INTERVAL : options.periodicSync || "1h",
                description: (webcal ? "Subscribed calendar refresh for account " : "CardDAV / CalDAV sync for account ") + accountId
            });
        });
    }

    function cancelPeriodic(accountId) { return scheduler.cancel(accountId); }

    // A sync started by the service itself goes through the bus like any
    // other, so whoever serializes syncs (the simulator's cross-page lock)
    // sees it too.
    function syncOverBus(accountId, capability) {
        var params = { accountId: accountId };
        if (capability) params.capability = capability;
        return Promise.resolve(luna.call("luna://" + SERVICE + "/sync", params)).then(function (r) {
            if (r && r.returnValue === false) log("sync of " + accountId + " failed: " + (r.errorText || r.errorCode));
        }, function (e) { log("sync of " + accountId + " failed: " + e.message); });
    }

    var methods = {
        checkCredentials: function (p) {
            if (p.templateId === WEBCAL) {
                return Promise.resolve().then(function () {
                    return webcalLib.createWebcal({ db: db, request: options.request, log: log }).check((p.config || {}).url || p.username);
                }).then(function (found) {
                    return {
                        returnValue: true,
                        username: (p.config && p.config.name) || found.name,
                        credentials: { common: { password: "", url: found.url } },
                        config: { url: found.url, name: (p.config && p.config.name) || found.name, events: found.events }
                    };
                }, fail);
            }
            var config = p.config || {};
            var preset = presetOf(p.templateId);
            // A preset's hosts are its own: a server the page sends is ignored.
            var serverUrl = preset ? preset.services.carddav : config.serverUrl || config.server || "";
            return Promise.resolve().then(function () {
                // Changing the password of an existing account also refreshes its server record.
                if (p.accountId) {
                    return syncLib.createEngine({ db: db, request: requestFor(), accountId: p.accountId,
                                                  username: p.username, password: p.password, log: log,
                                                  services: preset ? preset.services : undefined,
                                                  checkUrl: preset ? preset.checkUrl : undefined }).setup(serverUrl);
                }
                return davclient.createClient({ request: requestFor(), serverUrl: preset ? null : serverUrl,
                                                services: preset ? preset.services : undefined, username: p.username,
                                                password: p.password, log: log, checkUrl: preset ? preset.checkUrl : undefined }).discover();
            }).then(function (found) {
                // A service whose host failed: no account on half an answer.
                var down = found.unavailable && (found.unavailable.addressbooks || found.unavailable.calendars);
                if (down) throw down;
                return {
                    returnValue: true,
                    username: p.username,
                    credentials: { common: { password: p.password, serverUrl: found.serverUrl } },
                    config: { serverUrl: found.serverUrl, principalUrl: found.principalUrl || "",
                              addressbooks: found.addressbooks.length, calendars: found.calendars.length }
                };
            }).then(null, function (e) {
                var r = fail(e);
                // iCloud answers 401 to the Apple Account's own password as to a
                // wrong one: say what it wants (its sign-in page says it too).
                if (preset && r.errorCode === "401_UNAUTHORIZED" && preset.signInRefused) r.errorText = preset.signInRefused;
                return r;
            });
        },

        onCreate: function (p) {
            // A subscribed calendar keeps nothing but its address (in its credentials).
            if (p.config && p.config.url && !p.config.serverUrl) return Promise.resolve({ returnValue: true });
            return credentials(p.accountId).then(function (creds) {
                var serverUrl = (p.config && p.config.serverUrl) || creds.serverUrl;
                return accountInfo(p.accountId).then(function (account) {
                    // No network here: the account record from what the validator found.
                    return db.find({ from: syncLib.KINDS.account, where: [{ prop: "accountId", op: "=", val: p.accountId }] })
                        .then(function (r) {
                            var rec = Object.assign(r[0] || { _kind: syncLib.KINDS.account, accountId: p.accountId }, {
                                serverUrl: davclient.normalizeServer(serverUrl), username: account.username,
                                principalUrl: (p.config && p.config.principalUrl) || ""
                            });
                            return db.put([rec]);
                        });
                });
            }).then(function () { return { returnValue: true }; }, fail);
        },

        onEnabled: function (p) {
            var capability = PROVIDER_CAPABILITY[p.capabilityProviderId];
            if (!capability) return Promise.resolve({ returnValue: false, errorCode: "UNSUPPORTED_CAPABILITY" });
            if (p.enabled) {
                // Reply now; the first sync runs in the background.
                schedulePeriodic(p.accountId).then(function () { return syncOverBus(p.accountId, capability); });
                return Promise.resolve({ returnValue: true });
            }
            // After a sync that is running: it would bring the data back.
            return exclusive(p.accountId, function () {
                return credentials(p.accountId).catch(function () { return {}; }).then(function (creds) {
                    return engine(p.accountId, creds, "").removeData(capability);
                });
            }).then(function () {
                return accountInfo(p.accountId).then(function (account) {
                    var left = enabledCapabilities(account).filter(function (c) { return c !== capability; });
                    if (!left.length) return cancelPeriodic(p.accountId);
                }, function () { return cancelPeriodic(p.accountId); });
            }).then(function () { return { returnValue: true }; }, fail);
        },

        // For the account wizard's "modify" mode: the server it signed in to.
        accountSettings: function (p) {
            return db.find({ from: syncLib.KINDS.account, where: [{ prop: "accountId", op: "=", val: p.accountId }] })
                .then(function (r) {
                    var rec = r[0];
                    return rec ? { returnValue: true, serverUrl: rec.serverUrl, username: rec.username, lastSync: rec.lastSync || 0 }
                               : { returnValue: false, errorCode: "400_BAD_REQUEST", errorText: "unknown account" };
                }, fail);
        },

        onCredentialsChanged: function (p) {
            syncOverBus(p.accountId);
            return Promise.resolve({ returnValue: true });
        },

        onDelete: function (p) {
            return cancelPeriodic(p.accountId).then(function () {
                // After a sync that is running, which would leave its writes behind.
                return exclusive(p.accountId, function () { return engine(p.accountId, {}, "").removeData(); });
            }).then(function () {
                delete backoffs[p.accountId];
                return { returnValue: true };
            }, fail);
        },

        // One sync at a time per account: a second request waits for the
        // running one and gets its result.
        sync: function (p) {
            var accountId = p.accountId;
            if (!accountId) return Promise.resolve({ returnValue: false, errorCode: "400_BAD_REQUEST", errorText: "accountId is required" });
            return serialize(accountId, function () { return exclusive(accountId, function () {
                return Promise.all([credentials(accountId), accountInfo(accountId)]).then(function (r) {
                    var creds = r[0], account = r[1];
                    var caps = enabledCapabilities(account);
                    if (p.capability) caps = caps.filter(function (c) { return c === p.capability; });
                    if (!caps.length) return { returnValue: true, skipped: "no enabled capability" };
                    if (account.templateId === WEBCAL) {
                        return webcalLib.createWebcal({ db: db, request: options.request, accountId: accountId, localTz: options.localTz, log: log })
                            .sync(creds.url, account.username).then(function (stats) { return { returnValue: true, stats: stats }; });
                    }
                    return engine(accountId, creds, account.username, presetOf(account.templateId)).sync({ capabilities: caps }).then(function (stats) {
                        return { returnValue: true, stats: stats };
                    });
                }).then(null, fail).then(function (reply) {
                    // A periodic activity is told the run is over (legacy activity manager "complete").
                    scheduler.complete(p.$activity);
                    return reply;
                });
            }); });
        }
    };
    // Every call is answered: whatever throws or rejects (a bug included)
    // becomes the failure reply, so no caller (a sign-in page, the bus)
    // is left waiting.
    Object.keys(methods).forEach(function (name) {
        var method = methods[name];
        methods[name] = function (p) {
            try {
                return Promise.resolve(method(p || {})).then(null, function (e) {
                    log(name + " failed: " + (e && e.message || e));
                    return fail(e);
                });
            } catch (e) {
                log(name + " failed: " + (e && e.message || e));
                return Promise.resolve(fail(e));
            }
        };
    });
    return methods;
}

var METHODS = ["checkCredentials", "onCreate", "onEnabled", "onCredentialsChanged", "onDelete", "sync", "accountSettings"];

module.exports = { createDavService: createDavService, METHODS: METHODS, SERVICE: SERVICE, errorCodeOf: errorCodeOf };
