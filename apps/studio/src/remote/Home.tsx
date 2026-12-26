// The home screen (T-327.2): one thing that waits for the user at a time, then one list of chats and background jobs, and a box
// to give the computer something to do. What it shows is worked out in `homeState.ts`.
import { ChevronRight, Search, Settings as Gear, Square, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shownOptions } from "../renderer/components/QuestionCard";
import { Said } from "../renderer/components/jobs/parts";
import { type ChatItem, chatName, updatedAgo } from "./chatState";
import type { ConnState, RemoteClient } from "./client";
import { Computer } from "./Computer";
import { t } from "./i18n";
import { homeNeeds, homeRows, listed, type Need, type Row, type Seen, type States, statesMark } from "./homeState";
import { errorText } from "./jobErrors";
import { listJobs, usePoll } from "./Jobs";
import type { PhoneJobSummary } from "./jobTypes";
import { AskIcon, Dot, NeedIcon, PrMark } from "./marks";
import { NewChat, type Unsent } from "./NewChat";
import { PermissionCard } from "./Permission";
import { quick } from "./Question";

const CLOSED_SHOWN = 20;
const JOBS_SHOWN = 20;

/** What the home screen last showed, so that coming back to it does not begin with an empty page. */
export type HomeKept = { chats?: ChatItem[]; jobs?: PhoneJobSummary[]; states?: States };

export interface HomeProps {
  kept: HomeKept;
  client: RemoteClient;
  conn: ConnState;
  mayWrite: boolean;
  mayApprove: boolean;
  seen: Seen;
  /** Notices do not reach this phone. */
  silent: boolean;
  onJob: (id: string) => void;
  /** Give a background job; `goal`: what was typed here. */
  onNew: (goal: string) => void;
  /** `unsent`: a chat made here whose first message did not go out. */
  onChat: (c: ChatItem, unsent?: Unsent) => void;
  onSettings: () => void;
}

