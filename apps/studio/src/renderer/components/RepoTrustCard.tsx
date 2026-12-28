import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ShieldAlert } from "lucide-react";
import { useT, type MsgKey } from "../i18n";

/** One entry the core found in the repo config (`repo_config.review`, roadmap 1.6). */
export type RepoItem = { kind: string; file: string; name: string; detail: string };
export type RepoReviewRequest = { id: string; review: { workspace: string; hash: string; items: RepoItem[]; cli?: string; ai?: string; unknown?: true }; atCreate: boolean };
export type RepoChoice = "approve" | "ignore" | "cancel";

const KINDS = ["hook", "mcp", "env", "helper", "plugin", "agent", "command", "file", "invalid"] as const;
type Kind = (typeof KINDS)[number];
const isKind = (k: string): k is Kind => (KINDS as readonly string[]).includes(k);

/** Count per kind in a fixed order, e.g. [["hook", 6], ["env", 1]]; unknown kinds count as "invalid". */
export function countKinds(items: RepoItem[]): [Kind, number][] {
  const n = new Map<Kind, number>();
  for (const i of items) {
    const k = isKind(i.kind) ? i.kind : "invalid";
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return KINDS.filter((k) => n.has(k)).map((k) => [k, n.get(k)!]);
}

/** Only Esc answers from the keyboard (as Cancel); Enter never approves. */
export function keyChoice(key: string): RepoChoice | null {
  return key === "Escape" ? "cancel" : null;
}

const kindKey = (k: Kind, n: number) => `repoTrust.kind.${k}.${n === 1 ? "one" : "many"}` as MsgKey;
const rowKey = (k: string) => `repoTrust.row.${isKind(k) ? k : "invalid"}` as MsgKey;

/** Long commands are cut in the list; the full text stays in the tooltip. */
const MAX_DETAIL = 160;

/**
 * Card asking whether to load a repo's own config (T-116). Focus starts on Cancel; Esc and a click
 * on the backdrop cancel; Tab stays inside. Details start folded.
 */
export function RepoTrustCard(props: { req: RepoReviewRequest; onAnswer: (choice: RepoChoice) => void }) {
  const t = useT();
  const { req, onAnswer } = props;
  const { items, unknown } = req.review;
  const ai = req.review.ai ?? "";
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const c = keyChoice(e.key);
      if (c) {
        e.preventDefault();
        e.stopPropagation();
        onAnswer(c);
        return;
      }
      if (e.key === "Enter" && !(document.activeElement instanceof HTMLButtonElement)) e.preventDefault();
      if (e.key === "Tab") {
        const btns = Array.from(boxRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
        if (!btns.length) return;
        const first = btns[0];
        const last = btns[btns.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [onAnswer]);

  const what = countKinds(items)
    .map(([k, n]) => t(kindKey(k, n), { n }))
    .join(", ");

  return (
    <div className="unsaved-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onAnswer("cancel")}>
      <div
        ref={boxRef}
        className="unsaved-dialog repo-trust"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="repo-trust-title"
        aria-describedby="repo-trust-body"
      >
        <h3 id="repo-trust-title">
          <ShieldAlert size={18} aria-hidden="true" className="repo-trust-ico" />
          {unknown ? t("repoTrust.titleUnknown", { ai }) : t(req.atCreate ? "repoTrust.title" : "repoTrust.titleChanged")}
        </h3>
        <p id="repo-trust-body">{unknown ? t(items.length ? "repoTrust.bodyUnknown" : "repoTrust.bodyNothing", { ai, what }) : t("repoTrust.body", { what })}</p>
        <div className="repo-trust-path" title={req.review.workspace}>
          {req.review.workspace}
        </div>
        {items.length ? <button type="button" className="repo-trust-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {items.length === 1 ? t(open ? "repoTrust.hideOne" : "repoTrust.showOne") : t(open ? "repoTrust.hide" : "repoTrust.show", { n: items.length })}
        </button> : null}
        {open ? (
          <ul className="repo-trust-list">
            {items.map((i, n) => (
              <li key={n}>
                <span className="repo-trust-meta">
                  {i.kind === "file" ? i.file : `${t(rowKey(i.kind))} ${i.name} · ${i.file}`}
                </span>
                {i.detail ? <code title={i.detail}>{i.detail.length > MAX_DETAIL ? `${i.detail.slice(0, MAX_DETAIL)}…` : i.detail}</code> : null}
              </li>
            ))}
            {req.atCreate ? <li className="repo-trust-note">{t(req.review.cli === "agy" ? "repoTrust.ignoreNoteAgy" : "repoTrust.ignoreNote")}</li> : null}
          </ul>
        ) : null}
        <div className="unsaved-actions">
          <button type="button" className="btn-light" ref={cancelRef} onClick={() => onAnswer("cancel")}>
            {t("common.cancel")}
          </button>
          {req.atCreate ? (
            <button type="button" className="btn-light" onClick={() => onAnswer("ignore")}>
              {t("repoTrust.ignore")}
            </button>
          ) : null}
          <button type="button" className="btn-solid" onClick={() => onAnswer("approve")}>
            {t("repoTrust.allow")}
          </button>
        </div>
        <div className="repo-trust-foot">{t(unknown ? "repoTrust.footUnknown" : "repoTrust.foot", { ai })}</div>
      </div>
    </div>
  );
}

/** Listens for main's requests (one card at a time, in order) and sends each answer back. */
export function RepoTrustHost() {
  const t = useT();
  const [queue, setQueue] = useState<RepoReviewRequest[]>([]);
  useEffect(() => {
    const api = window.silence.repoReview;
    if (!api) return;
    return api.onRequest((raw) => {
      const r = raw as RepoReviewRequest;
      if (r && typeof r.id === "string" && r.review && Array.isArray(r.review.items)) setQueue((q) => [...q, r]);
    });
  }, []);
  const head = queue[0];
  const answer = useCallback(
    (choice: RepoChoice) => {
      if (!head) return;
      setQueue((q) => q.slice(1));
      void window.silence.repoReview?.answer(head.id, choice === "cancel" ? { choice, cancelText: t("repoTrust.cancelled") } : { choice });
    },
    [head, t],
  );
  return head ? <RepoTrustCard key={head.id} req={head} onAnswer={answer} /> : null;
}
