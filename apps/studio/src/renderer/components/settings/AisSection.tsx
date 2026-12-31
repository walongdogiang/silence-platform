import { ChevronLeft, Plus } from "lucide-react";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ADD_HINT, AiCallError, aiCall, isChecking, joinCommand, reload, splitCommand, startCheck, STATUS, statusOf, STEP, stopCheck, UNSAFE, useChecks, warningsOf, WHY, type CheckNow } from "../../addedAis";
import { putAdded, useAis } from "../../ais";
import { useT, type T } from "../../i18n";
import { sentence } from "../../mcp";
import type { AddedAi, AiInfo, CliId } from "../../types";
import { ConfirmDialog } from "../ConfirmDialog";
import { PlainText } from "./PlainText";
import { Field } from "./ToolForm";
import { Ask, Part } from "./ToolServer";
import type { InnerPages } from "./ToolsSection";

type View = { page: "list" } | { page: "ai"; id: CliId } | { page: "form"; id?: CliId };

/** What the AI is asked to do now, and in which try: the tasks begin again for each of its ways of working. */
export function stepText(now: CheckNow | undefined, t: T): string {
  if (!now) return t("ais.status.checking");
  const what = t(now.step ? STEP[now.step] : "ais.step.start");
  return now.modes.length > 1 ? `${what} (${t("ais.check.try", { n: now.modes.length })})` : what;
}

/** Added AIs first, then the ones 5ilence comes with. */
export function AiListView(props: { added: AddedAi[]; ais: AiInfo[]; checking: (a: AddedAi) => boolean; now: (id: CliId) => CheckNow | undefined; onAdd: () => void; onOpen: (id: CliId) => void }) {
  const t = useT();
  const { added } = props;
  const here = (id: CliId) => props.ais.find((x) => x.id === id)?.installed !== false;
  return (
    <>
      <p className="set-row-desc" data-setting="ais">{t("ais.intro")}</p>
      <section className="acct-group" aria-labelledby="ais-mine">
        <div className="acct-head">
          <h3 id="ais-mine">{t("ais.mine")}</h3>
          <button type="button" className="btn-light tool-add" onClick={props.onAdd}>
            <Plus size={15} aria-hidden="true" />
            {t("ais.add")}
          </button>
        </div>
        {added.length ? null : <p className="set-empty">{t("ais.empty")}</p>}
        {added.map((a) => {
          const checking = props.checking(a);
          const is = statusOf(a, checking, here(a.id));
          return (
            <div key={a.id} className="set-row tool-row" data-ai={a.id}>
              <div className="set-row-text">
                <button type="button" className="tool-open" aria-label={t("ais.open.label", { name: a.name })} onClick={() => props.onOpen(a.id)}>{a.name}</button>
                <div className="set-row-desc tool-where"><PlainText text={joinCommand([a.command, ...a.args])} /></div>
              </div>
              <div className="set-row-control">
                <span className={`set-status${is === "ready" ? " ok" : is === "cannot" || is === "missing" ? " down" : ""}`}>{checking ? stepText(props.now(a.id), t) : t(STATUS[is])}</span>
              </div>
            </div>
          );
        })}
      </section>
      <section className="acct-group" aria-labelledby="ais-built-in">
        <div className="acct-head">
          <h3 id="ais-built-in">{t("ais.builtIn")}</h3>
        </div>
        {props.ais.filter((x) => !added.some((a) => a.id === x.id)).map((x) => (
          <div key={x.id} className="set-row">
            <div className="set-row-text"><div className="set-row-label">{x.name}</div></div>
            <div className="set-row-control"><span className={`set-status${x.needsVerify ? " warn" : ""}`}>{t(!x.installed ? "ais.status.missing" : x.needsVerify ? "verify.needed" : "ais.here")}</span></div>
          </div>
        ))}
      </section>
    </>
  );
}

function Lines({ items }: { items: string[] }) {
  return <ul className="ai-lines">{items.map((x) => <li key={x}>{x}</li>)}</ul>;
}

