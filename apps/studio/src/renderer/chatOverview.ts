import { useEffect, useRef, useState } from "react";
import type { SessionOverview } from "./types";

/** While a turn runs, its tools make the block be read again at most this often. */
export const SOON_MS = 10_000;
/** A CLI connects to its tools for some seconds after a chat opens, and says nothing when it is done. */
export const CONNECT_MS = [5_000, 15_000];

/**
 * Reads `session.overview` for one chat at a time: asked again while it reads, it reads once more after, so the last
 * answer is never older than the last question.
 */
export function overviewReader(rpc: (sessionId: string) => Promise<SessionOverview>, onRead: (sessionId: string, o: SessionOverview) => void) {
  const reading = new Map<string, boolean>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async (id: string): Promise<void> => {
    if (reading.has(id)) return void reading.set(id, true);
    do {
      reading.set(id, false);
      try {
        onRead(id, await rpc(id));
      } catch {
        /* the core is off, or an older one: what is shown stays */
      }
    } while (reading.get(id));
    reading.delete(id);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    read,
    /** After a tool of the running turn: at the end of the next `SOON_MS`, however many ask. */
    soon(id: string) {
      timer ??= setTimeout(() => {
        timer = undefined;
        void read(id);
      }, SOON_MS);
    },
    stop,
  };
}

const settling = (o: SessionOverview | undefined) => !o?.connectors.length || o.connectors.some((c) => c.status === "connecting");

/**
 * The open chat's overview: read when the chat opens, a turn starts or ends, its folder changes, files were put back
 * (`tick`), and when the user comes back to the window. What was read of other chats is kept, so going back to one shows it at once.
 */
export function useChatOverview(o: { on: boolean; sessionId: string; busy: boolean; folder: string | undefined; tick: number }) {
  const [known, setKnown] = useState<Record<string, SessionOverview>>({});
  const knownRef = useRef(known);
  knownRef.current = known;
  const [reader] = useState(() =>
    overviewReader(
      (id) => window.silence.rpc("session.overview", { session_id: id }) as Promise<SessionOverview>,
      (id, next) => setKnown((all) => ({ ...all, [id]: next })),
    ),
  );
  const id = o.on ? o.sessionId : "";
  useEffect(() => {
    if (id) void reader.read(id);
  }, [reader, id, o.busy, o.folder, o.tick]);
  useEffect(() => {
    if (!id) return;
    const read = () => void reader.read(id);
    window.addEventListener("focus", read);
    const timers = CONNECT_MS.map((ms) => window.setTimeout(() => settling(knownRef.current[id]) && read(), ms));
    return () => {
      window.removeEventListener("focus", read);
      timers.forEach((t) => window.clearTimeout(t));
      reader.stop();
    };
  }, [reader, id]);
  return { overview: known[o.sessionId], read: () => void (id && reader.read(id)), soon: reader.soon };
}
