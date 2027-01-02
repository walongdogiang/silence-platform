// Where a chat's worktree goes and what it is called (T-435.1): `<main checkout>/.5ilence/worktrees/<name>`, hidden from
// git by a `.gitignore` of its own, named after the chat. Where that cannot be, the old place outside the repo is used.
import { link, mkdir, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { isSecret } from "../risk/classify.js";
import { redact } from "../store/redact.js";
import { git, isInside, realPath } from "./git.js";

/** Below the main checkout, `/` between folders. */
export const WORKTREES_DIR = ".5ilence/worktrees";

const MAX_NAME = 40;
/** Names Windows keeps for devices. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;

/** `Sửa lỗi đăng nhập!` → `sua-loi-dang-nhap`; "" when nothing usable is left. Secrets in the text are masked first: the name becomes a branch. */
export function slugName(text: string): string {
  const line = redact(text.trim().split(/\r?\n/)[0] ?? "").slice(0, 300);
  const plain = line.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase();
  let slug = plain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug.length > MAX_NAME) {
    const cut = slug.lastIndexOf("-", MAX_NAME);
    slug = slug.slice(0, cut > 0 ? cut : MAX_NAME);
  }
  if (RESERVED.test(slug)) return `chat-${slug}`;
  // A folder called `credentials` would make every path in it look like a secret.
  return isSecret(slug) ? "" : slug;
}

/** Top of the main checkout of the repository `dir` is in. Null for a bare repository or a submodule, which have none that git names. */
export async function mainCheckout(dir: string): Promise<string | null> {
  const r = await git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return r.ok && path.basename(r.out) === ".git" ? path.dirname(path.resolve(r.out)) : null;
}

/** The worktree at `top` (its root folder) lies where 5ilence puts them in the checkout `main`. */
export async function isNested(main: string, top: string): Promise<boolean> {
  const place = path.join(await realPath(main), WORKTREES_DIR);
  const parent = path.dirname(await realPath(top));
  return isInside(place, parent) && isInside(parent, place);
}

/** Make the folder for worktrees in `main`, hidden from git. Null when it cannot be used: a link, not hidden, not writable. */
export async function nestedPlace(main: string): Promise<string | null> {
  try {
    let dir = await realPath(main);
    for (const part of WORKTREES_DIR.split("/")) {
      dir = path.join(dir, part);
      await mkdir(dir, { recursive: true });
      // A link leads out of the repository, or to a folder nobody meant.
      const real = await realPath(dir);
      if (!isInside(real, dir) || !isInside(dir, real)) return null;
    }
    await hide(dir);
    return (await git(main, ["check-ignore", "-q", `${WORKTREES_DIR}/x`])).ok ? dir : null;
  } catch {
    return null;
  }
}

/** A `.gitignore` that hides the folder and itself. It appears whole or not at all, and never replaces one that is there. */
async function hide(dir: string): Promise<void> {
  const file = path.join(dir, ".gitignore");
  const text = "# Made by 5ilence: worktrees of chats, not part of the project.\n*\n";
  const part = path.join(dir, `.gitignore.${process.pid}.${Math.random().toString(16).slice(2)}`);
  const there = (e: NodeJS.ErrnoException) => {
    if (e.code !== "EEXIST") throw e;
  };
  await writeFile(part, text);
  try {
    // Some disks have no hard links.
    await link(part, file).catch((e: NodeJS.ErrnoException) => (e.code === "EEXIST" ? undefined : writeFile(file, text, { flag: "wx" }).catch(there)));
  } finally {
    await rm(part, { force: true });
  }
}

/**
 * Take a folder name in `parent`: `want`, else `want-2`, `want-3`… Making the folder is what takes it, so two chats, also of
 * two cores, never get the same one. `free` says no to names that are in use elsewhere.
 */
export async function takeName(parent: string, want: string, free: (name: string) => Promise<boolean>, from = 1): Promise<{ name: string; n: number }> {
  for (let n = from; n < from + 1000; n++) {
    const name = n === 1 ? want : `${want}-${n}`;
    if (!(await free(name))) continue;
    try {
      await mkdir(path.join(parent, name));
      return { name, n };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  throw new Error(`no free folder name for ${want} in ${parent}`);
}

/** Give a name back whose worktree was not made. Only an empty folder goes. */
export const giveBack = (dir: string): Promise<void> => rmdir(dir).catch(() => undefined);
