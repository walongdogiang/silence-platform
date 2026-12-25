import { ChevronLeft } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chat } from "./Chat";
import { type ChatItem, chatName } from "./chatState";
import { type ConnState, RemoteClient } from "./client";
import { clearDrafts } from "./drafts";
import { Home, type HomeKept } from "./Home";
import { loadSeen, markSeen, type Seen, UNTITLED } from "./homeState";
import { JobForm } from "./JobForm";
import { JobScreen, lastEnded, listJobs } from "./Jobs";
import { useNotices } from "./NoticesCard";
import { turnOff } from "./notices";
import { forgetToken, loadToken, parseToken, rpcUrl, saveToken } from "./pairing";
import { Settings } from "./Settings";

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

type Open = { kind: "chat"; chat: ChatItem } | { kind: "job"; id: string } | { kind: "new"; goal: string } | { kind: "settings" };

function Connected({ token, jump, onUnpair }: { token: string; jump: number; onUnpair: (refused: boolean) => void }) {
  const client = useMemo(() => new RemoteClient({ url: rpcUrl(location), token, serverUp }), [token]);
  const [conn, setConn] = useState<ConnState>(client.state);
  const [open, setOpen] = useState<Open | null>(null);
  const [seen, setSeen] = useState<Seen>(() => loadSeen(store, Date.now()));
  /** May this phone write in chats (Studio → Settings → Phone). */
  const [mayWrite, setMayWrite] = useState(true);
  /** And allow the steps they wait for. */
  const [mayApprove, setMayApprove] = useState(false);
  const notices = useNotices(client, conn);
  const jumped = useRef(0);
  const kept = useRef<HomeKept>({});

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
      if (document.visibilityState === "visible") client.call<{ chats?: boolean; approve?: boolean }>("core.info").then((i) => (setMayWrite(i.chats !== false), setMayApprove(i.approve === true)), () => undefined);
    };
    look();
    document.addEventListener("visibilitychange", look);
    // A card tells the user to turn a switch on in Studio: its button is there soon after.
    const timer = setInterval(look, 5000);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [client, conn, open]);

  // A notice about a chat leads to the home screen, where the card is; opened from it, the app begins there.
  useEffect(() => {
    const onNotice = (e: MessageEvent) => {
      if ((e.data as { open?: unknown } | null)?.open === "home") setOpen(null);
    };
    navigator.serviceWorker?.addEventListener("message", onNotice);
    return () => navigator.serviceWorker?.removeEventListener("message", onNotice);
  }, []);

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

  // Looked at from when it was opened until it is left: what ended meanwhile is not new on the home screen.
  const key = open?.kind === "chat" ? `chat:${open.chat.session_id}` : open?.kind === "job" ? `job:${open.id}` : "";
  useEffect(() => {
    if (!key) return;
    const mark = () => setSeen((old) => markSeen(store, old, key, Date.now()));
    mark();
    return mark;
  }, [key]);

  if (!open)
    return (
      <div className="app">
        <Home
          kept={kept.current}
          client={client}
          conn={conn}
          mayWrite={mayWrite}
          mayApprove={mayApprove}
          seen={seen}
          silent={notices.state !== null && notices.state !== "on"}
          onJob={openJob}
          onNew={(goal) => setOpen({ kind: "new", goal })}
          onChat={(chat) => setOpen({ kind: "chat", chat })}
          onSettings={() => setOpen({ kind: "settings" })}
        />
      </div>
    );
  const [title, sub, page]: [string, string, ReactNode] =
    open.kind === "chat"
      ? [chatName(open.chat) ?? UNTITLED, open.chat.workspace, <Chat client={client} conn={conn} chat={open.chat} mayWrite={mayWrite} mayApprove={mayApprove} />]
      : open.kind === "new"
        ? ["New job", "", <JobForm client={client} conn={conn} goal={open.goal} onJob={openJob} />]
        : open.kind === "job"
          ? ["Background job", "", <JobScreen key={open.id} client={client} conn={conn} id={open.id} />]
          : ["Settings", "", <Settings client={client} token={token} notices={notices} mayWrite={mayWrite} mayApprove={mayApprove} onUnpair={unpair} />];
  return (
    <div className="app">
      <header>
        <button className="icon" onClick={() => setOpen(null)} aria-label="Back">
          <ChevronLeft size={24} aria-hidden />
        </button>
        <div className="heading">
          <h1>{title}</h1>
          {sub && <span className="muted">{sub}</span>}
        </div>
        <span className={`laptop ${conn}`}>
          <span className="led" role="img" aria-label={`Connection: ${conn}`} />
        </span>
      </header>
      {conn !== "open" && <div className="banner">{conn === "connecting" ? "Connecting to your computer…" : "Not connected. Retrying… (is 5ilence running, with Phone access on?)"}</div>}
      {page}
    </div>
  );
}
