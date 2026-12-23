// Which hosts each AI asked for, and which were refused: node trial/hosts-seen.mjs [since ISO time]
import { readFileSync } from "node:fs";
import { LOG } from "./cli.mjs";
const since = process.argv[2] ?? "";
const seen = {};
for (const line of readFileSync(LOG, "utf8").trim().split("\n")) {
  const e = JSON.parse(line);
  if (e.t < since) continue;
  const what = e.kind === "connect" ? e.host.replace(/:443$/, "") : `(${e.kind})`;
  const key = `${e.cli.padEnd(7)} ${e.ok ? "ok     " : "refused"} ${what}${e.why ? `  — ${e.why}` : ""}`;
  seen[key] = (seen[key] ?? 0) + 1;
}
for (const k of Object.keys(seen).sort()) console.log(String(seen[k]).padStart(4), k);
