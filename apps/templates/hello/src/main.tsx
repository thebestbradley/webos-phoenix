// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BackProvider } from "@phoenix/ui";
import "@phoenix/ui/styles.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        {/* BackProvider: the back gesture goes to the app first (useBack). */}
        <BackProvider>
            <App />
        </BackProvider>
    </StrictMode>,
);

// Tell the web runtime the first frame is ready (webOS stageReady), so the
// card shows the app rather than its splash.
(globalThis as { PalmSystem?: { stageReady?: () => void } }).PalmSystem?.stageReady?.();
