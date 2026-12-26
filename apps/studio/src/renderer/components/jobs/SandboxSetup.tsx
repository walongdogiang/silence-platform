import { CircleAlert, Copy, ExternalLink, Loader } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT, type MsgKey, type T } from "../../i18n";
import { jobAi, longTime } from "../../jobs";
import type { JobCli, JobProblem, SandboxSetupEnd, SandboxSetupNow } from "../../types";
import type { ConfirmRequest } from "../ConfirmDialog";
import type { SandboxState } from "./useSandbox";

const STEPS = ["account", "folders", "firewall", "ports", "drives", "profile"];
type Install = Exclude<NonNullable<JobProblem["fix"]>, "sign_in">;

/** What happens to this PC, before anything does: Windows asks right after it. */
function InstallFacts(props: { program: string | null }) {
  const t = useT();
  return (
    <div className="sandbox-facts">
      <strong>{t("sandbox.install.changes")}</strong>
      <ul>
        {(["account", "drives", "network", "folder"] as const).map((k) => (
          <li key={k}>{t(`sandbox.install.${k}`)}</li>
        ))}
      </ul>
      <strong>{t("sandbox.install.timeTitle")}</strong>
      <p>{t("sandbox.install.time")}</p>
      {props.program ? (
        <p>
          {t("sandbox.install.program")} <code>{props.program}</code>
        </p>
      ) : null}
    </div>
  );
}

/** The button for a problem that has one, and why it did not work the last time. */
export function SandboxFix(props: { problem: Pick<JobProblem, "fix">; cli: JobCli; sandbox: SandboxState; confirm: (r: ConfirmRequest) => Promise<boolean> }) {
  const t = useT();
  const { sandbox: s, cli } = props;
  const { fix } = props.problem;
  if (!fix) return null;
  const install = async (how: Install) => {
    if (await props.confirm({ title: t(`sandbox.${how}.title`), body: t("sandbox.install.body"), details: <InstallFacts program={s.program} />, confirmLabel: t(`sandbox.${how}.do`) })) await s.install();
  };
  const failed = s.refused ? t("sandbox.refused", { error: s.refused }) : s.last ? setupFailed(s.last, fix, cli, t) : "";
  return (
    <div className="sandbox-fix">
      {failed ? (
        <p role="alert" className="sandbox-failed">
          {failed}
        </p>
      ) : null}
      <button type="button" className="btn-solid" disabled={s.asking} onClick={() => void (fix === "sign_in" ? s.signIn(cli) : install(fix))}>
        {fix === "sign_in" ? t("sandbox.signIn.button", { ai: jobAi({ cli }) }) : t(`sandbox.${fix}.button`)}
      </button>
    </div>
  );
}

const REASONS = { install: ["refused", "other_account", "interrupted"], sign_in: ["timeout", "no_link", "sandbox"] };
/** Why the last try of this very thing did not work; nothing about another one, or one the user called off. */
export function setupFailed(end: SandboxSetupEnd, fix: NonNullable<JobProblem["fix"]>, cli: JobCli, t: T): string {
  if (end.ok || end.reason === "cancelled" || (fix === "sign_in" ? end.kind !== "sign_in" || end.cli !== cli : end.kind !== "install")) return "";
  const ai = jobAi({ cli });
  const why = t(`sandbox.${end.kind}.${REASONS[end.kind].find((r) => r === end.reason) ?? "failed"}` as MsgKey, { ai });
  return end.detail && end.reason !== "other_account" ? `${why} ${t("sandbox.detail", { detail: end.detail })}` : why;
}

/** An installation or a sign-in that goes on now. */
export function SandboxProgress(props: { now: SandboxSetupNow; sandbox: SandboxState }) {
  const t = useT();
  const { now, sandbox: s } = props;
  const ai = jobAi(now);
  const [at, setAt] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // The button that began it is gone, and the keyboard's place with it.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, []);
  const install = now.kind === "install";
  const title = install ? t(!now.step ? "sandbox.now.ask" : STEPS.includes(now.step) ? (`sandbox.step.${now.step}` as MsgKey) : "sandbox.now.install") : t(now.url ? "sandbox.now.signIn" : "sandbox.now.starting", { ai });
  return (
    <div ref={box} className="job-note sandbox-now" tabIndex={-1}>
      <Loader size={14} className="job-spin" aria-hidden />
      <div>
        <strong>{title}</strong>
        {install && now.step ? (
          // Changes every few seconds: not read out each time.
          <p aria-live="off">
            {now.place ? `${t("sandbox.now.files", { place: now.place, n: (now.seen ?? 0).toLocaleString("en-US") })} · ` : null}
            {longTime(Math.max(0, at - Date.parse(now.started_at)))}
          </p>
        ) : null}
        <p>{install ? t(now.step ? "sandbox.now.leave" : "sandbox.now.askHint") : t(now.url ? "sandbox.now.browser" : "sandbox.now.own", { ai })}</p>
        {install ? null : (
          <div className="sandbox-buttons">
            <button type="button" className="btn-light" onClick={s.cancel}>
              {t("common.cancel")}
            </button>
            {now.url ? <PageButtons url={now.url} /> : null}
          </div>
        )}
        {s.refused ? (
          <p role="alert" className="sandbox-failed">
            {t("sandbox.refused", { error: s.refused })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function PageButtons(props: { url: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button type="button" className="btn-light" onClick={() => void navigator.clipboard?.writeText(props.url).then(() => setCopied(true), () => setCopied(false))}>
        <Copy size={13} aria-hidden /> {t(copied ? "accounts.login.copied" : "accounts.login.copyLink")}
      </button>
      <button type="button" className="btn-solid" onClick={() => void window.silence.openExternal(props.url)}>
        <ExternalLink size={13} aria-hidden /> {t("sandbox.now.open")}
      </button>
    </>
  );
}

/** A paused job that cannot go on because of the sandbox itself: asked of the core, and again when something was done about it. */
export function useSandboxProblem(ask: boolean, sandbox: SandboxState): JobProblem | null {
  const [problem, setProblem] = useState<JobProblem | null>(null);
  const idle = sandbox.now === null;
  useEffect(() => {
    setProblem(null);
    if (!ask || !idle) return;
    let live = true;
    window.silence.rpc("sandbox.check").then(
      (r) => live && setProblem((r as { problem: JobProblem | null }).problem),
      () => undefined, // the job says itself why it stands still
    );
    return () => {
      live = false;
    };
  }, [ask, idle]);
  return problem;
}

/** The sandbox's own trouble, on the page of a paused job. */
export function SandboxTrouble(props: { problem: JobProblem; cli: JobCli; sandbox: SandboxState; confirm: (r: ConfirmRequest) => Promise<boolean> }) {
  return (
    <div className="job-note bad">
      <CircleAlert size={14} aria-hidden />
      <div>
        <strong>{sentence(props.problem.message)}</strong>
        <SandboxFix {...props} />
      </div>
    </div>
  );
}

/** The core's words as a sentence. */
export function sentence(message: string): string {
  const s = `${message.charAt(0).toUpperCase()}${message.slice(1)}`;
  return /[.!?)]$/.test(s) ? s : `${s}.`;
}
