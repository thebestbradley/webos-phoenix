// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A first Phoenix app: a page in the webOS look (@phoenix/ui), one Luna
// service call (@phoenix/luna) and a notification banner from the shell.

import { useEffect, useState } from "react";
import { call } from "@phoenix/luna";
import { Button, Group, Page, PageHeader, Row } from "@phoenix/ui";

type PalmWindow = { PalmSystem?: { addBannerMessage?: (msg: string, params: string, icon?: string) => void } };

export function App() {
    const [timezone, setTimezone] = useState("…");

    // Ask the system service for the time zone. In the simulator the
    // runtime answers (runtime/phoenix-runtime.js); on a device, webOS OSE.
    useEffect(() => {
        call("luna://com.webos.service.systemservice/time/getSystemTime", {})
            .then((reply) => setTimezone(String((reply as { timezone?: string }).timezone ?? "unknown")))
            .catch(() => setTimezone("no system service"));
    }, []);

    // A banner at the bottom of the screen, as webOS apps showed them.
    const sayHello = () => (globalThis as PalmWindow).PalmSystem?.addBannerMessage?.("Hello from my first app", "{}");

    return (
        <Page>
            <PageHeader title="Hello, Phoenix" />
            <Group label="This device">
                <Row title="Time zone" value={timezone} />
            </Group>
            <Button variant="affirmative" onClick={sayHello}>Say hello</Button>
        </Page>
    );
}
