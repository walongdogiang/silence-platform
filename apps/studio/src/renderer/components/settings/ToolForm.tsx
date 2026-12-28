import { Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useT } from "../../i18n";
import { formOf, inputOf, keepsValue, mcpCall, placeChanged, sentence, type ServerForm, type VarRow } from "../../mcp";
import type { McpServerView } from "../../types";
import { Segmented } from "./SettingRow";

/** Its name is the label alone; the hint is read after it. */
export function Field(props: { label: string; hint: string; children: (at: { id: string; "aria-describedby": string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="tool-field">
      <label htmlFor={id}>{props.label}</label>
      {props.children({ id, "aria-describedby": `${id}-hint` })}
      <small id={`${id}-hint`}>{props.hint}</small>
    </div>
  );
}

const stop = (e: React.SyntheticEvent) => e.preventDefault();

/**
 * Add or change a server. The value fields are the page's own (uncontrolled): React never holds a key, it is read once, for Save, and
 * is gone with the field. A text area and not a password field, which would take the line breaks out of a PEM key.
 */
export function ToolForm(props: { server?: McpServerView; onDirty: () => void; /** `here`: the user has not left the form meanwhile. */ onSaved: (s: McpServerView, here: boolean) => void; onCancel: () => void }) {
  const t = useT();
  const { server } = props;
  const [form, setForm] = useState<ServerForm>(() => formOf(server));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(form.vars.length);
  const values = useRef(new Map<number, HTMLTextAreaElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const http = form.type === "http";
  const moved = placeChanged(form, server);

  function change(next: Partial<ServerForm>) {
    props.onDirty();
    setForm((f) => ({ ...f, ...next }));
  }
  const changeVar = (key: number, next: Partial<VarRow>) => {
    props.onDirty();
    setForm((f) => ({ ...f, vars: f.vars.map((v) => (v.key === key ? { ...v, ...next } : v)) }));
  };

  async function save() {
    if (saving) return;
    const r = inputOf(form, (key) => values.current.get(key)?.value ?? "");
    if ("missing" in r) {
      const name = r.missing.name.trim();
      setError(name ? t("tools.form.missing", { name }) : t("tools.form.missingNew"));
      values.current.get(r.missing.key)?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const s = await mcpCall<McpServerView>("save", { ...r.input });
      props.onSaved(s, live.current);
    } catch (e) {
      setError(sentence(e));
      setSaving(false);
    }
  }

  function row(v: VarRow) {
    const name = v.name.trim();
    const kept = keepsValue(v) && !moved;
    return (
      <li key={v.key} className="tool-var">
        <input className="set-input" value={v.name} placeholder={t("tools.form.varName")} aria-label={t("tools.form.varName")} spellCheck={false} autoComplete="off" onChange={(e) => changeVar(v.key, { name: e.target.value })} />
        <textarea
          ref={(el) => void (el ? values.current.set(v.key, el) : values.current.delete(v.key))}
          defaultValue={v.initial}
          rows={1}
          className={`set-input tool-value${v.secret ? " masked" : ""}`}
          placeholder={kept ? t("tools.form.kept") : v.saved?.secret ? t("tools.form.again") : t("tools.form.varValue")}
          aria-label={name ? t("tools.form.varValue.of", { name }) : t("tools.form.varValue")}
          spellCheck={false}
          autoComplete="off"
          onInput={props.onDirty}
          {...(v.secret ? { onCopy: stop, onCut: stop, onDragStart: stop } : {})}
        />
        <label className="tool-secret">
          <input type="checkbox" checked={v.secret} onChange={(e) => changeVar(v.key, { secret: e.target.checked })} />
          {t("tools.form.secret")}
        </label>
        <button
          type="button"
          className="btn-quiet"
          title={t("tools.form.removeVar", { name: name || t("tools.form.varName") })}
          aria-label={t("tools.form.removeVar", { name: name || t("tools.form.varName") })}
          onClick={() => {
            change({ vars: form.vars.filter((o) => o.key !== v.key) });
            addRef.current?.focus();
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </li>
    );
  }

  return (
    <form
      className="tool-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>{server ? t("tools.form.edit", { name: server.name }) : t("tools.form.add")}</h3>
      <Field label={t("tools.form.name")} hint={t("tools.form.name.desc")}>
        {(at) => <input {...at} className="set-input" autoFocus value={form.name} maxLength={32} spellCheck={false} autoComplete="off" onChange={(e) => change({ name: e.target.value })} />}
      </Field>
      <div className="tool-field">
        <span>{t("tools.form.kind")}</span>
        <Segmented
          label={t("tools.form.kind")}
          value={form.type}
          options={[
            { id: "stdio", label: t("tools.form.stdio") },
            { id: "http", label: t("tools.form.http") },
          ]}
          onChange={(type) => change({ type })}
        />
      </div>
      {http ? (
        <Field label={t("tools.form.url")} hint={server?.type === "http" ? t("tools.form.url.saved", { origin: server.origin }) : t("tools.form.url.desc")}>
          {(at) => <input {...at} className="set-input wide" inputMode="url" value={form.url} spellCheck={false} autoComplete="off" onChange={(e) => change({ url: e.target.value })} />}
        </Field>
      ) : (
        <>
          <Field label={t("tools.form.command")} hint={t("tools.form.command.desc")}>
            {(at) => <input {...at} className="set-input wide mono" value={form.command} spellCheck={false} autoComplete="off" onChange={(e) => change({ command: e.target.value })} />}
          </Field>
          <Field label={t("tools.form.args")} hint={t("tools.form.args.desc")}>
            {(at) => <textarea {...at} className="set-input wide mono tool-args" rows={3} wrap="off" value={form.args} spellCheck={false} autoComplete="off" onChange={(e) => change({ args: e.target.value })} />}
          </Field>
        </>
      )}
      <div className="tool-field" role="group" aria-label={t(http ? "tools.headers" : "tools.vars")}>
        <span>{t(http ? "tools.headers" : "tools.vars")}</span>
        <small>{t(http ? "tools.form.headers.desc" : "tools.form.vars.desc")}</small>
        {form.vars.length ? <ul className="tool-vars">{form.vars.map(row)}</ul> : null}
        {moved && form.vars.some((v) => v.saved?.secret) ? <p className="tool-note">{t("tools.form.placeChanged")}</p> : null}
        <button
          ref={addRef}
          type="button"
          className="btn-light"
          onClick={() => change({ vars: [...form.vars, { key: nextKey.current++, name: "", secret: true, initial: "" }] })}
        >
          <Plus size={15} aria-hidden="true" />
          {t(http ? "tools.form.addHeader" : "tools.form.addVar")}
        </button>
      </div>
      <div className="tool-foot">
        {error ? <p className="set-row-desc accounts-error" role="alert">{error}</p> : null}
        <p className="set-row-desc">{t(server ? "tools.form.editNote" : "tools.form.saveNote")}</p>
        <div className="acct-actions">
          <button type="button" className="btn-light" onClick={props.onCancel}>{t("common.cancel")}</button>
          <button type="submit" className="btn-strong" aria-disabled={saving}>{t("tools.form.save")}</button>
        </div>
      </div>
    </form>
  );
}
