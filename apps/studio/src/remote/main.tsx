// The phone web app (T-015.2): served by the core on its remote port, talks JSON-RPC over the WebSocket.
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
