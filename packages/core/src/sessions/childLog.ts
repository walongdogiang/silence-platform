// What a child of `delegate` did so far (T-372.7), for a page that opens it late. In memory only, and never more than the
// limits below: a child that reads a whole repository must not fill the core.
import type { BackendEvent } from "../backends/types.js";
import type { ClientEvent } from "./manager.js";

export type ChildEvent = Extract<ClientEvent, { type: "token" | "thinking" | "tool_start" | "tool_end" }>;

/** Longest piece of text, tool output or argument kept and sent. */
export const PIECE_MAX = 4_000;
export const EVENTS_MAX = 500;
export const CHARS_MAX = 400_000;

const clip = (t: string) => (t.length > PIECE_MAX ? `${t.slice(0, PIECE_MAX - 1)}…` : t);

/** Tool arguments with every text in them clipped; what lies deeper than a tool's arguments go is left out. */
function clipInput(v: unknown, deep = 0): unknown {
  if (typeof v === "string") return clip(v);
  if (typeof v !== "object" || v === null) return v;
  if (deep > 3) return undefined;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clipInput(x, deep + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [k.slice(0, 200), clipInput(x, deep + 1)]));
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
        return ev.text ? { type: "token", text: ev.text } : undefined;
      case "thinking.delta":
        return ev.text ? { type: "thinking", text: ev.text } : undefined;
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
