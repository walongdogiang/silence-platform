// The box at the bottom of the home screen (T-327.5): begins a chat on the computer with what is written in it. In which
// project, and that it can be a background job instead, stands above it once the user writes.
import { ArrowUp } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import type { ChatItem } from "./chatState";
import { type ConnState, type RemoteClient, RpcError } from "./client";
import { type ChatDraft, dropChatDraft, LAST_PROJECT, loadChatDraft, newRequestId, saveChatDraft } from "./drafts";
import { GrowingText } from "./GrowingText";
import { t } from "./i18n";
import { errorText } from "./jobErrors";
import { usePoll } from "./Jobs";
import type { PhoneProject } from "./jobTypes";
import { useSendOnce } from "./sendOnce";

const store = window.localStorage;

/** What a chat page begins with when its first message did not go out. */
export interface Unsent {
  text: string;
  error: string;
}
interface Order {
  project: string;
  text: string;
  request_id: string;
}

export function NewChat({ client, conn, mayWrite, onChat, onJob, children }: { client: RemoteClient; conn: ConnState; mayWrite: boolean; onChat: (c: ChatItem, unsent?: Unsent) => void; onJob: (goal: string) => void; children: ReactNode }) {
  const on = conn === "open";
  const [d, setD] = useState<ChatDraft>(() => loadChatDraft(store));
  const [used, setUsed] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLElement>(null);
  const writing = used || d.text.trim() !== "";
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
    keep({ text });
  };

  const run = async (o: Order) => {
    const r = await client.call<{ session_id: string; sent: boolean; message?: string; code?: string }>("session.new", o);
    dropChatDraft(store);
    if (!here.current) return;
    const chat: ChatItem = { session_id: r.session_id, title: o.text.split("\n")[0]!, workspace: project?.name ?? "", live: true, archived: false, updated_at: new Date().toISOString() };
    onChat(chat, r.sent ? undefined : { text: o.text, error: errorText(new RpcError(r.message ?? "", 0, r.code)) });
  };
  const { busy, send, here } = useSendOnce<Order>(conn, run, (e, o) => {
    saveChatDraft(store, { text: o.text });
    if (!here.current) return;
    setD({ text: o.text });
    setError(errorText(e));
    reload();
  });

  const job = () => {
    dropChatDraft(store); // it goes on in the form
    onJob(d.text.trim());
  };
  const begin = () => {
    if (!project || busy || !on || !d.text.trim()) return;
    setError("");
    const sent = { id: d.sent?.id ?? newRequestId(), at: Date.now() };
    const text = d.text.trim();
    keep({ text: d.text, sent }); // first: the app can end before the answer
    store.setItem(LAST_PROJECT, project.id);
    void send({ project: project.id, text, request_id: sent.id }, sent.at);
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
                <button type="button" disabled={busy !== ""} onClick={job}>
                  {t("home.asJob")}
                </button>
              </div>
              <p className="muted small">{t("home.chatHow")}</p>
            </>
          )}
        </div>
      )}
      <div className="row">
        <form
          className="composer grow"
          onSubmit={(e) => {
            e.preventDefault();
            if (mayWrite) begin();
            else job();
          }}
        >
          <GrowingText value={d.text} onChange={change} placeholder={t(!on ? "home.boxOff" : mayWrite ? "home.boxChat" : "home.box")} disabled={!on || busy !== ""} />
          <button type="submit" className="round" disabled={!on || busy !== "" || (mayWrite && (!d.text.trim() || !project))} aria-label={t(!mayWrite ? "home.new" : d.sent && !busy ? "form.again" : "home.newChat")}>
            <ArrowUp size={20} aria-hidden />
          </button>
        </form>
        {children}
      </div>
    </footer>
  );
}
