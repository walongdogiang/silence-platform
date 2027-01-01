// Both languages have every text (T-327.3), and no text of the phone app stands outside the tables.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatAgo } from "../renderer/components/MessageTime";
import { errorCopy } from "../renderer/errorCopy";
import { MSG_KEYS, type T, translate } from "../renderer/i18n";
import { jobHeadline, jobStatus, waitText } from "../renderer/jobs";
import { RETRY_LABEL } from "../renderer/runStatus";
import type { ErrorInfo } from "../renderer/types";
import { lang, riskTitle, rich, studioT, t, timeText } from "./i18n";
import { errorText, problemText, turnError } from "./jobErrors";
import { RpcError } from "./client";
import { STUDIO_VI, type StudioKey } from "./studioText";
import { TEXT } from "./text";

const PAIRS: Array<[key: string, en: string, vi: string]> = [
  ...Object.entries(TEXT).map(([k, [en, vi]]): [string, string, string] => [k, en, vi]),
  ...(Object.keys(STUDIO_VI) as StudioKey[]).map((k): [string, string, string] => [k, translate("en", k), STUDIO_VI[k]]),
];
const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort();

describe("the two languages", () => {
  it("name the same things in the same text", () => {
    expect(PAIRS.filter(([, en, vi]) => !en.trim() || !vi.trim()).map(([k]) => k)).toEqual([]);
    expect(PAIRS.filter(([, en, vi]) => String(vars(en)) !== String(vars(vi))).map(([k]) => k)).toEqual([]);
  });

  it("are two: what reads the same in both is a name", () => {
    const same = PAIRS.filter(([, en, vi]) => en === vi).map(([k]) => k);
    expect(same.sort()).toEqual(["jobs.event.say", "jobs.form.ai", "jobs.push.open", "jobs.tag.tests", "mode.accept_edits", "mode.auto", "mode.manual", "pr.one"]);
  });
});

describe("Studio's code on the phone", () => {
  it("asks only for texts that have a Vietnamese", () => {
    const asked = new Set<string>();
    const spy: T = (k, v) => (asked.add(k), translate("en", k, v));
    const after = (prefix: string) => MSG_KEYS.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split(".")[0]!);
    const NOW = Date.parse("2026-12-26T10:00:00Z");
    const at = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
    for (const step of after("jobs.step.")) jobStatus({ state: "running", step } as never, spy);
    for (const why of [undefined, "network", "overloaded"]) {
      jobStatus({ state: "running", step: "waiting", wait: { why, retry_at: at(1) } } as never, spy);
      for (const until of [undefined, at(1), at(9)]) waitText({ why, until, retry_at: at(2) } as never, {}, NOW, spy);
    }
    for (const state of after("jobs.state.")) jobStatus({ state } as never, spy);
    jobStatus({ state: "done", rescuing: true } as never, spy);
    for (const reason of [...after("jobs.end."), undefined]) for (const paused of [true, undefined]) jobHeadline({ state: "failed", reason, paused } as never, spy);
    for (const checks of ["passed", "failed"]) jobHeadline({ state: "done", checks } as never, spy);
    for (const k of Object.values(RETRY_LABEL)) spy(k);
    for (const ago of [0, 1, 50, 300]) formatAgo(NOW - ago * 3_600_000, NOW, "vi", spy);
    // What the phone shows of an error is its title and body.
    const shown = new Set<string>();
    for (const code of ["quota_exhausted", "auth_required", "verify_required", "rate_limited", "overloaded", "network", "api_error", "backend_not_found", "internal"] as const)
      for (const retryable of [true, false])
        for (const detail of ["", "resets 12pm", 'credential source "x"', 'credential source ""', "Settings → Accounts"])
          for (const cli of ["claude", undefined]) {
            const c = errorCopy({ code, retryable, detail, ...(cli ? { cli } : {}) } as ErrorInfo, (k, v) => (k.endsWith(".hint") || k.includes(".hint.") || k === "err.wait" || k.startsWith("err.AUTH_ACCOUNT.hint") ? "" : (shown.add(k), translate("en", k, v))));
            expect(c.title).toBeTruthy();
          }
    expect([...asked, ...shown].filter((k) => !(k in STUDIO_VI))).toEqual([]);
    expect(asked.size).toBeGreaterThan(40);
  });
});

describe("in Vietnamese", () => {
  beforeEach(async () => {
    const kept: Record<string, string> = {};
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) });
    vi.stubGlobal("document", { documentElement: {} });
    (await import("./i18n")).setLang("vi");
  });
  afterEach(async () => {
    (await import("./i18n")).setLang("en");
    vi.unstubAllGlobals();
  });

  it("speaks it, also through Studio's code", () => {
    expect(lang()).toBe("vi");
    expect(document.documentElement.lang).toBe("vi");
    expect(localStorage.getItem("silence.remote.lang")).toBe("vi");
    expect(t("home.next", { i: 1, n: 2 })).toBe("1 trên 2. Xem việc kế");
    expect(jobStatus({ state: "running", step: "checking" }, studioT)).toBe("Đang chạy lệnh kiểm");
    expect(studioT("jobs.title"), "Studio's own page").toBe("Away jobs");
    expect(formatAgo(0, 3 * 3_600_000, t("locale"), studioT)).toBe("3 giờ trước");
    expect([5_000, 720_000, 3_900_000].map(timeText)).toEqual(["5 giây", "12 phút", "1 giờ 05 phút"]);
    expect(riskTitle("PKG_INSTALL", "Cài package")).toBe("Cài package");
  });

  it("says why something was refused or failed", () => {
    expect(errorText(new RpcError("x", 1, "pin_wrong"))).toBe("Sai PIN.");
    expect(errorText(new RpcError("no such chat", 1))).toBe("Máy tính báo: no such chat");
    expect(problemText("ai_missing", "Codex")).toBe("Máy tính chưa cài Codex.");
    expect(problemText("toString")).toBe("Có lỗi trên máy tính. Xem thêm trong Studio.");
    expect(turnError({ text: "usage limit reached", info: { code: "quota_exhausted", retryable: false, detail: "", cli: "claude" } })).toBe("Claude đã hết hạn mức. Claude không còn lượt dùng trong khoảng thời gian này.");
    expect(turnError({ text: "verify failed" })).toBe("Có lỗi: verify failed");
    expect(turnError({ text: "messages from the phone to chats are off", info: { code: "chats_off", retryable: false, detail: "" } })).toBe("Đang tắt nhắn tin vào chat từ điện thoại. Bật trong Studio: Settings, Phone.");
  });

  it("puts an element into a sentence", () => {
    expect((rich("form.from", { branch: "main", title: "Fix" }) as Array<{ props: { children: unknown } }>).map((x) => x.props.children)).toEqual(["Bắt đầu từ ", "main", ": ", "Fix", ""]);
  });
});

