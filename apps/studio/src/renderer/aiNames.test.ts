// Studio and the phone app do not decide by the name of an AI (T-367.3): `ais.ts` says what it is called and what it can do. A new place that names one
// fails here. The core has the same check: `packages/core/src/ais/names.test.ts`.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("..", import.meta.url));

/** `file::function` (the outermost one, or the constant or type) → why it may name an AI. */
const ALLOWED: Record<string, string> = {
  "renderer/ais.ts::BUILT_IN": "names until the core answers; the AIs of saved accounts and away jobs",
  "renderer/ais.ts::OLD_CHAT_AI": "chats and jobs from when Claude was the only AI",
  "renderer/types.ts::BuiltInCli": "copy of the protocol's type",
  "renderer/chatPick.ts::DEFAULT_CHAT_PICK": "the user's choice (T-132); `usualPick` takes another AI when Claude is not there",
  "renderer/errorCopy.ts::SIGN_IN_HINT": "a table of commands to type; an AI that is not in it gets a hint without one",
  "renderer/errorCopy.ts::VERIFY_IN_TERMINAL": "a table of what `accounts.verify` takes; an AI that is not in it gets a card without those buttons (T-417)",
  "renderer/fileIcons.ts::BY_NAME": "names of icons",
  "main/coreRoute.ts::coreModel": "model ids of Claude saved before T-034",
  "main/coreRoute.ts::coreReviewers": "model ids of Claude saved before T-034",
  "renderer/components/RepoTrustCard.tsx::RepoTrustCard": "repo config: T-367.7",
  "renderer/components/settings/AccountsSection.tsx::OWN": "a table of texts for AIs that keep each login in a folder of its own (T-227.3, T-418.1); an AI that is not in it gets the usual ones",
  "renderer/components/jobs/useJobs.ts::EMPTY_DRAFT": "away jobs: three AIs",
  "remote/drafts.ts::JobDraft": "away jobs: three AIs",
  "remote/drafts.ts::loadDraft": "away jobs: three AIs",
  "remote/JobForm.tsx::Form": "away jobs: three AIs",
};

function files(dir = ""): string[] {
  return readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return files(rel);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

/** Where `text` names an AI as a value, a type or a key. */
function named(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = new Set<string>();
  const place = (node: ts.Node): string => {
    let n = node;
    while (n.parent && !ts.isSourceFile(n.parent)) n = n.parent;
    const named = ts.isVariableStatement(n) ? n.declarationList.declarations[0] : (n as ts.Node & { name?: ts.Node });
    return named?.name?.getText(source) ?? "?";
  };
  const visit = (n: ts.Node): void => {
    const said = ts.isStringLiteralLike(n) ? n.text : ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isPropertyAccessExpression(n) ? n.name.getText(source) : "";
    if (/^(claude|codex|agy)$/i.test(said)) found.add(`${file}::${place(n)}`);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return [...found];
}

describe("names of AIs in Studio and the phone app", () => {
  it("are only where the list allows them, and the list names no place that is gone", () => {
    const found = files().flatMap((f) => named(f, readFileSync(path.join(SRC, f), "utf8")));
    expect(found.filter((x) => !(x in ALLOWED)), "ask aiName / aiCan / useAis (ais.ts) instead of the name of the AI").toEqual([]);
    expect(Object.keys(ALLOWED).filter((x) => !found.includes(x)), "remove these from ALLOWED").toEqual([]);
  });

  it("the check sees each way to write one", () => {
    const at = (text: string) => named("x.tsx", text);
    expect(at('export function F(p) { return p.cli === "claude" ? <b /> : null; }')).toEqual(["x.tsx::F"]);
    expect(at("const NAMES = { codex: 1 }; const f = (b) => b.agy;")).toEqual(["x.tsx::NAMES", "x.tsx::f"]);
    expect(at('type Cli = "claude" | "agy";')).toEqual(["x.tsx::Cli"]);
    expect(at('// claude\nconst s = "Claude Code reads this";')).toEqual([]);
  });
});
