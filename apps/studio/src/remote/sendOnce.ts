// An order the core carries out once however often it comes (its `request_id`): sent again by itself after the connection was lost.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnState } from "./client";
import { RESEND_MS } from "./drafts";
import { isLost } from "./jobErrors";

/**
 * `run`: sends it, and goes on when it arrived. `refused`: the core said no, so nothing began. `busy` is "lost" while nobody
 * knows whether it arrived and the user still waits: later than `RESEND_MS` they decide.
 */
export function useSendOnce<O>(conn: ConnState, run: (order: O) => Promise<void>, refused: (e: unknown, order: O) => void) {
  const [busy, setBusy] = useState<"" | "sending" | "lost">("");
  const lost = useRef<{ order: O; at: number } | null>(null);
  const here = useRef(true);
  const latest = useRef({ run, refused });
  latest.current = { run, refused };
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const send = useCallback(async (order: O, at: number) => {
    lost.current = null;
    setBusy("sending");
    try {
      await latest.current.run(order);
    } catch (e) {
      if (isLost(e)) {
        lost.current = { order, at };
        if (here.current) setBusy("lost");
        return;
      }
      latest.current.refused(e, order);
    }
    if (here.current) setBusy("");
  }, []);
  useEffect(() => {
    const again = lost.current;
    if (conn !== "open" || busy !== "lost" || !again) return;
    if (Date.now() - again.at < RESEND_MS) void send(again.order, again.at);
    else {
      lost.current = null;
      setBusy("");
    }
  }, [conn, busy, send]);
  return { busy, send, here };
}
