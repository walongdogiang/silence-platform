// The phone's port was taken when the core started (T-349): the phone gets in once it is free, without anybody at the PC.
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REMOTE_HOST, RemoteServer } from "./remote.js";

const left: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of left.splice(0)) await f();
  vi.restoreAllMocks();
});

const listenOn = (port: number) =>
  new Promise<Server>((resolve) => {
    const s = createServer();
    s.listen(port, REMOTE_HOST, () => resolve(s));
  });
const end = (s: Server) => new Promise<void>((resolve) => s.close(() => resolve()));

async function taken(onChange?: () => void) {
  const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const other = await listenOn(0);
  left.push(() => end(other));
  const { port } = other.address() as AddressInfo;
  const remote = new RemoteServer({ dataDir: mkdtempSync(path.join(os.tmpdir(), "remote-listen-")), port, listenAgainMs: 20, onClient: () => undefined, onChange });
  left.push(() => remote.stop());
  const st = await remote.set({ enabled: true });
  expect(st).toMatchObject({ enabled: true, listening: false, error: `port ${port} is in use` });
  return { said, other, port, remote };
}

describe("a port in use (T-349)", () => {
  it("is tried again until it is free, and logged once", async () => {
    const changed = vi.fn();
    const { said, other, port, remote } = await taken(changed);
    changed.mockClear();
    await new Promise((r) => setTimeout(r, 120));
    expect(changed).not.toHaveBeenCalled();
    expect(remote.status().listening).toBe(false);
    expect(said).toHaveBeenCalledTimes(1);
    await end(other);
    await vi.waitFor(() => expect(remote.status()).toMatchObject({ listening: true, port }));
    expect(remote.status().error).toBeUndefined();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  });

  it("is left alone once Remote control is off, or the core stops", async () => {
    const one = await taken();
    await one.remote.set({ enabled: false });
    const two = await taken();
    await two.remote.stop();
    await end(one.other);
    await end(two.other);
    await new Promise((r) => setTimeout(r, 120));
    expect(one.remote.status().listening).toBe(false);
    expect(two.remote.status().listening).toBe(false);
  });
});
