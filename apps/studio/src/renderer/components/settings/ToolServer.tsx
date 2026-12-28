import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT, type T } from "../../i18n";
import { McpCallError, mcpCall, sentence, STATUS, statusOf } from "../../mcp";
import type { McpCheckResult, McpGrant, McpServerView, McpToolsResult } from "../../types";
import { PlainText } from "./PlainText";
import { Switch } from "./SettingRow";

type Tool = McpCheckResult["tools"][number];
export type Check = { at: "idle"; stopped?: boolean } | { at: "running" } | { at: "failed"; message: string; detail?: string } | { at: "done"; found: McpCheckResult };

export const countText = (n: number, t: T) => (n === 1 ? t("tools.count.one") : t("tools.count.many", { n }));
export function statusText(s: McpServerView, t: T): string {
  const is = statusOf(s);
  return is === "on" || is === "off" ? `${t(STATUS[is])} · ${countText(s.tools, t)}` : t(STATUS[is]);
}

/** Asked in its place on the page; the focus starts on Cancel. */
export function Ask(props: { ask: string; why: string; yes: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  const t = useT();
  return (
    <div
      className="tool-ask"
      role="group"
      aria-label={props.ask}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        props.onNo();
      }}
    >
      <div className="set-row-label">{props.ask}</div>
      <div className="set-row-desc">{props.why}</div>
      <div className="acct-actions">
        <button type="button" className="btn-light" autoFocus onClick={props.onNo}>{t("common.cancel")}</button>
        <button type="button" className="btn-light danger" disabled={props.busy} onClick={props.onYes}>{props.yes}</button>
      </div>
    </div>
  );
}

/** Exactly what will run or be called, before it does. */
function WhatRuns({ s }: { s: McpServerView }) {
  const t = useT();
  const http = s.type === "http";
  return (
    <dl className="tool-what">
      {http ? (
        <>
          <dt>{t("tools.address")}</dt>
          <dd>
            <code><PlainText text={`${s.origin}/…`} /></code> <small>{t("tools.addressCut")}</small>
          </dd>
        </>
      ) : (
        <>
          <dt>{t("tools.program")}</dt>
          <dd><code><PlainText text={s.command} /></code></dd>
          <dt>{t("tools.args")}</dt>
          <dd>{s.args.length ? <ol>{s.args.map((a, i) => <li key={i}><code><PlainText text={a} /></code></li>)}</ol> : <small>{t("tools.noArgs")}</small>}</dd>
        </>
      )}
      {s.vars.length ? (
        <>
          <dt>{t(http ? "tools.headers" : "tools.vars")}</dt>
          <dd>
            <ul>
              {s.vars.map((v) => (
                <li key={v.name}>
                  <code><PlainText text={`${v.name} = `} />{v.secret ? <span role="img" aria-label={t("tools.secretKept")} title={t("tools.secretKept")}>••••</span> : <PlainText text={v.value ?? ""} />}</code>
                </li>
              ))}
            </ul>
          </dd>
        </>
      ) : null}
    </dl>
  );
}

