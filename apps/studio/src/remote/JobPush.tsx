// A result to GitHub as a draft pull request, from the phone (T-280.14): what would go there, the PIN, and what became of it.
// The order and the words are Studio's (`renderer/components/jobs/JobPushDialog.tsx`). The core looks again before it pushes
// and refuses what the user has to see in Studio first. The push goes on in the core when this page is gone, so what became
// of it is read from the job, not only from the answer.
import { Delete } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TokenLine } from "../renderer/components/CodeView";
import { Said } from "../renderer/components/jobs/parts";
import { DEFAULT_LANG, translator } from "../renderer/i18n";
import type { JobPush as Pushed } from "../renderer/types";
import { type ConnState, type RemoteClient, RpcError } from "./client";
import { LockIcon } from "./marks";
import { errorText, isLost, problemText } from "./jobErrors";
import type { PhoneJobGet, PhonePushPlan } from "./jobTypes";

const t = translator(DEFAULT_LANG);
const PIN_MIN = 6;
const PIN_MAX = 12;
const LIST = 8;
/** After a cut connection the order may still arrive: ask this often, for this long. */
const LOST_ASK_MS = 5000;
const LOST_FOR_MS = 60_000;

const code = (text: string) => (
  <code>
    <TokenLine text={text} />
  </code>
);
const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noreferrer">
    {children}
  </a>
);

/** Why it was refused; `busy` here is about this result, not about another job. */
function pushError(e: unknown): string {
  const reason = e instanceof RpcError ? e.reason : undefined;
  if (reason === "busy") return "This result is on its way already, or is just being changed on the computer. Look again in a moment.";
  if (reason === "pin_wrong" && e instanceof RpcError && e.left) return `Wrong PIN. ${e.left === 1 ? "1 try" : `${e.left} tries`} left, then it is locked.`;
  return errorText(e);
}

/** What the job says about its push. Every step and failure of one is an event: a try that failed like the one before is news too. */
const known = ({ job: { result }, events }: PhoneJobGet) => JSON.stringify([result?.push, result?.push_error, events.at(-1)?.ts]);

