// The skill folders of the AI that runs, open to reading without a card (T-333): each CLI opens a skill by reading `SKILL.md` and the files
// next to it. The list is the core's own, from where each CLI looks: nothing in the repo or in the chat adds a folder.
// Unsure = no, and the read asks like any other outside the workspace. docs/security/permissions.md → Thư mục skill.
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isSecret, normalize, resolvePath, withinDir } from "./classify.js";

export interface SkillHomes {
  /** `~/.claude`. */
  claudeDir: string;
  /** `~/.silence`: its `plugin/skills` is linked into Claude's folder (T-091), and the core tells any other AI of it (T-367.10). */
  home: string;
  /** The core's data folder; agy runs in `agy/` there (`--gemini-dir`). */
  coreDir: string;
  /** The skills of the added Codex account in use, by the name its Codex has for them (T-418.1). */
  codexSkills?: string | undefined;
}

/** Where `cli` takes skills from, except the repo's own; the user's own ones, last, are for every AI. Skills inside plugins are not in here. Seen on Codex 0.178.0 and agy 1.6.0. */
export function skillDirs(cli: string, at: SkillHomes, env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: Record<string, string[]> = {
    claude: [path.join(at.claudeDir, "skills")],
    codex: [path.join(env.CODEX_HOME || path.join(os.homedir(), ".codex"), "skills"), path.join(os.homedir(), ".agents", "skills"), ...(at.codexSkills ? [at.codexSkills] : [])],
    agy: [path.join(at.coreDir, "agy", "antigravity-cli", "builtin", "skills"), path.join(at.coreDir, "agy", "config", "skills")],
  };
  return [...(Object.hasOwn(dirs, cli) ? dirs[cli]! : []), path.join(at.home, "plugin", "skills")].filter((d) => path.isAbsolute(d));
}

