// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reset All Settings and the preferences: one source of truth for every
// saved preference's default, the simulator's (runtime/phoenix-runtime.js
// defaultPrefs, runtime.defaultPreferences()), from which the device's
// table is generated (services/reset/default-preferences.json,
// tools/gen-reset-defaults.cjs). Every key any app, the shell or a service
// writes with setPreferences, or with the settings service, is either reset
// to that default or kept, as iOS keeps them (language, region, time zone,
// wallpapers, passcode); a writer of a key the table lacks fails here
// (codex review on #167: accessibility was never reset).

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { call, LunaError } from "./bridge";
import { deviceReset } from "./reset";

const REPO = resolve(__dirname, "../../../..");
const require = createRequire(import.meta.url);
const device = require(resolve(REPO, "services/reset/reset.js")) as {
    DEFAULT_PREFERENCES: Record<string, unknown>; KEPT_PREFERENCES: string[];
    SYSTEM_SETTINGS: { reset: Record<string, string[]>; kept: Record<string, string[]> };
};
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let rt: Any;

beforeAll(() => {
    const w = window as unknown as Record<string, unknown>;
    w.phoenixHost = { postToHost: () => {} };
    new Function(readFileSync(resolve(REPO, "runtime/phoenix-runtime.js"), "utf8")).call(window);
    (w.PalmSystem as { getResource: (p: string) => string | undefined }).getResource = (p: string) =>
        p === "/usr/share/phoenix/apps.json" ? "[]" : undefined;
    rt = w.__phoenixRuntime as Any;
});
beforeEach(() => { localStorage.clear(); });

// ---- What the writers write ------------------------------------------------------------

