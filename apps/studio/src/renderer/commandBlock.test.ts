import { describe, expect, it } from "vitest";
import { canRun, commandOf } from "./commandBlock";

describe("commandOf", () => {
  it("is one line in a shell's language", () => {
    expect(commandOf("powershell", "git pull --ff-only\n")).toBe("git pull --ff-only");
    expect(commandOf("Bash", "ls")).toBe("ls");
    for (const [lang, text] of [["ts", "x()"], [undefined, "ls"], ["bash", "a\nb\n"], ["bash", "\n"]] as const) expect(commandOf(lang, text)).toBeNull();
  });
});

describe("canRun", () => {
  it.each(["git pull", "git diff main...HEAD", "go test ./...", "cat < in.txt > out.txt", "git log --format='%an <%ae>'"])("%s can", (c) => expect(canRun(c, true)).toBe(true));
  it.each(["git switch -c feat/<tên-việc>", 'setx KEY "sk-ant-..."', "gh pr create --title …", "curl -H [REDACTED]", "git pull\u202e", "a\tb"])("%s cannot", (c) => expect(canRun(c, false)).toBe(false));
  it("leaves out what PowerShell 5.1 does not know", () => {
    expect(canRun("pnpm a && pnpm b", true)).toBe(false);
    expect(canRun("pnpm a && pnpm b", false)).toBe(true);
    expect(canRun("export A=1", true)).toBe(false);
  });
});
