// @vitest-environment node
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reset All Settings and the services: every Luna call Settings' pages,
// First Use and the shell's system menu make that changes something (not a
// get, list, query or status) is in the reset service's table
// (services/reset/reset.js SERVICE_WRITES): reset by one of the levels
// through that service, kept on purpose with its reason, or an action that
// is not a setting. A page that writes a new service or method fails here
// until it is classified (codex review on #167: the volumes and "Mute all
// sounds" were missed, com.webos.service.audio). The preferences are
// preferences-reset.test.ts's.
//
// The calls are read from the pages and from the @phoenix/luna clients they
// import (each export's own body, its URI constants resolved).

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../../../..");
const require = createRequire(import.meta.url);
const device = require(resolve(REPO, "services/reset/reset.js")) as {
    SERVICE_WRITES: Record<string, { how: "reset" | "kept" | "action"; level?: string; why: string }>;
    SERVICE_RESETS: { level: string; uri: string; params: object }[];
    LIVE_URIS: Record<string, string[]>;
};

function files(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name === "dist") continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) files(p, out);
        else if (/\.(tsx?|qml|js)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
    }
    return out;
}
function balanced(s: string, i: number): string {
    let depth = 0, q: string | null = null;
    for (let k = i; k < s.length; k++) {
        const c = s[k];
        if (q) { if (c === "\\") k++; else if (c === q) q = null; continue; }
        if (c === '"' || c === "'" || c === "`") q = c;
        else if ("({[".includes(c)) depth++;
        else if (")}]".includes(c) && --depth === 0) return s.slice(i, k + 1);
    }
    return s.slice(i);
}
// "service/method" for each luna:// URI in text: literal, `${CONST}/m` or CONST + "/m".
function uris(text: string, consts: Record<string, string>): Set<string> {
    const out = new Set<string>();
    const add = (base: string | undefined, m: string) => { if (base) out.add(`${base}/${m}`.replace(/\/+/g, "/")); };
    for (const m of text.matchAll(/["'`](?:luna|palm):\/\/([\w.]+)\/([\w/]+)["'`]/g)) out.add(`${m[1]}/${m[2]}`);
    for (const m of text.matchAll(/`\$\{(\w+)\}\/?([\w/]+)`/g)) add(consts[m[1]], m[2]);
    for (const m of text.matchAll(/\b([A-Z_]+)\s*\+\s*"\/?([\w/]+)"/g)) add(consts[m[1]], m[2]);
    return out;
}

function writes(): Map<string, Set<string>> {
    const lunaSrc = join(REPO, "apps/shared/luna/src");
    const exported: Record<string, Set<string>> = {};
    for (const f of files(lunaSrc)) {
        const s = readFileSync(f, "utf8"), consts: Record<string, string> = {};
        for (const m of s.matchAll(/const ([A-Z_]+)\s*=\s*["'`](?:luna|palm):\/\/([\w./]+?)\/?["'`]/g)) consts[m[1]] = m[2];
        for (const m of s.matchAll(/export (?:const|function|async function) (\w+)[^{]*\{/g))
            exported[m[1]] = uris(balanced(s, m.index! + m[0].length - 1), consts);
    }
    const pages = [...files(join(REPO, "apps/settings/src")), ...files(join(REPO, "apps/firstuse/src")),
                   join(REPO, "shell/qml/Phoenix/Shell/SystemMenu.qml")];
    const found = new Map<string, Set<string>>();
    for (const f of pages) {
        const s = readFileSync(f, "utf8"), rel = relative(REPO, f);
        const add = (u: string) => { if (!found.has(u)) found.set(u, new Set()); found.get(u)!.add(rel); };
        uris(s, {}).forEach(add);
        for (const m of s.matchAll(/import \{([^}]*)\} from "@phoenix\/luna"/g))
            for (const n of m[1].split(",").map((x) => x.trim().replace(/^type /, "")))
                exported[n]?.forEach(add);
    }
    // A get, a list, a query or a status changes nothing.
    for (const u of [...found.keys()])
        if (/\/(get|list|find|query|search|stat|watch|read|is)[A-Z]?\w*$|[a-z](Query|Status|status)$|\/(levels|describe|history|transfers|quota|usage|devices|backupSummary|inspect|firmwareLicenses?)$/.test(u))
            found.delete(u);
    return found;
}

describe("Reset All Settings: every setting Settings writes to a service", () => {
    it("is reset by a level through that service, kept on purpose, or an action", () => {
        const found = writes();
        // The scan sees what it must (the review's: the volumes and mute).
        for (const u of ["com.webos.service.audio/master/setVolume", "com.webos.service.audio/master/muteVolume",
                         "com.webos.service.audio/setInputVolume", "com.webos.service.bluetooth2/adapter/setState"])
            expect(found.has(u), u).toBe(true);
        const missing = [...found.keys()].filter((u) => !device.SERVICE_WRITES[u])
            .map((u) => `${u} (${[...found.get(u)!].join(", ")})`);
        expect(missing).toEqual([]);
    });

    it("each one reset is reset by its level's calls to that very service and method", () => {
        const called: Record<string, Set<string>> = {};
        const note = (level: string, uri: string) => (called[level] ??= new Set()).add(uri.replace(/^luna:\/\//, ""));
        device.SERVICE_RESETS.forEach((c) => note(c.level, c.uri));
        Object.entries(device.LIVE_URIS).forEach(([level, list]) => list.forEach((u) => note(level, u)));
        for (const [u, w] of Object.entries(device.SERVICE_WRITES)) {
            expect(["reset", "kept", "action"], u).toContain(w.how);
            expect(w.why.length, u).toBeGreaterThan(3);
            if (w.how !== "reset") continue;
            // The level that resets it (Reset All Settings does every level's).
            const levels = w.level === "settings" ? ["settings"] : [w.level!, "settings"];
            for (const l of levels) {
                const covered = l === "settings"
                    ? [...Object.values(called)].some((set) => set.has(u))
                    : called[l]?.has(u);
                expect(covered, `${u} reset by ${l}`).toBe(true);
            }
        }
    });
});
