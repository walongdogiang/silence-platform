import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureBuilt, hashFiles, isFresh, listFiles, STAMP } from "./build-if-changed.mjs";

let root;
const put = (rel, text) => {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};

// A fake target: "building" writes out/index.js, like tsc writing dist/index.js.
const target = {
  out: "out",
  sentinel: "out/index.js",
  cmd: ["build"],
  inputs: (r) => listFiles(r, "src"),
};
function fakeRun(log = []) {
  return (args) => {
    log.push(args);
    put("out/index.js", `built ${Date.now()}`);
    return 0;
  };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "build-if-changed-"));
  put("src/a.ts", "export const a = 1;");
  put("src/sub/b.ts", "export const b = 2;");
  put("src/a.test.ts", "test");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("listFiles / hashFiles", () => {
  it("lists repo-relative posix paths and leaves tests out", () => {
    expect(listFiles(root, "src").sort()).toEqual(["src/a.ts", "src/sub/b.ts"]);
    expect(listFiles(root, "missing")).toEqual([]);
  });

  it("changes with content and with the file set, and is null when a file is missing", () => {
    const h1 = hashFiles(root, ["src/a.ts", "src/sub/b.ts"]);
    expect(hashFiles(root, ["src/sub/b.ts", "src/a.ts"])).toBe(h1);
    put("src/a.ts", "export const a = 3;");
    expect(hashFiles(root, ["src/a.ts", "src/sub/b.ts"])).not.toBe(h1);
    expect(hashFiles(root, ["src/a.ts"])).not.toBe(h1);
    expect(hashFiles(root, ["src/gone.ts"])).toBeNull();
  });
});

describe("ensureBuilt", () => {
  it("builds the first time, then skips until an input changes", () => {
    const runs = [];
    expect(ensureBuilt(root, "t", target, fakeRun(runs), () => {})).toBe(0);
    expect(runs).toHaveLength(1);
    expect(isFresh(root, target)).toBe(true);

    ensureBuilt(root, "t", target, fakeRun(runs), () => {});
    expect(runs).toHaveLength(1);

    put("src/a.test.ts", "edited test");
    expect(isFresh(root, target)).toBe(true);

    put("src/sub/b.ts", "export const b = 4;");
    expect(isFresh(root, target)).toBe(false);
    ensureBuilt(root, "t", target, fakeRun(runs), () => {});
    expect(runs).toHaveLength(2);
  });

  it("rebuilds when a deleted input or another build changed things", () => {
    ensureBuilt(root, "t", target, fakeRun(), () => {});
    rmSync(path.join(root, "src/sub/b.ts"));
    expect(isFresh(root, target)).toBe(false);

    ensureBuilt(root, "t", target, fakeRun(), () => {});
    expect(isFresh(root, target)).toBe(true);
    // An unstamped build (e.g. `pnpm build:core`) rewrites the sentinel.
    const later = new Date(Date.now() + 5000);
    utimesSync(path.join(root, "out/index.js"), later, later);
    expect(isFresh(root, target)).toBe(false);
  });

  it("drops the stamp before building and leaves none when the build fails", () => {
    ensureBuilt(root, "t", target, fakeRun(), () => {});
    put("src/a.ts", "changed");
    expect(ensureBuilt(root, "t", target, () => 2, () => {})).toBe(2);
    expect(existsSync(path.join(root, "out", STAMP))).toBe(false);
    // Reverting the edit must not revive the old stamp over a half-written output.
    put("src/a.ts", "export const a = 1;");
    expect(isFresh(root, target)).toBe(false);
  });

  // T-299: the file system's clock can be ahead of Date.now(), so a file written just before the build
  // may carry a time after its start.
  it("stamps when an input's time is ahead of the JS clock but nothing changed", () => {
    const ahead = new Date(Date.now() + 5000);
    utimesSync(path.join(root, "src/a.ts"), ahead, ahead);
    ensureBuilt(root, "t", target, fakeRun(), () => {});
    expect(isFresh(root, target)).toBe(true);
  });

  // Each edit is the very first thing the build does.
  const A = "export const a = 1;";
  const abs = (rel) => path.join(root, rel);
  it.each([
    ["edited", () => put("src/a.ts", "edited during build")],
    ["edited to the same size", () => put("src/a.ts", A.replace("1", "2"))],
    [
      "edited to the same size with its old time",
      () => {
        const { atime, mtime } = statSync(abs("src/a.ts"));
        put("src/a.ts", A.replace("1", "2"));
        utimesSync(abs("src/a.ts"), atime, mtime);
      },
    ],
    [
      "edited, then put back",
      () => {
        put("src/a.ts", "x");
        put("src/a.ts", A);
        const t = new Date(Date.now() + 1000); // a real second save comes later than the first
        utimesSync(abs("src/a.ts"), t, t);
      },
    ],
    ["added", () => put("src/new.ts", "new")],
    ["moved in with an old time", () => renameSync(abs("old.ts"), abs("src/old.ts"))],
    ["deleted", () => rmSync(abs("src/sub/b.ts"))],
  ])("writes no stamp when an input was %s while the build ran", (_what, edit) => {
    put("old.ts", "old");
    utimesSync(abs("old.ts"), new Date(1e12), new Date(1e12));
    const run = () => {
      edit();
      return fakeRun()([]);
    };
    expect(ensureBuilt(root, "t", target, run, () => {})).toBe(0);
    expect(existsSync(path.join(root, "out", STAMP))).toBe(false);
  });

  it("stamps the first build when its inputs are known only afterwards, unless one changed", () => {
    // Like the phone app: the build writes the list of files it read.
    const late = { ...target, inputs: (r) => (existsSync(path.join(r, "out/index.js")) ? listFiles(r, "src") : null) };
    // Let the file clock pass the inputs' times: here a tie counts as changed.
    const until = Date.now() + 50;
    while (Date.now() < until);
    ensureBuilt(root, "t", late, fakeRun(), () => {});
    expect(isFresh(root, late)).toBe(true);

    rmSync(path.join(root, "out"), { recursive: true });
    const run = () => {
      put("src/a.ts", A.replace("1", "2"));
      return fakeRun()([]);
    };
    ensureBuilt(root, "t", late, run, () => {});
    expect(existsSync(path.join(root, "out", STAMP))).toBe(false);
  });

  it("always builds when the inputs cannot be known (no manifest yet)", () => {
    const noManifest = { ...target, inputs: () => null };
    const runs = [];
    ensureBuilt(root, "t", noManifest, fakeRun(runs), () => {});
    ensureBuilt(root, "t", noManifest, fakeRun(runs), () => {});
    expect(runs).toHaveLength(2);
  });
});
