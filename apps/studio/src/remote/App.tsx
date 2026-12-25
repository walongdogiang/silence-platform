import { ChevronRight, RotateCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Question } from "../renderer/types";
import { questionAnswers } from "../renderer/components/QuestionCard";
import { applyEvent, chatName, EMPTY_VIEW, fromHistory, nextLabel, runLine, sameMessage, updatedAgo, type ChatItem, type ChatView, type History, type QuestionReq } from "./chatState";
import { RemoteClient, RpcError, type ConnState } from "./client";
import { clearDrafts } from "./drafts";
import { JobForm } from "./JobForm";
import { errorText, isLost } from "./jobErrors";
import { forgetToken, loadToken, parseToken, rpcUrl, saveToken } from "./pairing";
import { JobList, JobScreen, lastEnded, listJobs } from "./Jobs";
import { Markdown } from "./Markdown";
import { NoticesCard, type NoticesState, useNotices } from "./NoticesCard";
import { turnOff } from "./notices";

const store = window.localStorage;

/** Token from the pairing link's fragment, saved and wiped from the address bar at once. */
function tokenFromLocation(): string | null {
  const t = location.hash ? parseToken(location.hash) : null;
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  if (t) saveToken(store, t);
  return t ?? loadToken(store);
}

const serverUp = () => fetch("manifest.webmanifest", { cache: "no-store" }).then((r) => r.ok);

/** A notice opens the app here (`public/sw.js`). */
const JOBS_HASH = "#jobs";

const UNTITLED = "Untitled chat";

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

export function App() {
  /** Grows with every tap on a notice: open the job it was about. */
  const [jump, setJump] = useState(() => (location.hash === JOBS_HASH ? 1 : 0)); // before the line below wipes the hash
  const [token, setToken] = useState<string | null>(() => tokenFromLocation());
  // A pairing link opened in a tab that already shows the app changes only the fragment: no reload.
  useEffect(() => {
    const onHash = () => {
      if (location.hash === JOBS_HASH) setJump((n) => n + 1);
      const t = parseToken(location.hash);
      history.replaceState(null, "", location.pathname + location.search);
      if (t) {
        saveToken(store, t);
        setToken(t);
      }
    };
    // The app was open already when the notice was tapped.
    const onNotice = (e: MessageEvent) => {
      if ((e.data as { open?: unknown } | null)?.open === "jobs") setJump((n) => n + 1);
    };
    window.addEventListener("hashchange", onHash);
    navigator.serviceWorker?.addEventListener("message", onNotice);
    return () => {
      window.removeEventListener("hashchange", onHash);
      navigator.serviceWorker?.removeEventListener("message", onNotice);
    };
  }, []);
  if (!token) return <Pairing onToken={(t) => (saveToken(store, t), setToken(t))} />;
  return (
    <Connected
      key={token}
      token={token}
      jump={jump}
      onUnpair={(bad) => {
        forgetToken(store);
        // Refused (a new code was made): what the user typed stays for the next pairing.
        if (!bad) clearDrafts(store);
        setToken(null);
        if (bad) sessionStorage.setItem("silence.remote.refused", "1");
      }}
    />
  );
}

/** Comes from the computer, which may be out of reach (T-309): then its place stays empty, not a broken picture. */
const Logo = ({ size }: { size: number }) => <img src="icon-192.png" alt="" width={size} height={size} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />;

