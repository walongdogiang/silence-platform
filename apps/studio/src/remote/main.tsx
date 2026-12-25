// The phone web app (T-015.2): served by the core on its remote port, talks JSON-RPC over the WebSocket.
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { showLang } from "./i18n";
import { startLook } from "./look";
import "./styles.css";

startLook();
showLang();

createRoot(document.getElementById("root")!).render(<App />);
