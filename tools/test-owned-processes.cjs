#!/usr/bin/env node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Servers a test starts end with it, however it ends, and a run that leaves
// one is a failure (tools/lib/owned-processes.cjs, tools/lib/run-owned.sh).
// The owner's Mac, 1 December 2026: 236 PHP servers of the Marketplace tests
// (server/marketplace/public/router.php) and 25 fake Waydroid sessions left
// running by test runs, parent 1, up to three days old.
//
// Each case runs a test (this file, --fixture NAME) in a run of its own
// (PHOENIX_TEST_RUN), ends it as tests end (passed, an uncaught error,
// SIGKILL, SIGTERM), and looks for what it left. Processes of another run,
// or of none, are never counted nor killed.
//
//   node tools/test-owned-processes.cjs        (tools/ci-checks.sh runs it)

"use strict";
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const LIB = path.join(REPO, "tools/lib/owned-processes.cjs");
const SERVERS = path.join(REPO, "apps/marketplace/service/test/servers.cjs");

// A process that runs: not gone, nor a zombie (a container whose first
// process reaps nothing keeps those: cloud's). Without /proc (a Mac), kill(pid, 0).
function alive(pid) {
    if (!(pid > 0)) return false;
    try {
        return !/^\d+ \(.*\) [ZX]/.test(fs.readFileSync("/proc/" + pid + "/stat", "utf8"));
    } catch (e) {
        if (fs.existsSync("/proc/self/stat")) return false;
        try { process.kill(pid, 0); return true; } catch (e2) { return false; }
    }
}

// ---- Fixtures: what a test does ----------------------------------------------------------

async function fixture(name) {
    const servers = require(SERVERS);
    const say = (s) => process.stdout.write(s + "\n");
    if (name === "catalog-kill") {          // a vitest worker or a test killed: no hook runs
        await servers.startCatalog();
        say("READY");
        process.kill(process.pid, "SIGKILL");
    } else if (name === "catalog-throw") {  // a test that fails with an uncaught error
        await servers.startCatalog();
        say("READY");
        setTimeout(() => { throw new Error("the test failed"); }, 500);
    } else if (name === "catalog-exit") {   // a test that ends with process.exit, its catalog not stopped
        await servers.startCatalog();
        say("READY");
        setTimeout(() => process.exit(1), 500);
    } else if (name === "catalog-wait") {   // ended by its runner (SIGTERM, SIGINT)
        await servers.startCatalog();
        say("READY");
        setInterval(() => {}, 1000);
    } else if (name === "catalog-stop") {   // stopped: nothing of it left, the workers neither
        const c = await servers.startCatalog();
        say("READY");
        await c.stop();
        const { findLeftovers, runsOf } = require(LIB);
        const run = runsOf(process.env.PHOENIX_TEST_RUN).pop();
        const left = findLeftovers(run);
        say("LEFT " + JSON.stringify(left));
    } else if (name === "group") {          // a command whose child outlives it (PHP's workers on a Mac)
        const { spawnOwned } = require(LIB);
        const c = spawnOwned("sh", ["-c", 'sleep 300 & echo "$!"; wait'], { stdio: ["ignore", "pipe", "ignore"] });
        const pid = await new Promise((r) => c.stdout.once("data", (d) => r(Number(String(d).trim()))));
        say("READY " + pid);
        await c.stop();
        say("CHILD " + (alive(pid) ? "alive" : "gone"));
    } else if (name === "leak") {           // a test that leaves a server, out of every group it was given
        const p = spawn("php", ["-S", "127.0.0.1:" + await servers.freePort(), "-t", os.tmpdir()], { detached: true, stdio: "ignore" });
        p.unref();
        say("LEAKED " + p.pid);
    } else if (name === "pass") {
        say("ok");
    } else {
        throw new Error("no fixture " + name);
    }
}

// ---- The cases ---------------------------------------------------------------------------

let failures = 0;
function check(cond, what) {
    console.log((cond ? "ok   " : "FAIL ") + what);
    if (!cond) failures++;
}

const runs = [];
let n = 0;
function newRun() {
    const id = "t" + process.pid + "-" + Date.now().toString(36) + "-" + (n++);
    runs.push(id);
    return id;
}

