// The box at the bottom of the home screen (T-327.5): begins a chat on the computer with what is written in it. In which
// project, and that it can be a background job instead, stands above it once the user writes.
import { ArrowUp } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { aiCan, aiName, isSignedOut, useAis } from "../renderer/ais";
import { Add, Thumbs } from "./Add";
import type { ChatItem } from "./chatState";
import { type ConnState, type RemoteClient, RpcError } from "./client";
import { type ChatDraft, dropChatDraft, LAST_PROJECT, loadChatDraft, newRequestId, saveChatDraft } from "./drafts";
import { GrowingText } from "./GrowingText";
import { t } from "./i18n";
import { errorText } from "./jobErrors";
import { usePoll } from "./Jobs";
import type { PhoneProject } from "./jobTypes";
import { useSendOnce } from "./sendOnce";
import { imagesText } from "./WaitingList";

const store = window.localStorage;

/** What a chat page begins with when its first message did not go out. */
export interface Unsent {
  text: string;
  images: string[];
  error: string;
}
interface Order {
  project: string;
  text: string;
  images: string[];
  request_id: string;
}

export function NewChat({ client, conn, mayWrite, onChat, onJob, children }: { client: RemoteClient; conn: ConnState; mayWrite: boolean; onChat: (c: ChatItem, unsent?: Unsent) => void; onJob: (goal: string) => void; children: ReactNode }) {
  const on = conn === "open";
  const [d, setD] = useState<ChatDraft>(() => loadChatDraft(store));
  const [images, setImages] = useState<string[]>([]);
  /** The app was closed with pictures here. */
  const gone = !images.length && (d.images ?? 0) > 0;
  const [reading, setReading] = useState(false);
  const [used, setUsed] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLElement>(null);
  /** A new chat begins with this one. */
  const { default: ai } = useAis();
  const noImages = aiCan(ai, "images") ? undefined : t("img.noAi", { ai: aiName(ai) });
  const noSend = images.length > 0 && noImages !== undefined;
  const writing = used || d.text.trim() !== "" || images.length > 0 || gone;
  const load = useCallback(() => client.call<{ projects: PhoneProject[] }>("job.projects"), [client]);
  // Asked again while there is none: the user may be allowing one in Studio right now.
  const { data, error: projectsError, reload } = usePoll(load, on && writing && mayWrite, (x) => x.projects.length === 0);
  const [picked, setPicked] = useState(() => store.getItem(LAST_PROJECT) ?? "");
  const project = data?.projects.find((p) => p.id === picked) ?? data?.projects[0];

  const keep = (next: ChatDraft) => {
    setD(next);
    saveChatDraft(store, next);
  };
  /** Another text or project is another order. */
  const change = (text: string) => {
    setError("");
    keep({ text, ...(images.length ? { images: images.length } : {}) });
  };
  const pictures = (next: string[]) => {
    setImages(next);
    keep({ text: d.text, ...(next.length ? { images: next.length } : {}) });
  };
  const type = (text: string) => {
    change(text);
    box.current?.querySelector("textarea")?.focus();
  };

  const run = async (o: Order) => {
    const r = await client.call<{ session_id: string; sent: boolean; message?: string; code?: string }>("session.new", { project: o.project, text: o.text, ...(o.images.length ? { images: o.images } : {}), request_id: o.request_id });
    dropChatDraft(store);
    if (!here.current) return;
    const chat: ChatItem = { session_id: r.session_id, title: o.text.split("\n")[0] || imagesText(o.images.length), workspace: project?.name ?? "", live: true, archived: false, updated_at: new Date().toISOString() };
    onChat(chat, r.sent ? undefined : { text: o.text, images: o.images, error: errorText(new RpcError(r.message ?? "", 0, r.code)) });
  };
  const { busy, send, here } = useSendOnce<Order>(conn, run, (e, o) => {
    const back = { text: o.text, ...(o.images.length ? { images: o.images.length } : {}) };
    saveChatDraft(store, back);
    if (!here.current) return;
    setD(back);
    setError(errorText(e));
    reload();
  });

  const job = () => {
    dropChatDraft(store); // it goes on in the form
    onJob(d.text.trim());
  };
  const begin = () => {
    if (!project || busy || reading || !on || noSend || (!d.text.trim() && !images.length)) return;
    setError("");
    const sent = { id: d.sent?.id ?? newRequestId(), at: Date.now() };
    const text = d.text.trim();
    keep({ text: d.text, sent, ...(images.length ? { images: images.length } : {}) }); // first: the app can end before the answer
    store.setItem(LAST_PROJECT, project.id);
    void send({ project: project.id, text, images, request_id: sent.id }, sent.at);
  };

  const note = busy ? t(busy === "lost" ? "form.lost" : "home.starting") : d.sent ? t("home.unsure") : "";
  return (
    <footer
      ref={box}
      onFocus={(e) => e.target instanceof HTMLTextAreaElement && setUsed(true)}
      // A tap on a button here takes the focus away before it counts as a tap.
      onBlur={() => setTimeout(() => !box.current?.contains(document.activeElement) && setUsed(false), 300)}
    >
      {writing && mayWrite && (on || busy !== "") && (
        <div className="new-chat">
          {(error || projectsError) && (
            <p className="err" role="alert">
              {error || projectsError}
            </p>
          )}
          {note && <p role="status">{note}</p>}
          {gone && <p role="status">{t("img.again")}</p>}
          {data && !project && (
            <p>
              <strong>{t("form.none")}.</strong> {t("form.noneHow")}
            </p>
          )}
          {data && project && (
            <>
              <div className="new-chat-where">
                {data.projects.length > 1 ? (
                  <select
                    aria-label={t("jobs.form.project")}
                    value={project.id}
                    disabled={busy !== ""}
                    onChange={(e) => {
                      setPicked(e.target.value);
                      change(d.text);
                    }}
                  >
                    {data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <strong>{project.name}</strong>
                )}
                <button type="button" disabled={busy !== "" || images.length > 0} onClick={job}>
                  {t("home.asJob")}
                </button>
              </div>
              <p className="muted small">
                {images.length > 0 && `${t("img.noJob")} `}
                {t("home.chatHow")}
              </p>
            </>
          )}
        </div>
      )}
      {writing && mayWrite && isSignedOut(ai) && <p className="next-turn">{t("chat.signedOut", { ai: aiName(ai) })}</p>}
      {mayWrite && noSend && <p className="err">{noImages}</p>}
      {mayWrite && <Thumbs images={images} onRemove={busy || reading ? undefined : (at) => pictures(images.filter((_, i) => i !== at))} />}
      <div className="row">
        <form
          className="composer grow"
          onSubmit={(e) => {
            e.preventDefault();
            if (mayWrite) begin();
            else job();
          }}
        >
          {mayWrite && (
            <Add
              images={images}
              onImages={pictures}
              onProblem={setError}
              onWrite={(x) => type(d.text.trim() ? `${d.text.trimEnd()}\n${x}` : x)}
              onCommand={() => type(d.text.startsWith("/") ? d.text : `/${d.text}`)}
              onReading={setReading}
              noImages={noImages}
              disabled={!on || busy !== ""}
            />
          )}
          <GrowingText value={d.text} onChange={change} placeholder={t(!on ? "home.boxOff" : mayWrite ? "home.boxChat" : "home.box")} disabled={!on || busy !== ""} />
          <button type="submit" className="round" disabled={!on || busy !== "" || reading || (mayWrite && (noSend || (!d.text.trim() && !images.length) || !project))} aria-label={t(!mayWrite ? "home.new" : d.sent && !busy ? "form.again" : "home.newChat")}>
            <ArrowUp size={20} aria-hidden />
          </button>
        </form>
        {children}
      </div>
    </footer>
  );
}