export function JobPush({ client, conn, got, reload }: { client: RemoteClient; conn: ConnState; got: PhoneJobGet; reload: () => void }) {
  const { job, allowed } = got;
  const [step, setStep] = useState<"" | "looking" | "plan" | "pushing">("");
  const [plan, setPlan] = useState<PhonePushPlan | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Pushed | null>(null);
  /** What was known of the job when the connection was lost in the middle of a push. */
  const [lost, setLost] = useState<PhoneJobGet | null>(null);
  const latest = useRef(got);
  latest.current = got;
  /** The look on the screen; the answer to an older one is dropped. */
  const looking = useRef(0);

  const close = () => {
    looking.current++;
    setStep("");
    setPlan(null);
    setError("");
  };
  // Pushed from Studio meanwhile: what is on the screen is old then.
  useEffect(() => {
    if (got.pushing) close();
  }, [got.pushing]);

  /** The connection is back, and the job says no more about a push than before. One that was seen on its way did arrive. */
  const silent = lost !== null && lost !== got && !lost.pushing && !got.pushing && known(lost) === known(got);
  /** Since when it has been silent. */
  const silentAt = useRef(0);
  // One question after the other: a new one drops the answer that is still on its way (`usePoll`).
  useEffect(() => {
    if (!silent) return;
    silentAt.current ||= Date.now();
    if (Date.now() - silentAt.current > LOST_FOR_MS) return;
    const timer = setTimeout(reload, LOST_ASK_MS);
    return () => clearTimeout(timer);
  }, [silent, got, reload]);

  const look = async () => {
    const mine = ++looking.current;
    setStep("looking");
    setPlan(null);
    setLost(null);
    reload(); // it may be on GitHub by now, from Studio or from an order that came late
    let found: PhonePushPlan | null = null;
    let why = "";
    try {
      found = await client.call<PhonePushPlan>("job.push_check", { id: job.id });
    } catch (e) {
      why = pushError(e);
    }
    if (looking.current !== mine) return;
    setPlan(found);
    if (why) setError(why);
    setStep("plan");
  };
  const send = async (pin: string) => {
    if (!plan?.token) return;
    setStep("pushing");
    setError("");
    try {
      setDone(await client.call<Pushed>("job.push", { id: job.id, token: plan.token, pin }));
      close();
    } catch (e) {
      if (isLost(e)) {
        close();
        setLost(latest.current);
        silentAt.current = 0;
      } else {
        const reason = e instanceof RpcError ? e.reason : undefined;
        if (reason === "pin_locked" || reason === "pin_missing") setPlan({ ...plan, pin: reason === "pin_locked" ? "locked" : "none" });
        else setError(pushError(e));
        if (reason?.startsWith("pin_")) return setStep("plan"); // nothing was tried
        void look();
      }
    }
    reload();
  };

  const { result } = job;
  if (!result) return null;
  const asksPin = plan?.ready === true && plan.pin === "set";
  // By the field when there is one: the head of the card is off the screen then.
  const alert = error && (
    <p className="err" role="alert">
      {error}
    </p>
  );
  const push = done ?? result.push;
  if (!push?.pr && (job.paused || job.in_sandbox)) return null; // it can still become another one
  const title = "GitHub";
  const off = conn !== "open";
  const card = (body: ReactNode, tone = "") => (
    <section className={`card push${tone}`} aria-label={title}>
      <h3>{title}</h3>
      {body}
    </section>
  );

  if (!push?.pr && (step === "pushing" || got.pushing))
    return card(
      <div role="status">
        <p>{t("jobs.push.doing")}</p>
        <p className="muted small">This can take a few minutes. It goes on when you close this page.</p>
      </div>,
    );
  if (push?.pr)
    return card(
      <p>
        {t("jobs.push.done", { branch: push.branch, repo: push.repo })} <Out to={push.pr.url}>{t("jobs.push.open", { n: push.pr.number })}</Out>
      </p>,
    );
  if (lost === got)
    return card(
      <p className="note" role="status">
        The connection was lost in the middle. What became of it shows here as soon as it is back.
      </p>,
      " warn",
    );
  if (step === "looking" || step === "plan")
    return card(
      <>
        {!asksPin && alert}
        {step === "looking" ? <p role="status">{t("jobs.push.checking")}</p> : plan ? <Plan plan={plan} finished={result.finished} /> : null}
        {asksPin ? (
          <Pin off={off} pushed={plan.pushed === true} onCancel={close} onSend={(pin) => void send(pin)}>
            {alert}
          </Pin>
        ) : (
          <>
            {plan?.ready && (
              <p className="note" role="alert">
                {problemText(plan.pin === "locked" ? "pin_locked" : "pin_missing")}
              </p>
            )}
            <div className="actions">
              <button
                disabled={off || step === "looking"}
                onClick={() => {
                  setError("");
                  void look();
                }}
              >
                {t("jobs.push.again")}
              </button>
              <button onClick={close}>{t(plan ? "common.close" : "common.cancel")}</button>
            </div>
          </>
        )}
      </>,
    );

  // `push` with nothing else in it: the core ended in the middle, and only GitHub knows. To compare with no base is with the default branch.
  const unknown = push && !push.pushed && !result.push_error;
  const why = result.push_error && problemText(result.push_error);
  return card(
    <>
      {silent ? (
        <p className="note">The connection was lost before the computer answered, and so far it knows of no new push. Look at it again before you retry.</p>
      ) : push?.pushed ? (
        <p className="note">
          {t("jobs.push.half", { branch: push.branch, repo: push.repo })} {why} <Out to={`https://github.com/${push.repo}/compare/${push.branch}?expand=1`}>{t("jobs.push.byHand")}</Out>
        </p>
      ) : why ? (
        <p className="err">The last try did not work. {why}</p>
      ) : unknown ? (
        <p className="note">The last push did not come to an end, so it is not known whether the branch arrived. Look again: that asks GitHub.</p>
      ) : (
        <p>Push this result to a branch of its own and open a draft pull request. You see first what would go there.</p>
      )}
      {!allowed ? (
        <p className="note">This project may not be used from the phone. To push from here, allow it in Studio: Settings, Phone.</p>
      ) : (
        <div className="actions">
          <button className="primary" disabled={off} onClick={() => void look()}>
            <LockIcon /> {unknown ? "Look again" : t("jobs.push")}
          </button>
        </div>
      )}
    </>,
    push || why ? " warn" : "",
  );
}