/** Everything an AI is told about a tool: it follows these words, so nothing of them is left out. */
function ToolItem({ tool }: { tool: Tool }) {
  const t = useT();
  const { name, description, title, annotations, inputSchema } = tool;
  return (
    <li>
      <details>
        <summary>
          <code>{name}</code>
          <span className="tool-brief"><PlainText text={(description ?? t("tools.noDescription")).split("\n")[0]!} /></span>
        </summary>
        {description ? <p className="tool-words"><PlainText text={description} /></p> : null}
        <pre className="tool-words mono"><PlainText text={JSON.stringify({ ...(title ? { title } : {}), ...(annotations ? { annotations } : {}), inputSchema }, null, 2)} /></pre>
      </details>
    </li>
  );
}

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="tool-part" aria-label={title}>
      <div className="acct-head">
        <h4>{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One server, from what the page knows of it. */
export function ToolServerView(props: {
  server: McpServerView;
  /** The approved tools, once read. */
  approved: Tool[];
  check: Check;
  working: boolean;
  error: string;
  onCheck: () => void;
  onStop: () => void;
  onApprove: (found: McpCheckResult) => void;
  onEnabled: (on: boolean) => void;
  onRevoke: (only?: McpGrant) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { server: s, check, working } = props;
  const [asking, setAsking] = useState(false);
  const removeRef = useRef<HTMLButtonElement>(null);
  const checkRef = useRef<HTMLButtonElement>(null);
  const was = useRef(check.at);
  const http = s.type === "http";
  const found = check.at === "done" ? check.found : undefined;
  const tools = found?.tools ?? props.approved;
  const running = check.at === "running";

  // Check and Cancel take each other's place: the focus stays there.
  useEffect(() => {
    const swapped = (was.current === "running") !== running;
    was.current = check.at;
    if (swapped && (document.activeElement === document.body || !document.activeElement)) checkRef.current?.focus();
  }, [check.at, running]);

  return (
    <div className="tool-server">
      <div className="tool-title">
        <div>
          <h3>{s.name}</h3>
          <span className={`set-status${statusOf(s) === "on" ? " ok" : statusOf(s) === "changed" ? " down" : ""}`} role="status">{statusText(s, t)}</span>
        </div>
        {s.approved ? <Switch checked={s.enabled} label={t("tools.switch.label", { name: s.name })} onChange={(on) => working || props.onEnabled(on)} /> : null}
      </div>
      {s.changed && !found ? <p className="tool-note">{t("tools.changed")}</p> : null}
      {props.error ? <p className="set-row-desc accounts-error" role="alert">{props.error}</p> : null}

      <Part title={t(http ? "tools.what.web" : "tools.what")}>
        <WhatRuns s={s} />
        <div className="tool-check">
          {running ? (
            <>
              <p role="status">{t("tools.check.running")}</p>
              <button key="stop" ref={checkRef} type="button" className="btn-light" onClick={props.onStop}>{t("common.cancel")}</button>
            </>
          ) : (
            <>
              <p>{t(http ? "tools.check.warnWeb" : "tools.check.warn")}</p>
              <button key="check" ref={checkRef} type="button" className={s.approved || found ? "btn-light" : "btn-strong"} disabled={working} onClick={props.onCheck}>
                {t(s.approved || found ? "tools.check.again" : "tools.check")}
              </button>
            </>
          )}
        </div>
        {check.at === "idle" && check.stopped ? <p className="set-row-desc" role="status">{t(http ? "tools.check.stoppedWeb" : "tools.check.stopped")}</p> : null}
        {check.at === "failed" ? (
          <div role="alert">
            <p className="set-row-desc accounts-error">{check.message}</p>
            {check.detail ? (
              <>
                <p className="set-row-desc">{t("tools.check.said")}</p>
                <pre className="tool-words mono"><PlainText text={check.detail} /></pre>
              </>
            ) : null}
          </div>
        ) : null}
      </Part>

      {found || tools.length ? (
        <Part title={`${t("tools.list")} · ${tools.length}`}>
          {found ? <p className="tool-note" role="status">{t(!tools.length ? "tools.check.none" : found.approved ? "tools.check.same" : s.approved || s.changed ? "tools.check.other" : "tools.check.new")}</p> : null}
          {found?.skipped ? <p className="set-row-desc">{found.skipped === 1 ? t("tools.skipped.one") : t("tools.skipped.many", { n: found.skipped })}</p> : null}
          {tools.length ? <ul className="tool-list">{tools.map((x) => <ToolItem key={x.name} tool={x} />)}</ul> : null}
          {found && !found.approved && tools.length ? (
            <div className="acct-actions">
              <button type="button" className="btn-strong" disabled={working} onClick={() => props.onApprove(found)}>{t("tools.approve")}</button>
            </div>
          ) : null}
        </Part>
      ) : null}

      {s.approved ? (
        <Part
          title={t("tools.allowed")}
          action={s.allowed.length > 1 ? <button type="button" className="btn-light" disabled={working} onClick={() => props.onRevoke()}>{t("tools.revokeAll")}</button> : null}
        >
          {s.allowed.length ? (
            <ul className="tool-allowed">
              {s.allowed.map((g) => (
                <li key={`${g.tool}\n${g.dir}`}>
                  <code>{g.tool}</code>
                  <span title={g.dir}><PlainText text={g.dir} /></span>
                  <button type="button" className="btn-light" aria-label={t("tools.revoke.label", { tool: g.tool, dir: g.dir })} disabled={working} onClick={() => props.onRevoke(g)}>{t("tools.revoke")}</button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="set-row-desc">{t("tools.allowed.none")}</p>
          )}
        </Part>
      ) : null}

      {asking ? (
        <Ask
          ask={t("tools.remove.ask", { name: s.name })}
          why={t("tools.remove.why")}
          yes={t("tools.remove")}
          busy={working}
          onYes={props.onRemove}
          onNo={() => {
            setAsking(false);
            requestAnimationFrame(() => removeRef.current?.focus());
          }}
        />
      ) : (
        <div className="tool-end">
          <button type="button" className="btn-light" disabled={working} onClick={props.onEdit}>{t("tools.edit")}</button>
          <button ref={removeRef} type="button" className="btn-light danger" disabled={working} onClick={() => setAsking(true)}>{t("tools.remove")}</button>
        </div>
      )}
    </div>
  );
}

/** One server and what can be done with it. Leaving this page ends a check that still runs. */
export function ToolServer(props: { server: McpServerView; onChanged: (s: McpServerView) => void; onStale: () => Promise<void>; onEdit: () => void; onRemoved: () => void }) {
  const { server } = props;
  const { id, revision } = server;
  const [check, setCheck] = useState<Check>({ at: "idle" });
  const [approved, setApproved] = useState<Tool[]>([]);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  const checking = useRef(false);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (checking.current) void mcpCall("check_cancel", { id }).catch(() => {});
    };
  }, [id]);

  useEffect(() => {
    let on = true;
    if (server.approved) mcpCall<McpToolsResult>("tools", { id }).then((r) => on && setApproved(r.tools), (e) => on && setError(sentence(e)));
    else setApproved([]);
    return () => {
      on = false;
    };
  }, [id, revision, server.approved]);

  async function run() {
    checking.current = true;
    setError("");
    setCheck({ at: "running" });
    try {
      const found = await mcpCall<McpCheckResult>("check", { id, revision });
      if (live.current) setCheck({ at: "done", found });
    } catch (e) {
      if (!live.current) return;
      const code = e instanceof McpCallError ? e.code : undefined;
      if (code === "cancelled") setCheck({ at: "idle", stopped: true });
      else setCheck({ at: "failed", message: sentence(e), ...(e instanceof McpCallError && e.detail ? { detail: e.detail } : {}) });
      if (code === "stale" || code === "not_found") await props.onStale();
    } finally {
      checking.current = false;
    }
  }

  async function act(method: string, params: Record<string, unknown>, after: (r: McpServerView) => void) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      const r = await mcpCall<McpServerView>(method, { id, ...params });
      if (live.current) after(r);
    } catch (e) {
      if (!live.current) return;
      setError(sentence(e));
      await props.onStale();
    } finally {
      if (live.current) setWorking(false);
    }
  }

  return (
    <>
      <div ref={top} />
      <ToolServerView
        server={server}
        approved={approved}
        check={check}
        working={working}
        error={error}
        onCheck={() => void run()}
        onStop={() => void mcpCall("check_cancel", { id }).catch((e) => live.current && setError(sentence(e)))}
        onApprove={(f) =>
          void act("approve", { revision: f.revision, hash: f.hash }, (s) => {
            setApproved(f.tools);
            setCheck({ at: "idle" });
            props.onChanged(s);
            // To where it says that it is on.
            top.current?.scrollIntoView({ block: "center" });
          })
        }
        onEnabled={(enabled) => void act("set_enabled", { enabled }, props.onChanged)}
        onRevoke={(only) => void act("revoke", { ...only }, props.onChanged)}
        onEdit={props.onEdit}
        onRemove={() => void act("remove", {}, props.onRemoved)}
      />
    </>
  );
}
