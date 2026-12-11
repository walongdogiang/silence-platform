import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Question } from "../renderer/types";
import { questionAnswers } from "../renderer/components/QuestionCard";
import { applyEvent, EMPTY_VIEW, fromHistory, type ChatView, type History, type QuestionReq } from "./chatState";
import { RemoteClient, RpcError, type ConnState } from "./client";
import { forgetToken, loadToken, parseToken, rpcUrl, saveToken } from "./pairing";
import { Markdown } from "./Markdown";

type ChatItem = { session_id: string; title: string; workspace: string; live: boolean; archived: boolean; updated_at: string };

const store = window.localStorage;

/** Token from the pairing link's fragment, saved and wiped from the address bar at once. */
function tokenFromLocation(): string | null {
  const t = location.hash ? parseToken(location.hash) : null;
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  if (t) saveToken(store, t);
  return t ?? loadToken(store);
}

const serverUp = () => fetch("manifest.webmanifest", { cache: "no-store" }).then((r) => r.ok);

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

export function App() {
  const [token, setToken] = useState<string | null>(() => tokenFromLocation());
  // A pairing link opened in a tab that already shows the app changes only the fragment: no reload.
  useEffect(() => {
    const onHash = () => {
      const t = parseToken(location.hash);
      history.replaceState(null, "", location.pathname + location.search);
      if (t) {
        saveToken(store, t);
        setToken(t);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  if (!token) return <Pairing onToken={(t) => (saveToken(store, t), setToken(t))} />;
  return (
    <Connected
      key={token}
      token={token}
      onUnpair={(bad) => {
        forgetToken(store);
        setToken(null);
        if (bad) sessionStorage.setItem("silence.remote.refused", "1");
      }}
    />
  );
}

function Pairing({ onToken }: { onToken: (t: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState(() => (sessionStorage.getItem("silence.remote.refused") ? "The computer refused the last code. Make a new one in Studio → Settings → Phone." : ""));
  return (
    <main className="pair">
      <img src="icon-192.png" alt="" width={72} height={72} />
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

function Connected({ token, onUnpair }: { token: string; onUnpair: (refused: boolean) => void }) {
  const client = useMemo(() => new RemoteClient({ url: rpcUrl(location), token, serverUp }), [token]);
  const [conn, setConn] = useState<ConnState>(client.state);
  const [chats, setChats] = useState<ChatItem[] | null>(null);
  const [open, setOpen] = useState<ChatItem | null>(null);
  const [listError, setListError] = useState("");

  useEffect(() => {
    const off = client.onState(setConn);
    client.connect();
    const wake = () => document.visibilityState === "visible" && client.connect();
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
    if (conn === "unauthorized") onUnpair(true);
  }, [conn, onUnpair]);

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
    if (conn === "open" && !open) void loadList();
  }, [conn, open, loadList]);

  return (
    <div className="app">
      <header>
        {open ? (
          <button className="back" onClick={() => setOpen(null)} aria-label="Back to chats">
            ‹
          </button>
        ) : (
          <img src="icon-192.png" alt="" width={24} height={24} />
        )}
        <h1>{open ? open.title || "Untitled chat" : "5ilence"}</h1>
        <span className={`dot ${conn}`} title={conn} aria-label={`Connection: ${conn}`} />
      </header>
      {conn !== "open" && <div className="banner">{conn === "connecting" ? "Connecting to your computer…" : "Not connected. Retrying… (is 5ilence running, with Phone access on?)"}</div>}
      {open ? (
        <Chat client={client} conn={conn} chat={open} />
      ) : (
        <ChatList chats={chats} error={listError} onOpen={setOpen} onRefresh={loadList} onUnpair={() => onUnpair(false)} />
      )}
    </div>
  );
}

function ChatList(props: { chats: ChatItem[] | null; error: string; onOpen: (c: ChatItem) => void; onRefresh: () => void; onUnpair: () => void }) {
  const { chats } = props;
  const live = chats?.filter((c) => c.live) ?? [];
  const other = chats?.filter((c) => !c.live) ?? [];
  return (
    <main className="list">
      {props.error && <p className="err">{props.error}</p>}
      {!chats ? (
        <p className="muted">Loading chats…</p>
      ) : (
        <>
          <h2>Open in Studio</h2>
          {live.length === 0 && <p className="muted">No chat is open in Studio. Open one on the computer first.</p>}
          {live.map((c) => (
            <button key={c.session_id} className="chat-row" onClick={() => props.onOpen(c)}>
              <span className="title">{c.title || "Untitled chat"}</span>
              <span className="sub">{baseName(c.workspace)}</span>
            </button>
          ))}
          {other.length > 0 && <h2>Not open in Studio</h2>}
          {other.slice(0, 20).map((c) => (
            <div key={c.session_id} className="chat-row off" title="Open this chat in Studio first">
              <span className="title">{c.title || "Untitled chat"}</span>
              <span className="sub">{baseName(c.workspace)} · open it in Studio first</span>
            </div>
          ))}
        </>
      )}
      <div className="list-actions">
        <button onClick={props.onRefresh}>Refresh</button>
        <button onClick={props.onUnpair}>Unpair this phone</button>
      </div>
    </main>
  );
}

function Chat({ client, conn, chat }: { client: RemoteClient; conn: ConnState; chat: ChatItem }) {
  const [view, setView] = useState<ChatView>(EMPTY_VIEW);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const id = chat.session_id;

  const refresh = useCallback(async () => {
    try {
      const h = await client.call<History>("session.history", { session_id: id });
      setView((v) => fromHistory(h, v));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
    if (!msg || sending) return;
    setSending(true);
    setError("");
    try {
      // The bubble comes from the core's `user_prompt` event, so it never shows twice.
      await client.call("session.prompt", { session_id: id, text: msg });
      setText("");
    } catch (e) {
      setError(e instanceof RpcError && /already running/i.test(e.message) ? "A turn is already running in this chat. Wait for it or press Stop." : e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  const stop = () => void client.call("session.abort", { session_id: id }).catch((e: Error) => setError(e.message));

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
              <span className="tool-name">{l.name}</span> {l.summary !== l.name ? l.summary : ""}
            </div>
          ) : (
            <div key={i} className="err">
              {l.text}
            </div>
          ),
        )}
        {view.running && <div className="muted running">{view.queued ? "Waiting for a free slot…" : "Working…"}</div>}
        {view.permission && <div className="banner warn">Waiting for your approval on the computer ({view.permission}).</div>}
        {view.questions.map((q) => (
          <QuestionForm key={q.request_id} req={q} onAnswer={(answers) => client.call("session.answer", { session_id: id, request_id: q.request_id, ...(answers ? { answers } : { cancel: true }) })} />
        ))}
        <div ref={endRef} />
      </main>
      <footer>
        {error && <p className="err">{error}</p>}
        <div className="composer">
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={view.running ? "A turn is running…" : "Message"} rows={2} disabled={conn !== "open"} />
          {view.running ? (
            <button className="stop" onClick={stop} disabled={conn !== "open"}>
              Stop
            </button>
          ) : (
            <button className="primary" onClick={() => void send()} disabled={conn !== "open" || sending || !text.trim()}>
              Send
            </button>
          )}
        </div>
      </footer>
    </>
  );
}

function QuestionForm({ req, onAnswer }: { req: QuestionReq; onAnswer: (answers: Record<string, string> | null) => Promise<unknown> }) {
  const [picks, setPicks] = useState(() => req.questions.map(() => ({ labels: [] as string[], other: "" })));
  const [busy, setBusy] = useState(false);
  const toggle = (qi: number, q: Question, label: string) =>
    setPicks((ps) =>
      ps.map((p, i) => (i !== qi ? p : { ...p, labels: q.multiSelect ? (p.labels.includes(label) ? p.labels.filter((x) => x !== label) : [...p.labels, label]) : [label] })),
    );
  const submit = async (answers: Record<string, string> | null) => {
    setBusy(true);
    await onAnswer(answers).catch(() => undefined);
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
              <button key={o.label} className={picks[qi]!.labels.includes(o.label) ? "on" : ""} onClick={() => toggle(qi, q, o.label)} title={o.description}>
                {o.label}
                {o.recommended ? " ★" : ""}
              </button>
            ))}
          </div>
          <input value={picks[qi]!.other} onChange={(e) => setPicks((ps) => ps.map((p, i) => (i === qi ? { ...p, other: e.target.value } : p)))} placeholder="Other" />
        </div>
      ))}
      <div className="q-actions">
        <button className="primary" disabled={busy || !answers} onClick={() => void submit(answers)}>
          Send answer
        </button>
        <button disabled={busy} onClick={() => void submit(null)}>
          Skip
        </button>
      </div>
    </section>
  );
}
