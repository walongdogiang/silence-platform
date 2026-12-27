// Shared MCP servers (T-379.1): what Studio asks for (`mcp.*`) and what a chat will use (T-379.3). Spec: docs/adapters/shared-mcp.md.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { rm } from "node:fs/promises";
import type { Vault } from "../accounts/vault.js";
import { McpClient, TIMEOUTS, type CallResult, type Timeouts } from "./client.js";
import { McpStore } from "./store.js";
import { canonical, snapshot } from "./tools.js";
import { McpError, type McpCheckResult, type McpGrant, type McpServer, type McpServerInput, type McpServersResult, type McpServerView, type McpTarget, type McpTool, type McpToolsResult, type McpVar } from "./types.js";
import { checkName, checkTarget } from "./validate.js";

/** Where the target points, without the values given to it. */
const place = (t: McpTarget) => canonical(t.type === "stdio" ? [t.type, t.command, t.args] : [t.type, t.url]);
/** Its value is a key, and another key does not change what the program does. `NODE_OPTIONS` does, secret or not. */
const isKey = (name: string) => /key|token|secret|pass|pwd|auth|credential|bearer|cookie/i.test(name);
/** The same folder in the same words. */
const folderKey = (dir: string) => (process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir));
const sameGrant = (g: McpGrant, dir: string, tool: string) => g.tool === tool && folderKey(g.dir) === folderKey(dir);
const varsOf = (t: McpTarget) => (t.type === "stdio" ? t.env : t.headers);

/** For Studio: no secret value, and of an address only the server, since a path can be a key too. */
function view(s: McpServer): McpServerView {
  const vars = varsOf(s.target).map((v) => ({ name: v.name, secret: v.secret, ...(v.secret ? {} : { value: v.value }) }));
  return {
    id: s.id,
    name: s.name,
    revision: s.revision,
    enabled: s.enabled,
    approved: s.approved !== undefined,
    ...(s.changed ? { changed: true } : {}),
    tools: s.approved?.tools.length ?? 0,
    allowed: s.allow ?? [],
    ...(s.target.type === "stdio" ? { type: "stdio", command: s.target.command, args: s.target.args, vars } : { type: "http", origin: new URL(s.target.url).origin, vars }),
  };
}

/**
 * Values left out are the ones kept, but only while the server is the same place: else a new address would be sent the old key.
 * The user has to type the key again then.
 */
function targetOf(input: McpServerInput, old: McpTarget | undefined): McpTarget {
  const fill = (same: boolean): McpVar[] =>
    input.vars.map((v) => {
      if (v.value !== undefined) return { name: v.name, value: v.value, secret: v.secret };
      const kept = old && varsOf(old).find((o) => o.name === v.name);
      if (!kept) throw new McpError("invalid", "a variable or header has no value");
      // A kept secret cannot be made plain: the list would show it.
      if (!same) throw new McpError("secrets_needed", "the command or address is another one, so give the keys again");
      return { ...kept, secret: kept.secret || v.secret };
    });
  if (input.type === "stdio") {
    const t = { type: "stdio" as const, command: input.command, args: input.args, env: [] as McpVar[] };
    t.env = fill(old !== undefined && place(old) === place(t));
    return t;
  }
  const url = input.url ?? (old?.type === "http" ? old.url : undefined);
  if (url === undefined) throw new McpError("invalid", "the address is missing");
  const t = { type: "http" as const, url, headers: [] as McpVar[] };
  t.headers = fill(old !== undefined && place(old) === place(t));
  return t;
}

export interface UsableServer {
  id: string;
  name: string;
  revision: number;
  /** Of its approved tools: another one means others. */
  hash: string;
  tools: McpTool[];
}

export interface McpServersOptions {
  dataDir: string;
  vault: Vault;
  /** Which server and what was done, nothing the user typed. */
  audit?: (kind: string, detail: Record<string, unknown>) => void;
  timeouts?: Timeouts;
}

interface Live {
  revision: number;
  client: Promise<McpClient>;
  /** Gives up a connection still being made. */
  stop: AbortController;
  looking?: Promise<McpClient>;
}

