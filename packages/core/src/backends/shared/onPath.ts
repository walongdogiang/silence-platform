import { stat } from "node:fs/promises";
import path from "node:path";

/** Is there a file of this name in a folder of `PATH`? Nothing is started. */
export async function onPath(file: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  // A copy of `process.env` no longer takes `PATH` for Windows' own `Path`.
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).map((d) => d.replace(/^"(.*)"$/, "$1")).filter(Boolean);
  const there = await Promise.all(dirs.map((d) => stat(path.join(d, file)).then((s) => s.isFile(), () => false)));
  return there.includes(true);
}
