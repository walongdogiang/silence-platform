import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackageStore, type PackageStoreOptions } from "./packageStore.js";

const SUM = 32;
const url = (n: string) => `https://registry.npmjs.org/${n}/-/${n}-1.0.0.tgz`;
const newDir = () => path.join(mkdtempSync(path.join(os.tmpdir(), "packages-")), "packages");
const store = (dir = newDir(), o: PackageStoreOptions = {}) => new PackageStore(dir, { free: async () => 1e12, ...o });
const onDisk = (s: PackageStore) => (existsSync(s.dir) ? readdirSync(s.dir) : []);
const diskBytes = (s: PackageStore) => onDisk(s).reduce((n, f) => n + statSync(path.join(s.dir, f)).size, 0);

async function add(s: PackageStore, n: string, body = n): Promise<boolean> {
  const it = await s.put(url(n), Buffer.byteLength(body));
  await it?.write(Buffer.from(body));
  await it?.done();
  return it !== null;
}
async function read(s: PackageStore, n: string): Promise<string | null> {
  const hit = await s.get(url(n));
  if (!hit) return null;
  const body = await buffer(hit.body);
  expect(body.length).toBe(hit.size);
  return body.toString();
}

afterEach(() => vi.restoreAllMocks());

describe("the package store", () => {
  it("gives back what came, also to the next run of the core", async () => {
    const s = store();
    expect(await read(s, "a")).toBeNull();
    const it = (await s.put(url("a"), 6))!;
    await it.write(Buffer.from("one"));
    await it.write(Buffer.from("two"));
    expect(await read(s, "a"), "not before all of it came").toBeNull();
    await it.done();
    await it.drop();
    expect(await read(s, "a")).toBe("onetwo");
    expect(await read(store(s.dir), "a")).toBe("onetwo");
    expect(onDisk(s)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]);
    expect(s.bytes).toBe(diskBytes(s));
    await s.forget(url("a"));
    expect(await read(s, "a")).toBeNull();
    expect([onDisk(s), s.bytes]).toEqual([[], 0]);
  });

  it("does not use a file that is cut, changed, empty or under another name", async () => {
    const harm: Record<string, (file: string, other: string) => void> = {
      cut: (f) => truncateSync(f, statSync(f).size - 1),
      changed: (f) => {
        const b = readFileSync(f);
        b[2]! ^= 1;
        writeFileSync(f, b);
      },
      longer: (f) => writeFileSync(f, Buffer.concat([readFileSync(f), Buffer.from("x")])),
      empty: (f) => writeFileSync(f, ""),
      "only a sum": (f) => writeFileSync(f, readFileSync(f).subarray(-SUM)),
      "another package": (f, other) => renameSync(other, f),
    };
    for (const [what, hurt] of Object.entries(harm)) {
      const s = store();
      await add(s, "a", "content of a");
      const [mine] = onDisk(s);
      await add(s, "b", "content of b");
      const other = onDisk(s).find((f) => f !== mine)!;
      expect(await read(s, "a"), what).toBe("content of a");
      hurt(path.join(s.dir, mine!), path.join(s.dir, other));
      expect(await read(s, "a"), what).toBeNull();
      expect(existsSync(path.join(s.dir, mine!)), what).toBe(false);
      expect(await add(s, "a", "content of a"), `${what}: kept again`).toBe(true);
      expect(await read(s, "a"), what).toBe("content of a");
    }
  });

  it("keeps nothing that is shorter or longer than announced, or was given up", async () => {
    const s = store();
    const short = (await s.put(url("a"), 5))!;
    await short.write(Buffer.from("four"));
    await short.done();
    const long = (await s.put(url("b"), 5))!;
    await long.write(Buffer.from("12345"));
    await long.write(Buffer.from("6"));
    await long.done();
    const left = (await s.put(url("c"), 5))!;
    await left.write(Buffer.from("123"));
    expect(onDisk(s)).toHaveLength(1);
    expect(s.bytes).toBe(5 + SUM);
    await left.drop();
    for (const n of ["a", "b", "c"]) expect(await read(s, n), n).toBeNull();
    expect([onDisk(s), s.bytes]).toEqual([[], 0]);
  });

  it("takes a package once when it is downloaded twice at the same time", async () => {
    const s = store();
    const [one, two] = await Promise.all([s.put(url("a"), 3), s.put(url("a"), 3)]);
    expect([one, two].filter(Boolean)).toHaveLength(1);
    const it = (one ?? two)!;
    await it.write(Buffer.from("abc"));
    await it.done();
    expect(await s.put(url("a"), 3)).toBeNull();
    expect(await read(s, "a")).toBe("abc");
    expect(s.bytes).toBe(diskBytes(s));
  });

  it("deletes the longest unused first, and knows the order after a restart", async () => {
    const size = 100;
    const body = (n: string) => n.repeat(size);
    const first = store(undefined, { maxBytes: 3 * (size + SUM) });
    for (const n of ["a", "b", "c"]) await add(first, n, body(n));
    expect(await read(first, "a")).toBe(body("a"));
    await add(first, "d", body("d"));
    expect(await read(first, "b")).toBeNull();
    expect(diskBytes(first)).toBe(3 * (size + SUM));

    // Used in the order c, d, a: the files say so.
    const files = Object.fromEntries(onDisk(first).map((f) => [readFileSync(path.join(first.dir, f)).toString("latin1", 0, 1), path.join(first.dir, f)]));
    ["c", "d", "a"].forEach((n, i) => utimesSync(files[n]!, 1000 + i, 1000 + i));
    const second = store(first.dir, { maxBytes: 3 * (size + SUM) });
    expect(await read(second, "c")).toBe(body("c"));
    await add(second, "e", body("e"));
    expect(await read(second, "d")).toBeNull();
    // `c` was read by the second one: a third one sees that too.
    const third = store(first.dir, { maxBytes: 3 * (size + SUM) });
    await add(third, "f", body("f"));
    expect(await read(third, "a")).toBeNull();
    expect(await read(third, "c")).toBe(body("c"));
    expect(third.bytes).toBe(diskBytes(third));
  });

  it("stays under its limit with many downloads at once, and deletes nothing for one that does not fit", async () => {
    const max = 1000;
    const s = store(undefined, { maxBytes: max });
    await add(s, "old", "x".repeat(500));
    expect(await s.put(url("huge"), max)).toBeNull();
    expect(await read(s, "old")).toHaveLength(500);
    const its = await Promise.all(Array.from({ length: 20 }, (_, i) => s.put(url(`p${i}`), 200)));
    const taken = its.filter((x) => x !== null);
    expect(taken.length).toBeGreaterThan(1);
    expect(s.bytes).toBeLessThanOrEqual(max);
    for (const it of taken) {
      await it.write(Buffer.alloc(200));
      expect(diskBytes(s)).toBeLessThanOrEqual(max);
      await it.done();
    }
    expect(s.bytes).toBe(diskBytes(s));
    expect(s.bytes).toBeLessThanOrEqual(max);
  });

  it("adds nothing to a drive that is nearly full, counting downloads that still run", async () => {
    const GB = 1024 ** 3;
    let free = 4 * GB + 300;
    const s = store(undefined, { free: async () => free });
    await add(s, "a", "old");
    const one = (await s.put(url("b"), 150))!;
    expect(one).not.toBeNull();
    expect(await s.put(url("c"), 150)).toBeNull();
    await one.drop();
    const next = await s.put(url("c"), 150);
    expect(next).not.toBeNull();
    await next!.drop();
    free = 1 * GB;
    expect(await s.put(url("d"), 1)).toBeNull();
    expect(await read(s, "a")).toBe("old");
  });

  it("gives room back when asked, the longest unused first", async () => {
    const s = store();
    for (const n of ["a", "b", "c"]) await add(s, n, "x".repeat(100));
    await s.release(150);
    expect([await read(s, "a"), await read(s, "b")]).toEqual([null, null]);
    expect(await read(s, "c")).toHaveLength(100);
    await s.release(1e9);
    expect([onDisk(s), s.bytes]).toEqual([[], 0]);
  });

  it("removes halves of an earlier run and leaves files that are not its own", async () => {
    const dir = newDir();
    mkdirSync(dir, { recursive: true });
    const half = `${"0".repeat(64)}.tmp`;
    for (const f of [half, "note.txt", "x.tmp"]) writeFileSync(path.join(dir, f), "x");
    const s = store(dir, { maxBytes: 100 });
    await add(s, "a", "a".repeat(50));
    await add(s, "b", "b".repeat(50));
    expect(onDisk(s)).toEqual(expect.arrayContaining(["note.txt", "x.tmp"]));
    expect(onDisk(s)).toHaveLength(3);
    expect(onDisk(s)).not.toContain(half);
  });

  it("never throws when it cannot read or write, and says so once", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "packages-")), "file");
    writeFileSync(file, "x");
    const broken = store(file);
    expect(await broken.put(url("a"), 1)).toBeNull();
    expect(await broken.get(url("a"))).toBeNull();
    await broken.forget(url("a"));
    await broken.release(1);
    expect(said).toHaveBeenCalledTimes(1);

    const noDrive = store(undefined, { free: () => Promise.reject(new Error("no drive")) });
    expect(await noDrive.put(url("a"), 1)).toBeNull();

    // The place of the finished file is taken by something that cannot be replaced.
    const s = store();
    await add(s, "a");
    const [name] = onDisk(s);
    const t = store();
    const it = (await t.put(url("a"), 1))!;
    await it.write(Buffer.from("a"));
    mkdirSync(path.join(t.dir, name!, "sub"), { recursive: true });
    await it.done();
    expect(onDisk(t)).toEqual([name]);
    expect(t.bytes).toBe(0);
  });
});