/** The answer of the last check in plain words. */
function Result({ ai }: { ai: AddedAi }) {
  const t = useT();
  const { name, check: c, again } = ai;
  const why = again ? <p><PlainText text={again} /></p> : null;
  if (!c) return why ?? <p>{t("ais.new")}</p>;
  const detail = c.detail ? <p className="ai-detail">{t("ais.details")}: <PlainText text={c.detail} /></p> : null;
  if (c.result === "unsafe") {
    return (
      <>
        {why}
        <p>{t("ais.unsafe", { name })}</p>
        <Lines items={(c.unsafe ?? []).map((x) => t(UNSAFE[x]))} />
        <p>{t("ais.unsafe.next")}</p>
        {detail}
      </>
    );
  }
  if (c.result === "unknown") {
    return (
      <>
        {why}
        <p>{t(WHY[c.why ?? "failed"])}</p>
        {detail}
      </>
    );
  }
  const warnings = warningsOf(c);
  return (
    <>
      {why}
      <p>{t(!warnings.length ? "ais.ok.all" : c.accepted ? "ais.ok.agreed" : "ais.ok.some", { name })}</p>
      {warnings.length ? <Lines items={[...warnings, "ais.warn.watched" as const].map((x) => t(x))} /> : null}
      {c.unreadable ? <p>{t("ais.unreadable")}</p> : null}
      <p>{t("ais.sample")}</p>
      {detail}
    </>
  );
}

