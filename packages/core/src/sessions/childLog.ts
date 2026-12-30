// What a child of `delegate` did so far (T-372.7), for a page that opens it late. In memory only, and never more than the
// limits below: a child that reads a whole repository must not fill the core.
import type { BackendEvent } from "../backends/types.js";
import type { ClientEvent } from "./manager.js";

export type ChildEvent = Extract<ClientEvent, { type: "token" | "thinking" | "tool_start" | "tool_end" }>;

/** Longest piece of text, tool output or argument kept and sent. */
export const PIECE_MAX = 4_000;
export const EVENTS_MAX = 500;
export const CHARS_MAX = 400_000;

/** Longest single text of the AI kept (some CLIs give a whole answer at once), and all the text in one call's arguments. */
const TEXT_MAX = 100_000;
const INPUT_MAX = 12_000;

const clip = (t: string) => (t.length > PIECE_MAX ? `${t.slice(0, PIECE_MAX - 1)}…` : t);

/** Tool arguments with every text in them clipped, until `room` is used up; what comes after that, or lies deeper than a tool's arguments go, is left out. */
function clipInput(v: unknown, room = { left: INPUT_MAX }, deep = 0): unknown {
  room.left -= 8;
  if (typeof v === "string") {
    const t = clip(v).slice(0, Math.max(0, room.left));
    room.left -= t.length;
    return t;
  }
  if (typeof v !== "object" || v === null) return v;
  if (deep > 3) return undefined;
  const out: Array<[string, unknown]> = [];
  for (const [k, x] of Object.entries(v)) {
    if (room.left <= 0) break;
    const key = k.slice(0, 200);
    room.left -= key.length;
    out.push([key, clipInput(x, room, deep + 1)]);
  }
  return Array.isArray(v) ? out.map(([, x]) => x) : Object.fromEntries(out);
}

export class ChildLog {
  private events: Array<{ event: ChildEvent; chars: number }> = [];
  private chars = 0;
  private readonly names = new Map<string, string>();
  /** The oldest ones are gone. */
  cut = false;

  all(): ChildEvent[] {
    return this.events.map((e) => e.event);
  }

  /** Keeps `ev` and gives it as clients get it; `undefined`: nothing to show. */
  add(ev: BackendEvent): ChildEvent | undefined {
    const event = this.shown(ev);
    if (event) this.keep(event);
    return event;
  }

  private shown(ev: BackendEvent): ChildEvent | undefined {
    switch (ev.type) {
      case "text.delta":
        return ev.text ? { type: "token", text: ev.text.slice(0, TEXT_MAX) } : undefined;
      case "thinking.delta":
        return ev.text ? { type: "thinking", text: ev.text.slice(0, TEXT_MAX) } : undefined;
      case "tool.start":
        this.names.set(ev.callId, ev.name);
        return { type: "tool_start", call_id: ev.callId, name: ev.name, input: clipInput(ev.args) };
      case "tool.end": {
        const name = this.names.get(ev.callId) ?? "tool";
        this.names.delete(ev.callId);
        return { type: "tool_end", call_id: ev.callId, name, ok: ev.ok, output: clip(ev.output) };
      }
      default:
        return undefined;
    }
  }

  private keep(event: ChildEvent): void {
    const last = this.events[this.events.length - 1];
    const text = event.type === "token" || event.type === "thinking" ? event.text : undefined;
    const chars = text?.length ?? JSON.stringify(event).length;
    // Text comes a few letters at a time.
    if (text !== undefined && last?.event.type === event.type && last.chars + chars <= PIECE_MAX) {
      last.event = { type: event.type, text: (last.event as { text: string }).text + text } as ChildEvent;
      last.chars += chars;
    } else this.events.push({ event, chars });
    this.chars += chars;
    while (this.events.length > 1 && (this.events.length > EVENTS_MAX || this.chars > CHARS_MAX)) {
      this.chars -= this.events.shift()!.chars;
      this.cut = true;
    }
  }
}
