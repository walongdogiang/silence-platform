import { ChevronLeft, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { useT } from "../../i18n";
import { mcpCall, sentence, statusOf } from "../../mcp";
import type { McpServersResult, McpServerView } from "../../types";
import { ConfirmDialog } from "../ConfirmDialog";
import { PlainText } from "./PlainText";
import { Switch } from "./SettingRow";
import { ToolForm } from "./ToolForm";
import { Ask, statusText, ToolServer } from "./ToolServer";

/** What the Settings dialog asks of a section with pages of its own. */
export interface InnerPages {
  /** One step back; false when there is none. */
  back(): boolean;
  /** Runs `go`, at once or after the user agreed to lose what they typed. */
  leave(go: () => void): void;
}

type View = { page: "list" } | { page: "server"; id: string } | { page: "form"; id?: string };

function ServerRow(props: { server: McpServerView; working: boolean; onOpen: () => void; onEnabled: (on: boolean) => void }) {
  const t = useT();
  const { server: s } = props;
  const is = statusOf(s);
  return (
    <div className="set-row tool-row" data-server={s.id}>
      <div className="set-row-text">
        <button type="button" className="tool-open" aria-label={t("tools.open.label", { name: s.name })} onClick={props.onOpen}>{s.name}</button>
        <div className="set-row-desc tool-where"><PlainText text={s.type === "stdio" ? [s.command, ...s.args].join(" ") : `${s.origin}/…`} /></div>
      </div>
      <div className="set-row-control">
        <span className={`set-status${is === "on" ? " ok" : is === "changed" ? " down" : ""}`}>{statusText(s, t)}</span>
        {s.approved ? (
          <Switch checked={s.enabled} label={t("tools.switch.label", { name: s.name })} onChange={(on) => props.working || props.onEnabled(on)} />
        ) : (
          <button type="button" className="btn-strong" aria-label={t("tools.review.label", { name: s.name })} onClick={props.onOpen}>{t("tools.review")}</button>
        )}
      </div>
    </div>
  );
}

/** The list, or why there is none. */
export function ToolList(props: {
  result: McpServersResult | null;
  error: string;
  working: boolean;
  onAdd: () => void;
  onOpen: (id: string) => void;
  onEnabled: (id: string, on: boolean) => void;
  onReset: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const { result, error } = props;
  return (
    <>
      <p className="set-row-desc" data-setting="tools">{t("tools.intro")}</p>
      {error ? <p className="set-row-desc accounts-error" role="alert">{error}</p> : null}
      {!result ? (
        error ? <button type="button" className="btn-light" onClick={props.onRetry}>{t("tools.retry")}</button> : <p className="set-empty">{t("tools.loading")}</p>
      ) : result.state === "no_key" ? (
        <p className="set-empty">{t("tools.noKey")}</p>
      ) : result.state === "locked" ? (
        <>
          <p className="tool-note">{t("tools.locked")}</p>
          {asking ? (
            <Ask ask={t("tools.reset.ask")} why={t("tools.reset.why")} yes={t("tools.reset")} busy={props.working} onYes={props.onReset} onNo={() => setAsking(false)} />
          ) : (
            <button type="button" className="btn-light" onClick={() => setAsking(true)}>{t("tools.reset")}</button>
          )}
        </>
      ) : (
        <section className="acct-group" aria-labelledby="tools-servers">
          <div className="acct-head">
            <h3 id="tools-servers">{t("tools.servers")}</h3>
            <button type="button" className="btn-light tool-add" onClick={props.onAdd}>
              <Plus size={15} aria-hidden="true" />
              {t("tools.add")}
            </button>
          </div>
          {result.servers.length ? (
            result.servers.map((s) => <ServerRow key={s.id} server={s} working={props.working} onOpen={() => props.onOpen(s.id)} onEnabled={(on) => props.onEnabled(s.id, on)} />)
          ) : (
            <p className="set-empty">{t("tools.empty")}</p>
          )}
        </section>
      )}
    </>
  );
}

/** Settings → Tools (T-379.5): the MCP servers every chat can use. Three pages: the list, one server, and the form. */
export function ToolsSection(props: { inner: MutableRefObject<InnerPages | null> }) {
  const t = useT();
  const { inner } = props;
  const [view, setView] = useState<View>({ page: "list" });
  const [result, setResult] = useState<McpServersResult | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  /** What to do once the user agrees to lose the form. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const dirty = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  /** Newest reading of the list: an older answer that comes late is dropped. */
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await mcpCall<McpServersResult>("list");
      if (n !== seq.current) return;
      setResult(r);
      setError("");
    } catch (e) {
      if (n === seq.current) setError(sentence(e));
    }
  }, []);
  // Also on the way back to the list: a chat may have found other tools and turned a server off.
  useEffect(() => {
    if (view.page === "list") void load();
  }, [view.page, load]);
  useEffect(() => () => void seq.current++, []);

  const put = (s: McpServerView) => {
    seq.current++;
    setResult((r) => r && { ...r, servers: r.servers.some((x) => x.id === s.id) ? r.servers.map((x) => (x.id === s.id ? s : x)) : [...r.servers, s] });
  };

  const go = (next: View) => {
    dirty.current = false;
    setView(next);
  };
  const leave = (to: () => void) => (dirty.current ? setLeaving({ go: to }) : to());
  /** The form of a server goes back to that server. */
  const up: View | null = view.page === "list" ? null : view.page === "form" && view.id ? { page: "server", id: view.id } : { page: "list" };
  useEffect(() => {
    inner.current = {
      back: () => {
        if (!up) return false;
        leave(() => go(up));
        return true;
      },
      leave,
    };
    return () => {
      inner.current = null;
    };
  });

  // Each page begins at its top, with the focus inside: else Esc and Tab would not reach the dialog any more.
  const shown = useRef(view);
  useEffect(() => {
    const from = shown.current;
    if (from === view) return;
    shown.current = view;
    root.current?.closest(".set-content")?.scrollTo?.({ top: 0 });
    if (view.page === "server") backRef.current?.focus();
    if (view.page === "list") (("id" in from && from.id && root.current?.querySelector<HTMLElement>(`[data-server="${CSS.escape(from.id)}"] button`)) || root.current?.querySelector<HTMLElement>(".tool-add"))?.focus();
  }, [view]);
  useEffect(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.matches(":disabled")) root.current?.focus({ preventScroll: true });
  });

  async function act(method: string, params: Record<string, unknown>, after: (r: never) => void) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      after((await mcpCall(method, params)) as never);
    } catch (e) {
      await load();
      setError(sentence(e));
    } finally {
      setWorking(false);
    }
  }

  const server = "id" in view && view.id ? result?.servers.find((s) => s.id === view.id) : undefined;
  // It was removed, or the list cannot be read any more: the list says so.
  const lost = "id" in view && view.id !== undefined && result !== null && !server;
  useEffect(() => {
    if (lost) go({ page: "list" });
  }, [lost]);

  return (
    <div ref={root} className="tools accounts" tabIndex={-1}>
      {up ? (
        <button ref={backRef} type="button" className="btn-quiet tool-back" onClick={() => leave(() => go(up))}>
          <ChevronLeft size={16} aria-hidden="true" />
          {up.page === "server" ? (server?.name ?? t("tools.back")) : t("tools.back")}
        </button>
      ) : null}
      {view.page === "list" ? (
        <ToolList
          result={result}
          error={error}
          working={working}
          onAdd={() => go({ page: "form" })}
          onOpen={(id) => go({ page: "server", id })}
          onEnabled={(id, enabled) => void act("set_enabled", { id, enabled }, put)}
          onReset={() => void act("reset", {}, setResult)}
          onRetry={() => void load()}
        />
      ) : null}
      {view.page === "server" && server ? (
        <ToolServer key={server.id} server={server} onChanged={put} onStale={load} onEdit={() => go({ page: "form", id: server.id })} onRemoved={() => (setResult((r) => r && { ...r, servers: r.servers.filter((x) => x.id !== server.id) }), go({ page: "list" }))} />
      ) : null}
      {view.page === "form" && (!view.id || server) ? (
        <ToolForm
          key={view.id ?? "new"}
          server={server}
          onDirty={() => (dirty.current = true)}
          onCancel={() => up && leave(() => go(up))}
          onSaved={(s, here) => {
            put(s);
            if (!here) return;
            // Asked whether to lose what is saved by now.
            setLeaving(null);
            go({ page: "server", id: s.id });
          }}
        />
      ) : null}
      {leaving ? (
        <ConfirmDialog
          title={t("tools.leave.title")}
          body={t("tools.leave.body")}
          confirmLabel={t("tools.leave.confirm")}
          danger
          onResult={(ok) => {
            setLeaving(null);
            if (!ok) return;
            dirty.current = false;
            leaving.go();
          }}
        />
      ) : null}
    </div>
  );
}
