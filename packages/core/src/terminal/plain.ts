// Terminal output as the text a person would read, for the last lines on a command card (T-394). Not a terminal: a full-screen program comes out rough.

/** Enough for some lines however much a program writes. */
const LAST = 16 * 1024;

// eslint-disable-next-line no-control-regex
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
// eslint-disable-next-line no-control-regex
const CSI = /\x1b\[([0-9;?]*)[ -/]*([@-~])/g;
// eslint-disable-next-line no-control-regex
const REST = /\x1b[@-_]?|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/** The last `count` lines with something in them, each cut at `width`. */
export function plainTail(output: string, count: number, width = 300): string[] {
  const text = output
    .slice(-LAST)
    .replace(OSC, "")
    // To a place on the screen: another line. To the right: blanks. Colours and clearing: nothing.
    .replace(CSI, (_all, n: string, end: string) => (end === "H" || end === "f" || end === "E" || end === "B" ? "\n" : end === "C" ? " ".repeat(Math.min(Number(n) || 1, 200)) : end === "G" ? "\r" : ""))
    .replace(/\r+\n/g, "\n")
    .replace(REST, "");
  const lines = text.split("\n").map((l) => {
    // `\r` starts the line again: a progress bar shows its last state.
    const parts = l.split("\r").filter((p) => p.trim());
    return (parts.at(-1) ?? "").trimEnd();
  });
  return lines.filter((l) => l.trim()).slice(-count).map((l) => (l.length > width ? `${l.slice(0, width - 1)}…` : l));
}
