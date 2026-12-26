// What an AI runs in the background, as its CLI reports it (T-351.3). An adapter keeps one per CLI process; the chat
// gets the whole list with every change, so one it missed cannot leave a command "running" for ever.
import type { BackendEvent, BackgroundTask } from "../types.js";

const MAX_TITLE = 300;
const MAX_COMMAND = 2000;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export class BackgroundTasks {
  private running: BackgroundTask[] = [];
  /** Told as running, end not told yet: one that already left the list still counts when its end comes. */
  private readonly open = new Set<string>();

  constructor(private readonly emit: (e: BackendEvent) => void) {}

  /** Everything that runs in the background now. */
  set(tasks: BackgroundTask[]): void {
    // Always the keys in this order: the lists are compared as text.
    const next = tasks.map(({ id, kind, title, command, since }) => ({ id, kind, title: cut(title, MAX_TITLE), ...(command ? { command: cut(command, MAX_COMMAND) } : {}), since }));
    if (JSON.stringify(next) === JSON.stringify(this.running)) return;
    this.running = next;
    for (const t of next) this.open.add(t.id);
    this.emit({ type: "background", running: next });
  }

  since(id: string): number | undefined {
    return this.running.find((t) => t.id === id)?.since;
  }

  /** The command line behind a task, when the CLI tells it after the task itself. */
  command(id: string, command: string): void {
    this.set(this.running.map((t) => (t.id === id ? { ...t, command } : t)));
  }

  /** One ended. Not of a task that never was in the background. */
  end(id: string, ended: "finished" | "failed" | "stopped"): void {
    if (!this.open.delete(id)) return;
    this.running = this.running.filter((t) => t.id !== id);
    this.emit({ type: "background", running: this.running, ended });
  }

  /** The CLI is gone: nobody knows any more what its commands do. */
  clear(): void {
    this.open.clear();
    this.set([]);
  }
}