const SOURCES = ["apps", "shell/qml", "services", "runtime"];
const SKIP = new Set(["node_modules", "dist", "build", "test", "tests"]);
function files(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) files(p, out);
        else if (/\.(ts|tsx|js|cjs|qml)$/.test(e.name) && !/\.test\.|\.d\.ts$/.test(e.name)) out.push(p);
    }
    return out;
}
// The text from i to its matching close bracket (strings skipped).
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
// An object literal's top-level keys; null when one is computed.
function topKeys(obj: string): string[] | null {
    const keys: string[] = [];
    let depth = 0, q: string | null = null;
    for (let k = 0; k < obj.length; k++) {
        const c = obj[k];
        if (q) { if (c === "\\") k++; else if (c === q) q = null; continue; }
        if (c === '"' || c === "'" || c === "`") q = c;
        else if ("({[".includes(c)) {
            if (depth === 1 && c === "[" && /^[{,]\s*$/.test(obj.slice(Math.max(0, obj.lastIndexOf(",", k), obj.lastIndexOf("{", k)), k))) return null;
            depth++;
        } else if (")}]".includes(c)) depth--;
        else if (depth === 1 && /[A-Za-z_]/.test(c) && !/[\w.$]/.test(obj[k - 1])) {
            const m = /^([A-Za-z_]\w*)\s*:/.exec(obj.slice(k));
            if (m) keys.push(m[1]);
            k += (m ? m[1].length : 1) - 1;
        }
    }
    return keys;
}

interface Written { keys: Set<string>; settings: Set<string>; dynamic: Record<string, number> }
function written(): Written {
    const keys = new Set<string>(), settings = new Set<string>(), dynamic: Record<string, number> = {};
    for (const f of SOURCES.flatMap((d) => files(join(REPO, d)))) {
        const s = readFileSync(f, "utf8"), rel = relative(REPO, f);
        // setPreferences(OBJ, setPreferences", OBJ (lunaCall), and a page's wrappers of it.
        const wrappers = [...s.matchAll(/(?:const|function)\s+(\w+)\s*=?\s*\(\s*\w+\s*:\s*(?:Partial<)?SystemPreferences>?\s*\)/g)].map((m) => m[1]);
        // (Not com.palm.update's or the hardware service's own setPreferences.)
        const calls = [...s.matchAll(/setPreferences(?:["']\s*,\s*|\s*\()/g)]
            .filter((m) => !/(?:systemUpdates|hardware)\.$|(?:^|[^\w])SERVICE \+ "$/.test(s.slice(Math.max(0, m.index! - 20), m.index!)))
            // (Not in a comment.)
            .filter((m) => !/^\s*(?:\/\/|\*)/.test(s.slice(s.lastIndexOf("\n", m.index!) + 1, m.index!)))
            // (Not a client's method of that name, being defined.)
            .filter((m) => !/^\s*$/.test(s.slice(s.lastIndexOf("\n", m.index!) + 1, m.index!)))
            .map((m) => m.index! + m[0].length);
        for (const w of wrappers) calls.push(...[...s.matchAll(new RegExp(`\\b${w}\\(`, "g"))].map((m) => m.index! + m[0].length));
        for (const at of calls) {
            const rest = s.slice(at).replace(/^\s+/, "");
            const ks = rest.startsWith("{") ? topKeys(balanced(rest, 0)) : null;
            if (ks) ks.forEach((k) => keys.add(k));
            else dynamic[rel] = (dynamic[rel] ?? 0) + 1;
        }
        // The keys those dynamic writers take: typed lists and unions of keys.
        for (const m of s.matchAll(/:\s*\(keyof SystemPreferences\)\[\]\s*=\s*\[([^\]]*)\]/g))
            for (const k of m[1].matchAll(/"(\w+)"/g)) keys.add(k[1]);
        for (const m of s.matchAll(/type ToneKey = ([^;]*);/g)) for (const k of m[1].matchAll(/"(\w+)"/g)) keys.add(k[1]);
        // The shell's own: its tweaks, and the device status's _savePref.
        for (const m of s.matchAll(/setTweaks\(/g)) {
            const rest = s.slice(m.index! + m[0].length);
            const objs = rest.startsWith("{") ? [balanced(rest, 0)] : [...balanced("(" + rest, 0).matchAll(/\{[^{}]*\}/g)].map((x) => x[0]);
            objs.forEach((o) => (topKeys(o) ?? []).forEach((k) => keys.add(k)));
        }
        for (const m of s.matchAll(/_savePref\("(\w+)"/g)) keys.add(m[1]);
        // The Assistant's settings table: {key: "<preference>", ...}.
        if (rel.endsWith("commands-settings.js")) for (const m of s.matchAll(/\bkey:\s*"(\w+)"/g)) keys.add(m[1]);
        // The settings service: settings.set("<category>", {key ...}) and setSystemSettings literals.
        for (const m of s.matchAll(/settings\.set\("(\w*)",\s*\{\s*(\w+)\s*:/g)) settings.add(`${m[1]}.${m[2]}`);
        for (const m of s.matchAll(/setSystemSettings",\s*\{\s*category:\s*"(\w*)",\s*settings:\s*\{\s*(\w+)\s*:/g)) settings.add(`${m[1]}.${m[2]}`);
        for (const m of s.matchAll(/setSystemSettings",\s*\{\s*settings:\s*\{\s*\[(\w+)\]/g)) {
            const v = new RegExp(`${m[1]}\\s*=\\s*"(\\w+)"`).exec(s);
            settings.add(`.${v ? v[1] : m[1]}`);
        }
    }
    // The settings' own type: every key Settings reads and writes.
    const types = readFileSync(join(REPO, "apps/shared/luna/src/types.ts"), "utf8");
    const i = types.indexOf("export interface SystemPreferences {");
    for (const m of balanced(types, types.indexOf("{", i)).matchAll(/^ {4}(\w+)\??:/gm)) keys.add(m[1]);
    return { keys, settings, dynamic };
}

// Each call site that passes something other than an object literal, reviewed:
// the keys it can write are among those found above (its file's key list,
// a ToneKey, the Assistant's table, a typed wrapper's literals), or it passes
// on what a caller gave it. A new one fails here until it is looked at.
const REVIEWED_DYNAMIC: Record<string, number> = {
    "apps/assistant/service/lib/commands-settings.js": 2,      // its table's key / key.field (scanned)
    "apps/assistant/service/lib/commands.js": 1,               // u.prefs: commands-settings.js's
    "apps/settings/src/pages/Advanced.tsx": 2,                 // the wrapper's call, and set({[key]}) over KEYS (scanned)
    "apps/settings/src/pages/DateTime.tsx": 1,                 // the wrapper's call (its literals scanned)
    "apps/settings/src/pages/Screen.tsx": 1,                   // the wrapper's call (its literals scanned)
    "apps/settings/src/pages/Sounds.tsx": 1,                   // {[key]: ...} over ToneKey (scanned)
    "apps/shared/luna/src/services.ts": 1,                     // system.setPreferences(p): the typed client
    "shell/qml/Phoenix/Keyboard/MaliitKeyboard.qml": 6,        // _setPreferences(DK.*Choice / addWord): x_palm_virtualkeyboard_settings, x_palm_textinput (DeviceKeyboard.js)
    "shell/qml/Phoenix/Shell/Shell.qml": 1,                    // setTweaks(values): its callers' literals scanned
    "shell/qml/Phoenix/Lsm/LsmSystemStatus.qml": 1,            // _savePref(key): its callers' literals scanned
    "services/hardware/hardwareservice.js": 1,                 // its own method's name in METHODS (not the system's)
    "services/updates/updatesservice.js": 1,                   // its own method's name in METHODS (not the system's)
    "services/reset/reset.js": 6,                              // the reset itself (DEFAULT_PREFERENCES' keys) and its SERVICE_WRITES table
};

describe("Reset All Settings: every saved preference", () => {
    it("the device's table is the simulator's defaults (generate it: node tools/gen-reset-defaults.cjs)", () => {
        const sim = rt.defaultPreferences() as Any;
        delete sim.timeZone;   // the computer's: the device's own
        expect(device.DEFAULT_PREFERENCES).toEqual(JSON.parse(JSON.stringify(sim)));
    });

    it("each key a writer can set is reset to a default or kept on purpose", () => {
        const w = written();
        const known = new Set([...Object.keys(device.DEFAULT_PREFERENCES), ...device.KEPT_PREFERENCES]);
        expect([...w.keys].filter((k) => !known.has(k)).sort()).toEqual([]);
        const sys = new Set([...Object.entries(device.SYSTEM_SETTINGS.reset), ...Object.entries(device.SYSTEM_SETTINGS.kept)]
            .flatMap(([c, ks]) => ks.map((k) => `${c}.${k}`)));
        expect([...w.settings].filter((k) => !sys.has(k)).sort()).toEqual([]);
        // The runtime's own calls are the simulated service's, and its reset's.
        const dyn = { ...w.dynamic };
        delete dyn["runtime/phoenix-runtime.js"];
        for (const [f, n] of Object.entries(dyn)) expect(n, `${f}: a setPreferences call to review`).toBeLessThanOrEqual(REVIEWED_DYNAMIC[f] ?? 0);
    });

    it("what iOS keeps is kept: the language, region, time zone, wallpapers; First Use and Emergency Info are data", () => {
        for (const k of ["locale", "region", "timeZone", "useNetworkTimeZone", "wallpaper", "dockwallpaper", "firstUse",
                         "firstUseComplete", "emergencyInfo"])
            expect(device.KEPT_PREFERENCES).toContain(k);
        expect(device.SYSTEM_SETTINGS.kept[""]).toEqual(expect.arrayContaining(["localeInfo", "measurementUnits"]));
        expect(device.SYSTEM_SETTINGS.reset.picture).toEqual(["backlight"]);
    });

    it("the simulator resets every one of them: textSize 160, reduceMotion, and one value for each other key", async () => {
        const kept = new Set(device.KEPT_PREFERENCES);
        const defaults = rt.defaultPreferences() as Any;
        const odd = (v: unknown): unknown => typeof v === "boolean" ? !v : typeof v === "number" ? v + 7
            : typeof v === "string" ? (v.startsWith("{") ? JSON.stringify({ Changed: true }) : v + "-changed")
            : v === null ? true : Array.isArray(v) ? [...v, "changed"] : v && typeof v === "object" ? { ...(v as Any), changed: true } : "changed";
        const set: Any = {};
        for (const k of Object.keys(defaults)) if (!kept.has(k)) set[k] = odd(defaults[k]);
        set.accessibility = { ...(defaults.accessibility as Any), textSize: 160, reduceMotion: true };
        await call("luna://com.webos.service.systemservice/setPreferences", set);
        const r = await deviceReset.run("resetSettings", await deviceReset.confirmation("resetSettings"))
            .catch((e: LunaError) => e.reply) as Any;
        expect(r.returnValue).not.toBe(false);
        const after = await call("luna://com.webos.service.systemservice/getPreferences", { keys: Object.keys(set) }) as Any;
        for (const k of Object.keys(set)) {
            if (k === "x_palm_textinput" || k === "x_palm_virtualkeyboard_prefs") continue;   // the dictionary's own, below
            expect(after[k], k).toEqual(defaults[k]);
        }
        expect(after.accessibility).toMatchObject({ textSize: 100, reduceMotion: false });
    });
});
