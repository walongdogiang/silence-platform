import { describe, expect, it } from "vitest";
import { argsOf, cleanValue, formOf, inputOf, keepsValue, placeChanged, sentence, statusOf, type ServerForm, type VarRow } from "./mcp";
import type { McpServerView } from "./types";

const base = { id: "a", name: "files", revision: 1, enabled: true, approved: true, tools: 2, allowed: [] };
const stdio: McpServerView = { ...base, type: "stdio", command: "npx", args: ["-y", "x@1.0.0"], vars: [{ name: "KEY", secret: true }, { name: "MODE", secret: false, value: "fast" }] };
const http: McpServerView = { ...base, type: "http", origin: "https://h.example", vars: [{ name: "Authorization", secret: true }] };
const row = (r: Partial<VarRow>): VarRow => ({ key: 9, name: "N", secret: true, initial: "", ...r });
/** The fields of the page: what they began with, or what was typed. */
const fields = (f: ServerForm, typed: Record<number, string> = {}) => (key: number) => typed[key] ?? f.vars.find((v) => v.key === key)!.initial;

describe("what Save sends", () => {
  it("leaves out the value of a kept secret, so the core keeps it, and never knows it", () => {
    const f = formOf(stdio);
    expect(JSON.stringify(f)).not.toContain('"KEY","secret":true,"value"');
    expect(inputOf(f, fields(f))).toEqual({ input: { id: "a", name: "files", type: "stdio", command: "npx", args: ["-y", "x@1.0.0"], vars: [{ name: "KEY", secret: true }, { name: "MODE", secret: false, value: "fast" }] } });
    expect(inputOf(f, fields(f, { 0: "new\n" }))).toMatchObject({ input: { vars: [{ name: "KEY", secret: true, value: "new" }, {}] } });
  });

  it("asks for a value that is not there: a new one, another name, a secret that is to be shown, a cleared one", () => {
    const f = formOf(stdio);
    const but = (n: Partial<VarRow>, i = 0) => ({ ...f, vars: f.vars.map((v, k) => (k === i ? { ...v, ...n } : v)) });
    for (const [g, typed] of [[but({ name: "OTHER" }), {}], [but({ secret: false }), {}], [f, { 1: "" }], [{ ...f, vars: [row({})] }, {}]] as Array<[ServerForm, Record<number, string>]>) expect(inputOf(g, fields(g, typed))).toHaveProperty("missing");
    // A row nobody wrote in is none.
    expect(inputOf({ ...f, vars: [row({ name: " " })] }, () => "\n")).toMatchObject({ input: { vars: [] } });
    expect([keepsValue(f.vars[0]!), keepsValue(row({ saved: { name: "N", secret: false } }))]).toEqual([true, false]);
  });

  it("an address is only sent when one was typed, and is never filled in", () => {
    const f = formOf(http);
    expect(f.url).toBe("");
    expect(inputOf(f, fields(f))).toEqual({ input: { id: "a", name: "files", type: "http", vars: [{ name: "Authorization", secret: true }] } });
    expect(inputOf({ ...f, url: " https://b.example/x " }, fields(f))).toMatchObject({ input: { url: "https://b.example/x" } });
  });
});

it("another program, argument or address is another place; a pasted empty line is not", () => {
  const f = formOf(stdio);
  expect(placeChanged({ ...f, args: `${f.args}\r\n\n` }, stdio)).toBe(false);
  for (const g of [{ ...f, command: "uvx" }, { ...f, args: "-y" }, { ...f, type: "http" as const }]) expect(placeChanged(g, stdio)).toBe(true);
  expect([placeChanged(formOf(http), http), placeChanged({ ...formOf(http), url: "x" }, http), placeChanged(f)]).toEqual([false, true, false]);
});

it("arguments keep their spaces; a PEM key its line breaks", () => {
  expect(argsOf("-y\r\n\n a b \n")).toEqual(["-y", " a b "]);
  const pem = "-----BEGIN KEY-----\nabc\n-----END KEY-----\n";
  expect([cleanValue(pem), cleanValue("k\r\n\n"), cleanValue(" k ")]).toEqual([pem, "k", " k "]);
});

it("status and sentences", () => {
  expect([stdio, { ...stdio, enabled: false }, { ...stdio, approved: false }, { ...stdio, approved: false, changed: true as const }].map(statusOf)).toEqual(["on", "off", "new", "changed"]);
  expect([sentence(new Error("the command is empty")), sentence("Done."), sentence("")]).toEqual(["The command is empty.", "Done.", ""]);
});
