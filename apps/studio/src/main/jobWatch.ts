// Which away jobs run now (T-280.9), so that main keeps the PC awake for them. In main and not in the page: the page may
// be reloaded, or not have the jobs open, while a job runs for hours.

/** What the core says about a job, as far as main needs it. */
function running(job: unknown): boolean {
  return typeof job === "object" && job !== null && (job as { state?: unknown }).state === "running";
}

export class JobWatch {
  private readonly ids = new Set<string>();
  private on = false;

  /** `awake(true)` when the first job starts to run, `awake(false)` when none runs any more. */
  constructor(private readonly awake: (on: boolean) => void) {}

  /** The answer of `job.list`, on every start of the core. */
  list(res: unknown): void {
    const jobs = (res as { jobs?: unknown } | null)?.jobs;
    if (!Array.isArray(jobs)) return;
    this.ids.clear();
    for (const j of jobs) if (running(j) && typeof (j as { id?: unknown }).id === "string") this.ids.add((j as { id: string }).id);
    this.tell();
  }

  /** `job.changed`. */
  changed(params: unknown): void {
    const p = params as { id?: unknown; job?: unknown } | null;
    if (typeof p?.id !== "string") return;
    if (running(p.job)) this.ids.add(p.id);
    else this.ids.delete(p.id);
    this.tell();
  }

  /** The core is gone, and its job with it. */
  down(): void {
    this.ids.clear();
    this.tell();
  }

  private tell(): void {
    const on = this.ids.size > 0;
    if (on === this.on) return;
    this.on = on;
    this.awake(on);
  }
}
