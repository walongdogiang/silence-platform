import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyAppearance, loadAppearance } from "./theme/appearance";
import "./theme/tokens.css";
import "./styles.css";
import "./imageRow.css";
import "./composerMenus.css";
import "./childAi.css";
import "./chatOverview.css";

applyAppearance(loadAppearance());

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
