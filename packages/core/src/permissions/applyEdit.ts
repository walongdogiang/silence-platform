import type { ToolCall } from "../backends/types.js";

/** File content after a write/edit call, or null when it cannot be computed. */
export function applyEdit(call: ToolCall, before: string): string | null {
  const a = call.args;
  if (call.kind === "write") return typeof a.content === "string" ? a.content : null;
  const one = (text: string, oldS: unknown, newS: unknown, all: unknown): string | null => {
    if (typeof oldS !== "string" || typeof newS !== "string") return null;
    if (oldS === "") return before === "" ? newS : null;
    if (!text.includes(oldS)) {
      // Claude reads a file with Windows line ends as if it had plain ones, and writes them back as they were.
      const crlf = (t: string) => t.replace(/\r?\n/g, "\r\n");
      return text.includes("\r\n") && crlf(oldS) !== oldS ? one(text, crlf(oldS), crlf(newS), all) : null;
    }
    return all === true ? text.split(oldS).join(newS) : text.replace(oldS, () => newS);
  };
  if (Array.isArray(a.edits)) {
    let text: string | null = before;
    for (const e of a.edits as Array<Record<string, unknown>>) {
      if (text === null) return null;
      text = one(text, e.old_string, e.new_string, e.replace_all);
    }
    return text;
  }
  return one(before, a.old, a.new, a.replaceAll);
}
