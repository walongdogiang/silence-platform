import { SquareArrowOutUpRight, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";

/** Asked once per window: PATH does not change while Studio runs. */
let probe: Promise<boolean> | null = null;

/** Main found VS Code on PATH (shared by the buttons and the File menu, T-217). */
export function vscodeAvailable(): Promise<boolean> {
  const api = window.silence?.vscode;
  if (!api) return Promise.resolve(false);
  probe ??= api.available().catch(() => false);
  return probe;
}

/**
 * "Open in VS Code" (T-165): the folder, or a file in it at `line()`. Renders nothing when main finds no
 * VS Code, or (`onlyExisting`) while the file is not on disk. A failure shows as a red warning icon for a
 * few seconds, the reason in its tooltip. `labeled`: icon + text for chat cards, small or regular size.
 */
export function VsCodeButton(props: { root: string; path?: string; line?: () => number | undefined; labeled?: "sm" | "md"; onlyExisting?: boolean }) {
  const t = useT();
  const { root, path, onlyExisting } = props;
  const [available, setAvailable] = useState(false);
  const [exists, setExists] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number>();

  useEffect(() => {
    let live = true;
    void vscodeAvailable().then((ok) => live && setAvailable(ok));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!onlyExisting || !path) return;
    let live = true;
    setExists(false);
    void window.silence.vscode
      ?.exists({ root, path })
      .catch(() => false)
      .then((ok) => live && setExists(ok));
    return () => {
      live = false;
    };
  }, [root, path, onlyExisting]);

  useEffect(() => {
    setError("");
    return () => window.clearTimeout(timer.current);
  }, [props.root, props.path]);

  if (!available || (onlyExisting && !exists)) return null;

  async function open() {
    window.clearTimeout(timer.current);
    setError("");
    const line = props.line?.();
    let message = "";
    try {
      const r = await window.silence.vscode!.open({ root: props.root, ...(props.path ? { path: props.path } : {}), ...(line ? { line } : {}) });
      if (!r.ok) message = r.message ?? "";
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    if (!message) return;
    setError(message);
    timer.current = window.setTimeout(() => setError(""), 5000);
  }

  const label = error ? t("vscode.failed", { message: error }) : t(props.path ? "vscode.open" : "vscode.openFolder");
  const icon = error ? <TriangleAlert size={14} aria-hidden /> : <SquareArrowOutUpRight size={14} aria-hidden />;
  if (props.labeled) {
    return (
      <button type="button" className={`perm-btn perm-ghost${props.labeled === "sm" ? " sm" : ""}${error ? " danger" : ""}`} title={label} onClick={() => void open()}>
        {icon}
        <span className="perm-btn-text">{label}</span>
      </button>
    );
  }
  return (
    <button type="button" className={`icon-btn${error ? " danger" : ""}`} title={label} aria-label={label} onClick={() => void open()}>
      {icon}
    </button>
  );
}
