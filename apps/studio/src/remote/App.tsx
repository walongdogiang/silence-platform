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
import { phoneFacts, turnOff } from "./notices";
import { dropOldToken, forgetKey, keepCode, loadKey, mayConnect, pair, type PairRefusal, parseCode, pendingCode, rpcUrl, wasRefused } from "./pairing";
import { Settings } from "./Settings";

const store = window.localStorage;

/** The code of the pairing link, kept and wiped from the address bar at once; else one that was not answered. */
function takeCode(): string | null {
  const code = location.hash ? parseCode(location.hash) : null;
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  if (code) keepCode(store, code);
  return pendingCode(store)?.code ?? null;
}

/** A notice opens the app here (`public/sw.js`). */
const JOBS_HASH = "#jobs";

export function App() {
  /** Grows with every tap on a notice: open the job it was about. */
  const [jump, setJump] = useState(() => (location.hash === JOBS_HASH ? 1 : 0)); // before the line below wipes the hash
  /** To be traded for a key. The phone may have one already: that stays until the computer took the new one. */
  const [code, setCode] = useState<string | null>(takeCode);
  const [key, setKey] = useState<string | null>(() => (dropOldToken(store), loadKey(store)));
  // A pairing link opened in a tab that already shows the app changes only the fragment: no reload.
  useEffect(() => {
    const onHash = () => {
      if (location.hash === JOBS_HASH) setJump((n) => n + 1);
      if (parseCode(location.hash)) setCode(takeCode());
      else history.replaceState(null, "", location.pathname + location.search);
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
      setCode(pendingCode(store)?.code ?? null);
    },
    [key],
  );
  if (code || !key) return <Pairing key={code} code={code} onPaired={(k) => (setCode(null), setKey(k))} onBack={key ? () => setCode(null) : undefined} />;
  return <Connected key={key} phoneKey={key} jump={jump} onUnpair={onUnpair} />;
}

/** Comes from the computer, which may be out of reach (T-309): then its place stays empty, not a broken picture. */
const Logo = ({ size }: { size: number }) => <img src="icon-192.png" alt="" width={size} height={size} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />;

const MAKE = "Make a new one in Studio → Settings → Phone.";
const NO: Record<PairRefusal, string> = {
  expired: `This code is older than 10 minutes. ${MAKE}`,
  used: `This code was used already; it works once. ${MAKE}`,
  unknown: `This code does not work any more: a newer one was made, or 5ilence was restarted. ${MAKE}`,
};

/** `code`: from a link. It is used at once, except in an iPhone's browser: there the app on the home screen needs it, which shares nothing with this page. */
function Pairing({ code, onPaired, onBack }: { code: string | null; onPaired: (key: string) => void; onBack?: () => void }) {
  const inBrowser = useMemo(() => ((f) => f.ios && !f.standalone)(phoneFacts()), []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => (!code && wasRefused(store) ? `This phone is not paired any more: another phone took its place, it was disconnected in Studio, or 5ilence was updated. Make a new code in Studio → Settings → Phone.` : ""));
  const [steps, setSteps] = useState(() => inBrowser && code !== null && (pendingCode(store)?.left ?? 0) > 0);
  const [copied, setCopied] = useState("");

  const go = async (c: string) => {
    setSteps(false);
    setBusy(true);
    setError("");
    try {
      const r = await pair(store, c);
      if ("key" in r) return onPaired(r.key);
      setText("");
      setError(NO[r.refused] + (r.refused === "used" && inBrowser ? " If you have just paired the app on your home screen, you are done: use that one." : ""));
    } catch {
      setText(c);
      setError("Your computer did not answer. Check that 5ilence is running with Phone access on, and that Tailscale is on. Then try again.");
    }
    setBusy(false);
  };
  useEffect(() => {
    if (code && !steps) void go(code);
  }, []); // once for each code: `key` makes this component anew

  if (steps && code)
    return (
      <main className="pair">
        <Logo size={72} />
        <h1>Pair with 5ilence</h1>
        <p>On iPhone, use 5ilence from the home screen: only there it can send you notices.</p>
        <ol>
          <li>Copy the pairing code. It works once, for 10 minutes.</li>
          <li>Tap Share, then Add to Home Screen. Skip this if 5ilence is there already.</li>
          <li>Close 5ilence if it is open. Then open it from the home screen and paste the code there.</li>
        </ol>
        <div className="actions">
          <button
            className="primary"
            onClick={() =>
              void Promise.resolve()
                .then(() => navigator.clipboard.writeText(code))
                .then(
                  () => setCopied("Copied. Now open 5ilence from the home screen."),
                  () => setCopied(`Could not copy. Hold the code to select it: ${code}`),
                )
            }
          >
            Copy code
          </button>
          <button onClick={() => void go(code)}>Pair this page instead</button>
          {onBack && <button onClick={onBack}>Back</button>}
        </div>
        {copied && (
          <p className="copied" role="status">
            {copied}
          </p>
        )}
      </main>
    );
  return (
    <main className="pair">
      <Logo size={72} />
      <h1>Pair with 5ilence</h1>
      <p>In Studio on your computer, open Settings → Phone and make a pairing code. Then scan the QR code, or paste the link or code here.</p>
      <textarea value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Pairing link or code" rows={3} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() => {
            const c = parseCode(text);
            if (!c) return setError("That is not a pairing link or code.");
            void go(c);
          }}
        >
          {busy ? "Pairing…" : "Pair"}
        </button>
        {onBack && <button onClick={onBack}>Back</button>}
      </div>
    </main>
  );
}

type Open = { kind: "chat"; chat: ChatItem } | { kind: "job"; id: string } | { kind: "new"; goal: string } | { kind: "settings" };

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
          : ["Settings", "", <Settings client={client} notices={notices} mayWrite={mayWrite} mayApprove={mayApprove} onUnpair={unpair} />];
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