function Pairing({ onToken }: { onToken: (t: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState(() => (sessionStorage.getItem("silence.remote.refused") ? "The computer refused the last code. Make a new one in Studio → Settings → Phone." : ""));
  return (
    <main className="pair">
      <Logo size={72} />
      <h1>Pair with 5ilence</h1>
      <p>In Studio on your computer, open Settings → Phone, then scan the QR code, or paste the pairing link or code here.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Pairing link or code" rows={3} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      {error && <p className="err">{error}</p>}
      <button
        className="primary"
        onClick={() => {
          const t = parseToken(text);
          if (!t) return setError("That is not a pairing link or code.");
          sessionStorage.removeItem("silence.remote.refused");
          onToken(t);
        }}
      >
        Pair
      </button>
    </main>
  );
}

type Open = { kind: "chat"; chat: ChatItem } | { kind: "job"; id: string } | { kind: "new" };

function Connected({ token, jump, onUnpair }: { token: string; jump: number; onUnpair: (refused: boolean) => void }) {
  const client = useMemo(() => new RemoteClient({ url: rpcUrl(location), token, serverUp }), [token]);
  const [conn, setConn] = useState<ConnState>(client.state);
  const [chats, setChats] = useState<ChatItem[] | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [listError, setListError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  /** May this phone write in chats (Studio → Settings → Phone). */
  const [mayWrite, setMayWrite] = useState(true);
  const notices = useNotices(client, conn);
  const jumped = useRef(0);

  useEffect(() => {
    const off = client.onState(setConn);
    client.connect();
    const wake = () => document.visibilityState === "visible" && client.wake();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      off();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      client.close();
    };
  }, [client]);

  useEffect(() => {
    if (conn !== "unauthorized") return;
    // The core let go of this phone with the old code; the browser's side ends here.
    void turnOff(() => Promise.resolve() as Promise<never>).catch(() => undefined);
    onUnpair(true);
  }, [conn, onUnpair]);

  // Changed in Studio at any time: asked with every connection, and when the page is looked at again.
  useEffect(() => {
    if (conn !== "open") return;
    const look = () => {
      if (document.visibilityState === "visible") client.call<{ chats?: boolean }>("core.info").then((i) => setMayWrite(i.chats !== false), () => undefined);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [client, conn, open]);

  const openJob = useCallback((id: string) => setOpen({ kind: "job", id }), []);
  useEffect(() => {
    if (conn !== "open" || jumped.current === jump) return;
    listJobs(client).then(
      (jobs) => {
        jumped.current = jump;
        const last = lastEnded(jobs);
        if (last) openJob(last.id);
        else setOpen(null);
      },
      () => undefined, // tried again with the next connection
    );
  }, [client, conn, jump, openJob]);

  const unpair = () => {
    const wait = new Promise((r) => setTimeout(r, 3000)); // the phone may be offline
    void Promise.race([turnOff((m, p) => client.call(m, p)).catch(() => undefined), wait]).then(() => onUnpair(false));
  };

  const loadList = useCallback(async () => {
    try {
      const r = await client.call<{ sessions: ChatItem[] }>("session.list", { external: false });
      setChats(r.sessions.filter((c) => !c.archived));
      setListError("");
    } catch (e) {
      setListError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);

  useEffect(() => {
    if (conn !== "open" || open) return;
    const look = () => document.visibilityState === "visible" && void loadList();
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [conn, open, loadList]);

  const refresh = () => {
    setRefreshing(true);
    void loadList().finally(() => setRefreshing(false));
  };

  return (
    <div className="app">
      <header>
        {open ? (
          <button className="back" onClick={() => setOpen(null)} aria-label="Back">
            ‹
          </button>
        ) : (
          <Logo size={24} />
        )}
        <h1>{!open ? "5ilence" : open.kind === "new" ? "New away job" : open.kind === "job" ? "Away job" : (chatName(open.chat) ?? UNTITLED)}</h1>
        {!open && (
          <button className="icon" onClick={refresh} disabled={refreshing || conn !== "open"} aria-label="Refresh">
            <RotateCw size={18} aria-hidden />
          </button>
        )}
        <span className={`dot ${conn}`} title={conn} aria-label={`Connection: ${conn}`} />
      </header>
      {conn !== "open" && <div className="banner">{conn === "connecting" ? "Connecting to your computer…" : "Not connected. Retrying… (is 5ilence running, with Phone access on?)"}</div>}
      {open?.kind === "chat" ? (
        <Chat client={client} conn={conn} chat={open.chat} mayWrite={mayWrite} />
      ) : open?.kind === "new" ? (
        <JobForm client={client} conn={conn} onJob={openJob} />
      ) : open ? (
        <JobScreen key={open.id} client={client} conn={conn} id={open.id} />
      ) : (
        <Home client={client} conn={conn} token={token} notices={notices} chats={chats} error={listError} onJob={openJob} onNew={() => setOpen({ kind: "new" })} onChat={(chat) => setOpen({ kind: "chat", chat })} onUnpair={unpair} />
      )}
    </div>
  );
}

interface HomeProps {
  client: RemoteClient;
  conn: ConnState;
  token: string;
  notices: NoticesState;
  chats: ChatItem[] | null;
  error: string;
  onJob: (id: string) => void;
  onNew: () => void;
  onChat: (c: ChatItem) => void;
  onUnpair: () => void;
}

/** Mounted for each visit to the home screen. */
function Home({ client, conn, token, notices, chats, error, onJob, onNew, onChat, onUnpair }: HomeProps) {
  // Notices that work take one line below the chats. Decided once per visit, so that nothing moves away under the finger.
  const folded = useRef<boolean | null>(null);
  if (folded.current === null && notices.state) folded.current = notices.state === "on" && !notices.error;
  const card = folded.current === null ? null : <NoticesCard client={client} token={token} notices={notices} folded={folded.current} />;
  return (
    <main className="list">
      <JobList client={client} conn={conn} onOpen={onJob} onNew={onNew} />
      {folded.current === false && card}
      <ChatList chats={chats} error={error} onOpen={onChat} />
      {folded.current && card}
      <Unpair onUnpair={onUnpair} />
    </main>
  );
}

const CLOSED_SHOWN = 20;

function ChatList(props: { chats: ChatItem[] | null; error: string; onOpen: (c: ChatItem) => void }) {
  const { chats } = props;
  const now = Date.now();
  const live = chats?.filter((c) => c.live) ?? [];
  const other = chats?.filter((c) => !c.live) ?? [];
  // A chat without a name or a message says nothing here: only counted.
  const closed = other.filter(chatName).slice(0, CLOSED_SHOWN);
  const rest = other.length - closed.length;
  const row = (c: ChatItem) => (
    <>
      <span className="title">{chatName(c) ?? UNTITLED}</span>
      <span className="sub">
        {baseName(c.workspace)} · {updatedAgo(c, now)}
      </span>
    </>
  );
  return (
    <>
      <h2>Chats</h2>
      {props.error && <p className="err">{props.error}</p>}
      {!chats ? (
        props.error ? null : <p className="muted">Loading chats…</p>
      ) : (
        <>
          {live.length === 0 && <p className="muted">No chat is ready to use here. Send a message in one in Studio first.</p>}
          {live.map((c) => (
            <button key={c.session_id} className="chat-row" onClick={() => props.onOpen(c)}>
              {row(c)}
            </button>
          ))}
          {other.length > 0 && (
            <details className="more">
              <summary>
                <ChevronRight size={18} aria-hidden />
                <span>Not started in Studio</span>
                <span className="muted">{other.length}</span>
              </summary>
              <p className="muted">To use one here, send a message in it in Studio first.</p>
              {closed.map((c) => (
                <div key={c.session_id} className="closed-row">
                  {row(c)}
                </div>
              ))}
              {rest > 0 && (
                <p className="muted">
                  {rest} {closed.length ? "more " : ""}
                  {rest === 1 ? "is" : "are"} not shown. See {rest === 1 ? "it" : "them"} in Studio.
                </p>
              )}
            </details>
          )}
        </>
      )}
    </>
  );
}

function Unpair({ onUnpair }: { onUnpair: () => void }) {
  const [step, setStep] = useState<"" | "sure" | "leaving">("");
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (step === "sure") card.current?.scrollIntoView({ block: "nearest" });
  }, [step]);
  if (!step)
    return (
      <div className="unpair">
        <button onClick={() => setStep("sure")}>Unpair this phone…</button>
      </div>
    );
  return (
    <section ref={card} className="card unpair-card" role="alertdialog" aria-label="Unpair this phone?">
      <h3>Unpair this phone?</h3>
      <p>This removes the code from this phone. The code keeps working until you make a new one in Studio. Notices on this phone end too.</p>
      <div className="actions">
        <button disabled={step === "leaving"} onClick={() => setStep("")}>
          Cancel
        </button>
        <button
          className="stop"
          disabled={step === "leaving"}
          onClick={() => {
            setStep("leaving");
            onUnpair();
          }}
        >
          {step === "leaving" ? "Unpairing…" : "Unpair"}
        </button>
      </div>
    </section>
  );
}

function Chat({ client, conn, chat, mayWrite }: { client: RemoteClient; conn: ConnState; chat: ChatItem; mayWrite: boolean }) {
  const [view, setView] = useState<ChatView>(EMPTY_VIEW);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  /** Sent when the connection was lost: the history says whether it arrived. Until then it cannot be sent again. */
  const unsure = useRef("");
  const [waiting, setWaiting] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const id = chat.session_id;

  const refresh = useCallback(async () => {
    try {
      const h = await client.call<History>("session.history", { session_id: id });
      setView((v) => fromHistory(h, v));
      if (!unsure.current) return;
      const arrived = sameMessage(unsure.current, fromHistory(h, EMPTY_VIEW).lines.flatMap((l) => (l.kind === "user" ? [l.text] : [])).at(-1));
      unsure.current = "";
      setWaiting(false);
      if (arrived) setText("");
      setError(arrived ? "" : "The connection was lost and your message did not arrive. Send it again.");
    } catch (e) {
      setError(errorText(e));
    }
  }, [client, id]);

  // Attach (and attach again after a reconnect), then draw from the history.
  useEffect(() => {
    if (conn !== "open") return;
    let gone = false;
    void (async () => {
      try {
        await client.call("session.create", { reopen_session_id: id });
        if (!gone) await refresh();
      } catch (e) {
        if (!gone) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    const wake = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [client, conn, id, refresh]);

  useEffect(
    () =>
      client.onNotification((method, params) => {
        const p = params as { session_id?: string; event?: { type: string } };
        if (method !== "session.event" || p.session_id !== id || !p.event) return;
        const ev = p.event;
        setView((v) => applyEvent(v, ev));
        if (ev.type === "done") void refresh();
      }),
    [client, id, refresh],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [view.lines.length, view.lines[view.lines.length - 1]]);

  async function send() {
    const msg = text.trim();
    if (!msg || sending || waiting) return;
    setSending(true);
    setError("");
    try {
      // The bubble comes from the core's `user_prompt` event, so it never shows twice.
      await client.call("session.prompt", { session_id: id, text: msg });
      setText("");
    } catch (e) {
      if (isLost(e)) {
        unsure.current = msg;
        setWaiting(true);
      }
      setError(e instanceof RpcError && /already running/i.test(e.message) ? "A turn is already running in this chat. Wait for it or press Stop." : errorText(e));
    } finally {
      setSending(false);
    }
  }

  const stop = async () => {
    setView((v) => ({ ...v, retry: undefined }));
    try {
      await client.call("session.abort", { session_id: id });
      // Not every end comes with a `done` (a summary has none): do not stay on "Working…".
      const h = await client.call<History>("session.history", { session_id: id });
      if (!h.running) setView((v) => fromHistory(h, v));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <main className="chat">
        {view.lines.map((l, i) =>
          l.kind === "user" ? (
            <div key={i} className="bubble user">
              {l.text}
            </div>
          ) : l.kind === "assistant" ? (
            <div key={i} className="bubble ai">
              <Markdown text={l.text} />
            </div>
          ) : l.kind === "tool" ? (
            <div key={i} className={`tool ${l.ok === false ? "bad" : ""}`}>
              <span className="tool-name">{l.name}</span> {l.summary}
            </div>
          ) : (
            <div key={i} className="err">
              {l.text}
            </div>
          ),
        )}
        {view.running && <div className="muted running">{runLine(view)}</div>}
        {view.permissions[0] && <div className="banner warn">Waiting for your approval on the computer ({view.permissions[0].name}).</div>}
        {view.questions.map((q) => (
          <QuestionForm key={q.request_id} req={q} off={!mayWrite || !!q.locked} onAnswer={(answers) => client.call("session.answer", { session_id: id, request_id: q.request_id, ...(answers ? { answers } : { cancel: true }) })} />
        ))}
        <div ref={endRef} />
      </main>
      <footer>
        {error && <p className="err">{error}</p>}
        {!mayWrite && <p className="next-turn">Messages from the phone to chats are off. Turn them on in Studio: Settings, Phone.</p>}
        {view.next && !view.running && mayWrite && <p className="next-turn">Next turn: {nextLabel(view.next)}</p>}
        <div className="composer">
          {mayWrite && <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={view.running ? "A turn is running…" : "Message"} rows={2} disabled={conn !== "open"} />}
          {view.running ? (
            <button className="stop" onClick={() => void stop()} disabled={conn !== "open"}>
              Stop
            </button>
          ) : mayWrite ? (
            <button className="primary" onClick={() => void send()} disabled={conn !== "open" || sending || waiting || !text.trim()}>
              Send
            </button>
          ) : null}
        </div>
      </footer>
    </>
  );
}

function QuestionForm({ req, off, onAnswer }: { req: QuestionReq; /** Only to read: messages from the phone are off. */ off: boolean; onAnswer: (answers: Record<string, string> | null) => Promise<unknown> }) {
  const [picks, setPicks] = useState(() => req.questions.map(() => ({ labels: [] as string[], other: "" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (qi: number, q: Question, label: string) =>
    setPicks((ps) =>
      ps.map((p, i) => (i !== qi ? p : { ...p, labels: q.multiSelect ? (p.labels.includes(label) ? p.labels.filter((x) => x !== label) : [...p.labels, label]) : [label] })),
    );
  const submit = async (answers: Record<string, string> | null) => {
    setBusy(true);
    setError("");
    await onAnswer(answers).catch((e: unknown) => setError(errorText(e)));
    setBusy(false);
  };
  const answers = questionAnswers(req.questions, picks);
  return (
    <section className="question">
      {req.questions.map((q, qi) => (
        <div key={qi}>
          <p className="q">{q.question}</p>
          <div className="options">
            {q.options.map((o) => (
              <button key={o.label} disabled={off} className={picks[qi]!.labels.includes(o.label) ? "on" : ""} onClick={() => toggle(qi, q, o.label)} title={o.description}>
                {o.label}
                {o.recommended ? " ★" : ""}
              </button>
            ))}
          </div>
          <input disabled={off} value={picks[qi]!.other} onChange={(e) => setPicks((ps) => ps.map((p, i) => (i === qi ? { ...p, other: e.target.value } : p)))} placeholder="Other" />
        </div>
      ))}
      {req.locked && <p className="muted">Something that looks like a secret is hidden here. Answer this one on the computer.</p>}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="q-actions">
        <button className="primary" disabled={off || busy || !answers} onClick={() => void submit(answers)}>
          Send answer
        </button>
        <button disabled={off || busy} onClick={() => void submit(null)}>
          Skip
        </button>
      </div>
    </section>
  );
}