// The lines that open a skill, written out whole. Shells and programs take words apart in ways the reader of command lines does not see
// (`$x=iex (Get-Content run.ps1)`; PowerShell 5.1 drops quotes and splits `'a b\'`; Git's programs expand `{a,b}` and `@file` themselves),
// so nothing is let through because it looks harmless: every word is a known option, a full path, or words to look for. All of them stay
// harmless when a shell loses the quotes: no sign that any shell acts on, no `..`, and no ` -`, which would make an option of a word.
const alt = (...words: string[]) => `(?:${words.join("|")})`;
const NUMBER = String.raw`\d{1,6}`;
const NAME = String.raw`[\p{L}\p{M}\p{N}._+~@-]`;
const NAME_BLANK = String.raw`(?:${NAME}| (?!-))`;
const quoted = (text: string) => `(?:'${text}'|"${text}")`;
/** Without quotes only one kind of slash: Git Bash drops each `\`, and the rest would be another full path. */
const FULL_PATH = String.raw`(?:(?:[A-Za-z]:)?(?:(?:\\${NAME}+)+|(?:\/${NAME}+)+\/?)|${quoted(String.raw`(?:[A-Za-z]:)?(?:[\\/]${NAME_BLANK}+)+\/?`)})`;
/** What a search looks for: plain words. */
const TEXT = String.raw`(?:[\p{L}\p{N}_]+|${quoted(String.raw`[\p{L}\p{N}_#](?:[\p{L}\p{M}\p{N}_#-]|\.(?!\.)| (?!-))*`)})`;
const LABEL = String.raw`(?:[\p{L}\p{N}_=-]+|${quoted(String.raw`(?:[\p{L}\p{M}\p{N}_#=:.]|-| (?!-[\p{L}]))+`)})`;
/** `program` with any number of `words` after it, and a silenced stderr. PowerShell's own names in any letter case. */
const command = (program: string, words: string, flags = "u") => new RegExp(String.raw`^[ \t]*${program}(?:[ \t]+${words})*(?:[ \t]+2>(?:&1|\$null|\/dev\/null))?[ \t]*$`, flags);

const PS_SWITCH = alt("Raw", "Recurse", "Force", "File", "Directory", "Name", "SimpleMatch", "CaseSensitive", "AllMatches", "List");
const PS_OPTION = String.raw`-(?:${PS_SWITCH}|(?:TotalCount|Head|First|Tail|Last|Depth|Context)[ \t]+${NUMBER}|(?:Encoding|ErrorAction)[ \t]+[A-Za-z0-9]+)`;
const GREP_OPTION = alt(`-[nilHhrRFwoEcsSuv]+`, `-[ABCm][ \\t]*${NUMBER}`, `--(?:files|hidden|no-ignore|no-heading|line-number|ignore-case|fixed-strings|color=never)`);
const COUNT = String.raw`(?:-[nc][ \t]*${NUMBER}|-${NUMBER})`;
/** What a line may start with, or go on with after `;`, `&&` or a new line. */
const READS = [
  command(alt("Get-Content", "gc", "cat", "type", "Get-ChildItem", "gci", "dir", "ls", "Get-Item", "gi", "Test-Path"), alt(PS_OPTION, String.raw`(?:-(?:Literal)?Path[ \t]+)?${FULL_PATH}`), "iu"),
  command(alt("Select-String", "sls"), alt(PS_OPTION, String.raw`-Pattern[ \t]+${TEXT}`, TEXT, String.raw`(?:-(?:Literal)?Path[ \t]+)?${FULL_PATH}`), "iu"),
  command(alt("cat", "ls", "wc"), alt("-[nblaRt1hwcm]+", FULL_PATH)),
  command(alt("head", "tail"), alt(COUNT, FULL_PATH)),
  command(alt("rg", "grep"), alt(GREP_OPTION, TEXT, FULL_PATH)),
  command(alt("echo", "Write-Output", "Write-Host"), LABEL, "iu"),
];
const COLUMN = alt("Name", "FullName", "Length");
/** What may stand after a `|`: nothing that opens a file, since a path can come through the pipe (`Get-Content list.txt | Get-Item`). */
const SHAPES = [
  command(alt("Select-Object", "select"), alt(String.raw`-(?:First|Last|Skip)[ \t]+${NUMBER}`, String.raw`(?:-(?:Expand)?Property[ \t]+)?${COLUMN}(?:,[ \t]*${COLUMN})*`), "iu"),
  command(alt("Select-String", "sls"), alt(PS_OPTION, String.raw`-Pattern[ \t]+${TEXT}`, TEXT), "iu"),
  command("Measure-Object", "-(?:Line|Word|Character)", "iu"),
  command("Out-String", "(?!)", "iu"),
  command(alt("head", "tail"), COUNT),
  command("wc", "-[lwcm]+"),
  command(alt("rg", "grep"), alt(GREP_OPTION, TEXT)),
];
/**
 * `powershell -Command '…'`, `bash -lc "…"`: the shell by its bare name or from where only an administrator can put it, and one quoted script.
 * Codex writes each `\` of the shell's path twice when the script needs double quotes; Windows opens the same file.
 */
const WRAPPER = new RegExp(
  String.raw`^\s*(["']?)(?:C:\\{1,2}Windows\\{1,2}System32\\{1,2}WindowsPowerShell\\{1,2}v1\.0\\{1,2}|C:\\{1,2}Program Files\\{1,2}(?:PowerShell\\{1,2}7|Git(?:\\{1,2}usr)?\\{1,2}bin)\\{1,2}|\/(?:usr\/)?bin\/)?(?:(?:powershell|pwsh)(?:\.exe)?\1(?:[ \t]+-(?:NoLogo|NoProfile|NonInteractive))*[ \t]+-(?:Command|c)|(?:bash|sh|zsh)(?:\.exe)?\1[ \t]+-l?c)[ \t]+(?:'((?:[^']|'')*)'|"([^"$\x60]*)")\s*$`,
  "i",
);

/** `cmd`, as the CLI gives it, does nothing but read, in words that mean the same to every shell. */
export function plainlyReads(cmd: string): boolean {
  if (cmd.length > 10_000) return false;
  const [, , single, double] = WRAPPER.exec(cmd) ?? [];
  // `''` = a quote inside the script (`toolMap.ts::oneQuotedScript`).
  const lines = (single?.replaceAll("''", "'") ?? double ?? cmd).split(/\r?\n|;|&&/).filter((l) => !/^[ \t]*$/.test(l));
  return lines.length > 0 && lines.every((l) => l.split("|").every((part, i) => (i ? SHAPES : READS).some((r) => r.test(part))));
}

/**
 * A full path that every program reads as it is written: no variable, wildcard, quote, list, stream (`x:y`) or share, no `.` or `..`, and no
 * name that ends in a dot or a blank, which Windows drops. Not `/c/x`: only Git Bash takes that for `C:\x`.
 */
const PLAIN = /^(?![\\/][A-Za-z][\\/])(?:\/?[A-Za-z]:)?(?:[\\/][\p{L}\p{M}\p{N}._+~@ -]*[\p{L}\p{M}\p{N}_+~@-])+[\\/]?$/u;

/** Files and folders that one call may have looked at. */
const MAX_ENTRIES = 500;

/**
 * Tells for each path of one call whether it is a file or a folder that is there, in one of `dirs` by its name and by where the disk has it,
 * and whether reading all of it stays in there. Only paths in `dirs` by their name are looked up on the disk.
 */
export function skillReader(dirs: readonly string[]): (p: string) => boolean {
  const known = new Map<string, boolean>();
  let left = MAX_ENTRIES;

  /** Nothing at or below `at` is a link, a second name of another file (hard link), or named like a secret. */
  const staysInside = (at: string, root: string): boolean => {
    if (--left < 0 || isSecret(path.relative(root, at))) return false;
    const st = lstatSync(at);
    if (st.isFile()) return st.nlink === 1;
    // `lstat` does not see a junction to a volume as a link.
    if (!st.isDirectory() || realpathSync.native(at) !== at) return false;
    const names = readdirSync(at);
    return names.length <= left && names.every((name) => staysInside(path.join(at, name), root));
  };

  const look = (p: string): boolean => {
    const abs = p.length > 1000 || !PLAIN.test(p) ? null : resolvePath(p, "", true);
    if (abs === null || !dirs.some((d) => withinDir(normalize(abs), normalize(d)))) return false;
    try {
      const at = realpathSync.native(abs);
      for (const d of dirs) {
        if (!lstatSync(d, { throwIfNoEntry: false })) continue;
        const root = realpathSync.native(d);
        // Both as the disk writes them, so letter case counts.
        if (at === root || at.startsWith(root + path.sep)) return staysInside(at, root);
      }
    } catch {
      /* not there, or not to be read */
    }
    return false;
  };

  return (p) => {
    let yes = known.get(p);
    if (yes === undefined) known.set(p, (yes = look(p)));
    return yes;
  };
}
