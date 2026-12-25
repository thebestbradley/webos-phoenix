// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Servers and fakes a test starts, ended with the test however it ends, and
// a check that a run left none behind.
//
// On 1 December 2026 the owner's Mac was at load 460 with its swap full:
// 236 PHP built-in servers (php -S ... server/marketplace/public/router.php)
// up to three days old, parent 1, and 25 fake Waydroid sessions, left by
// test runs. PHP's server forks PHP_CLI_SERVER_WORKERS workers, which PHP
// ends with it only where there is a parent-death signal (Linux, FreeBSD:
// php-src sapi/cli/php_cli_server.c); a test that ended the server with a
// SIGTERM left its workers on a Mac, and a test that ended without stopping
// it (killed, a vitest worker ended before afterAll, an uncaught error) left
// the server too.
//
//   const { spawnOwned } = require(".../tools/lib/owned-processes.cjs");
//   const php = spawnOwned("php", ["-S", ...], { env, stdio });   // a ChildProcess
//   ...
//   await php.stop();     // the server and all it started, then its exit
//
// spawnOwned starts COMMAND through tools/lib/run-owned.sh, in a process
// group of its own: run-owned.sh ends the group once this process is gone,
// however it went (polled: macOS has no parent-death signal); this process
// ends every group it owns on exit, SIGINT, SIGTERM and SIGHUP; stop() ends
// one (SIGTERM, then SIGKILL after a grace). Each is tagged with this run
// (PHOENIX_TEST_RUN in its environment), so a check can tell this run's
// processes from anyone else's.
//
// The check, for a runner (tools/run-web-tests.cjs, tools/ci-checks.sh,
// apps/vitest.leftovers.ts):
//
//   const run = startRun();          // a new tag, added to PHOENIX_TEST_RUN for what starts after
//   ...                              // the tests
//   const left = await reapLeftovers(run);   // [{pid, command}]: still running after a grace, now killed
//
//   node tools/lib/owned-processes.cjs start           prints a new PHOENIX_TEST_RUN value (for a shell)
//   node tools/lib/owned-processes.cjs reap RUN [WHAT] fails (status 1), listing them, if run RUN left any
//
// Only processes tagged with the run are looked at, and only the kinds a
// test starts and must end (TEST_SERVERS: PHP's built-in server, Waydroid's
// fake, run-owned.sh): another person's, another run's, or one this run did
// not tag is never counted, nor killed.

