// One chat on the phone (T-015.2, drawn anew in T-327.2): what was said, what the AI does now, what it waits for, and a box to write.
import { ArrowUp, ChevronRight, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyEvent, blocks, type ChatItem, type ChatView, EMPTY_VIEW, fromHistory, type History, type Line, nextLabel, runLine, sameMessage, toolNow } from "./chatState";
import { type ConnState, type RemoteClient, RpcError } from "./client";
import { GrowingText } from "./GrowingText";
import { errorText, isLost } from "./jobErrors";
import { Dot } from "./marks";
import { Markdown } from "./Markdown";
import { PermissionCard, STEP_OVER } from "./Permission";
import { QuestionForm } from "./Question";

export function Chat({ client, conn, chat, mayWrite, mayApprove }: { client: RemoteClient; conn: ConnState; chat: ChatItem; mayWrite: boolean; mayApprove: boolean }) {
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
  }, [view.lines.length, view.lines[view.lines.length - 1], view.permissions.length, view.questions.length]);

  async function send() {
    const msg = text.trim();
    if (!msg || sending || waiting || view.running) return;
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

  const decide = async (request_id: string, decision: "allow_once" | "deny") => {
    const { ok } = await client.call<{ ok: boolean }>("session.permission", { session_id: id, request_id, decision });
    await refresh();
    if (!ok) setError(STEP_OVER);
  };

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

  const now = toolNow(view);
  return (
    <>
      <main className="page chat">
        {blocks(view.lines).map((b, i) =>
          b.kind === "user" ? (
            <div key={i} className="bubble">
              {b.text}
            </div>
          ) : b.kind === "assistant" ? (
            <Markdown key={i} text={b.text} />
          ) : b.kind === "steps" ? (
            <Steps key={i} tools={b.tools} />
          ) : (
            <div key={i} className="err">
              {b.text}
            </div>
          ),
        )}
        {view.permissions.map((p) => (
          <PermissionCard key={p.request_id} req={p} on={conn === "open"} mayApprove={mayApprove} moved={view.permissions.map((x) => x.request_id).join()} onAnswer={(decision) => decide(p.request_id, decision)} />
        ))}
        {view.questions.map((q) => (
          <QuestionForm key={q.request_id} req={q} off={!mayWrite} onAnswer={(answers) => client.call("session.answer", { session_id: id, request_id: q.request_id, ...(answers ? { answers } : { cancel: true }) })} />
        ))}
        {view.running && !view.permissions.length && !view.questions.length && (
          <div className="now" role="status">
            <Dot kind="run" />
            <span>{(!view.queued && !view.retry && now) || runLine(view)}</span>
          </div>
        )}
        <div ref={endRef} />
      </main>
      <footer>
        {error && <p className="err">{error}</p>}
        {!mayWrite && <p className="next-turn">Messages from the phone to chats are off. Turn them on in Studio: Settings, Phone.</p>}
        {view.next && !view.running && mayWrite && <p className="next-turn">Next turn: {nextLabel(view.next)}</p>}
        {(mayWrite || view.running) && (
          <div className="composer">
            {mayWrite ? <GrowingText value={text} onChange={setText} placeholder="Message" disabled={conn !== "open"} /> : <span className="grow" />}
            {view.running && (
              <button className="round stop" onClick={() => void stop()} disabled={conn !== "open"} aria-label="Stop">
                <Square size={16} fill="currentColor" aria-hidden />
              </button>
            )}
            {/* Beside Stop, never in its place: a tap meant to send must not end the turn. */}
            {mayWrite && (!view.running || text.trim() !== "") && (
              <button className="round" onClick={() => void send()} disabled={conn !== "open" || sending || waiting || view.running || !text.trim()} aria-label="Send">
                <ArrowUp size={20} aria-hidden />
              </button>
            )}
          </div>
        )}
      </footer>
    </>
  );
}

/** What the AI did between two things it said: one line, opened when the user wants to know. */
function Steps({ tools }: { tools: Extract<Line, { kind: "tool" }>[] }) {
  const bad = tools.filter((x) => x.ok === false).length;
  return (
    <details className="steps">
      <summary>
        <span>
          {tools.length === 1 ? "1 step" : `${tools.length} steps`}
          {bad > 0 && <span className="err">, {bad} failed</span>}
        </span>
        <ChevronRight size={16} aria-hidden />
      </summary>
      {tools.map((x, i) => (
        <div key={i} className={`tool${x.ok === false ? " bad" : ""}`}>
          <span className="tool-name">{x.name}</span> {x.summary}
        </div>
      ))}
    </details>
  );
}
