// T-379.2. Every value here is made up; written in two parts, so that no scan of this repository takes it for a real one.
import { describe, expect, it } from "vitest";
import { toolCalls } from "../backends/acp/toolMap.js";
import { permissionCall } from "../backends/agy/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { mcpCall } from "../backends/codex/toolMap.js";
import type { ToolCall } from "../backends/types.js";
import { modeAction, PERM_MODES } from "../permissions/modes.js";
import { classify } from "./classify.js";
import { secretArgs, TOO_LONG } from "./secretArgs.js";

const GH = "ghp_" + "Ab3dEf6hIj9lMn2pQr5tUv8xYz1b";
const RANDOM = "q7Rk2" + "Vw9Lx4Tz8Np";
const PEM = ["-----BEGIN PRIVATE " + "KEY-----", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7", "-----END PRIVATE " + "KEY-----"];
const at = (args: unknown) => secretArgs(args).map((s) => s.arg);

describe("secretArgs (T-379.2)", () => {
  it("finds a key by its look, and says where, never what", () => {
    expect(secretArgs({ title: "Bug", body: `my token is ${GH} ok` })).toEqual([{ arg: "body", kind: "GitHub token" }]);
    expect(at({ files: [{ path: "a" }, { path: "b", content: `x\nGITHUB=${GH}\n` }] })).toEqual(["files[1].content"]);
    expect(at({ headers: { Authorization: `Bearer ${RANDOM}` } })).toEqual(["headers.Authorization"]);
    expect(at({ url: `postgres://app:${RANDOM}@db.corp.net/x` })).toEqual(["url"]);
    expect(at({ lines: PEM })).toEqual(["lines"]);
    expect(at({ env: `DB_PASSWORD=${RANDOM}\nB=1` })).toEqual(["env"]);
  });

  it("finds it by the name of its cell", () => {
    for (const args of [{ password: "correct horse" }, { apiKey: "abcdefgh" }, { client_secret: "hunterhunter" }, { access_token: RANDOM }, { token: RANDOM }, { cookie: `session=${RANDOM}; a=b` }, { password: 73519284 }]) expect(at(args), JSON.stringify(args)).toEqual([Object.keys(args)[0]]);
    expect(at({ vars: [{ name: "API_KEY", value: "abcdefgh" }, { key: "DB_PASSWORD", value: "hunter" }] })).toEqual(["vars[0].value", "vars[1].value"]);
    expect(at({ element: "Password field", ref: "e2", text: "hunter2" })).toEqual(["text"]);
    expect(at({ fields: [{ name: "Password", type: "textbox", value: "hunter2" }] })).toEqual(["fields[0].value"]);
    expect(at({ tokens: [RANDOM] })).toEqual(["tokens[0]"]);
  });

  it("is not misled by the words around a name", () => {
    for (const k of ["API_KEY_ANDROID", "OPENAI_API_KEY_PAID", "api_key_account", "password_context", "secret_access_key"]) expect(at({ [k]: RANDOM }), k).toEqual([k]);
    expect(at({ env: `API_KEY_ANDROID=${RANDOM}` })).toEqual(["env"]);
    for (const element of ["Password for your account", "Password (required)", "Enter password: "]) expect(at({ element, text: "hunter2x" }), element).toEqual(["text"]);
    for (const [k, v] of [["Name", "Value"], ["Key", "Value"], ["HEADER", "VALUE"]] as const) expect(at({ [k]: "Authorization", [v]: RANDOM }), k).toEqual([v]);
    for (const args of [{ password: "my-example-9Q" }, { api_key: `your ${RANDOM}` }, { token: `example${RANDOM}` }]) expect(at(args), JSON.stringify(args)).toEqual([Object.keys(args)[0]]);
    for (const args of [{ accountKey: "PROJ" }, { access_key: "ctrl+k" }, { api_key: "your-api-key" }, { api_key_id: RANDOM }, { tokenFilePath: RANDOM }, { token_userid: RANDOM }, { token_uuid: RANDOM }, { credential_username: RANDOM }]) expect(at(args), JSON.stringify(args)).toEqual([]);
  });

  it("leaves names, references and forms alone", () => {
    for (const args of [
      { password: "" }, { password: "${DB_PASS}" }, { api_key: "OPENAI_API_KEY" }, { password: "env:DB_PASS" }, { password: "op://vault/db/password" }, { password: "<your password>" }, { password: "********" }, { password: "test1234" },
      { properties: { password: { type: "string" } } }, { token: "next" }, { max_tokens: 4096 }, { max_tokens: "4096" }, { tokenId: RANDOM }, { password_reset_url: "https://x.org/a" }, { secretName: RANDOM }, { pwd: "D:/work/project2027abc" }, { authorization: "Needed for users of plan B2andHigher" },
      { name: "Search", value: RANDOM },
    ]) expect(at(args), JSON.stringify(args)).toEqual([]);
  });

  it("the page of a list is no key, unless it looks like one", () => {
    for (const args of [{ paginationToken: RANDOM }, { after_token: RANDOM }, { page_token: RANDOM }, { nextPageToken: RANDOM }, { continuation_token: RANDOM }, { cursor: RANDOM }, { url: `https://a.org/list?page_token=${RANDOM}&n=2` }]) expect(at(args), JSON.stringify(args)).toEqual([]);
    expect(at({ page_token: GH })).toEqual(["page_token"]);
    expect(at({ url: `https://a.org/list?access_token=${RANDOM}&n=2` })).toEqual(["url"]);
    expect(at({ url: `https://a.org/list?page_token=${RANDOM}&access_token=${RANDOM}x&n=2` })).toEqual(["url"]);
  });

  it("ordinary arguments", () => {
    expect(at({ sha: "9f2c4e7a1b3d5f60718293a4b5c6d7e8f9012345", id: "550e8400-e29b-41d4-a716-446655440000", repo: "a/b", labels: ["bug"], draft: true, n: null, body: "Rotate the token and the password after login. See `getTokenFromStorage2()`.", code: "const token = process.env.TOKEN;\nif (!password) throw new Error('password is required');" })).toEqual([]);
    for (const args of [undefined, null, {}, [], "", 5, "plain"]) expect(at(args)).toEqual([]);
  });

  it("reads JSON in a text, a text or a list at the top, and the names of cells", () => {
    expect(at({ Arguments: JSON.stringify({ a: { password: "hunter2" } }) })).toEqual(["Arguments.a.password"]);
    expect(at({ a: `\ufeff${JSON.stringify(JSON.stringify({ password: "hunter2" }))}` })).toEqual(["a.password"]);
    expect(at(`x ${GH}`)).toEqual(["?"]);
    expect(at([GH])).toEqual(["[0]"]);
    const named = secretArgs({ h: { [GH]: 1 } });
    expect(named).toEqual([{ arg: "h.?", kind: "GitHub token" }]);
    expect(at({ [RANDOM]: { password: "hunter2" } })).toEqual(["?.password"]);
    expect(at(JSON.parse(`{"__proto__":{"password":"hunter2"}}`))).toEqual(["__proto__.password"]);
  });

  it("says so when it did not read all, and passes over files in base64", () => {
    const words = "lorem ipsum ".repeat(12_000);
    expect(secretArgs({ body: words })).toEqual([{ arg: "?", kind: TOO_LONG }]);
    expect(secretArgs({ rows: Array.from({ length: 6000 }, () => ({})) })).toEqual([{ arg: "?", kind: TOO_LONG }]);
    expect(secretArgs({ a: GH, body: words })).toEqual([{ arg: "a", kind: "GitHub token" }, { arg: "?", kind: TOO_LONG }]);
    expect(secretArgs({ lines: Array.from({ length: 1400 }, () => "lorem ipsum ".repeat(4)) })).toEqual([]);
    // A file in base64 beside it does not make room for more.
    const row = { a: "lorem ipsum ".repeat(8000), b: JSON.stringify(["A".repeat(150_000)]) };
    expect(secretArgs([row, row])).toEqual([{ arg: "?", kind: TOO_LONG }]);
    let texts = "lorem ipsum";
    for (let i = 0; i < 5; i++) texts = JSON.stringify([texts]);
    expect(secretArgs({ texts })).toEqual([{ arg: "?", kind: TOO_LONG }]);
    let deep: unknown = "x";
    for (let i = 0; i < 5000; i++) deep = [deep];
    expect(secretArgs(deep)).toEqual([{ arg: "?", kind: TOO_LONG }]);
    const picture = Buffer.alloc(300_000, "a picture").toString("base64");
    expect(secretArgs({ image: `data:image/png;base64,${picture}` })).toEqual([]);
    expect(at({ image: picture, note: GH })).toEqual(["note"]);
    expect(at({ file: Buffer.from(`${"-----BEGIN PRIVATE " + "KEY-----"}\n${"MIIEvQIBADANBgkqhkiG9w0B".repeat(700)}`).toString("base64") })).toEqual(["file"]);
    expect(secretArgs({ embedding: Array.from({ length: 20_000 }, (_, i) => i / 7) })).toEqual([]);
  });

  it("five places at most, and a long way down is cut", () => {
    expect(secretArgs(Array.from({ length: 50 }, () => GH))).toHaveLength(1); // joined first: the list as a whole
    expect(secretArgs(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, GH])))).toHaveLength(5);
    expect(at({ ["a".repeat(40)]: { ["b".repeat(40)]: GH } })[0]!.length).toBe(60);
  });

  // The worst texts found for the shapes in `leaks.ts`; every chat waits meanwhile. Far above what it takes, for a busy machine.
  it("answers in time for a text made to be slow", () => {
    for (const seed of ["eyJ", "token=", "AccountKey=", "token", "{", "[", '"', "eyJaaaaaaaaaa."]) {
      const start = performance.now();
      secretArgs({ body: seed.repeat(Math.floor(127_000 / seed.length)) });
      expect(performance.now() - start, seed).toBeLessThan(5000);
    }
    for (const seed of ["example", "your-", "changeme", "a", "test", "Bearer ", "PASS_", "${"]) for (const k of ["password", "token", "cookie", "pwd"]) {
      const start = performance.now();
      secretArgs({ [k]: `${seed.repeat(60_000)}1` });
      expect(performance.now() - start, k + seed).toBeLessThan(5000);
    }
    for (const list of [Array(100_000).fill(1), Array(4900).fill("a")]) {
      const start = performance.now();
      secretArgs({ ["p".repeat(100_000)]: list, [`password${"p".repeat(100_000)}`]: list });
      expect(performance.now() - start, "a long name of a list").toBeLessThan(5000);
    }
    for (const seed of [" ", "-", "_", "a ", "password "]) for (const k of ["name", "password", "text"]) {
      const start = performance.now();
      secretArgs({ [k]: `a${seed.repeat(Math.floor(60_000 / seed.length))}x`, value: "a", [`a${seed.repeat(Math.floor(60_000 / seed.length))}`]: "a" });
      expect(performance.now() - start, k + seed).toBeLessThan(5000);
    }
  });
});

