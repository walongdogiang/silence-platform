/**
 * What the core waited for when Studio quit (T-335): each part with the time from the start of the shutdown until it was
 * done, so a log of a slow quit names the slow part. Parts of the same name are one line: the last to end counts.
 */
export class StopTimes {
  private readonly t0 = performance.now();
  private readonly parts = new Map<string, { open: number; ms: number }>();

  watch<T>(name: string, p: Promise<T>): Promise<T> {
    const part = this.parts.get(name) ?? { open: 0, ms: 0 };
    this.parts.set(name, part);
    part.open++;
    const end = () => {
      part.open--;
      part.ms = this.ms();
    };
    p.then(end, end);
    return p;
  }

  ms(): number {
    return Math.round(performance.now() - this.t0);
  }

  /** `claude chat 512 ms, end of turn (not done)`. */
  text(): string {
    return [...this.parts].map(([name, p]) => `${name} ${p.open ? "(not done)" : `${p.ms} ms`}`).join(", ") || "nothing to wait for";
  }
}
