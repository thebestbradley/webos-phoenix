// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The reason Passwords gives the approval sheet stays within the service's
// limit (Codex on #162, 4733824035: an entry's 200-character title, which
// the editor allows, made a 222-character reason the service refused, so
// Show and Copy were never approved). The title gives way first; a long
// custom field's label is cut too, so the title still shows.

import { describe, expect, it } from "vitest";
import { BIOMETRIC_REASON_MAX } from "@phoenix/luna";
import { approvalReason, fieldAction } from "./approval";

const points = (s: string) => Array.from(s).length;

describe("approvalReason", () => {
    it("is the action and the entry's title", () => {
        expect(approvalReason("Copy the password", "Bank")).toBe("Copy the password for Bank");
    });
    it("fits the service's limit with a 200-character title, the action kept whole", () => {
        const r = approvalReason("Copy the password", "T".repeat(200));
        expect(points(r)).toBeLessThanOrEqual(BIOMETRIC_REASON_MAX);
        expect(r.startsWith("Copy the password for TTT")).toBe(true);
        expect(r.endsWith("…")).toBe(true);
    });
    it("cuts a title of emoji between characters", () => {
        const r = approvalReason("Show the password", "\u{1F511}".repeat(200));
        expect(points(r)).toBeLessThanOrEqual(BIOMETRIC_REASON_MAX);
        expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(r)).toBe(false);
    });
    it("cuts a long custom field's label, and the title still shows", () => {
        const r = approvalReason(fieldAction("Copy", "L".repeat(500)), "Bank");
        expect(points(r)).toBeLessThanOrEqual(BIOMETRIC_REASON_MAX);
        expect(r.endsWith(" for Bank")).toBe(true);
        expect(fieldAction("Show", "PIN")).toBe("Show the pin");
    });
});