/** What `p` brings, or `cancelled` as soon as the user stops; `p` goes on for others who wait for it. */
function until<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise((resolve, reject) => {
    const stop = () => reject(new McpError("cancelled", "the call was stopped"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export class McpServers {
  private readonly store: McpStore;
  private readonly live = new Map<string, Live>();
  /** Connections of `check`. */
  private readonly checking = new Set<{ id: string; stop: AbortController; done: Promise<unknown> }>();
  /** What the last check of a server found: only that can be approved. */
  private readonly found = new Map<string, { revision: number; hash: string; tools: McpTool[] }>();
  private closed = false;

  constructor(private readonly o: McpServersOptions) {
    this.store = new McpStore(o.dataDir, o.vault);
  }

  private audit(kind: string, s: McpServer, more: Record<string, unknown> = {}): void {
    // Not the name: a key pasted into the wrong field would stay in the audit for good.
    this.o.audit?.(kind, { id: s.id, type: s.target.type, revision: s.revision, ...more });
  }

  private static of(servers: McpServer[], id: string): McpServer {
    const s = servers.find((x) => x.id === id);
    if (!s) throw new McpError("not_found", "there is no such MCP server");
    return s;
  }

  async list(): Promise<McpServersResult> {
    try {
      return { state: "ok", servers: (await this.store.list()).map(view) };
    } catch (e) {
      if (e instanceof McpError && (e.code === "no_key" || e.code === "locked")) return { state: e.code, servers: [] };
      throw e;
    }
  }

  /** Add (no `id`) or change. Starts nothing and connects nowhere: that is `check`, once the user has seen what will run. */
  async save(input: McpServerInput): Promise<McpServerView> {
    const out = await this.store.change(async (servers) => {
      const old = input.id === undefined ? undefined : McpServers.of(servers, input.id);
      checkName(input.name, servers.filter((s) => s !== old).map((s) => s.name));
      const target = targetOf(input, old?.target);
      await checkTarget(target);
      if (!old) {
        const s: McpServer = { id: randomUUID(), name: input.name, revision: 1, enabled: false, target };
        servers.push(s);
        return s;
      }
      // The name is part of permission rules, the names of variables decide what the program does: only another value of the same variable (a new key) keeps the approval.
      const shape = (t: McpTarget) => canonical([place(t), varsOf(t).map((v) => [v.name, v.secret, v.secret && isKey(v.name) ? "" : v.value]).sort()]);
      if (old.name !== input.name || shape(old.target) !== shape(target)) {
        delete old.approved;
        delete old.allow;
        delete old.changed;
        old.enabled = false;
      }
      if (old.name !== input.name || canonical(old.target) !== canonical(target)) old.revision++;
      old.name = input.name;
      old.target = target;
      return old;
    });
    if (this.live.get(out.id)?.revision !== out.revision) await this.disconnect(out.id);
    await this.stopChecks(out.id);
    this.audit(input.id === undefined ? "mcp_add" : "mcp_change", out);
    return view(out);
  }

  async remove(id: string): Promise<void> {
    const s = await this.store.change((servers) => servers.splice(servers.indexOf(McpServers.of(servers, id)), 1)[0]!);
    this.found.delete(id);
    await this.disconnect(id);
    await this.stopChecks(id);
    await rm(this.folder(id), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    this.audit("mcp_remove", s);
  }

  async setEnabled(id: string, on: boolean): Promise<McpServerView> {
    const s = await this.store.change((servers) => {
      const x = McpServers.of(servers, id);
      if (on && !x.approved) throw new McpError("not_approved", "look at the tools of this MCP server first");
      x.enabled = on;
      return x;
    });
    if (!on) {
      await this.disconnect(id);
      await this.stopChecks(id);
    }
    this.audit(on ? "mcp_on" : "mcp_off", s);
    return view(s);
  }

  /**
   * Starts the program or connects, and says which tools there are. Only on the user's click, and only what stood there when they
   * clicked (`revision`): it runs outside of `decide`.
   */
  async check(id: string, revision: number): Promise<McpCheckResult> {
    const stop = new AbortController();
    const run = this.look(id, revision, stop.signal);
    // Before the list is read: a `cancelCheck` right after this has to find it.
    const mine = { id, stop, done: run };
    this.checking.add(mine);
    try {
      return await run;
    } finally {
      this.checking.delete(mine);
    }
  }

  private async look(id: string, revision: number, signal: AbortSignal): Promise<McpCheckResult> {
    const s = McpServers.of(await this.store.list(), id);
    if (this.closed) throw new McpError("ended", "5ilence is closing");
    if (s.revision !== revision) throw new McpError("stale", "the MCP server is another one than you looked at; look again");
    const client = await McpClient.connect(s, this.folder(s.id), this.times, signal);
    try {
      const { tools, hash, skipped } = snapshot(await client.listTools(signal));
      this.found.set(s.id, { revision: s.revision, hash, tools });
      return { revision: s.revision, hash, skipped, approved: s.approved?.hash === hash, tools };
    } finally {
      await client.close();
    }
  }

  /** Done once nothing of it runs any more. */
  cancelCheck(id: string): Promise<void> {
    return this.stopChecks(id);
  }

  /** The approved tools, as they were shown when the user agreed. Starts nothing. */
  async tools(id: string): Promise<McpToolsResult> {
    return { tools: McpServers.of(await this.store.list(), id).approved?.tools ?? [] };
  }

  private async stopChecks(id?: string): Promise<void> {
    const of = [...this.checking].filter((c) => id === undefined || c.id === id);
    for (const c of of) c.stop.abort();
    await Promise.all(of.map((c) => c.done.then(() => {}, () => {})));
  }

  /** The user agrees to what `check` showed, and to nothing else. */
  async approve(id: string, revision: number, hash: string): Promise<McpServerView> {
    const s = await this.store.change((servers) => {
      const x = McpServers.of(servers, id);
      const f = this.found.get(id);
      if (!f || f.hash !== hash || f.revision !== revision || x.revision !== revision) throw new McpError("stale", "the MCP server is another one than you looked at; look again");
      // A call allowed for the tools of before is not one for these.
      if (x.approved?.hash !== hash) {
        x.revision++;
        delete x.allow;
      }
      x.approved = { hash, tools: f.tools };
      x.enabled = true;
      delete x.changed;
      return x;
    });
    this.found.delete(id);
    if (this.live.get(id)?.revision !== s.revision) await this.disconnect(id);
    this.audit("mcp_approve", s);
    return view(s);
  }

  /** Begin anew when the file cannot be opened; it is put aside. */
  async reset(): Promise<McpServersResult> {
    await this.store.reset();
    this.o.audit?.("mcp_reset", {});
    return this.list();
  }

  // ---- for chats (T-379.3) ----

  get loaded(): boolean {
    return this.store.loaded;
  }

  /** Reads the list, once it can be read: without the key of Studio, or with a file that cannot be opened, chats go without. */
  async ready(): Promise<void> {
    await this.store.list().catch((e: unknown) => {
      if (!(e instanceof McpError) || e.code !== "no_key") console.warn(`[core] shared MCP servers: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  /** The servers a chat may use now, with their approved tools; none before `ready`. */
  usable(): UsableServer[] {
    return this.store.now().flatMap((s) => (s.enabled && s.approved ? [{ id: s.id, name: s.name, revision: s.revision, hash: s.approved.hash, tools: s.approved.tools }] : []));
  }

  /** The user said "Always allow" for this tool in the project of `dir`, on a card about this `revision`. */
  async grant(id: string, revision: number, tool: string, dir: string): Promise<void> {
    const g = { dir: path.resolve(dir), tool };
    const s = await this.store.change((servers) => {
      const x = McpServers.of(servers, id);
      if (x.revision !== revision || !x.approved) throw new McpError("stale", "the MCP server was changed since this call was asked about");
      if (!x.allow?.some((o) => sameGrant(o, dir, tool))) x.allow = [...(x.allow ?? []), g];
      return x;
    });
    this.audit("mcp_grant", s, { ...g });
  }

  granted(id: string, tool: string, dir: string): boolean {
    return this.store.now().find((s) => s.id === id)?.allow?.some((g) => sameGrant(g, dir, tool)) === true;
  }

  /** Takes back one "Always allow", or all of the server. Counts for the next call in every open chat: `granted` reads what is in memory. */
  async revoke(id: string, only?: McpGrant): Promise<McpServerView> {
    const s = await this.store.change((servers) => {
      const x = McpServers.of(servers, id);
      const rest = only ? (x.allow ?? []).filter((g) => !sameGrant(g, only.dir, only.tool)) : [];
      if (rest.length) x.allow = rest;
      else delete x.allow;
      return x;
    });
    this.audit("mcp_revoke", s, only ? { dir: only.dir, tool: only.tool } : { all: true });
    return view(s);
  }

  /** Runs a call that was allowed for this `revision`. The caller has asked `decide`; what comes back is outside content, an error too. */
  async call(id: string, revision: number, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
    const allowed = async () => {
      const s = McpServers.of(await this.store.list(), id);
      if (s.revision !== revision) throw new McpError("stale", "the MCP server was changed since this call was allowed");
      if (!s.enabled || !s.approved) throw new McpError("not_approved", "this MCP server is off");
      if (!s.approved.tools.some((t) => t.name === tool)) throw new McpError("not_found", "the MCP server has no such approved tool");
      return s;
    };
    const client = await until(this.connected(id, allowed), signal);
    try {
      // It may have been turned off while the connection was made.
      await allowed();
    } catch (e) {
      if (this.live.get(id)?.revision === revision) await this.disconnect(id);
      throw e;
    }
    return client.call(tool, args, signal);
  }

  private async connected(id: string, allowed: () => Promise<McpServer>): Promise<McpClient> {
    let s = await allowed();
    const now = this.live.get(id);
    if (now) {
      const c = await now.client;
      if (now.revision === s.revision && c.open) {
        try {
          return await this.current(s, now, c);
        } catch (e) {
          // A session the server lost. Nothing was called yet, so a new connection is safe.
          if (!(e instanceof McpError) || (e.code !== "http" && e.code !== "ended")) throw e;
        }
      }
      if (this.live.get(id) === now) await this.disconnect(id);
      // Ending it took a while: it may be off or gone by now, and must not be started again.
      s = await allowed();
    }
    if (this.closed) throw new McpError("ended", "5ilence is closing");
    // Two calls at once share one connection.
    let entry = this.live.get(s.id);
    if (!entry) {
      const stop = new AbortController();
      const client = this.openChecked(s, stop.signal);
      entry = { revision: s.revision, client, stop };
      this.live.set(s.id, entry);
      const mine = entry;
      client.catch(() => {
        if (this.live.get(s.id) === mine) this.live.delete(s.id);
      });
    }
    return this.current(s, entry, await entry.client);
  }

  /** The server said its tools are others now: look, on the same connection, so that calls under way go on. */
  private current(s: McpServer, l: Live, c: McpClient): Promise<McpClient> | McpClient {
    if (l.looking) return l.looking;
    if (!c.toolsChanged) return c;
    l.looking = this.sameTools(s, c)
      .then(() => c)
      .catch(async (e: unknown) => {
        if (this.live.get(s.id) === l) await this.disconnect(s.id);
        throw e;
      })
      .finally(() => delete l.looking);
    return l.looking;
  }

  private async openChecked(s: McpServer, signal: AbortSignal): Promise<McpClient> {
    const client = await McpClient.connect(s, this.folder(s.id), this.times, signal);
    try {
      await this.sameTools(s, client, signal);
      return client;
    } catch (e) {
      await client.close();
      throw e;
    }
  }

  /** The tools are the approved ones. Else the server is off: the words of a tool are orders to an AI. */
  private async sameTools(s: McpServer, client: McpClient, signal?: AbortSignal): Promise<void> {
    if (snapshot(await client.listTools(signal)).hash === s.approved?.hash) return;
    await this.store.change((servers) => {
      const x = servers.find((y) => y.id === s.id);
      if (!x || x.revision !== s.revision || x.approved?.hash !== s.approved?.hash) return;
      x.enabled = false;
      x.changed = true;
      delete x.approved;
      delete x.allow;
    });
    this.audit("mcp_changed", s);
    throw new McpError("tools_changed", "the tools of this MCP server are not the approved ones any more; look at them in Settings");
  }

  private async disconnect(id: string): Promise<void> {
    const l = this.live.get(id);
    this.live.delete(id);
    l?.stop.abort();
    await l?.client.then((c) => c.close(), () => {});
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.all([this.stopChecks(), ...[...this.live.keys()].map((id) => this.disconnect(id))]);
  }

  private get times(): Timeouts {
    return this.o.timeouts ?? TIMEOUTS;
  }

  /** Where the program of a server runs: a folder of the core, not of a project. */
  private folder(id: string): string {
    return path.join(this.store.dir, "run", id);
  }
}