// This file as the test FIXTURE, in run RUN: {child, out(), ready}.
function startFixture(name, run, extraEnv) {
    const child = spawn(process.execPath, [__filename, "--fixture", name],
                        { cwd: REPO, env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run }, extraEnv || {}), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const ready = new Promise((resolve) => {
        const t = setInterval(() => { if (/READY|LEAKED/.test(out) || child.exitCode !== null || child.signalCode !== null) { clearInterval(t); resolve(); } }, 20);
    });
    const exited = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    return { child, out: () => out, ready, exited };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// What RUN still has running after graceMs: [{pid, command}] (by
// /proc or ps, as the library finds them).
async function leftAfter(run, graceMs) {
    const { findLeftovers } = require(LIB);
    const until = Date.now() + graceMs;
    let left = findLeftovers(run);
    while (left.length && Date.now() < until) {
        await sleep(100);
        left = findLeftovers(run);
    }
    return left;
}
const show = (left) => left.map((p) => p.pid + " " + p.command.slice(0, 120)).join("; ");

// The PHP processes RUN has running (a catalog: the server and its workers).
function phpOf(run) {
    const { findLeftovers } = require(LIB);
    return findLeftovers(run).filter((p) => /(^|\/)php[\d.]*\s.*-S\s/.test(p.command));
}

async function main() {
    const php = spawnSync("php", ["-r", "echo function_exists('sodium_crypto_sign_detached') && extension_loaded('pdo_sqlite') ? 'ok' : 'no';"], { encoding: "utf8" });
    if (php.status !== 0 || php.stdout !== "ok") {
        console.log("skipped: PHP 8 with sodium and pdo_sqlite is needed (./phoenix --tests installs it)");
        return;
    }

    // The check finds a run's own: a server this run started is found.
    {
        const run = newRun();
        const f = startFixture("leak", run);
        await f.exited;
        const pid = Number((/LEAKED (\d+)/.exec(f.out()) || [])[1]);
        await sleep(300);
        const found = require(LIB).findLeftovers(run);
        check(pid > 0 && found.some((p) => p.pid === pid), "the check finds a PHP server its run left (" + pid + ": " + show(found) + ")");
        try { process.kill(pid, "SIGKILL"); } catch (e) { /* gone */ }
    }

    // A catalog's server and its workers (PHP_CLI_SERVER_WORKERS=4).
    for (const [name, how] of [["catalog-kill", "the test killed (SIGKILL: no hook, no exit handler)"],
                               ["catalog-throw", "the test failed (an uncaught error)"],
                               ["catalog-exit", "the test ended (process.exit) without stopping it"]]) {
        const run = newRun();
        const f = startFixture(name, run);
        await f.ready;
        const running = phpOf(run).length;
        await f.exited;
        const left = await leftAfter(run, 3000);
        check(running >= 1 && left.length === 0, `a catalog, ${how}: ended with it (${running} PHP processes; left: ${show(left) || "none"})`);
    }
    for (const sig of ["SIGTERM", "SIGINT"]) {
        const run = newRun();
        const f = startFixture("catalog-wait", run);
        await f.ready;
        const running = phpOf(run).length;
        f.child.kill(sig);
        await f.exited;
        const left = await leftAfter(run, 3000);
        check(running >= 1 && left.length === 0, `a catalog, its test ended by ${sig}: ended with it (${running} PHP processes; left: ${show(left) || "none"})`);
    }
    // Its runner gone with SIGKILL, the test (its child) too: as a vitest
    // run killed from outside, or an agent's command that timed out.
    {
        const run = newRun();
        const runner = spawn("/bin/sh", ["-c", '"$0" "$1" --fixture catalog-wait & wait', process.execPath, __filename],
                             { env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run }), stdio: ["ignore", "pipe", "ignore"], detached: true });
        let out = "";
        runner.stdout.on("data", (d) => { out += d; });
        for (let i = 0; i < 200 && !/READY/.test(out); i++) await sleep(50);
        const running = phpOf(run).length;
        try { process.kill(-runner.pid, "SIGKILL"); } catch (e) { /* gone */ }
        const left = await leftAfter(run, 3000);
        check(running >= 1 && left.length === 0, `a catalog, its runner's whole group killed (SIGKILL): ended with it (${running} PHP processes; left: ${show(left) || "none"})`);
    }
    // Stopped: none of it left at once (no grace), the workers neither.
    {
        const run = newRun();
        const f = startFixture("catalog-stop", run);
        await f.exited;
        const m = /LEFT (.*)/.exec(f.out());
        check(m && m[1] === "[]", "a catalog stopped: nothing of it left (" + (m ? m[1] : f.out().trim().slice(-300)) + ")");
    }
    // stop() ends what the command started, not only the command: a child
    // that outlives its parent (PHP's workers on a Mac, where nothing ends
    // them with the server).
    {
        const run = newRun();
        const f = startFixture("group", run);
        await f.exited;
        check(/CHILD gone/.test(f.out()), "stop() ends the command's children too (" + f.out().trim().split("\n").pop() + ")");
    }

    // The runners' checks: a test that leaves a server fails, the server
    // listed and killed. Another run's server, and one of no run, are not
    // counted, nor killed.
    const freePort = require(SERVERS).freePort;
    const others = [];
    const otherRun = newRun();
    others.push(spawn("php", ["-S", "127.0.0.1:" + await freePort(), "-t", os.tmpdir()], { env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: otherRun }), stdio: "ignore" }));
    const noRun = Object.assign({}, process.env);
    delete noRun.PHOENIX_TEST_RUN;
    others.push(spawn("php", ["-S", "127.0.0.1:" + await freePort(), "-t", os.tmpdir()], { env: noRun, stdio: "ignore" }));
    await sleep(300);
    const othersAlive = () => others.every((o) => alive(o.pid) && o.exitCode === null);
    {
        const run = newRun();
        const f = startFixture("leak", run);
        await f.exited;
        const pid = Number((/LEAKED (\d+)/.exec(f.out()) || [])[1]);
        const r = spawnSync(process.execPath, [LIB, "reap", run, "test-leak"], { encoding: "utf8", env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run }) });
        const gone = !alive(pid);
        check(r.status === 1 && r.stderr.includes("pid " + pid) && /LEFT RUNNING after test-leak/.test(r.stderr) && gone,
              "owned-processes.cjs reap (tools/ci-checks.sh's): fails, names the server and kills it (" + r.status + ": " + r.stderr.trim().split("\n").join(" | ") + ")");
        // The same found by ps, as on a Mac (no /proc).
        const f2 = startFixture("leak", run);
        await f2.exited;
        const pid2 = Number((/LEAKED (\d+)/.exec(f2.out()) || [])[1]);
        const r2 = spawnSync(process.execPath, [LIB, "reap", run, "test-leak"], { encoding: "utf8",
            env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run, PHOENIX_PROCESSES_BY_PS: "1" }) });
        check(r2.status === 1 && r2.stderr.includes("pid " + pid2) && !alive(pid2),
              "owned-processes.cjs reap, finding them by ps (a Mac's way): the same (" + r2.status + ")");
        // A server with a secret in its environment: found by its run's tag
        // (by /proc and by ps, which adds the environment to each command),
        // and named without its environment (Codex on #174).
        for (const byPs of ["0", "1"]) {
            const secret = "SECRET_TOKEN=leak-check-" + byPs + "-" + process.pid;
            const f3 = startFixture("leak", run, { SECRET_TOKEN: secret.slice("SECRET_TOKEN=".length) });
            await f3.exited;
            const pid3 = Number((/LEAKED (\d+)/.exec(f3.out()) || [])[1]);
            const r3 = spawnSync(process.execPath, [LIB, "reap", run, "test-leak"], { encoding: "utf8",
                env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run, PHOENIX_PROCESSES_BY_PS: byPs }) });
            const said = r3.stdout + r3.stderr;
            // The line names the command as it was run, nothing after it.
            const line = said.split("\n").find((l) => l.includes("pid " + pid3 + " ")) || "";
            check(r3.status === 1 && /^  pid \d+ \(parent \d+\): \S*php\S* -S 127\.0\.0\.1:\d+ -t \S+$/.test(line) && !said.includes(secret) && !said.includes("leak-check-") && !/PHOENIX_TEST_RUN=|PATH=/.test(said) && !alive(pid3),
                  "a leftover named without its environment, found " + (byPs === "1" ? "by ps" : "by /proc") + " (status " + r3.status + "; its line " +
                  (line ? (line.includes(secret) ? "has the secret" : /\s-t \S+\s/.test(line) ? "has more after the command" : "is the command alone") : "missing") + ")");
            if (alive(pid3)) try { process.kill(pid3, "SIGKILL"); } catch (e) { /* gone */ }
        }
        const clean = spawnSync(process.execPath, [LIB, "reap", run], { encoding: "utf8" });
        check(clean.status === 0, "owned-processes.cjs reap: a run that left nothing passes (" + clean.status + ")");
    }
    {
        const run = newRun();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phoenix-owned-"));
        const list = path.join(dir, "web-tests.txt");
        fs.writeFileSync(list, "1 node tools/test-owned-processes.cjs --fixture leak\n1 node tools/test-owned-processes.cjs --fixture pass\n");
        const r = spawnSync(process.execPath, [path.join(REPO, "tools/run-web-tests.cjs")], { encoding: "utf8", cwd: REPO,
            env: Object.assign({}, process.env, { PHOENIX_WEB_TESTS_LIST: list, PHOENIX_TEST_RUN: run, GITHUB_ACTIONS: "" }) });
        const pid = Number((/LEAKED (\d+)/.exec(r.stdout) || [])[1]);
        const gone = !alive(pid);
        check(r.status === 1 && /LEFT RUNNING after node tools\/test-owned-processes\.cjs --fixture leak/.test(r.stdout) && r.stdout.includes("pid " + pid) && gone
              && /FAILED .*--fixture leak/.test(r.stdout) && /ok .*--fixture pass/.test(r.stdout),
              "run-web-tests.cjs: the test that left a server fails, the server named and killed; the next passes (" + r.status + ")");
        if (r.status !== 1) console.log(r.stdout.split("\n").slice(-12).join("\n"));
        if (!gone) try { process.kill(pid, "SIGKILL"); } catch (e) { /* gone */ }
        fs.rmSync(dir, { recursive: true, force: true });
    }
    // The unit tests (vitest, apps/vitest.leftovers.ts): a test file that
    // leaves a server fails the run, which names and kills it.
    if (fs.existsSync(path.join(REPO, "apps/node_modules/vitest"))) {
        const run = newRun();
        const pidFile = path.join(os.tmpdir(), "phoenix-leftover-" + run);
        const r = spawnSync(process.execPath, [path.join(REPO, "apps/node_modules/vitest/vitest.mjs"), "run", "vitest-fixtures/leftover"],
            { encoding: "utf8", cwd: path.join(REPO, "apps"), timeout: 180000,
              env: Object.assign({}, process.env, { PHOENIX_TEST_RUN: run, PHOENIX_LEFTOVER_FIXTURE: "1", PHOENIX_LEFTOVER_FIXTURE_PID: pidFile, CI: "1" }) });
        const out = r.stdout + r.stderr;
        let pid = 0;
        try { pid = Number(fs.readFileSync(pidFile, "utf8")); fs.rmSync(pidFile); } catch (e) { /* not started */ }
        const gone = !alive(pid);
        check(r.status !== 0 && /LEFT RUNNING after the unit tests/.test(out) && out.includes("pid " + pid) && gone,
              "vitest: a test file that leaves a server fails the run, the server named and killed (" + r.status + ")");
        if (r.status === 0) console.log(out.split("\n").slice(-15).join("\n"));
        if (!gone) try { process.kill(pid, "SIGKILL"); } catch (e) { /* gone */ }
    } else {
        console.log("skipped: vitest's check (no apps/node_modules: cd apps && npm ci)");
    }
    check(othersAlive(), "another run's server, and one of no run, are not counted, nor killed");
    others.forEach((o) => o.kill("SIGKILL"));
}

if (process.argv[2] === "--fixture") {
    fixture(process.argv[3]).catch((e) => { console.error(e); process.exit(1); });
} else {
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        // Whatever a failing case left, of any kind, its runs': never anyone else's.
        try {
            const { findLeftovers } = require(LIB);
            runs.forEach((run) => findLeftovers(run, [/./]).forEach((p) => { try { process.kill(p.pid, "SIGKILL"); } catch (e) { /* gone */ } }));
        } catch (e) { /* the library missing */ }
        console.log(failures ? `\n${failures} failed` : "\nall passed");
        process.exit(failures ? 1 : 0);
    };
    ["SIGINT", "SIGTERM"].forEach((sig) => process.on(sig, () => { failures++; finish(); }));
    main().then(finish, (e) => { console.error(e); failures++; finish(); });
}
