import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { ChatLine, Perm } from "../models";
import { ChatPane } from "./ChatPane";

const noop = () => {};
const long = "x".repeat(60);
const lines: ChatLine[] = [
  { kind: "user", text: "do it" },
  { kind: "worked", ms: 1, at: 1, replies: { id: "a", items: ["Merge <b>it</b>", "Not yet", long] } },
  { kind: "token", text: "Merge it?" },
];
const render = (o: { lines?: ChatLine[]; busy?: boolean; plan?: string; perm?: Perm; off?: boolean } = {}) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <ChatPane lines={o.lines ?? lines} plan={o.plan ?? null} perm={o.perm ?? null} diff={null} sessionId="s" hasSession wsName="demo" busy={o.busy} onApprovePlan={noop} onShowDiff={noop} onReply={o.off ? undefined : noop} />
    </LangContext.Provider>,
  );
const buttons = (html: string) => [...(html.split('class="reply-row"')[1] ?? "").matchAll(/<button type="button" class="perm-btn ([\w-]+)">(.*?)<\/button>/g)].map((m) => [m[1], m[2]]);

describe("quick replies under the last answer (T-390)", () => {
  it("are plain text, whole, the first one white", () => {
    expect(buttons(render())).toEqual([["perm-allow", "Merge &lt;b&gt;it&lt;/b&gt;"], ["perm-ghost", "Not yet"], ["perm-ghost", long]]);
    expect(render()).toContain('role="group" aria-label="Quick replies"');
  });

  it("are not there while the chat works, waits for something else or cannot be written to, nor under an older answer", () => {
    const perm: Perm = { session_id: "s", request_id: "r", name: "Bash", reason: "", input: { command: "npm test" } };
    for (const o of [{ busy: true }, { plan: "# Plan" }, { perm }, { off: true }, { lines: [...lines, { kind: "user", text: "wait" } as ChatLine] }]) expect(render(o)).not.toContain("reply-row");
  });
});
