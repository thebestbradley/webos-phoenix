// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The org.webosphoenix.service.reset Luna service on a device: registers the
// methods of reset.js with webos-service (OSE's nodejs-module-webos-service);
// run-js-service starts it when Settings first asks (sysbus/). It runs as
// root: it writes the erase's flag and restarts the device.
//
//   the caller's groups   luna-service2's client-permission files
//                         (/usr/share/luna-service2/client-permissions.d,
//                         and the installed apps' under /var), as the hub
//                         read them: {"<name or pattern>": [groups]}
//   the erase's flag      /var/lib/phoenix/reset/pending (0600), read by
//                         erase-at-boot.sh at the next boot
//   the restart           systemctl reboot, as com.webos.service.devmode
//                         restarts (services/devmode/service.js)
//
// STATUS: written against webos-service's API and the tests; not yet run
// on a device.

"use strict";

var childProcess = require("child_process");
var crypto = require("crypto");
var fs = require("fs");
var path = require("path");
var Service = require("webos-service");
var reset = require("./reset");

var FLAG = "/var/lib/phoenix/reset/pending";
var PERM_DIRS = ["/usr/share/luna-service2/client-permissions.d", "/var/luna-service2/client-permissions.d",
                 "/var/luna-service2-dev/client-permissions.d"];

var service = new Service(reset.SERVICE);

// fnmatch's "*" and "?", as luna-service2 matches a client's name.
function matches(pattern, name) {
    var re = "^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$";
    return new RegExp(re).test(name);
}
function groupsOf(caller) {
    var name = String(caller || ""), out = [];
    if (!name) return out;
    PERM_DIRS.forEach(function (dir) {
        var files = [];
        try { files = fs.readdirSync(dir); } catch (e) { return; }
        files.filter(function (f) { return /\.json$/.test(f); }).forEach(function (f) {
            var perms;
            try { perms = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { return; }
            Object.keys(perms || {}).forEach(function (key) {
                // A web app's key is "<id>-*" (its processes); the caller
                // webos-service names is its app id.
                if (matches(key, name) || key.replace(/-\*$/, "") === name)
                    (Array.isArray(perms[key]) ? perms[key] : []).forEach(function (g) { if (out.indexOf(g) < 0) out.push(g); });
            });
        });
    });
    return out;
}

var core = reset.createReset({
    call: function (uri, params) {
        return new Promise(function (resolve) {
            service.call(uri, params, function (m) { resolve(m.payload || {}); });
        });
    },
    groupsOf: groupsOf,
    flag: {
        write: function (level) {
            fs.mkdirSync(path.dirname(FLAG), { recursive: true, mode: 448 });
            fs.writeFileSync(FLAG + ".new", level + "\n", { mode: 384 });
            fs.renameSync(FLAG + ".new", FLAG);
        }
    },
    restart: function () {
        childProcess.execFile("systemctl", ["reboot"], function (e) {
            if (e) console.error("[reset] systemctl reboot: " + e.message);
        });
    },
    token: function () { return crypto.randomBytes(16).toString("hex"); },
    log: function (m) { console.log("[reset] " + m); }
});

reset.METHODS.forEach(function (name) {
    service.register(name, function (message) {
        var caller = message.applicationID || message.senderServiceName || message.sender || "";
        core.methods[name](message.payload || {}, caller).then(function (reply) { message.respond(reply); });
    });
});
