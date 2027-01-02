// One chat on the phone (T-015.2, drawn anew in T-327.2): what was said, what the AI does now, what it waits for, and a box to write.
import { ArrowUp, ChevronRight, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ofSettings } from "../renderer/errorCopy";
import { aiCan, aiName, isSignedOut, useAis, whyNotSend } from "../renderer/ais";
import { cacheNotice, useCacheNow } from "../renderer/cacheNotice";
import { fmtTok } from "../renderer/contextUsage";
import { Add, Thumbs } from "./Add";
import { applyEvent, blocks, type ChatItem, type ChatView, EMPTY_VIEW, fromHistory, type History, type Line, modeName, nextLabel, runLine, toolNow, verifyAgain, withoutSent } from "./chatState";
import { TurnEdits } from "./Changes";
import { type ConnState, type RemoteClient, RpcError } from "./client";
import { loadSay, newRequestId, saveSay } from "./drafts";
import { GrowingText } from "./GrowingText";
import { studioT, t } from "./i18n";
import { errorText, turnError } from "./jobErrors";
import { LimitBar } from "./LimitBar";
import { Dot } from "./marks";
import { RunContext } from "./CommandCard";
import { Markdown } from "./Markdown";
import type { Unsent } from "./NewChat";
import { PermissionCard } from "./Permission";
import { QuestionForm } from "./Question";
import { Replies } from "./Replies";
import { useSendOnce } from "./sendOnce";
import { Steps } from "./Steps";
import { imagesText, WaitingList } from "./WaitingList";

/** `gone`: how many pictures it had that this page does not have any more. */
interface Order {
  text: string;
  images: string[];
  request_id: string;
  gone?: number;
  /** A button under the answer with this offer (T-390). */
  reply_to?: string;
  /** Not a message: a chat at its usage limit goes on with this AI (T-415.5). `text`: what its button said. */
  go_on?: string;
}

const store = window.localStorage;