it("in English a permission card has Studio's title for the risk: the core's words are Vietnamese", () => {
  expect(riskTitle("PKG_INSTALL", "Cài package")).toBe("Install a package");
  expect(riskTitle("NEW_CODE", "Mới")).toBe("Mới");
  expect(riskTitle(undefined, undefined)).toBe("");
});

// ---- No text outside the tables ----

const DIR = fileURLToPath(new URL(".", import.meta.url));
/** Names, not words. */
const NAMES = new Set(["5ilence", "GitHub", "https://github.com/", "/compare/", "?expand=1"]);
/** Attributes nobody reads or hears. */
const SILENT = /^(className|id|type|role|key|href|target|rel|src|inputMode|pattern|autoComplete|autoCapitalize|autoCorrect|enterKeyHint|lang|aria-(live|labelledby|current))$/;
const HEARD = /^(aria-label|placeholder|title|alt|aria-description)$/;

/** Texts in the code that a user could see: any word in the markup or in a spoken attribute; elsewhere what reads like words. */
function loose(name: string, code: string): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const say = (n: ts.Node, text: string) => {
    if (/\p{L}/u.test(text) && !NAMES.has(text.trim())) out.push(`${name}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${text.trim()}`);
  };
  const visit = (n: ts.Node, where: "code" | "markup" | "spoken", inFunction: boolean): void => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return;
    if (ts.isJsxText(n)) return say(n, n.text);
    if (ts.isJsxAttribute(n)) {
      const attr = n.name.getText();
      if (SILENT.test(attr) || !n.initializer) return;
      return visit(n.initializer, HEARD.test(attr) ? "spoken" : "code", inFunction);
    }
    if (ts.isJsxExpression(n) && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) return ts.forEachChild(n, (c) => visit(c, "markup", inFunction));
    if (ts.isCallExpression(n)) {
      const fn = n.expression.getText();
      if (/^(t|studioT|rich)$/.test(fn)) {
        if (!inFunction) out.push(`${name}: ${n.getText()} is read once, before the user picks a language`);
        return n.arguments.slice(1).forEach((a) => visit(a, "code", inFunction));
      }
      if (/(querySelector|matchMedia)(<.*>)?$/s.test(fn)) return;
      return ts.forEachChild(n, (c) => visit(c, "code", inFunction));
    }
    // What it is compared with, or picked by, is no text.
    if (ts.isBinaryExpression(n) && /^[!=]==?$/.test(n.operatorToken.getText())) return;
    if (ts.isConditionalExpression(n)) return visit(n.condition, "code", inFunction), visit(n.whenTrue, where, inFunction), visit(n.whenFalse, where, inFunction);
    const text = ts.isStringLiteralLike(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail ? (n as ts.LiteralLikeNode).text : null;
    if (text !== null && (where !== "code" || /^\p{Lu}\p{Ll}/u.test(text) || /\p{L}{2,}[,.:]? \p{L}/u.test(text) || text.includes("…"))) say(n, text);
    const inside = inFunction || ts.isFunctionLike(n);
    ts.forEachChild(n, (c) => visit(c, ts.isFunctionLike(n) || ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n) ? "code" : where, inside));
  };
  visit(file, "code", false);
  return out;
}

describe("no text of the phone app stands in the code", () => {
  it("is found when one does", () => {
    const bad = `const A = "Off"; const B = t("back"); const X = ({ n, on }) => <p title={on ? "on" : t("x")}>Hello {n} {on ? "yes" : ""}<i aria-label={\`Stop \${n}\`} className="a b" /></p>; const s = () => say("It went wrong");`;
    expect(loose("bad.tsx", bad).map((x) => x.replace(/^bad\.tsx:\d* ?/, ""))).toEqual(["Off", 't("back") is read once, before the user picks a language', "on", "Hello", "yes", "Stop", "It went wrong"]);
  });

  /** Not for the user: what a function is told, sends or stores; and errors that are caught where they are made. */
  const NOT_SHOWN = [/^client\.ts:\d+ (connection lost|not connected)$/, /^pairing\.ts:\d+ (status|not the core's answer)$/, /^pairing\.ts:\d+ Content-Type$/, /^notices\.ts:\d+ (Notification|PushManager)$/];
  it.each(readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^(text|studioText|i18n)\.ts$/.test(f)))("%s", (f) => {
    expect(loose(f, readFileSync(DIR + f, "utf8")).filter((x) => !NOT_SHOWN.some((r) => r.test(x)))).toEqual([]);
  });
});
