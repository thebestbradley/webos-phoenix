// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The unit tests' run (vitest's globalSetup): tagged (PHOENIX_TEST_RUN, in
// every worker's environment and so in all the tests start), and failed
// when it leaves a test server running (PHP's built-in server, Waydroid's
// fake), which are named and killed: only this run's, never anyone else's
// (tools/lib/owned-processes.cjs; 236 PHP servers of the Marketplace tests
// were left on the owner's Mac, 1 December 2026).
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const owned = require("../tools/lib/owned-processes.cjs");

export default function setup() {
    const run: string = owned.startRun();
    return async () => {
        const left = await owned.reapLeftovers(run);
        if (left.length) throw new Error(owned.describeLeftovers(left, "the unit tests").join("\n"));
    };
}
