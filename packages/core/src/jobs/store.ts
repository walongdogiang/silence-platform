// `<dataDir>/jobs/<id>/`: `job.json` (the record, replaced as a whole) and `events.jsonl` (what happened). Secrets are
// masked on the way in, as in the chat logs.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { appendJsonl, readJsonl } from "../store/jsonl.js";
import { redactValue } from "../store/redact.js";
import type { JobEvent, JobRecord } from "./types.js";

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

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
    writeFileSync(`${file}.new`, body);
    try {
      renameSync(`${file}.new`, file);
    } catch {
      writeFileSync(file, body); // Windows refuses the rename while something (a virus scanner) reads the old one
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
      try {
        const r = JSON.parse(readFileSync(path.join(this.root, id, "job.json"), "utf8")) as JobRecord;
        if (r.v === 1 && r.id === id) out.push(r);
      } catch {
        /* no record, or half a one */
      }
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
