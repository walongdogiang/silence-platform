// Reads what the metrics page is made of (roadmap 1.10): the event logs of 5ilence's chats and the transcripts of outside sessions.
import type { AuditLog } from "../store/audit.js";
import type { EventLog, SessionSummary } from "../store/eventLog.js";
import { coreSessionMetrics, externalSessionMetrics, isLegacyLog, localDay, summarize, type MetricsSummary, type SessionMetrics, type TranscriptMessage } from "./metrics.js";

/** Outside transcripts read at once. */
const EXTERNAL_READ_CONCURRENCY = 8;

export interface MetricsSource {
  audit: AuditLog;
  log: EventLog;
  chats: () => Promise<SessionSummary[]>;
  outside: () => Promise<Array<{ backend_session_id: string; workspace: string; created_at?: string; updated_at: string }>>;
  read?: (sessionId: string, dir?: string) => Promise<TranscriptMessage[]>;
  /** Of outside sessions, by id and last change. */
  cache: Map<string, { key: number; m: SessionMetrics }>;
}

export async function readMetrics(days: number, o: MetricsSource): Promise<MetricsSummary> {
  const cutoff = Date.now() - days * 86_400_000;
  const { read } = o;
  // Transcript reads, a few at a time: reading hundreds one by one took ~10s on a cold cache.
  const jobs: Array<() => Promise<void>> = [];
  const core: SessionMetrics[] = [];
  // Since T-032.6 a core chat's cost estimate is only in the audit log.
  const usd = new Map<string, number>();
  for (const e of await o.audit.query(undefined, Number.MAX_SAFE_INTEGER).catch(() => [])) {
    if (e.kind === "usage" && e.session) usd.set(e.session, (usd.get(e.session) ?? 0) + (Number(e.usd) || 0));
  }
  for (const s of await o.chats()) {
    const recs = await o.log.read(s.id);
    const own = { usd: usd.get(s.id) ?? 0 };
    // Chat content is in Claude's transcript; read it only for chats the summary can show.
    if (read && s.backendSessionId && !isLegacyLog(recs) && localDay(s.startedAt) >= localDay(cutoff)) {
      const bid = s.backendSessionId;
      jobs.push(async () => {
        const messages = await read(bid, s.cwd).catch(() => undefined);
        const m = coreSessionMetrics(s.id, recs, { ...own, ...(messages ? { messages } : {}) });
        if (m) core.push(m);
      });
    } else {
      const m = coreSessionMetrics(s.id, recs, own);
      if (m) core.push(m);
    }
  }
  const external: SessionMetrics[] = [];
  if (read) {
    for (const x of await o.outside()) {
      const modified = Date.parse(x.updated_at);
      if (modified < cutoff) continue;
      const hit = o.cache.get(x.backend_session_id);
      if (hit && hit.key === modified) {
        external.push(hit.m);
        continue;
      }
      jobs.push(async () => {
        try {
          const msgs = await read(x.backend_session_id, x.workspace || undefined);
          const m = externalSessionMetrics(x.backend_session_id, x.workspace, Date.parse(x.created_at ?? x.updated_at), msgs);
          o.cache.set(x.backend_session_id, { key: modified, m });
          external.push(m);
        } catch {
          /* unreadable transcript: leave it out */
        }
      });
    }
  }
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) await jobs[next++]!();
  };
  await Promise.all(Array.from({ length: Math.min(EXTERNAL_READ_CONCURRENCY, jobs.length) }, worker));
  return summarize(core, external, days);
}
