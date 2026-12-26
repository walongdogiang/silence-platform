/** Words and rules of the open chat's Outputs and Connectors (T-351.2). */
import type { MsgKey } from "./i18n";
import type { ChatConnector, ChatOutput } from "./types";

/** Files to look at first, every other one apart: none is left out. */
export function splitOutputs(files: ChatOutput[]): { view: ChatOutput[]; other: ChatOutput[] } {
  return { view: files.filter((f) => f.view), other: files.filter((f) => !f.view) };
}

/** `docs/plan.md` → name and folder ("" at the top). */
export function namesOf(path: string): { name: string; dir: string } {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(at + 1), dir: at > 0 ? path.slice(0, at) : "" };
}

/** Files the app would only show as garbage, or (a page) as its source: Windows opens them, from their folder. */
const NOT_HERE = /\.(pdf|docx?|rtf|odt|epub|pptx?|odp|xlsx?|ods|html?|bmp|tiff?|avif|heic|ico|mp4|webm|mov|mp3|wav|m4a|zip|7z|rar|gz|tgz|tar|exe|dll|msi|wasm|bin|db|sqlite3?|woff2?|ttf|otf|class|jar|pyc|parquet)$/i;
export const showsInApp = (path: string): boolean => !NOT_HERE.test(path);

export const CONNECTOR: Record<ChatConnector["status"], { label: MsgKey; dot: string }> = {
  connected: { label: "connectors.connected", dot: "" },
  connecting: { label: "connectors.connecting", dot: " pending" },
  needs_auth: { label: "connectors.needsAuth", dot: " off" },
  failed: { label: "connectors.failed", dot: " fail" },
};
