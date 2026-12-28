import { useEffect, useState } from "react";
import type { ChatChanges, ChatChangedFile } from "./types";

export type ChangesScope = "chat" | "turn";
export type ChangesRead = { changes?: ChatChanges; failed: boolean; retry: () => void };

/**
 * The files a chat changed (`session.changes`, T-372.4), read while `on` and again when `stamp` changes (a turn starts or
 * ends, files were put back). What was read stays while it is read again, so a list on screen never blinks.
 */
export function useChatChanges(o: { on: boolean; sessionId: string; workspace: string; scope: ChangesScope; stamp: string }): ChangesRead {
  const key = o.on && o.sessionId ? `${o.scope}:${o.sessionId}` : "";
  const [known, setKnown] = useState<Record<string, ChatChanges>>({});
  const [failed, setFailed] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!key) return;
    let stale = false;
    void window.silence
      .rpc("session.changes", { session_id: o.sessionId, scope: o.scope, workspace: o.workspace })
      .then((r) => {
        if (stale) return;
        setFailed("");
        setKnown((all) => ({ ...all, [key]: r as ChatChanges }));
      })
      .catch(() => {
        if (!stale) setFailed(key);
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds the chat and the scope
  }, [key, o.stamp, again]);
  return { changes: known[`${o.scope}:${o.sessionId}`], failed: failed !== "" && failed === key, retry: () => setAgain((n) => n + 1) };
}

/** What the AI's tools wrote, and what changed otherwise while it worked (a command, the user, another chat, a merge). */
export function splitChanges(files: ChatChangedFile[]): { mine: ChatChangedFile[]; others: ChatChangedFile[] } {
  return { mine: files.filter((f) => f.by === "tool"), others: files.filter((f) => f.by !== "tool") };
}

/** The question behind "Explain simply": in English like every prompt, answered in the chat's language. */
export function explainPrompt(scope: ChangesScope): string {
  const what = scope === "chat" ? "everything you changed in this chat so far" : "what you changed in your last answer";
  return `Explain ${what} in plain words, for someone who does not read code. Say what is different now for the person who uses it, what stayed the same, and anything I should check myself. No code and no file-by-file list. If you are not sure what changed, look at the files first, but do not change anything. Answer in the language I use in this chat.`;
}
