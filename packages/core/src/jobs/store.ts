// `<dataDir>/jobs/<id>/`: `job.json` (the record, replaced as a whole) and `events.jsonl` (what happened). Secrets are
// masked on the way in, as in the chat logs.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { appendJsonl, readJsonl } from "../store/jsonl.js";
import { redactValue } from "../store/redact.js";
import type { JobEvent, JobRecord } from "./types.js";

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The record of a job in the data of a core, this one's or another's; `null`: none that can be read. */
export function readRecord(dataDir: string, id: string): JobRecord | null {
  if (!SAFE_ID.test(id)) return null;
  // The second one is whole when the power went while the first was written over.
  for (const name of ["job.json", "job.json.new"]) {
    try {
      const r = JSON.parse(readFileSync(path.join(dataDir, "jobs", id, name), "utf8")) as JobRecord;
      if (r.v === 1 && r.id === id) return { ...r, cli: r.cli ?? "claude" }; // before T-280.5 there was only Claude
    } catch {
      /* no record, or half a one */
    }
  }
  return null;
}

export class JobStore {
  readonly root: string;

  constructor(readonly dataDir: string) {
    this.root = path.join(dataDir, "jobs");
  }

  dir(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error("invalid job id");
    return path.join(this.root, id);
  }

  /** Written at once: the next start of the core must see it even when this one is killed right after. */
  save(r: JobRecord): void {
    const file = path.join(this.dir(r.id), "job.json");
    mkdirSync(path.dirname(file), { recursive: true });
    const body = JSON.stringify(redactValue(r), null, 2);
    // Down to the disk before it takes the place of the old one: after a power cut a job must not be gone (T-280.4).
    writeFileSync(`${file}.new`, body, { flush: true });
    try {
      renameSync(`${file}.new`, file);
    } catch {
      writeFileSync(file, body, { flush: true }); // Windows refuses the rename while something (a virus scanner) reads the old one
    }
  }

  /** Newest first. A record that cannot be read is left out, its folder stays. */
  load(): JobRecord[] {
    let ids: string[];
    try {
      ids = readdirSync(this.root).filter((d) => SAFE_ID.test(d));
    } catch {
      return [];
    }
    const out: JobRecord[] = [];
    for (const id of ids) {
      const r = readRecord(this.dataDir, id);
      if (r) out.push(r);
    }
    return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  log(id: string, e: Omit<JobEvent, "ts">): Promise<void> {
    return appendJsonl(path.join(this.dir(id), "events.jsonl"), redactValue({ ts: new Date().toISOString(), ...e }));
  }

  async events(id: string, last: number): Promise<JobEvent[]> {
    return (await readJsonl<JobEvent>(path.join(this.dir(id), "events.jsonl"))).slice(-last);
  }

  async remove(id: string): Promise<void> {
    await rm(this.dir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