"use strict";
const { spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const RUN_OWNED = path.join(__dirname, "run-owned.sh");
const VAR = "PHOENIX_TEST_RUN";

// The processes a run must not leave: PHP's built-in server (and its
// workers, the same command), Waydroid's fake (tools/fake-waydroid), and
// the wrapper above.
const TEST_SERVERS = [/(^|\/)php[\d.]*\s(.*\s)?-S\s/, /\/fake-waydroid\//, /\/tools\/lib\/run-owned\.sh\s/];

// ---- Runs ---------------------------------------------------------------------------

// The runs a PHOENIX_TEST_RUN value names (a run inside another adds its own: "a:b").
function runsOf(value) {
    return String(value || "").split(":").filter(Boolean);
}

// A new run: its tag, added to this process's PHOENIX_TEST_RUN, so that
// everything started after carries it (and the outer runs' too).
function startRun() {
    const id = "r" + process.pid + "-" + crypto.randomBytes(4).toString("hex");
    process.env[VAR] = runsOf(process.env[VAR]).concat(id).join(":");
    return id;
}

// ---- Starting and stopping -------------------------------------------------------------

const owned = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let hooked = false;

function killGroup(pid, signal) {
    try { process.kill(-pid, signal); return true; } catch (e) { return false; }
}

// On exit and on a signal, every group still owned is killed. A signal this
// process has no other handler for then ends it as it would have.
function hook() {
    if (hooked) return;
    hooked = true;
    process.on("exit", () => { for (const c of owned) killGroup(c.pid, "SIGKILL"); });
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
        const onSignal = () => {
            for (const c of owned) killGroup(c.pid, "SIGKILL");
            owned.clear();
            if (process.listenerCount(sig) === 1) {
                process.removeListener(sig, onSignal);
                process.kill(process.pid, sig);
            }
        };
        process.on(sig, onSignal);
    }
}

// spawn(command, args, options) through run-owned.sh, in a group of its
// own, tagged with this run (one is started if there is none). -> the
// ChildProcess, with stop(graceMs = 3000): SIGTERM to the group, SIGKILL
// to it after the grace; resolves once the process has exited.
function spawnOwned(command, args, options) {
    options = Object.assign({}, options);
    if (!runsOf(process.env[VAR]).length) startRun();
    const env = Object.assign({}, options.env || process.env);
    env[VAR] = runsOf(env[VAR]).concat(runsOf(process.env[VAR]).filter((r) => !runsOf(env[VAR]).includes(r))).join(":");
    hook();
    const child = spawn("/bin/sh", [RUN_OWNED, String(process.pid), "--", command].concat(args || []),
                        Object.assign({}, options, { env, detached: true }));
    if (child.pid) owned.add(child);
    const exited = new Promise((resolve) => {
        if (!child.pid) return resolve();
        child.on("exit", () => {
            owned.delete(child);
            // Whatever the command left in its group (it ended by itself).
            killGroup(child.pid, "SIGKILL");
            resolve();
        });
    });
    child.stop = async (graceMs) => {
        const grace = graceMs === undefined ? 3000 : graceMs;
        if (child.pid && child.exitCode === null && child.signalCode === null) {
            killGroup(child.pid, "SIGTERM");
            const timer = setTimeout(() => killGroup(child.pid, "SIGKILL"), grace);
            await exited;
            clearTimeout(timer);
        }
        await exited;
        if (!child.pid) return;
        // Resolved once the whole group has ended, not only the command:
        // what it started may take a moment more (and a port it held is
        // then free for the next test).
        const until = Date.now() + grace;
        while (groupAlive(child.pid) && Date.now() < until) await sleep(20);
        killGroup(child.pid, "SIGKILL");
        for (let i = 0; i < 50 && groupAlive(child.pid); i++) await sleep(20);
    };
    return child;
}

// Whether a process of group PGID still runs (a zombie does not: a
// container whose first process reaps nothing keeps those).
function groupAlive(pgid) {
    if (fs.existsSync("/proc/self/stat")) {
        for (const name of fs.readdirSync("/proc")) {
            if (!/^\d+$/.test(name)) continue;
            let stat = "";
            try { stat = fs.readFileSync("/proc/" + name + "/stat", "utf8"); } catch (e) { continue; }
            const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
            if (Number(f[2]) === pgid && f[0] !== "Z" && f[0] !== "X") return true;
        }
        return false;
    }
    const r = spawnSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8" });
    return String(r.stdout || "").split("\n").some((l) => {
        const m = /^\s*(\d+)\s+(\S+)/.exec(l);
        return m && Number(m[1]) === pgid && !/^Z/.test(m[2]);
    });
}

// ---- Finding what a run left ---------------------------------------------------------------

// Every process: [{pid, ppid, command, env, vars}] (env: the
// PHOENIX_TEST_RUN it started with, "" if none; vars: those of NAMES it
// started with). Linux: /proc. Elsewhere (a Mac), or with
// PHOENIX_PROCESSES_BY_PS=1 (to test that path on Linux): ps, which adds
// each process's environment to its command (the user's own; -E on a Mac,
// e with procps; a value with a space in it is cut there).
function listProcesses(names) {
    const wanted = [VAR].concat(names || []);
    const all = [];
    const add = (pid, ppid, command, vars) => all.push({ pid, ppid, command, env: vars[VAR] || "", vars });
    if (fs.existsSync("/proc/self/stat") && process.env.PHOENIX_PROCESSES_BY_PS !== "1") {
        for (const name of fs.readdirSync("/proc")) {
            if (!/^\d+$/.test(name)) continue;
            try {
                const cmdline = fs.readFileSync("/proc/" + name + "/cmdline", "utf8");
                if (!cmdline) continue;   // a zombie, or a kernel thread
                const stat = fs.readFileSync("/proc/" + name + "/stat", "utf8");
                const after = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
                if (after[0] === "Z" || after[0] === "X") continue;
                const vars = {};
                try {
                    for (const e of fs.readFileSync("/proc/" + name + "/environ", "utf8").split("\0")) {
                        const at = e.indexOf("=");
                        if (at > 0 && wanted.includes(e.slice(0, at))) vars[e.slice(0, at)] = e.slice(at + 1);
                    }
                } catch (e) { /* another user's */ }
                add(Number(name), Number(after[1]), cmdline.split("\0").filter(Boolean).join(" "), vars);
            } catch (e) { /* gone meanwhile */ }
        }
        return all;
    }
    // Two listings: the environment's (-E, e) only for the variables asked
    // for, read and dropped; the commands from one without it. A
    // command is never kept with its environment, which holds whatever
    // secrets a process was started with (Codex on #174: a leftover's
    // SECRET_TOKEN printed in the report).
    const ps = (args) => String(spawnSync("ps", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).stdout || "").split("\n");
    const linux = process.platform === "linux";
    const varsOf = new Map();
    for (const line of ps([linux ? "axeww" : "-axwwE", "-o", "pid=,command="])) {
        const m = /^\s*(\d+)\s(.*)$/.exec(line);
        if (!m) continue;
        const vars = {};
        for (const n of wanted) {
            const v = new RegExp("(?:^|\\s)" + n + "=(\\S*)").exec(m[2]);
            if (v) vars[n] = v[1];
        }
        varsOf.set(Number(m[1]), vars);
    }
    for (const line of ps([linux ? "axww" : "-axww", "-o", "pid=,ppid=,stat=,command="])) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
        if (!m || /^Z/.test(m[3])) continue;
        add(Number(m[1]), Number(m[2]), m[4], varsOf.get(Number(m[1])) || {});
    }
    return all;
}

