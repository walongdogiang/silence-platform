// Which code blocks of an answer are a command for the user, and which of them can run at a click (T-394). Also for the phone app.
import { hiddenIn } from "./hiddenChars";

const SHELLS = new Set(["powershell", "pwsh", "ps1", "bash", "sh", "shell", "zsh"]);

/** One line in a shell's language: it gets the command card. Several lines stay an ordinary code block. */
export function commandOf(lang: string | undefined, text: string): string | null {
  const line = text.replace(/\r?\n$/, "").trim();
  return lang && SHELLS.has(lang.toLowerCase()) && line && !/[\r\n]/.test(line) ? line : null;
}

/** `<branch>`, `sk-ant-…`, `"..."`: the user has to fill something in first. `main...HEAD` and `./...` are real arguments. */
const FILL_IN = /<(?![\s%])[^<>|&;]*\p{L}[^<>|&;]*>|(?<!\/)(?:\.{3}|…)(?=$|[\s"'])/u;

/** The core decides what a click does; this only leaves out what cannot be meant to run as it stands. `windows`: PowerShell 5.1 knows no `&&`. */
export function canRun(command: string, windows: boolean): boolean {
  if (command.length > 4000 || hiddenIn(command) || /\t/.test(command) || command.includes("[REDACTED]") || FILL_IN.test(command)) return false;
  return !(windows && /&&|\|\||^\s*export\s/.test(command));
}

export const onWindows = (): boolean => typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
