import { describe, expect, it } from "vitest";
import { LANGS } from "./shiki";
import { languageFor, tokenizeLines, tooLargeForColours, type Tok } from "./syntax";

describe("languageFor", () => {
  it("covers the files the Explorer opens (VS Code parity)", () => {
    expect(languageFor("legacy/index.html")).toBe("html");
    expect(languageFor("src/styles.css")).toBe("css");
    expect(languageFor("postcss.config.js")).toBe("javascript");
    expect(languageFor(".github/workflows/ci.yml")).toBe("yaml");
    expect(languageFor("Dockerfile")).toBe("dockerfile");
    expect(languageFor("Dockerfile.dev")).toBe("dockerfile");
    expect(languageFor(".gitignore")).toBe("ignore");
    expect(languageFor("app/.dockerignore")).toBe("ignore");
    expect(languageFor(".env")).toBe("dotenv");
    expect(languageFor(".env.example")).toBe("dotenv");
    expect(languageFor("gitignore")).toBe("ignore");
    expect(languageFor("Makefile")).toBe("plaintext");
  });

  it("nhận tên fence và đuôi file", () => {
    expect(languageFor("python")).toBe("python");
    expect(languageFor("calculator.py")).toBe("python");
    expect(languageFor("apps\\studio\\src\\x.tsx")).toBe("tsx");
    expect(languageFor("apps\\studio\\src\\x.ts")).toBe("typescript");
    expect(languageFor("ps1")).toBe("powershell");
    expect(languageFor("Cargo.toml")).toBe("toml");
  });

  it("không biết thì plaintext", () => {
    expect(languageFor(undefined)).toBe("plaintext");
    expect(languageFor("README")).toBe("plaintext");
    expect(languageFor("foo.unknownext")).toBe("plaintext");
  });
});

const classes = (line: Tok[]) => Object.fromEntries(line.filter((t) => t.cls).map((t) => [t.text.trim(), t.cls]));

describe("tokenizeLines", () => {
  it("has a working grammar for every language a file or fence can get, and for the ids the cards name", async () => {
    const names = "py ts tsx js jsx rs go java kt swift c h cs rb php json jsonc css scss less html vue svelte xml md sh ps1 bat yaml toml ini .env .gitignore sql dockerfile graphql lua r dart scala".split(" ");
    for (const lang of new Set([...names.map(languageFor), "shell", "powershell", "json", "yaml", "markdown"])) {
      expect(LANGS, lang).toHaveProperty(lang);
      expect((await tokenizeLines("a = 1\nb", lang)).map((l) => l.map((t) => t.text).join("")), lang).toEqual(["a = 1", "b"]);
    }
    expect([...new Set(names.map(languageFor))].sort()).toEqual(Object.keys(LANGS).sort());
  }, 30_000);

  it("maps code to the --syn-* classes", async () => {
    const [line] = await tokenizeLines('export const f = (n: Item) => /a+/.test("x") && 0.5; // end', "typescript");
    expect(classes(line!)).toMatchObject({ export: "tk-keyword", const: "tk-keyword", Item: "tk-type", '"x"': "tk-string", "0.5": "tk-number", "// end": "tk-comment" });
    const [inside] = await tokenizeLines("const s = `n ${total} b`;", "typescript");
    expect(inside!.find((t) => t.text.includes("total"))!.cls).toBe("");
    const [json] = await tokenizeLines('{"key": "value"}', "json");
    expect(classes(json!)).toMatchObject({ '"key"': "tk-attr", '"value"': "tk-string" });
    const [ignore, not] = await tokenizeLines("# c\n!a/*.ts", "ignore");
    expect(classes(ignore!)).toEqual({ "# c": "tk-comment" });
    expect(classes(not!)).toMatchObject({ "!": "tk-keyword", "*": "tk-keyword" });
  });

  it("tells the parts of a shell command apart (approval cards)", async () => {
    const [line] = await tokenizeLines('git commit --amend -m "x" | grep $HOME', "shell");
    expect(classes(line!)).toMatchObject({ git: "tk-attr", commit: "tk-string", "--amend": "tk-number", '"x"': "tk-string", "|": "tk-punct", grep: "tk-attr" });
  });

  it("colours code fenced in markdown", async () => {
    const lines = await tokenizeLines("# T\n\n```go\nfunc f() {}\n```\n", "markdown");
    expect(classes(lines[3]!)).toMatchObject({ func: "tk-keyword" });
  });

  it("long texts: the slices carry on where the last one stopped, and report on the way", async () => {
    const text = `/* start\n${"still a comment\n".repeat(3000)}*/\nconst a = 1;`;
    const parts: number[] = [];
    const lines = await tokenizeLines(text, "typescript", { onPart: (p) => parts.push(p.length) });
    expect(lines).toHaveLength(3003);
    expect(lines[2999]!.map((t) => t.cls)).toEqual(["tk-comment"]);
    expect(classes(lines[3002]!)).toMatchObject({ const: "tk-keyword" });
    expect(parts.every((n) => n < 3003)).toBe(true);
  });

  it("stops when aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await tokenizeLines("const a = 1;", "typescript", { signal: ctrl.signal })).toEqual([]);
  });

  it("keeps \\r and leaves minified lines plain", async () => {
    const [crlf] = await tokenizeLines("let a;\r\nlet b;", "typescript");
    expect(crlf!.map((t) => t.text).join("")).toBe("let a;\r");
    const long = `const a = [${"1,".repeat(2000)}];`;
    expect(await tokenizeLines(long, "typescript")).toEqual([[{ text: long, cls: "" }]]);
  });

  it("does not colour a very large text", async () => {
    const big = "const a = 1;\n".repeat(20_001);
    expect(tooLargeForColours(big)).toBe(true);
    expect(tooLargeForColours("const a = 1;\n".repeat(5000))).toBe(false);
    expect((await tokenizeLines(big, "typescript"))[0]).toEqual([{ text: "const a = 1;", cls: "" }]);
  });
});
