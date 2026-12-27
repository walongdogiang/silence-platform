// No code of the core decides by the name of an AI (T-367.2): it asks `AiList` what the AI can do. A new place that names one fails here.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("..", import.meta.url));
/** The adapters themselves; saved accounts and away jobs, which each need a part of their own per AI (`BuiltInCli`); helpers of tests. */
const OWN = ["backends", "accounts", "jobs", "testing"];

/** `file::function` (the outermost one, or the constant) → why it may name an AI, or load the code of an adapter. */
const ALLOWED: Record<string, string> = {
  "core.ts::import": "makes the adapters",
  "core.ts::createCoreWithSessions": "makes the adapters and the gates of their accounts; `job.*` (away jobs: three AIs)",
  "core.ts::jobCli": "away jobs: three AIs, Claude when an old client names none",
  "store/chatLog.ts::OLD_RECORD_CLI": "records from when Claude was the only AI",
  "risk/skills.ts::skillDirs": "a fixed table on purpose: an AI that is not in it has no folder",
  "repoConfig/review.ts::RepoReview": "T-367.7",
  "repoConfig/review.ts::scanRepoConfig": "T-367.7",
  "sessions/manager.ts::import": "`claudeOneShot`: T-367.10",
  "sessions/manager.ts::open": "repo config: T-367.7",
  "sessions/manager.ts::loadsConfig": "repo config: T-367.7",
  "sessions/manager.ts::reviewAgy": "repo config: T-367.7",
  "sessions/manager.ts::compact": "repo config: T-367.7",
  "sessions/manager.ts::prompt": "repo config: T-367.7",
  "sessions/manager.ts::adoptRepoConfig": "repo config: T-367.7",
  "sessions/manager.ts::approveRepoConfig": "repo config: T-367.7",
};

function files(dir = ""): string[] {
  return readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return OWN.includes(rel) ? [] : files(rel);
    return /\.ts$/.test(e.name) && !/\.(test|testkit)\.ts$/.test(e.name) ? [rel] : [];
  });
}

/** Where `text` names an AI as a value, a type or a key, or imports an adapter. */
function named(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = new Set<string>();
  const place = (node: ts.Node): string => {
    let name = "?";
    for (let n: ts.Node = node; n.parent; n = n.parent) {
      if (ts.isImportDeclaration(n)) return "import";
      const top = ts.isVariableDeclaration(n) && ts.isSourceFile(n.parent.parent.parent) ? n : undefined;
      const holder = ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isPropertyDeclaration(n) ? n : top;
      if (holder?.name) name = holder.name.getText(source);
      if (ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) break;
    }
    return name;
  };
  const visit = (n: ts.Node): void => {
    const text = ts.isStringLiteralLike(n) ? n.text : ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isPropertyAccessExpression(n) ? n.name.getText(source) : "";
    if (/^(claude|codex|agy)$/i.test(text) || (ts.isStringLiteral(n) && ts.isImportDeclaration(n.parent) && /\/backends\/(claude|codex|agy)\//.test(n.text))) found.add(`${file}::${place(n)}`);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return [...found];
}

describe("names of AIs in the core", () => {
  it("are only where the list allows them, and the list names no place that is gone", () => {
    const found = files().flatMap((f) => named(f, readFileSync(path.join(SRC, f), "utf8")));
    expect(found.filter((x) => !(x in ALLOWED)), "ask AiList.can / AiList.name instead of the name of the AI").toEqual([]);
    expect(Object.keys(ALLOWED).filter((x) => !found.includes(x)), "remove these from ALLOWED").toEqual([]);
  });

  it("the check sees each way to write one", () => {
    const at = (text: string) => named("x.ts", text);
    expect(at('function f(s) { return s.cli === "claude"; }')).toEqual(["x.ts::f"]);
    expect(at("class A { private go(c) { switch (c) { case `agy`: return 1; } } }")).toEqual(["x.ts::go"]);
    expect(at("const NAMES = { codex: 1 };")).toEqual(["x.ts::NAMES"]);
    expect(at("const f = (b) => b.codex;")).toEqual(["x.ts::f"]);
    expect(at('import { a } from "../backends/agy/index.js";')).toEqual(["x.ts::import"]);
    expect(at('// claude\nconst s = "Claude Code reads this"; import { a } from "../backends/types.js";')).toEqual([]);
  });
});
