import { ArrowLeft, Bot, Square } from "lucide-react";
import { useState } from "react";
import { aiName } from "../ais";
import { stopChildAi, useChildWork, type OpenChildAi } from "../childAis";
import { useT } from "../i18n";
import { startRun } from "../runStatus";
import { ChatPane } from "./ChatPane";
import { WaitMark } from "./WaitMark";

const nothing = () => undefined;

/**
 * One AI that works for the chat's AI, read only, in place of the conversation (T-372.7). Its approval cards are the chat's: when
 * the chat waits for the user, a strip says so and leads there.
 */
export function ChildAiView(props: { open: OpenChildAi; chatName: string; /** The chat waits for the user: for an approval, or an answer. */ waits?: "approval" | "answer"; workspace?: string; wsName: string; onBack: () => void; onOpenFile: (path: string, line?: number) => void }) {
  const t = useT();
  const { session, ai } = props.open;
  const { lines, cut, state } = useChildWork(props.open);
  const [asked, setAsked] = useState<"stopping" | "failed">();
  const runs = state.how === "running";
  async function stop() {
    if (!runs || asked === "stopping") return;
    setAsked("stopping");
    if (!(await stopChildAi(session, ai.id))) setAsked("failed");
  }
  const said = runs
    ? asked
      ? t(asked === "failed" ? "background.stopFailed" : "background.stopping")
      : t("child.readOnly")
    : state.how === "failed"
      ? t("child.failed", { why: state.why ?? "" })
      : t(`child.${state.how}`);
  const back = t("child.back", { chat: props.chatName });
  return (
    <section className="external-view child-view" aria-label={`${aiName(ai.cli)} · ${ai.goal}`}>
      <header className="external-head">
        <button type="button" className="icon-btn" title={back} aria-label={back} onClick={props.onBack}>
          <ArrowLeft size={16} />
        </button>
        <Bot size={16} aria-hidden="true" />
        <div className="external-title">
          <h2>{aiName(ai.cli)}</h2>
          <span className="muted" role="status">
            {said}
          </span>
        </div>
        {/* Stays where it is when the AI is done: the focus may be on it. */}
        <button type="button" className="perm-btn perm-ghost" aria-disabled={!runs || asked === "stopping"} onClick={() => void stop()}>
          <Square size={11} fill="currentColor" aria-hidden /> {t("background.stop")}
        </button>
      </header>
      {cut ? <p className="muted external-note">{t("child.cut")}</p> : null}
      {props.waits ? (
        <div className="child-waits" role="alert">
          <WaitMark ask={props.waits === "answer"} />
          <span>{t("child.waits", { chat: props.chatName })}</span>
          <button type="button" className="btn-solid" onClick={props.onBack}>
            {t("child.openChat")}
          </button>
        </div>
      ) : null}
      <div className="child-work">
        <ChatPane lines={lines} plan={null} perm={null} diff={null} sessionId="" hasSession wsName={props.wsName} workspace={props.workspace} busy={runs} run={runs ? { ...startRun(ai.since), stopping: asked === "stopping" } : null} onApprovePlan={nothing} onShowDiff={nothing} onOpenFile={props.onOpenFile} />
      </div>
    </section>
  );
}
