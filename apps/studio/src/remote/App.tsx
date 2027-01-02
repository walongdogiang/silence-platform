import { ChevronLeft } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setAis, useAis } from "../renderer/ais";
import { TextContext } from "../renderer/i18n";
import { Chat } from "./Chat";
import { type ChatItem, chatName } from "./chatState";
import { type ConnState, RemoteClient } from "./client";
import { Connect } from "./Connect";
import { clearDrafts } from "./drafts";
import { ConnectNow, Home, type HomeKept } from "./Home";
import type { Unsent } from "./NewChat";
import { loadSeen, markSeen, type Seen } from "./homeState";
import { studioT, t, useLang } from "./i18n";
import { JobForm } from "./JobForm";
import { JobScreen, lastEnded, listJobs } from "./Jobs";
import { useNotices } from "./NoticesCard";
import { turnOff } from "./notices";
import { dropOld, forgetKey, loadKey, mayConnect, rpcUrl } from "./pairing";
import { Settings } from "./Settings";

/** How often the phone asks for the AIs again, as nothing tells it who signed in or out on the computer (T-437.2); sooner while one is signed out. */
const AIS_MS = 60_000;
const SIGNED_OUT_MS = 15_000;

const store = window.localStorage;

/** A notice opens the app here (`public/sw.js`). */
const JOBS_HASH = "#jobs";

/** All of it is drawn anew when the user picks another language; what is open stays open. */
export function App() {
  useLang();
  return (
    <TextContext.Provider value={studioT}>
      <Pages />
    </TextContext.Provider>
  );
}

function Pages() {
  /** Grows with every tap on a notice: open the job it was about. */
  const [jump, setJump] = useState(() => (location.hash === JOBS_HASH ? 1 : 0));
  const [key, setKey] = useState<string | null>(() => (dropOld(store), loadKey(store)));
  useEffect(() => {
    const wipe = () => location.hash && history.replaceState(null, "", location.pathname + location.search);
    wipe();
    const onHash = () => {
      if (location.hash === JOBS_HASH) setJump((n) => n + 1);
      wipe();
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
  const onUnpair = useCallback(
    (refused: boolean) => {
      // Refused (another phone was paired): what the user typed stays for the next pairing.
      if (!refused) clearDrafts(store);
      setKey(forgetKey(store, key!, refused));
    },
    [key],
  );
  if (!key) return <Connect onPaired={setKey} />;
  return <Connected key={key} phoneKey={key} jump={jump} onUnpair={onUnpair} />;
}

type Open = { kind: "chat"; chat: ChatItem; unsent?: Unsent } | { kind: "job"; id: string } | { kind: "new"; goal: string } | { kind: "settings" };

function Connected({ phoneKey, jump, onUnpair }: { phoneKey: string; jump: number; onUnpair: (refused: boolean) => void }) {
  const client = useMemo(() => new RemoteClient({ url: rpcUrl(location), key: phoneKey, mayConnect: () => mayConnect(phoneKey) }), [phoneKey]);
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
    const seen = () => (document.visibilityState === "visible" ? client.wake() : client.hide());
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", wake);
    return () => {
      off();
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("online", wake);
      client.close();
    };
  }, [client]);

  useEffect(() => {
    // The browser's side of the notices stays: the core has forgotten this phone, and is told again once it is paired anew.
    if (conn === "unauthorized") onUnpair(true);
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

  const anyOut = useAis().ais.some((a) => a.signedOut);
  // The AIs there are, for their names and what they take (T-367.3). The core does not tell a phone when they change.
  useEffect(() => {
    if (conn !== "open") return;
    const look = () => {
      if (document.visibilityState === "visible") client.call("ai.list").then(setAis, () => undefined);
    };
    look();
    document.addEventListener("visibilitychange", look);
    const timer = setInterval(look, anyOut ? SIGNED_OUT_MS : AIS_MS);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [client, conn, open, anyOut]);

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
          onChat={(chat, unsent) => setOpen({ kind: "chat", chat, unsent })}
          onSettings={() => setOpen({ kind: "settings" })}
        />
      </div>
    );
  const [title, sub, page]: [string, string, ReactNode] =
    open.kind === "chat"
      ? [chatName(open.chat) ?? t("untitled"), open.chat.workspace, <Chat client={client} conn={conn} chat={open.chat} unsent={open.unsent} mayWrite={mayWrite} mayApprove={mayApprove} />]
      : open.kind === "new"
        ? [t("home.new"), "", <JobForm client={client} conn={conn} goal={open.goal} onJob={openJob} />]
        : open.kind === "job"
          ? [t("job.title"), "", <JobScreen key={open.id} client={client} conn={conn} id={open.id} />]
          : [t("home.settings"), "", <Settings client={client} notices={notices} mayWrite={mayWrite} mayApprove={mayApprove} onUnpair={unpair} />];
  return (
    <div className="app">
      <header>
        <button className="icon" onClick={() => setOpen(null)} aria-label={t("back")}>
          <ChevronLeft size={24} aria-hidden />
        </button>
        <div className="heading">
          <h1>{title}</h1>
          {sub && <span className="muted">{sub}</span>}
        </div>
        <span className={`laptop ${conn}`}>
          <span className="led" role="img" aria-label={t(`conn.${conn}`)} />
        </span>
      </header>
      {conn !== "open" && (
        <div className="banner">
          {t(conn === "connecting" ? "conn.trying" : "conn.none")}
          <ConnectNow client={client} conn={conn} />
        </div>
      )}
      {page}
    </div>
  );
}
