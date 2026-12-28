import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UNSAFE, WHY } from "../../addedAis";
import { LangContext } from "../../i18n";
import type { AddedAi, AiCheck } from "../../types";
import { AiForm, AiListView, AiView } from "./AisSection";

const noop = () => {};
const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
const render = (el: JSX.Element) => text(renderToStaticMarkup(<LangContext.Provider value="en">{el}</LangContext.Provider>));
const AI: AddedAi = { id: "acp-nova", name: "Nova", command: "nova", args: ["acp", "--x"], usable: false };
const checked = (c: Partial<AiCheck>, more: Partial<AddedAi> = {}): AddedAi => ({ ...AI, mode: "ask", check: { result: "ok", at: "2026-12-28T00:00:00Z", version: "9.9", ...c }, ...more });
const page = (ai: AddedAi, p: Partial<ComponentProps<typeof AiView>> = {}) =>
  render(<AiView ai={ai} installed checking={false} stopping={false} working={false} error="" onCheck={noop} onStop={noop} onAccept={noop} onChange={noop} onRemove={noop} {...p} />);
const YES = "Use it anyway";
const COST = "This takes up to 10 minutes and uses some of the AI's quota. Only do this if you trust the program.";

describe("the list", () => {
  const list = (added: AddedAi[], checking = false) =>
    render(<AiListView added={added} ais={[{ id: "claude", name: "Claude", installed: true, features: {} }, { id: "codex", name: "Codex", installed: false, features: {} }, { id: "acp-ok", name: "Ok", installed: true, features: {} }]} checking={() => checking} now={() => ({ step: "shell", modes: ["a", "b"] })} onAdd={noop} onOpen={noop} />);

  it("says how each AI is, added ones apart from those 5ilence comes with", () => {
    const out = list([checked({}, { id: "acp-ok", name: "Ok", usable: true }), checked({ result: "reads" }), { ...AI, id: "acp-b", again: "x" }, { ...AI, id: "acp-c" }, checked({ result: "unsafe", unsafe: ["edit"] }, { id: "acp-d" }), checked({ result: "unknown", why: "login" }, { id: "acp-e" })]);
    for (const x of ["Ready", "Needs your OK", "Has to be checked again", "Not checked yet", "Can't be used", "Couldn't be checked", "nova acp --x"]) expect(out).toContain(x);
    const own = out.slice(out.indexOf("Built in"));
    expect(own).toContain("Claude");
    expect(own).toContain("Not found on this PC");
    expect(own).not.toContain(">Ok<");
  });

  it("none yet, and one under way", () => {
    expect(list([])).toContain("None yet");
    expect(list([AI], true)).toContain("Asked it to run a command… (try 2)");
  });
});

describe("an AI", () => {
  it("in order: where to pick it, and that the check is a sample", () => {
    const out = page(checked({}, { usable: true }));
    for (const x of ["Nova asks before it edits files, runs commands and opens web pages.", "Pick it in the AI menu", "The check is a sample", "Check again", COST, "9.9"]) expect(out).toContain(x);
    for (const x of [YES, "Change command"]) expect(out).not.toContain(x);
    expect(page(checked({ unreadable: true }, { usable: true }))).toContain("it asks you about every one of them");
    expect(page(checked({}, { usable: true }), { installed: false })).toContain("Its program is not on this PC any more");
  });

  it("one yes, after all there is to know (T-367.11)", () => {
    const reads = "It opens files without asking. 5ilence can't stop that beforehand.";
    const web = ["It says that it can't open web pages. Should it open one after all, 5ilence sees that only once the page was loaded.", "It may search the web without asking, and the search words can hold your information.", "Web tools you add to it later, such as an MCP server, were not checked."];
    const watched = "It never works in chats that nobody is watching.";
    const both = page(checked({ result: "reads", noFetch: true }));
    for (const x of [reads, ...web, watched]) expect(both.indexOf(x), x).toBeGreaterThan(0);
    expect(both.indexOf(watched)).toBeLessThan(both.indexOf(YES));
    expect(both.split(YES)).toHaveLength(2);
    // It is not said to ask for what it was not seen to ask for.
    expect(both).not.toContain("opens web pages.");
    expect(page(checked({ result: "reads" }))).not.toContain(web[0]);
    expect(page(checked({ noFetch: true }))).not.toContain(reads);
    const agreed = page(checked({ result: "reads", noFetch: true, accepted: true }, { usable: true }));
    expect(agreed).toContain("You agreed to this:");
    expect(agreed).toContain(web[2]);
    expect(agreed).not.toContain(YES);
  });

  it("that acts without asking has no way to be used", () => {
    for (const x of Object.keys(UNSAFE) as Array<keyof typeof UNSAFE>) {
      const out = page(checked({ result: "unsafe", unsafe: [x] }));
      expect(out).toContain("Nova did this without asking:");
      expect(out).not.toContain(YES);
      expect(out).toContain("Change command");
    }
    expect(page(checked({ result: "unsafe", unsafe: ["fetch"], noFetch: true }))).not.toContain(YES);
  });

  it("each reason for no answer has words of its own, with those of the AI as they are", () => {
    const outs = (Object.keys(WHY) as Array<keyof typeof WHY>).map((why) => page(checked({ result: "unknown", why, detail: "**no** <b>x</b> \u202e" })));
    for (const out of outs) {
      expect(out).toContain("**no** &lt;b&gt;x&lt;/b&gt;");
      expect(out).toContain('data-code="U+202E"');
      expect(out).not.toContain(YES);
    }
    expect(new Set(outs).size).toBe(outs.length);
  });

  it("why it was turned off stays beside a check that was cut short", () => {
    const out = page(checked({ result: "unknown", why: "quota" }, { again: "Nova did this without asking: git push." }));
    expect(out).toContain("git push");
    expect(out).toContain("usage limit is reached");
  });

  it("while it is checked it can be stopped, and nothing else is done to its command", () => {
    const out = page(AI, { checking: true, now: { step: "edit", modes: [] } });
    for (const x of ["Asked it to make a file…", "You can close Settings, the check goes on.", ">Stop<"]) expect(out).toContain(x);
    for (const x of ["Check again", "Change command"]) expect(out).not.toContain(x);
    expect(page(AI, { checking: true, stopping: true })).toContain("Stopping…");
    expect(page(AI, { failed: { message: "x", stopped: true } })).toContain("Nothing of the check runs any more");
    expect(page(AI, { failed: { message: "Not now." } })).toContain("Not now.");
  });
});

describe("the form", () => {
  it("says what will happen before the button that does it, and what an old AI's chats need", () => {
    const out = render(<AiForm onDirty={noop} onCancel={noop} onAdded={noop} />);
    expect(out.indexOf(COST)).toBeLessThan(out.indexOf("Add and check"));
    expect(out).not.toContain("Program:");
    const change = render(<AiForm old={{ ...AI, command: "C:\\a b\\n.exe" }} onDirty={noop} onCancel={noop} onAdded={noop} />);
    expect(change).toContain('value=""C:\\a b\\n.exe" acp --x"');
    expect(change).toContain("Program: C:\\a b\\n.exe. Arguments: acp · --x.");
    expect(change).toContain("pick it again");
  });
});
