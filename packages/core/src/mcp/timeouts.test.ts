// A limit of time that never comes: on Node 20 nothing holds an `AbortSignal.timeout` inside `AbortSignal.any`, and once it is collected
// what waits for it waits for good (T-385, measured 2026-12-28).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { McpClient, TIMEOUTS } from "./client.js";
import { httpServer } from "./fakeServer.testkit.js";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function collector(): () => void {
  setFlagsFromString("--expose-gc");
  return runInNewContext("gc") as () => void;
}

/** A connection that waits for a server to take `notifications/initialized`, which it never does. `during` runs meanwhile. */
async function connecting(list: number, during: (stop: AbortController) => unknown): Promise<string> {
  const server = await httpServer();
  server.mode = "mute";
  const stop = new AbortController();
  try {
    const end = McpClient.connect({ target: { type: "http", url: server.url, headers: [] } }, "", { ...TIMEOUTS, list }, stop.signal).then(
      () => "connected",
      (e: { code?: string }) => e.code ?? String(e),
    );
    for (const until = Date.now() + 5_000; !server.requests.some((r) => r.body.includes("notifications/initialized")); await sleep(5)) if (Date.now() > until) throw new Error("the notification never came");
    await during(stop);
    return await Promise.race([end, sleep(3_000).then(() => "still waiting")]);
  } finally {
    stop.abort();
    await server.close();
  }
}

describe("a notification to a server that does not answer", () => {
  it("ends in time, also when memory was collected meanwhile", async () => {
    const gc = collector();
    const collect = async () => {
      for (let n = 0; n < 5; n++) {
        gc();
        await sleep(10);
      }
    };
    expect(await connecting(600, collect)).toBe("unreachable");
  });

  it("ends at once when it is stopped", async () => {
    expect(await connecting(60_000, (stop) => stop.abort())).toBe("cancelled");
  });
});

function files(dir = ""): string[] {
  return readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return files(rel);
    return /\.ts$/.test(e.name) && !/\.(test|testkit)\.ts$/.test(e.name) ? [rel] : [];
  });
}

/** `file:line` of each `AbortSignal.timeout(…)` inside the arguments of an `AbortSignal.any(…)`. One put in a variable first is not seen. */
function lost(file: string, text: string): string[] {
  if (!text.includes("AbortSignal")) return []; // reading them all as code takes seconds
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const calls = (n: ts.Node, name: string): n is ts.CallExpression =>
    ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === name && /(?:^|\.)AbortSignal$/.test(n.expression.expression.getText(source));
  const found: string[] = [];
  const visit = (n: ts.Node, inAny: boolean): void => {
    if (inAny && calls(n, "timeout")) found.push(`${file}:${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1}`);
    const within = inAny || calls(n, "any");
    ts.forEachChild(n, (c) => visit(c, within));
  };
  visit(source, false);
  return found;
}

describe("AbortSignal.timeout inside AbortSignal.any", () => {
  it("is nowhere in the core", () => {
    const found = files().flatMap((f) => lost(f, readFileSync(path.join(SRC, f), "utf8")));
    expect(found, "use an AbortController and setTimeout, as `checkAi` in ais/check.ts does").toEqual([]);
  });

  it("the check sees it at any depth, and nothing else", () => {
    const at = (text: string) => lost("x.ts", text);
    expect(at("f(\n  AbortSignal.any([a, AbortSignal.timeout(5)]),\n);")).toEqual(["x.ts:2"]);
    expect(at("AbortSignal.any([a, ...(b ? [AbortSignal.any([c, AbortSignal.timeout(5)])] : [])]);")).toEqual(["x.ts:1"]);
    expect(at("AbortSignal.any([a, b.signal]); f(AbortSignal.timeout(5));")).toEqual([]);
    expect(at("const s = a ? AbortSignal.any([a, b]) : AbortSignal.timeout(5);")).toEqual([]);
    expect(at('// AbortSignal.any([a, AbortSignal.timeout(5)])\nconst s = "AbortSignal.any([a, AbortSignal.timeout(5)])";')).toEqual([]);
  });
});
