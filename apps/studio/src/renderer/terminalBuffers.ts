// Terminal output kept per chat (T-099): the pane shows one xterm, so each chat's raw output is
// stored here and replayed when that chat becomes active. Background chats keep their output.

/** Per-chat cap. Older output is dropped from the front, at a line break when there is one. */
export const TERMINAL_BUFFER_MAX = 256 * 1024;

export class TerminalBuffers {
  private readonly byChat = new Map<string, string>();

  constructor(private readonly max = TERMINAL_BUFFER_MAX) {}

  append(sessionId: string, data: string): void {
    const next = (this.byChat.get(sessionId) ?? "") + data;
    this.byChat.set(sessionId, next.length > this.max ? trimFront(next, this.max) : next);
  }

  get(sessionId: string): string {
    return this.byChat.get(sessionId) ?? "";
  }

  drop(sessionId: string): void {
    this.byChat.delete(sessionId);
  }
}

/** Keep at most `max` characters from the end, starting after a line break when one is in reach. */
function trimFront(s: string, max: number): string {
  const cut = s.length - max;
  const nl = s.indexOf("\n", cut);
  return nl >= 0 && nl < s.length - 1 ? s.slice(nl + 1) : s.slice(cut);
}
