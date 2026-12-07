// SPDX-License-Identifier: MPL-2.0
// Browser entry point: mounts the App and the stylesheet bundle.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles/base.css";
import "./styles/landing.css";
import "./styles/preview.css";
import "./styles/editor.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
