// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A test that leaves a PHP server running, out of every group it was given:
// the run fails (vitest.leftovers.ts). Run only by tools/test-owned-processes.cjs
// (PHOENIX_LEFTOVER_FIXTURE=1); skipped otherwise.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { expect, it } from "vitest";

it.runIf(process.env.PHOENIX_LEFTOVER_FIXTURE === "1")("leaves a PHP server running", () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const p = spawn("php", ["-S", "127.0.0.1:" + port, "-t", os.tmpdir()], { detached: true, stdio: "ignore" });
    p.unref();
    if (process.env.PHOENIX_LEFTOVER_FIXTURE_PID) fs.writeFileSync(process.env.PHOENIX_LEFTOVER_FIXTURE_PID, String(p.pid));
    expect(p.pid).toBeGreaterThan(0);
});
