/**
 * The AIs that work for the AI of a chat (`delegate`, T-372.7): which run in each chat, and what one of them does. The core tells
 * it (`children`, `child_event`); nothing is asked again and again.
 */
import { useEffect, useRef, useState } from "react";
import { liveLine } from "./liveLines";
import type { ChatLine } from "./models";
import type { ChildAi, ChildAiEnd, ChildAiEvent, SessionEvent } from "./types";

type Payload = { session_id?: string; seq?: number; event?: SessionEvent; core_state?: { running?: boolean } };

/** One child on screen in place of its chat's conversation. */
export type OpenChildAi = { chat: string; session: string; ai: ChildAi };

/** The children that run, by session id. A page that was loaded again asks once; what came meanwhile is newer than that answer. */
export function useChildAis(coreOn: boolean): Record<string, ChildAi[]> {
  const [all, setAll] = useState<Record<string, ChildAi[]>>({});
  const told = useRef(new Map<string, number>());
  useEffect(
    () =>
      window.silence?.onEvent((payload) => {
        const p = payload as Payload;
        if (p.core_state?.running === false) return setAll({});
        const ev = p.event;
        if (ev?.type !== "children" || !p.session_id) return;
        const id = p.session_id;
        told.current.set(id, p.seq ?? Infinity);
        setAll(({ [id]: _was, ...rest }) => (ev.children.length ? { ...rest, [id]: ev.children } : rest));
      }),
    [],
  );
  useEffect(() => {
    if (!coreOn) return;
    told.current.clear(); // a core that was started again counts from the beginning
    void window.silence
      .rpc("session.pending")
      .then((r) => {
        const { seq, children = [] } = r as { seq: number; children?: Array<{ session_id: string; children: ChildAi[] }> };
        const old = children.filter((c) => (told.current.get(c.session_id) ?? -1) <= seq);
        if (old.length) setAll((now) => ({ ...now, ...Object.fromEntries(old.map((c) => [c.session_id, c.children])) }));
      })
      .catch(() => undefined);
  }, [coreOn]);
  return all;
}

/** How a child stands: `gone` = it is over, and this page was not told how. */
export type ChildState = { how: "running" } | Omit<ChildAiEnd, "id"> | { how: "gone" };
export type ChildWork = { lines: ChatLine[]; cut: boolean; state: ChildState };

/**
 * What a child did and does, as lines of a conversation. Pure: `loaded` is the answer of `session.child`; events told while it was
 * out are given again after it, and those it already counts are left out.
 */
export function childWork(set: (fn: (w: ChildWork) => ChildWork) => void) {
  const thought = { thoughtAt: 0 };
  let seen = -1;
  let early: Array<{ seq: number; event: ChildAiEvent }> | null = [];
  const add = (event: ChildAiEvent) => {
    const line = liveLine(event, thought);
    set((w) => ({ ...w, lines: line(w.lines) }));
  };
  const over = (state: ChildState) => set((w) => (w.state.how === "running" ? { ...w, state } : w));
  return {
    event(seq: number, event: ChildAiEvent) {
      if (early) early.push({ seq, event });
      else if (seq > seen) add(event);
    },
    loaded(r: { child: unknown; events: ChildAiEvent[]; cut?: true; seq: number }) {
      seen = r.seq;
      const later = early ?? [];
      early = null;
      if (r.cut) set((w) => ({ ...w, cut: true }));
      for (const e of r.events) add(e);
      for (const e of later) if (e.seq > seen) add(e.event);
      if (!r.child) over({ how: "gone" });
    },
    over,
  };
}

/** `childWork` of the child that is open; one component per child (its `key`). */
export function useChildWork({ session, ai }: OpenChildAi): ChildWork {
  const [work, setWork] = useState<ChildWork>(() => ({ lines: [{ kind: "user", text: ai.goal, at: ai.since }], cut: false, state: { how: "running" } }));
  useEffect(() => {
    let on = true;
    setWork({ lines: [{ kind: "user", text: ai.goal, at: ai.since }], cut: false, state: { how: "running" } });
    const w = childWork((fn) => on && setWork(fn));
    const off = window.silence.onEvent((payload) => {
      const p = payload as Payload;
      if (p.core_state?.running === false) return w.over({ how: "gone" });
      if (p.session_id !== session) return;
      if (p.event?.type === "child_event" && p.event.id === ai.id) w.event(p.seq ?? Infinity, p.event.event);
      if (p.event?.type === "children" && p.event.ended?.id === ai.id) w.over(p.event.ended);
      else if (p.event?.type === "children" && !p.event.children.some((c) => c.id === ai.id)) w.over({ how: "gone" });
    });
    window.silence
      .rpc("session.child", { session_id: session, id: ai.id })
      .then((r) => w.loaded(r as Parameters<typeof w.loaded>[0]))
      .catch(() => w.over({ how: "gone" }));
    return () => {
      on = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, ai.id]);
  return work;
}

/** Stops one child; its chat goes on. False: it could not be stopped. One that was over already is no failure. */
export const stopChildAi = (session: string, id: string): Promise<boolean> =>
  window.silence.rpc("session.stop_child", { session_id: session, id }).then(
    () => true,
    () => false,
  );
