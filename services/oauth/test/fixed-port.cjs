// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A port for the tests of the OAuth service's fixed redirect
// (device.js's fixedPort: services/oauth/oauth.test.ts,
// apps/fediverse/service/connector.test.ts, tools/test-signin-card.cjs).
//
//   freeFixedPort(net) -> Promise<number>
//
// Such a test can't listen on port 0 and read the port back: the redirect
// that names the port is registered with the provider before the loopback
// listener opens (only while a sign-in waits). So the port is chosen
// first, where nothing else can take it in the meantime:
//   - below every system's ephemeral range (Linux 32768-60999, macOS and
//     Windows 49152-65535), so an outgoing connection never holds it (a
//     port in those ranges failed with EADDRINUSE on a busy machine);
//   - above the tools' web-test servers (8100-9799) and the marketplace
//     test's (19000-19899);
//   - free when chosen: bound on 127.0.0.1 and released, another tried if
//     a listener has it.

"use strict";

var LOW = 20000;
var HIGH = 32000;  // exclusive; Linux's ephemeral range starts at 32768

function tryPort(net, port) {
    return new Promise(function (resolve) {
        var server = net.createServer();
        server.unref();
        server.once("error", function () { resolve(false); });
        server.listen(port, "127.0.0.1", function () { server.close(function () { resolve(true); }); });
    });
}

async function freeFixedPort(net) {
    for (var i = 0; i < 50; i++) {
        var port = LOW + Math.floor(Math.random() * (HIGH - LOW));
        if (await tryPort(net, port)) return port;
    }
    throw new Error("No free port in " + LOW + "-" + (HIGH - 1) + " on 127.0.0.1");
}

module.exports = { freeFixedPort: freeFixedPort, LOW: LOW, HIGH: HIGH };
