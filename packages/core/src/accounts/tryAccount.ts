// Whether an account just signed in to answers (T-421), without making it the one in use: its login goes into a folder of its own for one
// short question, and is gone right after. A core that dies meanwhile leaves the folder to the startup sweep (`TMP_PREFIX`).
import { randomUUID } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { STRICT_CHECK_FILE } from "../backends/agy/index.js";
import type { Backend } from "../backends/types.js";
import { TMP_PREFIX } from "./login.js";
import { AgySlot, removeTemp } from "./slots.js";
import { checkAnswers, type VerifyCheck } from "./verify.js";

/** `ask` has to call `over` once nothing of the AI is left, also when it could not ask. */
export async function tryAgy(o: { accountsDir: string; coreAgyDir: string; login: Buffer; backend: (dir: string) => Backend; ask: (b: Backend, over: () => void) => Promise<unknown> }): Promise<VerifyCheck> {
  const dir = path.join(o.accountsDir, `${TMP_PREFIX}${randomUUID()}`);
  let over!: () => void;
  const ended = new Promise<void>((r) => (over = r));
  try {
    await mkdir(dir, { recursive: true });
    await new AgySlot(dir).write(o.login);
    // Passed for this version already: no second test question.
    await copyFile(path.join(o.coreAgyDir, STRICT_CHECK_FILE), path.join(dir, STRICT_CHECK_FILE)).catch(() => undefined);
  } catch (e) {
    await removeTemp(dir).catch(() => undefined);
    return { state: "refused", why: "failed", detail: (e as NodeJS.ErrnoException).code ?? "its folder could not be made" };
  }
  void ended.then(() => removeTemp(dir)).catch(() => undefined);
  return checkAnswers(() => o.ask(o.backend(dir), over));
}