/** One added AI, from what the page knows of it. */
export function AiView(props: {
  ai: AddedAi;
  installed: boolean;
  checking: boolean;
  now?: CheckNow;
  stopping: boolean;
  failed?: { message: string; stopped?: true };
  working: boolean;
  error: string;
  onCheck: () => void;
  onStop: () => void;
  onAccept: (at: string) => void;
  onChange: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { ai, checking, working, failed } = props;
  const [asking, setAsking] = useState(false);
  const removeRef = useRef<HTMLButtonElement>(null);
  const checkRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const was = useRef(checking);
  const is = statusOf(ai, checking, props.installed);
  const { check } = ai;

  // The buttons are further down than one sees at once.
  useEffect(() => {
    if (props.error) errorRef.current?.scrollIntoView?.({ block: "center" });
  }, [props.error]);

  // Check and Stop take each other's place: the focus stays there.
  useEffect(() => {
    const swapped = was.current !== checking;
    was.current = checking;
    if (swapped && (document.activeElement === document.body || !document.activeElement)) checkRef.current?.focus();
  }, [checking]);

  return (
    <div className="tool-server">
      <div className="tool-title">
        <div>
          <h3>{ai.name}</h3>
          <span className={`set-status${is === "ready" ? " ok" : is === "cannot" || is === "missing" ? " down" : ""}`} role="status">{t(STATUS[is])}</span>
        </div>
      </div>
      {props.error ? <p ref={errorRef} className="set-row-desc accounts-error" role="alert">{props.error}</p> : null}
      {is === "missing" ? <p className="tool-note">{t("ais.missing")}</p> : null}
      {is === "ready" ? <p className="tool-note">{t("ais.use")}</p> : null}

      <Part title={t("ais.result")}>
        <div className="ai-result"><Result ai={ai} /></div>
        {is === "ask" && check ? (
          <div className="acct-actions">
            <button type="button" className="btn-strong" disabled={working} onClick={() => props.onAccept(check.at)}>{t("ais.accept")}</button>
          </div>
        ) : null}
        <div className="tool-check">
          {checking ? (
            <>
              <p><span role="status">{stepText(props.now, t)}</span> {t("ais.check.goesOn")}</p>
              <button key="stop" ref={checkRef} type="button" className="btn-light" aria-disabled={props.stopping} onClick={() => props.stopping || props.onStop()}>{t(props.stopping ? "ais.check.stopping" : "ais.check.stop")}</button>
            </>
          ) : (
            <>
              <p>{t("ais.cost")}</p>
              <button key="check" ref={checkRef} type="button" className={is === "ready" || is === "ask" || is === "cannot" || is === "missing" ? "btn-light" : "btn-strong"} disabled={working} onClick={props.onCheck}>{t(check || ai.again ? "ais.check.again" : "ais.check")}</button>
            </>
          )}
        </div>
        {failed && !checking ? (
          <p className={`set-row-desc${failed.stopped ? "" : " accounts-error"}`} role={failed.stopped ? "status" : "alert"}>{failed.stopped ? t("ais.check.stopped") : <PlainText text={failed.message} />}</p>
        ) : null}
      </Part>

      <Part title={t("ais.what")}>
        <dl className="tool-what">
          <dt>{t("tools.program")}</dt>
          <dd><code><PlainText text={ai.command} /></code></dd>
          <dt>{t("tools.args")}</dt>
          <dd>{ai.args.length ? <ol>{ai.args.map((a, i) => <li key={i}><code><PlainText text={a} /></code></li>)}</ol> : <small>{t("tools.noArgs")}</small>}</dd>
          {check?.version ? <><dt>{t("ais.version")}</dt><dd><PlainText text={check.version} /></dd></> : null}
          {ai.mode ? <><dt>{t("ais.mode")}</dt><dd><PlainText text={ai.mode} /></dd></> : null}
          {check ? <><dt>{t("ais.checked")}</dt><dd>{new Date(check.at).toLocaleString()}</dd></> : null}
        </dl>
      </Part>

      {asking ? (
        <Ask
          ask={t("ais.remove.ask", { name: ai.name })}
          why={t("ais.remove.why")}
          yes={t("ais.remove")}
          busy={working}
          onYes={props.onRemove}
          onNo={() => {
            setAsking(false);
            requestAnimationFrame(() => removeRef.current?.focus());
          }}
        />
      ) : (
        <div className="tool-end">
          {ai.usable || checking ? null : <button type="button" className="btn-light" disabled={working} onClick={props.onChange}>{t("ais.change")}</button>}
          <button ref={removeRef} type="button" className="btn-light danger" disabled={working} onClick={() => setAsking(true)}>{t("ais.remove")}</button>
        </div>
      )}
    </div>
  );
}

/** Name and command. `old`: an AI that cannot be used, whose place the new one takes. */
export function AiForm(props: { old?: AddedAi; onDirty: () => void; onCancel: () => void; /** `here`: the user has not left the form meanwhile. */ onAdded: (a: AddedAi, here: boolean) => void }) {
  const t = useT();
  const { old } = props;
  const [name, setName] = useState(old?.name ?? "");
  const [line, setLine] = useState(old ? joinCommand([old.command, ...old.args]) : "");
  const [error, setError] = useState<{ text: string; hint?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const words = splitCommand(line);

  async function save() {
    if (saving) return;
    if (!words) return setError({ text: t("ais.form.quote") });
    const [command, ...args] = words;
    if (!name.trim() || !command) return setError({ text: t("ais.form.missing") });
    setSaving(true);
    setError(null);
    try {
      const a = await aiCall<AddedAi>("add", { name: name.trim(), command, args, ...(old ? { replaces: old.id } : {}) });
      putAdded(a, old?.id);
      void startCheck(a.id);
      props.onAdded(a, live.current);
    } catch (e) {
      const hint = e instanceof AiCallError && e.code ? ADD_HINT[e.code] : undefined;
      setError({ text: sentence(e), ...(hint ? { hint: t(hint) } : {}) });
      setSaving(false);
    }
  }

  return (
    <form
      className="tool-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>{old ? t("ais.form.change", { name: old.name }) : t("ais.form.add")}</h3>
      {old ? <p className="tool-note">{t("ais.form.replaces")}</p> : null}
      <Field label={t("ais.form.name")} hint={t("ais.form.name.desc")}>
        {(at) => <input {...at} className="set-input" autoFocus={!old} value={name} maxLength={60} spellCheck={false} autoComplete="off" onChange={(e) => (props.onDirty(), setName(e.target.value))} />}
      </Field>
      <Field label={t("ais.form.command")} hint={t("ais.form.command.desc")}>
        {(at) => <input {...at} className="set-input wide mono" autoFocus={!!old} value={line} spellCheck={false} autoComplete="off" onChange={(e) => (props.onDirty(), setLine(e.target.value))} />}
      </Field>
      {words && words.length ? (
        <p className="set-row-desc ai-runs"><PlainText text={t("ais.form.runs", { program: words[0]!, args: words.length > 1 ? words.slice(1).join(" · ") : t("ais.form.noArgs") })} /></p>
      ) : null}
      <p className="tool-note">{t("ais.cost")}</p>
      <div className="tool-foot">
        {error ? <p className="set-row-desc accounts-error" role="alert">{error.text}{error.hint ? ` ${error.hint}` : ""}</p> : null}
        <span />
        <div className="acct-actions">
          <button type="button" className="btn-light" onClick={props.onCancel}>{t("common.cancel")}</button>
          <button type="submit" className="btn-strong" aria-disabled={saving}>{t("ais.form.submit")}</button>
        </div>
      </div>
    </form>
  );
}

/** Settings → AIs (T-367.8): the list, one AI, and the form. `open`: the AI whose page a chat asked for. */
export function AisSection(props: { inner: MutableRefObject<InnerPages | null>; coreOn: boolean; open?: CliId }) {
  const t = useT();
  const { inner } = props;
  const { added, ais, known } = useAis();
  const checks = useChecks();
  const [view, setView] = useState<View>(() => (props.open && added.some((a) => a.id === props.open) ? { page: "ai", id: props.open } : { page: "list" }));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  /** What to do once the user agrees to lose the form. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const dirty = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  // An AI may have been installed or taken away since.
  useEffect(() => void (props.coreOn && reload()), [props.coreOn]);

  const go = (next: View) => {
    dirty.current = false;
    setError("");
    setView(next);
  };
  const leave = (to: () => void) => (dirty.current ? setLeaving({ go: to }) : to());
  /** The form of an AI goes back to that AI. */
  const up: View | null = view.page === "list" ? null : view.page === "form" && view.id ? { page: "ai", id: view.id } : { page: "list" };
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
    if (view.page === "ai") backRef.current?.focus();
    if (view.page === "list") (("id" in from && from.id && root.current?.querySelector<HTMLElement>(`[data-ai="${CSS.escape(from.id)}"] button`)) || root.current?.querySelector<HTMLElement>(".tool-add"))?.focus();
  }, [view]);
  useEffect(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.matches(":disabled")) root.current?.focus({ preventScroll: true });
  });

  async function act(call: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await call();
    } catch (e) {
      await reload();
      setError(sentence(e));
    } finally {
      setWorking(false);
    }
  }

  const id = "id" in view ? view.id : undefined;
  /** News from before it was added may come after it: it is shown as it was last seen. Only the user takes one away. */
  const last = useRef<AddedAi>();
  const ai = added.find((a) => a.id === id) ?? (last.current?.id === id ? last.current : undefined);
  last.current = ai;
  const now = (of: CliId) => checks.running.get(of);

  return (
    <div ref={root} className="tools accounts" tabIndex={-1}>
      {up ? (
        <button ref={backRef} type="button" className="btn-quiet tool-back" onClick={() => leave(() => go(up))}>
          <ChevronLeft size={16} aria-hidden="true" />
          {up.page === "ai" ? (ai?.name ?? t("ais.back")) : t("ais.back")}
        </button>
      ) : null}
      {view.page === "form" ? (
        <AiForm
          key={view.id ?? "new"}
          old={view.id ? ai : undefined}
          onDirty={() => (dirty.current = true)}
          onCancel={() => up && leave(() => go(up))}
          onAdded={(a, here) => {
            if (!here) return;
            // Asked whether to lose what is added by now.
            setLeaving(null);
            last.current = a;
            go({ page: "ai", id: a.id });
          }}
        />
      ) : !props.coreOn ? (
        <p className="set-empty">{t("ais.coreOff")}</p>
      ) : !known ? (
        <p className="set-empty">{t("ais.loading")}</p>
      ) : view.page === "ai" && ai ? (
        <AiView
          key={ai.id}
          ai={ai}
          installed={ais.find((x) => x.id === ai.id)?.installed !== false}
          checking={isChecking(ai, checks)}
          now={now(ai.id)}
          stopping={checks.stopping.has(ai.id)}
          failed={checks.failed.get(ai.id)}
          working={working}
          error={error}
          onCheck={() => (setError(""), void startCheck(ai.id))}
          onStop={() => void stopCheck(ai.id)}
          onAccept={(at) => void act(async () => putAdded(await aiCall<AddedAi>("accept", { id: ai.id, at })))}
          onChange={() => go({ page: "form", id: ai.id })}
          onRemove={() =>
            void act(async () => {
              await aiCall("remove", { id: ai.id });
              await reload();
              go({ page: "list" });
            })
          }
        />
      ) : (
        <AiListView added={added} ais={ais} checking={(a) => isChecking(a, checks)} now={now} onAdd={() => go({ page: "form" })} onOpen={(x) => go({ page: "ai", id: x })} />
      )}
      {leaving ? (
        <ConfirmDialog
          title={t("tools.leave.title")}
          body={t("ais.leave.body")}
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
