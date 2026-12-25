// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Builds an installable webOS app into dist/: index.html, the bundle and
// everything in public/ (appinfo.json, the icons). The simulator and the
// device image take any apps/<name>/dist/appinfo.json as an app.

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
    plugins: [react()],
    // Relative URLs: the app is served from its own folder on the device.
    base: "./",
    build: {
        outDir: "dist",
        emptyOutDir: true,
        target: "chrome100",
        assetsInlineLimit: 0,
    },
    server: {
        fs: { allow: [resolve(import.meta.dirname, "../..")] },
    },
});
