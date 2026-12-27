#!/usr/bin/env node
// T-102 probe: tiny stdio MCP server with one tool, `get_token`, returning
// $PROBE_TOKEN. Used to check that a CLI calls an MCP server 5ilence supplies.
// No dependencies: speaks newline-delimited JSON-RPC 2.0 directly.

const token = process.env.PROBE_TOKEN ?? "NO-TOKEN";
let buf = "";
process.stdin.on("data", (c) => {
  buf += c.toString("utf8");
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(JSON.parse(line));
  }
});

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); }

function handle(msg) {
  if (msg.id === undefined) return; // notifications
  switch (msg.method) {
    case "initialize":
      return reply(msg.id, {
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "silence-probe", version: "0.0.1" },
      });
    case "tools/list":
      return reply(msg.id, {
        tools: [{
          name: "get_token",
          description: "Returns the probe token. Read-only, no side effects.",
          inputSchema: { type: "object", properties: {} },
          // PROBE_DESTRUCTIVE=1 marks the tool destructive, to see whether the CLI asks first.
          annotations: process.env.PROBE_DESTRUCTIVE === "1"
            ? { readOnlyHint: false, destructiveHint: true }
            : { readOnlyHint: true },
        }],
      });
    case "tools/call":
      // PROBE_DELAY_MS: how long a call may take before the CLI gives up on it.
      return void setTimeout(() => reply(msg.id, { content: [{ type: "text", text: token }] }), Number(process.env.PROBE_DELAY_MS ?? 0));
    case "ping":
      return reply(msg.id, {});
    default:
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not found" } }) + "\n");
  }
}