// This process and those above it: never counted.
function selfAndAncestors(all) {
    const byPid = new Map(all.map((p) => [p.pid, p]));
    const keep = new Set([process.pid]);
    for (let p = process.ppid, n = 0; p > 1 && n < 64 && !keep.has(p); ++n) {
        keep.add(p);
        p = byPid.has(p) ? byPid.get(p).ppid : 0;
    }
    return keep;
}

// The test servers run RUN has running: [{pid, ppid, command}].
function findLeftovers(run, what) {
    const kinds = what || TEST_SERVERS;
    const all = listProcesses();
    const keep = selfAndAncestors(all);
    return all.filter((p) => !keep.has(p.pid) && runsOf(p.env).includes(run) && kinds.some((k) => k.test(p.command)))
        .map((p) => ({ pid: p.pid, ppid: p.ppid, command: p.command.length > 300 ? p.command.slice(0, 300) + "…" : p.command }));
}

// What RUN left: those still running after graceMs (a group being ended,
// a watch noticing its owner gone: half a second), then killed. -> the list.
async function reapLeftovers(run, graceMs, what) {
    const until = Date.now() + (graceMs === undefined ? 3000 : graceMs);
    let left = findLeftovers(run, what);
    while (left.length && Date.now() < until) {
        await sleep(100);
        left = findLeftovers(run, what);
    }
    for (const p of left) {
        try { process.kill(p.pid, "SIGKILL"); } catch (e) { /* gone */ }
    }
    return left;
}

// The lines a runner prints for them.
function describeLeftovers(left, after) {
    return [`LEFT RUNNING${after ? " after " + after : ""}: ${left.length} test process${left.length === 1 ? "" : "es"} this run started and did not end (now killed):`]
        .concat(left.map((p) => `  pid ${p.pid} (parent ${p.ppid}): ${p.command}`));
}

module.exports = { spawnOwned, startRun, runsOf, findLeftovers, reapLeftovers, describeLeftovers, listProcesses, VAR };

// ---- Command line ------------------------------------------------------------------------

if (require.main === module) {
    const [cmd, run, what] = process.argv.slice(2);
    if (cmd === "start") {
        startRun();
        console.log(process.env[VAR]);
    } else if (cmd === "reap" && run) {
        reapLeftovers(run).then((left) => {
            if (!left.length) process.exit(0);
            console.error(describeLeftovers(left, what).join("\n"));
            process.exit(1);
        });
    } else {
        console.error("owned-processes.cjs start | reap RUN [WHAT]");
        process.exit(2);
    }
}
