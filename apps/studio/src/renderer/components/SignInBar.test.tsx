import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isSignedOut, setAis } from "../ais";
import type { AccountView, AiInfo } from "../types";
import { ModelMenu } from "./ModelMenu";
import { SignInBar } from "./SignInBar";

const noop = () => {};
const acc = (id: string): AccountView => ({ id, label: id.toUpperCase(), active: false });
const bar = (accounts: AccountView[], more: { switching?: boolean; error?: string } = {}) =>
  renderToStaticMarkup(<SignInBar cli="codex" accounts={accounts} onUseAccount={noop} onSignIn={noop} switching={false} error="" onFocusLost={noop} {...more} />);
const main = (html: string) => [...html.matchAll(/<button[^>]*perm-allow[^>]*>([^<]+)/g)].map((m) => m[1]);

describe("SignInBar (T-437.2)", () => {
  it("without a saved account, signing in is the way on", () => {
    expect(bar([])).toContain("Codex is not signed in.");
    expect(main(bar([]))).toEqual(["Sign in"]);
  });

  it("a saved account comes first; of several none is pushed", () => {
    expect(main(bar([acc("a")]))).toEqual(["Use A"]);
    expect(bar([acc("a")])).toContain(">Sign in<");
    const many = bar(["a", "b", "c", "d"].map(acc));
    expect(main(many)).toEqual([]);
    expect(many).toContain("Use C");
    expect(many).not.toContain("Use D");
  });

  it("says that it changes the account, and why it could not", () => {
    expect(bar([acc("a")], { switching: true }).match(/disabled=""/g)).toHaveLength(2);
    expect(bar([acc("a")], { error: "1 chat(s) are using codex" })).toContain("1 chat(s) are using codex");
  });
});

it("the picker marks an AI that is signed out, which can still be picked; the phone asks the same", () => {
  const ai = (id: string, more: Partial<AiInfo> = {}): AiInfo => ({ id, name: id.toUpperCase(), installed: true, features: {}, ...more });
  setAis({ ais: [ai("claude"), ai("codex", { signedOut: true })], default: "claude" });
  const html = renderToStaticMarkup(<ModelMenu models={[]} model="auto" cli="claude" onCli={noop} onModel={noop} onClose={noop} />);
  const codex = /<button[^>]*aria-label="CODEX"[^>]*>.*?<\/button>/.exec(html)![0];
  expect(codex).toContain("Not signed in");
  expect(codex).toContain("model-cli-verify");
  expect(codex).not.toContain("disabled");
  expect(html.match(/model-cli-verify/g)).toHaveLength(1);
  expect([isSignedOut("codex"), isSignedOut("claude"), isSignedOut("gone")]).toEqual([true, false, false]);
});
