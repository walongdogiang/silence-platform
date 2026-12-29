import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import type { ChatLine, Perm } from "../models";
import type { RunPhase } from "../runStatus";
import { ChatPane } from "./ChatPane";
import { StepsCard } from "./StepsCard";
import type { BackgroundTask } from "../types";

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
    expect(html).toContain("3 steps done");
    expect(html).toMatch(/<details(?![^>]* open)/);
  });
});

describe("what 5ilence measured (T-396)", () => {
  const work = [{ ms: 360_000, files: ["a.ts", "b.ts"], commands: [{ text: "pnpm test", ok: false }, { text: "pnpm dev" }] }, { ms: 5000 }, null];
  const html = (phase: RunPhase | null, doing?: string) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <StepsCard line={{ kind: "steps", steps, current: 1, intro: "I write it and test it.", work }} phase={phase} doing={doing} />
      </LangContext.Provider>,
    );

  it("shows the sentence, where it is, the time of each step and what it does now", () => {
    const h = html("working", "Editing b.ts");
    expect(h).toContain("I write it and test it.");
    expect(h).toContain("2/3 · 6m");
    expect([...h.matchAll(/class="steps-time">([^<]+)</g)].map((m) => m[1])).toEqual(["2/3 · 6m", "6m", "5s"]);
    expect(h).toContain("Editing b.ts");
    expect(html("awaiting_permission")).toContain("Waiting for your approval");
  });

  it("opens a step to what was done in it, with how each command ended", () => {
    const h = html(null);
    expect(h).toContain("Edited a.ts, b.ts");
    expect(h).toMatch(/Ran pnpm test<span class="bad"> failed/);
    expect(h).toContain("<div>Started pnpm dev in the background</div>");
    expect(h.match(/class="steps-more"/g)).toHaveLength(1);
    expect(h).toContain("step-mark paused");
  });

  it("runs no clock on once the turn is over, also when the core never said that it stopped", () => {
    const line = { kind: "steps" as const, steps, current: 1, work: [{ ms: 60_000 }, { ms: 5000, since: Date.now() - 50_000_000 }, null] };
    const html = renderToStaticMarkup(<StepsCard line={line} phase={null} />);
    expect([...html.matchAll(/class="steps-time">([^<]+)</g)].map((m) => m[1])).toEqual(["2/3 · 1m", "1m", "5s"]);
  });

  it("a list saved before has neither", () => {
    expect(card(1, "working")).not.toContain("steps-time");
    expect(card(1, "working")).not.toContain("steps-head");
  });
});

describe("the list of steps in a turn (T-348)", () => {
  const render = (lines: ChatLine[], o: { busy?: boolean; perm?: Perm; background?: BackgroundTask[] } = {}) =>
    renderToStaticMarkup(
      <LangContext.Provider value="en">
        <ChatPane lines={lines} plan={null} perm={o.perm ?? null} diff={null} sessionId="s" hasSession wsName="demo" busy={o.busy} background={o.background} onApprovePlan={noop} onShowDiff={noop} />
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

  it("says what still runs in the background once the turn is over (T-396)", () => {
    const background: BackgroundTask[] = [{ id: "1", kind: "command", title: "Wait for CI", since: 1 }];
    expect(render([...lines, { kind: "worked", ms: 1000, at: 1 }], { background })).toContain("Still running in the background: Wait for CI");
    expect(render(lines, { busy: true, background })).not.toContain("Wait for CI");
  });
});
