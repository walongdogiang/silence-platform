// A scripted Tailscale for the Studio end-to-end tests (T-345): a JSON file holds what it says now, and the test rewrites it.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import type { NetView, Tailscale } from "../api/tailscale.js";

/** `next`: what it says once `connect` was asked for; `ms`: how long that takes. */
type Script = NetView & { next?: NetView; ms?: number };

export class FakeTailscale implements Tailscale {
  constructor(private readonly file: string) {}

  private script(): Script {
    return JSON.parse(readFileSync(this.file, "utf8")) as Script;
  }

  private did(what: string): void {
    appendFileSync(`${this.file}.log`, `${what}\n`);
  }

  async read(): Promise<NetView> {
    const { next: _n, ms: _m, ...view } = this.script();
    return view;
  }

  async connect(): Promise<NetView> {
    const { next, ms = 0 } = this.script();
    if (!next) return this.read();
    this.did("connect");
    await new Promise((r) => setTimeout(r, ms));
    writeFileSync(this.file, JSON.stringify(next));
    return next;
  }

  async disconnect(): Promise<boolean> {
    this.did("disconnect");
    return true;
  }

  open(): void {
    this.did("open");
  }
}