export function Chat({ client, conn, chat, unsent, mayWrite, mayApprove }: { client: RemoteClient; conn: ConnState; chat: ChatItem; unsent?: Unsent; mayWrite: boolean; mayApprove: boolean }) {
  const [view, setView] = useState<ChatView>(EMPTY_VIEW);
  const id = chat.session_id;
  const [was] = useState(() => (unsent ? { text: unsent.text } : loadSay(store, id)));
  const [text, setText] = useState(was.text);
  const [error, setError] = useState(unsent?.error ?? (was.images ? t("img.again") : ""));
  /** Why it cannot be used from here, when it is not open on the computer. */
  const [shut, setShut] = useState("");
  const [images, setImages] = useState<string[]>(unsent?.images ?? []);
  const [reading, setReading] = useState(false);
  /** Sent, and not known to have arrived. It can be sent again as it is: the core takes it once. */
  const [tried, setTried] = useState<Order | null>(() => (was.sent ? { text: was.sent.text, images: [], request_id: was.sent.id, ...(was.sent.images ? { gone: was.sent.images } : {}), ...(was.sent.replyTo ? { reply_to: was.sent.replyTo } : {}), ...(was.sent.goOn ? { go_on: was.sent.goOn } : {}) } : null));
  // iPhone ends an app in the background, and the user may look at another chat.
  useEffect(() => {
    saveSay(store, id, { text, images: images.length, ...(tried ? { sent: { id: tried.request_id, text: tried.text, images: tried.gone ?? tried.images.length, ...(tried.reply_to ? { replyTo: tried.reply_to } : {}), ...(tried.go_on ? { goOn: tried.go_on } : {}) } } : {}) });
  }, [id, text, images.length, tried]);
  const box = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const h = await client.call<History>("session.history", { session_id: id });
      setView((v) => fromHistory(h, v));
      setShut("");
      setTried((o) => (o && (h.records.some((r) => r.request === o.request_id) || h.waiting?.some((m) => m.id === o.request_id)) ? null : o));
    } catch (e) {
      if (e instanceof RpcError && (e.reason === "not_allowed" || e.reason === "chat_gone")) setShut(errorText(e));
      else setError(errorText(e));
    }
  }, [client, id]);

  useAis();
  /** Who gets the next message (T-367.3): nothing goes to an AI that is gone, and no picture to one that takes none. */
  const ai = view.next?.cli;
  const why = ai === undefined ? null : whyNotSend(ai, images.length);
  const gone = why === "gone";
  const reread = cacheNotice(view.cache, view.next?.model, useCacheNow(view.cache));
  const noImages = ai !== undefined && !gone && !aiCan(ai, "images") ? t("img.noAi", { ai: aiName(ai) }) : undefined;
  // Such a chat is not open on the computer, so nobody tells this page when it goes on there with another AI: ask.
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!gone || conn !== "open") return;
    const timer = setInterval(() => document.visibilityState === "visible" && setAsks((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, [gone, conn]);

  // Attach (and attach again after a reconnect), then draw from the history.
  useEffect(() => {
    if (conn !== "open") return;
    let gone = false;
    setView((v) => (v.asked ? { ...v, asked: { ...v.asked, gap: true } } : v));
    void (async () => {
      try {
        // Not open on the computer: only read, until a message opens it.
        await client.call("session.create", { reopen_session_id: id }).catch((e: unknown) => {
          if (!(e instanceof RpcError && e.reason === "not_open")) throw e;
        });
        if (!gone) await refresh();
      } catch (e) {
        if (!gone) setError(errorText(e));
      }
    })();
    const wake = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [client, conn, id, refresh, asks]);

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

  // What it says, not the object: a history that was only read again must not take the reader away from a diff.
  const lastSays = JSON.stringify(view.lines[view.lines.length - 1]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [view.lines.length, lastSays, view.permissions.length, view.questions.length, view.waiting.length, view.offer?.id, tried]);

  /** It did not go out: back into the box, in front of what was written since. */
  const back = (o: Order) => {
    setTried(null);
    setText((now) => [o.text, now].filter((x) => x.trim()).join("\n"));
    setImages((now) => (now.length ? now : o.images));
  };
  const { busy, send } = useSendOnce<Order>(
    conn,
    async (o) => {
      // The bubble that stays comes from the core (`user_prompt`, or `waiting` while a turn runs).
      if (o.go_on) await client.call("session.go_on_with", { session_id: id, cli: o.go_on, request_id: o.request_id });
      else await client.call("session.prompt", { session_id: id, text: o.text, ...(o.images.length ? { images: o.images } : {}), request_id: o.request_id, ...(o.reply_to ? { reply_to: o.reply_to } : {}) });
      setTried(null);
      if (view.opensAs) await refresh();
    },
    (e, o) => {
      // The words of a button are no draft: in the box they could go out as an answer to something else.
      if (o.reply_to || o.go_on) {
        setTried(null);
        void refresh();
      } else back(o);
      setError(errorText(e));
    },
  );
  const order = (o: Order) => {
    setError("");
    setTried(o);
    void send(o, Date.now());
  };
  const again = (o: Order) => {
    if (!o.gone) return order(o);
    back(o);
    setError(t("img.again"));
  };
  /** One at a time: the next one waits until it is known what became of the last. */
  const off = conn !== "open" || busy !== "" || tried !== null || reading;
  const sendBox = () => {
    const msg = text.trim();
    if ((!msg && !images.length) || off || why) return;
    order({ text: msg, images, request_id: newRequestId() });
    setText("");
    setImages([]);
  };
  /** The core has shown it already. */
  const shown = tried && (view.asked?.request === tried.request_id || view.waiting.some((m) => m.id === tried.request_id));
  const type = (next: string) => {
    setText(next);
    box.current?.querySelector("textarea")?.focus();
  };

  const decide = async (request_id: string, decision: "allow_once" | "deny", shown?: true) => {
    const { ok } = await client.call<{ ok: boolean }>("session.permission", { session_id: id, request_id, decision, ...(shown ? { shown } : {}) });
    await refresh();
    if (!ok) setError(t("step.over"));
  };

  const stop = async () => {
    setView((v) => ({ ...v, retry: undefined }));
    try {
      await client.call("session.abort", { session_id: id });
      // Not every end comes with a `done` (a summary has none): do not stay on "Working…".
      const h = await client.call<History>("session.history", { session_id: id });
      if (!h.running) setView((v) => fromHistory(h, v));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const notByItself = async () => {
    try {
      await client.call("session.limit_cancel", { session_id: id });
    } catch (e) {
      setError(errorText(e));
    }
    await refresh();
  };

  const now = toolNow(view);
  /** As for the replies: when a message would go out at once. */
  const canSay = !view.running && !tried && !shut && !gone && mayWrite && !off && !view.permissions.length && !view.questions.length && !view.waiting.some((m) => !m.held);
  const resend = verifyAgain(view);
  const sendAgain = (msg: string) => {
    // Refused before it began, it went back into the box: it must not stay there as well.
    setText((box) => withoutSent(box, msg));
    order({ text: msg, images: [], request_id: newRequestId() });
  };
  const runCommand = canSay ? (command: string) => order({ text: t("cmd.say", { command }), images: [], request_id: newRequestId() }) : null;
  return (
    <>
      <main className="page chat">
        {blocks(view.lines).map((b, i) =>
          b.kind === "user" ? (
            <div key={i} className="bubble">
              {b.text}
              {b.images ? <span className="with-images">{imagesText(b.images)}</span> : null}
              {b.auto ? <span className="with-images">{t("limit.auto")}</span> : null}
            </div>
          ) : b.kind === "assistant" ? (
            <RunContext.Provider key={i} value={runCommand}>
              <Markdown text={b.text} />
            </RunContext.Provider>
          ) : b.kind === "steps" ? (
            <Ran key={i} tools={b.tools} />
          ) : b.kind === "edits" ? (
            <TurnEdits key={`edits-${b.turn}`} client={client} chat={id} edits={b} />
          ) : (
            <div key={i} className="err">
              {turnError(b)}
              {b.info?.code === "verify_required" && <p className="muted">{t(b.info.account?.saved ? "chat.verify.saved" : "chat.verify")}</p>}
              {b.info?.code === "auth_required" && ofSettings(b.info) && <p className="muted">{t("chat.signIn")}</p>}
            </div>
          ),
        )}
        {resend && canSay && (
          <div className="cut">
            <button className="primary" onClick={() => sendAgain(resend)}>
              {t("jobs.retry")}
            </button>
          </div>
        )}
        {view.permissions.map((p) => (
          <PermissionCard key={p.request_id} req={p} on={conn === "open"} mayApprove={mayApprove} moved={view.permissions.map((x) => x.request_id).join()} onAnswer={(decision, shown) => decide(p.request_id, decision, shown)} />
        ))}
        {view.questions.map((q) => (
          <QuestionForm key={q.request_id} req={q} off={!mayWrite} onAnswer={(answers) => client.call("session.answer", { session_id: id, request_id: q.request_id, ...(answers ? { answers } : { cancel: true }) })} />
        ))}
        {view.running && !view.permissions.length && !view.questions.length && (view.steps && !view.queued && !view.retry ? (
          <Steps list={view.steps} now={now || runLine(view)} />
        ) : (
          <div className="now" role="status">
            <Dot kind="run" />
            <span>{(!view.queued && !view.retry && now) || runLine(view)}</span>
          </div>
        ))}
        <WaitingList client={client} chat={id} on={conn === "open"} mayWrite={mayWrite} running={view.running} messages={view.waiting} onDone={refresh} />
        {view.cut && !view.running && !tried && !shut && !view.waiting.some((m) => !m.held) && (
          <div className="cut" role="status">
            <Dot kind="stopped" />
            <p>{t("chat.cut")}</p>
            {mayWrite && (
              <button className="primary" disabled={off || gone} onClick={() => order({ text: t("chat.cutSay"), images: [], request_id: newRequestId() })}>
                {t("chat.cutGo")}
              </button>
            )}
          </div>
        )}
        {view.limit && !view.running && !tried && !shut && (
          <LimitBar
            client={client}
            on={conn === "open"}
            wait={view.limit}
            next={ai ?? view.limit.cli}
            mayWrite={mayWrite}
            mayGo={!view.permissions.length && !view.questions.length && !view.waiting.some((m) => !m.held)}
            off={off}
            gone={gone}
            onAgain={() => order({ text: t("chat.cutSay"), images: [], request_id: newRequestId() })}
            onSwitch={(cli, name) => order({ text: t("limit.with", { cli: name }), images: [], request_id: newRequestId(), go_on: cli })}
            onCancel={() => void notByItself()}
          />
        )}
        {view.offer && !view.running && !tried && !shut && !gone && mayWrite && !view.permissions.length && !view.questions.length && !view.waiting.some((m) => !m.held) && (
          <Replies offer={view.offer} off={off} onReply={(words) => order({ text: words, images: [], request_id: newRequestId(), reply_to: view.offer!.id })} />
        )}
        {tried && !shown && (
          <div className="waits">
            <div className="bubble">
              {tried.text}
              {tried.gone || tried.images.length ? <span className="with-images">{imagesText(tried.gone ?? tried.images.length)}</span> : null}
            </div>
            <div className="says">
              <p className="muted small" role="status">
                {t(busy === "sending" ? "chat.sending" : busy === "lost" ? "chat.lost" : "chat.unsure")}
              </p>
            </div>
            {!busy && (
              <div className="actions">
                <button disabled={conn !== "open"} onClick={() => again(tried)}>
                  {t("form.again")}
                </button>
                <button onClick={() => setTried(null)}>{t("wait.remove")}</button>
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </main>
      <footer>
        {error && <p className="err">{error}</p>}
        {shut && <p className="next-turn">{shut}</p>}
        {!mayWrite && !shut && <p className="next-turn">{t("chat.off")}</p>}
        {view.opensAs && !gone && mayWrite && !shut && <p className="next-turn">{t("chat.opensAs", { mode: modeName(view.opensAs) })}</p>}
        {gone && mayWrite && !shut && <p className="next-turn">{t("chat.aiGone", { ai: aiName(ai) })}</p>}
        {ai && !gone && isSignedOut(ai) && mayWrite && !shut && <p className="next-turn">{t("chat.signedOut", { ai: aiName(ai) })}</p>}
        {why === "images" && mayWrite && !shut && <p className="err">{noImages}</p>}
        {reread && view.next && !gone && !view.running && mayWrite && !shut && <p className="next-turn">{t(`cache.${reread.why}`, { ai: aiName(view.next.cli), n: fmtTok(reread.tokens) })}</p>}
        {view.next && !gone && !view.running && mayWrite && !shut && <p className="next-turn">{t("chat.next", { what: nextLabel(view.next) })}</p>}
        {!shut && mayWrite && <Thumbs images={images} onRemove={reading ? undefined : (at) => setImages(images.filter((_, i) => i !== at))} />}
        {!shut && (mayWrite || view.running) && (
          <div className="composer" ref={box}>
            {mayWrite && (
              <Add
                images={images}
                onImages={setImages}
                onProblem={setError}
                onWrite={(x) => type(text.trim() ? `${text.trimEnd()}\n${x}` : x)}
                onAsk={(x) => order({ text: x, images: [], request_id: newRequestId() })}
                onCommand={() => type(text.startsWith("/") ? text : `/${text}`)}
                onReading={setReading}
                noImages={noImages}
                disabled={off || gone}
              />
            )}
            {mayWrite ? <GrowingText value={text} onChange={setText} placeholder={t("chat.message")} disabled={conn !== "open"} /> : <span className="grow" />}
            {view.running && (
              <button className="round stop" onClick={() => void stop()} disabled={conn !== "open"} aria-label={t("stop")}>
                <Square size={16} fill="currentColor" aria-hidden />
              </button>
            )}
            {/* Beside Stop, never in its place: a tap meant to send must not end the turn. */}
            {mayWrite && (!view.running || text.trim() !== "" || images.length > 0) && (
              <button className="round" onClick={sendBox} disabled={off || why !== null || (!text.trim() && !images.length)} aria-label={t("chat.send")}>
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
function Ran({ tools }: { tools: Extract<Line, { kind: "tool" }>[] }) {
  const bad = tools.filter((x) => x.ok === false).length;
  return (
    <details className="steps">
      <summary>
        <span>
          {t(tools.length === 1 ? "chat.step1" : "chat.steps", { n: tools.length })}
          {bad > 0 && <span className="err">{t("chat.stepsBad", { n: bad })}</span>}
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