/** Asked every time. No password field: the phone would offer to keep it. */
function Pin({ off, pushed, onCancel, onSend, children }: { off: boolean; pushed: boolean; onCancel: () => void; onSend: (pin: string) => void; children: ReactNode }) {
  const [pin, setPin] = useState("");
  const ready = !off && pin.length >= PIN_MIN;
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSend(pin);
      }}
    >
      <label className="field">
        <span>PIN from Studio</span>
        <input className="pin" type="text" inputMode="none" pattern="[0-9]*" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={PIN_MAX} value={pin} onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))} />
      </label>
      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k) =>
          k === "" ? (
            <span key={k} />
          ) : k === "del" ? (
            <button key={k} type="button" className="icon" aria-label="Delete a digit" onClick={() => setPin((p) => p.slice(0, -1))}>
              <Delete size={26} strokeWidth={1.7} aria-hidden />
            </button>
          ) : (
            <button key={k} type="button" className="key" onClick={() => setPin((p) => (p + k).slice(0, PIN_MAX))}>
              {k}
            </button>
          ),
        )}
      </div>
      {children}
      <div className="actions">
        <button type="submit" className="primary" disabled={!ready}>
          {t(pushed ? "jobs.push.doPr" : "jobs.push.do")}
        </button>
        <button type="button" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

function Some<T>({ list, children }: { list: T[]; children: (x: T) => ReactNode }) {
  return (
    <ul>
      {list.slice(0, LIST).map((x, i) => (
        <li key={i}>{children(x)}</li>
      ))}
      {list.length > LIST && <li className="muted">{t("jobs.watch.more", { n: list.length - LIST })}</li>}
    </ul>
  );
}

function Plan({ plan, finished }: { plan: PhonePushPlan; finished: boolean }) {
  const { problem } = plan;
  return (
    <>
      {problem && (
        <div className="note" role="alert">
          {/* Only a push leaves GitHub's words in the job. */}
          <p>{problem === "github_failed" ? "GitHub refused to answer. Check it in Studio to see why." : problemText(problem)}</p>
          {problem === "phone_unpushed" && (
            <Some list={plan.unpushed}>
              {(c) => (
                <>
                  <code>{c.commit.slice(0, 7)}</code> <Said text={c.title} />
                </>
              )}
            </Some>
          )}
          {problem === "phone_runs" && <Some list={plan.runs}>{code}</Some>}
          {problem === "secrets" && (
            <Some list={plan.secrets}>
              {(s) => (
                <>
                  {s.file !== undefined ? code(s.line ? `${s.file}:${s.line}` : s.file) : s.commit ? t("jobs.push.inMessage", { commit: s.commit.slice(0, 7) }) : t("jobs.push.inText")} · {s.kind}
                </>
              )}
            </Some>
          )}
        </div>
      )}
      {plan.repo && problem !== "secrets" && (
        <dl>
          <dt>{t("jobs.push.repo")}</dt>
          <dd>
            {plan.repo} {plan.public && <strong className="note">{t("jobs.push.public")}</strong>}
          </dd>
          {plan.branch && plan.base && (
            <>
              <dt>{t("jobs.push.branch")}</dt>
              <dd>{code(plan.branch)}</dd>
              <dt>{t("jobs.push.into")}</dt>
              <dd>{code(plan.base)}</dd>
            </>
          )}
        </dl>
      )}
      {plan.ready && (
        <>
          {plan.pushed && <p>{t("jobs.push.onlyPr")}</p>}
          {!finished && <p className="note">{t("jobs.branch.unfinished")}</p>}
          {plan.more > 0 && <p>{t("jobs.push.more", { n: plan.more >= 200 ? "200+" : plan.more, base: plan.base ?? "" })}</p>}
          <details className="fold" open={plan.public}>
            <summary>{t("jobs.push.text")}</summary>
            <div>
              <strong>
                <Said text={plan.title ?? ""} />
              </strong>
              <p>
                <Said text={plan.body ?? ""} />
              </p>
            </div>
          </details>
          <p className="note">Where the changes show [REDACTED] here, and in files this page cannot show, GitHub gets the real content.</p>
          <p className="muted small">{t("jobs.push.ci")}</p>
        </>
      )}
    </>
  );
}