const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function Home({ kept, client, conn, mayWrite, mayApprove, seen, silent, onJob, onNew, onChat, onSettings }: HomeProps) {
  const on = conn === "open";
  const [chats, setChats] = useState<ChatItem[] | null>(kept.chats ?? null);
  const [listError, setListError] = useState("");
  const [find, setFind] = useState<string | null>(null);
  /** Answered here a moment ago. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [lastSeen, setLastSeen] = useState(0);
  const [note, setNote] = useState("");

  const { data: newStates, reload: askStates } = usePoll(useCallback(() => client.call<States>("session.states"), [client]), on, () => true);
  const { data: newJobs, error: jobsError } = usePoll(useCallback(() => listJobs(client), [client]), on, () => true);

  const answered = (key: string) => {
    setGone((g) => new Set(g).add(key));
    askStates();
  };
  const states = newStates ?? kept.states ?? null;
  const jobs = newJobs ?? kept.jobs;
  useEffect(() => void Object.assign(kept, { ...(states ? { states } : {}), ...(jobs ? { jobs } : {}), ...(chats ? { chats } : {}) }), [kept, states, jobs, chats]);

  // Names, pull requests and closed chats: reads every chat on the computer, so only when something changed.
  const mark = states ? statesMark(states) : "";
  useEffect(() => {
    if (!on) return;
    let left = false;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await client.call<{ sessions: ChatItem[] }>("session.list", { external: false });
        if (left) return;
        setChats(r.sessions.filter((c) => !c.archived));
        setListError("");
      } catch (e) {
        if (!left) setListError(errorText(e));
      }
    };
    void look();
    const wake = () => void look();
    document.addEventListener("visibilitychange", wake);
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [client, on, mark]);
  useEffect(() => {
    if (on) return () => setLastSeen(Date.now());
  }, [on]);

  const now = Date.now();
  const rows = useMemo(() => homeRows(chats ?? [], (jobs ?? []).slice(0, JOBS_SHOWN), states, seen, now), [chats, jobs, states, seen]);
  const needs = homeNeeds(rows, states, gone);
  const closed = (chats ?? []).filter((c) => !listed(c));
  const said = (s: string) => s.toLowerCase().includes((find ?? "").trim().toLowerCase());
  const shown = find ? rows.filter((r) => said(r.title)) : rows;
  const open = (r: Row) => (r.kind === "job" ? onJob(r.id) : onChat(r.chat!));
  const loading = !chats && !listError;

  return (
    <>
      <header>
        <button className="icon" onClick={onSettings} aria-label={t("home.settings")}>
          <Gear size={22} aria-hidden />
        </button>
        <span className="grow" />
        <Computer client={client} conn={conn} wait={needs.length} run={rows.filter((r) => r.dot === "run").length} name={(id) => rows.find((r) => r.kind === "chat" && r.id === id)?.title ?? t("untitled")} onStopped={askStates} />
      </header>
      <main className="page home">
        {conn !== "open" && (
          <div className="unreached">
            <p className="muted" role="status">
              {conn === "connecting" && !lastSeen ? t("conn.trying") : lastSeen ? t("conn.noneSince", { time: clock(lastSeen) }) : t("conn.noneHome")}
            </p>
            <ConnectNow client={client} conn={conn} />
          </div>
        )}
        {needs.length > 0 ? (
          <Needs needs={needs} on={on} mayWrite={mayWrite} mayApprove={mayApprove} open={open} decide={async (n, decision, shown) => {
            const { ok } = await client.call<{ ok: boolean }>("session.permission", { session_id: n.row.id, request_id: n.key, decision, ...(shown ? { shown } : {}) });
            setNote(ok ? "" : t("step.over"));
            answered(n.key);
          }} answer={async (n, label) => {
            await client.call("session.answer", { session_id: n.row.id, request_id: n.key, answers: { [quick(n.req)!.question]: label } });
            answered(n.key);
          }} />
        ) : (
          states && on && <h1>{t("home.calm")}</h1>
        )}
        {note && (
          <p className="muted" role="status">
            {note}
          </p>
        )}
        {find === null ? (
          <h2>{t("home.list")}</h2>
        ) : (
          <div className="find">
            <input type="search" autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("home.find")} aria-label={t("home.find")} />
            <button className="icon" onClick={() => setFind(null)} aria-label={t("home.searchClose")}>
              <X size={20} aria-hidden />
            </button>
          </div>
        )}
        {listError && on && <p className="err">{listError}</p>}
        {jobsError && on && <p className="err">{t("home.jobsError", { error: jobsError })}</p>}
        {loading && on && <p className="muted">{t("loading")}</p>}
        {!loading && shown.length === 0 && <p className="muted">{t(find ? "home.found0" : "home.empty")}</p>}
        {shown.map((r) => (
          <RowLine key={r.key} row={r} client={client} on={on} open={() => open(r)} stopped={askStates} />
        ))}
        {closed.length > 0 && <Closed chats={find ? closed.filter((c) => said(chatName(c) ?? "")) : closed} all={find !== null && find.trim() !== ""} now={now} onChat={onChat} />}
        {silent && (
          <button className="link" onClick={onSettings}>
            {t("home.notices")} <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </main>
      <NewChat client={client} conn={conn} mayWrite={mayWrite} onChat={onChat} onJob={onNew}>
        <button className="icon" onClick={() => setFind(find === null ? "" : null)} aria-label={t("home.search")}>
          <Search size={22} aria-hidden />
        </button>
      </NewChat>
    </>
  );
}

/** Do not wait for the next try (T-349). There once a try has failed, and until one works, so that it does not come and go. */
export function ConnectNow({ client, conn }: { client: RemoteClient; conn: ConnState }) {
  const [failed, setFailed] = useState(false);
  const before = useRef(conn);
  useEffect(() => {
    if (before.current === "connecting" && conn === "closed") setFailed(true);
    before.current = conn;
  }, [conn]);
  if (!failed) return null;
  return (
    <button type="button" className="again" onClick={() => client.now()}>
      {t("conn.now")}
    </button>
  );
}

type Ask = Extract<Need, { kind: "question" }>;
type Step = Extract<Need, { kind: "permission" }>;
type CardProps = { on: boolean; mayWrite: boolean; mayApprove: boolean; answer: (n: Ask, label: string) => Promise<void>; decide: (n: Step, decision: "allow_once" | "deny", shown?: true) => Promise<void> };

/** One card at a time. It stays on the same one while others come and go. */
function Needs({ needs, open, ...rest }: CardProps & { needs: Need[]; open: (r: Row) => void }) {
  const [key, setKey] = useState("");
  const found = needs.findIndex((n) => n.key === key);
  const place = found < 0 ? 0 : found;
  const n = needs[place]!;
  return (
    <section aria-label={t("home.needs")}>
      <div className="title">
        <h1>{t("home.needs")}</h1>
        {needs.length > 1 && (
          <button className="link" onClick={() => setKey(needs[(place + 1) % needs.length]!.key)} aria-label={t("home.next", { i: place + 1, n: needs.length })}>
            {place + 1}/{needs.length} <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
      <Card key={n.key} n={n} open={() => open(n.row)} {...rest} />
    </section>
  );
}

function Card({ n, on, mayWrite, mayApprove, open, answer, decide }: CardProps & { n: Need; open: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const card = (icon: ReactNode, title: ReactNode, sub: ReactNode, actions: ReactNode) => (
    <div className="card ask">
      {icon}
      <div>
        <h3>{title}</h3>
        {sub}
        <div className="actions">{actions}</div>
        {error && <p className="err" role="alert">{error}</p>}
      </div>
    </div>
  );
  const from = <p className="muted small">{n.row.title}</p>;
  if (n.kind === "permission")
    return (
      <PermissionCard req={n.req} from={n.row.title} on={on} mayApprove={mayApprove} onAnswer={(d, shown) => decide(n, d, shown)}>
        <button onClick={open}>{t("openChat")}</button>
      </PermissionCard>
    );
  if (n.kind === "plan") return card(<NeedIcon />, t("home.plan"), <>{from}<p className="muted small">{t("home.planHow")}</p></>, <button onClick={open}>{t("openChat")}</button>);
  if (n.kind === "unsent") return card(<NeedIcon />, n.row.line, <>{from}<p className="muted small">{t("home.unsentHow")}</p></>, <button className="primary" onClick={open}>{t("openChat")}</button>);
  if (n.kind === "job") return card(n.row.asks ? <AskIcon /> : <NeedIcon />, t(n.row.asks ? "home.jobAsks" : "home.job"), from, <button className="primary" onClick={open}>{t("home.openJob")}</button>);
  const q = quick(n.req);
  const say = (label: string) => {
    setBusy(true);
    setError("");
    void answer(n, label).catch((e: unknown) => alive.current && (setError(errorText(e)), setBusy(false)));
  };
  return card(
    <AskIcon />,
    n.req.questions[0]?.question ?? t("home.asks"),
    from,
    q && mayWrite ? (
      <>
        {shownOptions(q.options).map((o, i) => (
          <button key={o.label} className={i === 0 && o.recommended ? "primary" : ""} disabled={!on || busy} title={o.description} onClick={() => say(o.label)}>
            {o.label}
          </button>
        ))}
        <button onClick={open}>{t("home.other")}</button>
      </>
    ) : (
      <button className="primary" onClick={open}>
        {t("openChat")}
      </button>
    ),
  );
}

function RowLine({ row, client, on, open, stopped }: { row: Row; client: RemoteClient; on: boolean; open: () => void; stopped: () => void }) {
  const [step, setStep] = useState<"" | "stopping">("");
  useEffect(() => setStep(""), [row.dot]);
  return (
    <div className="line">
      <button className="go" onClick={open}>
        <Dot kind={row.dot} />
        <span className="text">
          <span className="name">
            <Said text={row.title} />
          </span>
          <span className="muted small">{step ? t("stopping") : row.line}</span>
        </span>
        <PrMark prs={row.prs} />
      </button>
      {row.kind === "chat" && row.dot === "run" && (
        <button
          className="icon stop"
          disabled={!on || step !== ""}
          aria-label={t("home.stop", { name: row.title })}
          onClick={() => {
            setStep("stopping");
            client.call("session.abort", { session_id: row.id }).then(stopped, () => setStep(""));
          }}
        >
          <Square size={16} fill="currentColor" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Chats of an earlier run of Studio: a message in one opens it again (T-327.5). */
function Closed({ chats, all, now, onChat }: { chats: ChatItem[]; all: boolean; now: number; onChat: (c: ChatItem) => void }) {
  // One without a name or a message says nothing here: only counted.
  const named = chats.filter(chatName).slice(0, CLOSED_SHOWN);
  const rest = chats.length - named.length;
  if (all && !named.length) return null;
  return (
    <details className="more" open={all || undefined}>
      <summary>
        <ChevronRight size={18} aria-hidden />
        <span>{t("home.closed")}</span>
        <span className="muted">{chats.length}</span>
      </summary>
      {named.map((c) => (
        <button key={c.session_id} className="closed-row" onClick={() => onChat(c)}>
          <span className="name">{chatName(c)}</span>
          <span className="muted small">
            {c.workspace} · {updatedAgo(c, now)}
          </span>
        </button>
      ))}
      {rest > 0 && (
        <p className="muted small">{t(named.length ? (rest === 1 ? "home.restMore1" : "home.restMore") : rest === 1 ? "home.rest1" : "home.rest", { n: rest })}</p>
      )}
    </details>
  );
}