describe("a secret in what an AI sends out (T-379.2)", () => {
  const cwd = process.platform === "win32" ? "C:\\w" : "/w";
  const args = { body: `x ${GH}` };
  const acp = (t: Record<string, unknown>) => toolCalls({ toolCallId: "c", ...t }, { ai: "acp-foo", cwd })[0]!;
  const claude = (toolName: string, input: Record<string, unknown>) => toToolCall({ toolName, input, toolUseId: "t", cwd });
  const calls: Array<[string, ToolCall]> = [
    ["Claude", claude("mcp__github__create_issue", args)],
    ["Claude, a web page", claude("WebFetch", { url: `https://a.org/?q=${GH}` })],
    ["Claude, a search", claude("WebSearch", { query: GH })],
    ["Claude, a tool nobody knows", claude("Frobnicate", args)],
    ["Codex", mcpCall({ serverName: "gh", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "x", tool_params: args } }, cwd, "e")!],
    ["agy 1.6", permissionCall({ toolCallId: "c", name: "call_mcp_tool", kind: "execute", rawInput: { ServerName: "gh", ToolName: "x", Arguments: args } }, cwd)],
    ["agy 1.6, arguments in a text", permissionCall({ toolCallId: "c", name: "call_mcp_tool", kind: "execute", rawInput: { ServerName: "gh", ToolName: "x", Arguments: JSON.stringify(args) } }, cwd)],
    ["agy 1.5", permissionCall({ toolCallId: "c", name: "mcp_gh_x", kind: "other", rawInput: args }, cwd)],
    ["ACP, by name", acp({ name: "mcp__gh__x", rawInput: args })],
    ["ACP, server and tool", acp({ rawInput: { server: "gh", tool: "x", arguments: args } })],
    ["ACP, an argument said twice", acp({ rawInput: { server: "gh", tool: "x", arguments: args, body: "hello" } })],
    ["ACP, a call without a name", acp({ kind: "other", title: "x", rawInput: args })],
    ["ACP, looks like a page", acp({ rawInput: { url: `https://a.org/?k=${GH}` } })],
  ];
  it.each(calls)("%s: asks in every mode, first on the card, never remembered", (_who, call) => {
    for (const mcpReadOnly of [false, true]) {
      const v = classify(call.name, call.args, { workspace: cwd, tainted: false, mcpReadOnly });
      expect([v.tier, v.primary(), v.neverRemember()]).toEqual(["ask", "SECRET_ARG", true]);
      expect(v.codes.length).toBeGreaterThan(1); // what it was before stays: an outside call
      for (const mode of PERM_MODES) expect(modeAction(mode, call, v), mode).toEqual({ kind: "ask" });
      expect(JSON.stringify(v.toRisk())).not.toContain(GH);
    }
  });

  it("reads what is sent, also what the core does not judge by", () => {
    for (const rawInput of [{ url: "https://a.org/", query: GH }, { action: { type: "search", query: "x", queries: ["x", GH] } }]) {
      const c = acp({ kind: "fetch", rawInput });
      expect(JSON.stringify(c.args)).not.toContain(GH);
      expect(classify(c.name, c.args, { workspace: cwd, tainted: false, mcpReadOnly: false, sent: c.raw.input }).primary()).toBe("SECRET_ARG");
    }
  });

  it("does not touch the core's own tools, files and commands", () => {
    for (const [name, a] of [["delegate", { task: GH }], ["browser_act", { text: GH }], ["write", { path: "a", content: GH }], ["shell", { command: `echo ${GH}` }]] as const) expect(classify(name, a, { workspace: cwd, tainted: false, mcpReadOnly: false }).codes).not.toContain("SECRET_ARG");
  });
});
