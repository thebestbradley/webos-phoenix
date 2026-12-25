#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Writes services/reset/default-preferences.json: every saved preference's
// default, as the simulator's runtime has it (runtime/phoenix-runtime.js
// defaultPrefs, runtime.defaultPreferences()), for the device's Reset All
// Settings (services/reset/reset.js). One source of truth: rerun it when a
// default changes; apps/shared/luna/src/preferences-reset.test.ts fails while
// the two differ, and when a writer sets a key the table lacks.
//
//   node tools/gen-reset-defaults.cjs [--check]
//
// Needs the apps' npm packages (jsdom): cd apps && npm ci.

"use strict";
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const OUT = path.join(REPO, "services/reset/default-preferences.json");
const { JSDOM } = require(require.resolve("jsdom", { paths: [path.join(REPO, "apps")] }));

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", runScripts: "outside-only" });
dom.window.phoenixHost = { postToHost() {} };
dom.window.eval(fs.readFileSync(path.join(REPO, "runtime/phoenix-runtime.js"), "utf8"));
const defaults = dom.window.__phoenixRuntime.defaultPreferences();
delete defaults.timeZone;   // the computer's: a device keeps its own
const text = JSON.stringify(defaults, null, 4) + "\n";
if (process.argv.includes("--check")) {
    const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
    if (old !== text) {
        console.error("services/reset/default-preferences.json is out of date: run node tools/gen-reset-defaults.cjs");
        process.exit(1);
    }
    console.log("services/reset/default-preferences.json is up to date");
} else {
    fs.writeFileSync(OUT, text);
    console.log("wrote services/reset/default-preferences.json");
}
dom.window.close();
