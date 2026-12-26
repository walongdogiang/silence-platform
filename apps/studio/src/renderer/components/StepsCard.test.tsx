import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { ChatLine, Perm } from "../models";
import type { RunPhase } from "../runStatus";
import { ChatPane } from "./ChatPane";
import { StepsCard } from "./StepsCard";

const noop = () => {};
const steps = ["Read the code", "Write it", "Test it"];
const card = (current: number, phase: RunPhase | null) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <StepsCard line={{ kind: "steps", steps, current }} phase={phase} />
    </LangContext.Provider>,
  );
const states = (html: string) => [...html.matchAll(/role="img" aria-label="([^"]+)"/g)].map((m) => m[1]);

describe("StepsCard (T-348)", () => {
  it("shows what is done, what runs and what is left", () => {
    const html = card(1, "working");
    expect(states(html)).toEqual(["Done", "In progress", "Not started"]);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain("steps-ring");
    expect(html).not.toContain("Last update");
  });

  it("the running step waits for the user while a card is open, and stands still while it stops", () => {
    const waiting = card(1, "awaiting_permission");
    expect(states(waiting)[1]).toBe("Waiting for approval");
    expect(waiting).toContain("lucide-circle-alert");
    const asked = card(1, "awaiting_answer");
    expect(states(asked)[1]).toBe("Waiting for your answer");
    expect(asked).toContain("lucide-message-circle-question");
    expect(card(1, "stopping")).not.toContain("steps-ring");
  });

  it("a list that was not finished says how far it was last told, and marks nothing more as done", () => {
    const html = card(1, null);
    expect(states(html)).toEqual(["Done", "Not reported as done", "Not started"]);
    expect(html).toContain("Last update: step 2 of 3");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("aria-current");
  });

  it("folds into one line once all is done and the turn is over, not before", () => {
    expect(card(3, "working")).not.toContain("<details");
    const html = card(3, null);
    expect(html).toContain("3/3 steps");
    expect(html).toMatch(/<details(?![^>]* open)/);
  });
});

describe("the list of steps in a turn (T-348)", () => {
  const render = (lines: ChatLine[], o: { busy?: boolean; perm?: Perm } = {}) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatPane lines={lines} plan={null} perm={o.perm ?? null} diff={null} sessionId="s" hasSession wsName="demo" busy={o.busy} onApprovePlan={noop} onShowDiff={noop} />
      </LangContext.Provider>,
    );
  const lines: ChatLine[] = [{ kind: "user", text: "go" }, { kind: "token", text: "Cart read." }, { kind: "token", text: "Now the tests." }, { kind: "steps", steps, current: 1 }];

  it("stands under the answer, whose parts stay apart", () => {
    const html = render(lines, { busy: true });
    expect(html).not.toContain("Cart read.Now");
    expect(html.indexOf("Now the tests.")).toBeLessThan(html.indexOf("steps-card"));
    expect(html).toContain("steps-ring");
  });

  it("follows the turn: waiting with a permission card, last told once it ended", () => {
    const perm: Perm = { session_id: "s", request_id: "r", name: "Bash", reason: "", input: { command: "x" }, risk: { tier: "ask", reasons: [] } };
    expect(states(render(lines, { busy: true, perm }))).toContain("Waiting for approval");
    expect(render([...lines, { kind: "worked", ms: 1000, at: 1 }])).toContain("Last update: step 2 of 3");
  });
});
