import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { git, repoWith } from "../jobs/jobs.testkit.js";
import { inProject, PhoneSettings } from "./settings.js";

vi.setConfig({ testTimeout: 60_000 });
const data = () => mkdtempSync(path.join(os.tmpdir(), "phone-"));

describe("what the phone may do", () => {
  it("begins with no project and with chats as they were, and writes nothing for that", async () => {
    const dir = data();
    expect(await new PhoneSettings(dir).view()).toEqual({ projects: [], chats: true, approve: false, pin: "none" });
    expect(existsSync(path.join(dir, "phone.json"))).toBe(false);
  });

  it("keeps projects and the switch over a restart; allowing a project does not touch the switch", async () => {
    const dir = data();
    const root = repoWith({ "sub/a.txt": "1\n" });
    const s = new PhoneSettings(dir);
    const p = await s.allow(path.join(root, "sub"));
    expect(p).toMatchObject({ name: path.basename(root), folder: path.join(root, "sub") });
    expect(await s.view()).toEqual({ projects: [{ id: p.id, name: p.name, folder: p.folder }], chats: true, approve: false, pin: "none" });
    await s.setChats(false);
    const again = new PhoneSettings(dir);
    expect(await again.view()).toMatchObject({ projects: [{ id: p.id }], chats: false });
    await again.remove(p.id);
    expect(await new PhoneSettings(dir).view()).toEqual({ projects: [], chats: false, approve: false, pin: "none" });
    await expect(again.allow(os.tmpdir())).rejects.toThrow("not in a git repository");
  });

  it("has one line for a repository and all of its worktrees", async () => {
    const root = repoWith({ "a.txt": "1\n" });
    const tree = path.join(data(), "tree");
    git(root, "worktree", "add", "-q", tree, "-b", "other");
    const s = new PhoneSettings(data());
    const first = await s.allow(root);
    const second = await s.allow(tree);
    expect(second.id).toBe(first.id);
    expect(second.git_dir.toLowerCase()).toBe(first.git_dir.toLowerCase());
    expect((await s.projects()).map((p) => p.folder)).toEqual([tree]);
    expect(inProject({ root, git_dir: first.git_dir.toUpperCase() }, second)).toBe(true);
    // `first.root`, as git names it: the record of a job has that too, and the temp folder may have a short name (CI).
    expect(inProject({ root: first.root }, first), "a record without git_dir").toBe(true);
    expect(inProject({ root: tree, git_dir: path.join(tree, ".git") }, second)).toBe(false);
  });

  it("allows nothing while its file is damaged, and does not write over it", async () => {
    const dir = data();
    const file = path.join(dir, "phone.json");
    const root = repoWith({ "a.txt": "1\n" });
    for (const text of ["{", "[]", '{"projects":[{"id":"x"}]}', '{"projects":[],"chats":"yes"}', '{"projects":[],"pin":{"salt":"","hash":"","wrong":0}}', `{"projects":[],"pin":{"salt":"${"0".repeat(32)}","hash":"${"0".repeat(64)}","wrong":-1}}`]) {
      writeFileSync(file, text);
      const s = new PhoneSettings(dir);
      expect(await s.view(), text).toEqual({ projects: [], chats: false, approve: false, pin: "none", broken: true });
      expect(await s.chats()).toBe(false);
      await expect(s.allow(root)).rejects.toThrow("Reset them first");
      await expect(s.setChats(true)).rejects.toThrow("Reset them first");
      expect(readFileSync(file, "utf8")).toBe(text);
      await s.reset();
      expect(await s.view(), "stays off").toEqual({ projects: [], chats: false, approve: false, pin: "none" });
    }
  });

  it("reads again after a failure that passed, and then resets nothing", async () => {
    const dir = data();
    const s = new PhoneSettings(dir);
    const file = path.join(dir, "phone.json");
    mkdirSync(file); // cannot be read as a file
    expect(await s.view()).toMatchObject({ broken: true });
    rmdirSync(file);
    writeFileSync(file, JSON.stringify({ projects: [], chats: true }));
    await s.reset();
    expect(await s.view()).toEqual({ projects: [], chats: true, approve: false, pin: "none" });
  });
});

describe("allowing steps from the phone (T-327.4)", () => {
  it("is off until the user turns it on, and off again when the file breaks", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "phone-approve-"));
    expect(await new PhoneSettings(dir).approve()).toBe(false);
    await new PhoneSettings(dir).setApprove(true);
    await new PhoneSettings(dir).setChats(false);
    expect(await new PhoneSettings(dir).view()).toMatchObject({ chats: false, approve: true });
    for (const bad of ["{", JSON.stringify({ projects: [], approve: "yes" })]) {
      writeFileSync(path.join(dir, "phone.json"), bad);
      expect(await new PhoneSettings(dir).approve()).toBe(false);
    }
  });
});

describe("the PIN (T-280.14)", () => {
  const PIN = "314159";
  const WRONG = "271828";
  const file = (dir: string) => path.join(dir, "phone.json");
  const withPin = async (dir = data()) => {
    const s = new PhoneSettings(dir);
    await s.setPin(PIN);
    return { dir, s };
  };

  it("has 6 to 12 digits, is not easy to guess, and is not repeated in what is said about it", async () => {
    const dir = data();
    const s = new PhoneSettings(dir);
    for (const pin of ["12345", "1234567890123", "31415a", "314 159", " 314159", "314159\n", "٣١٤١٥٩", "", 314159, null]) {
      const e = await s.setPin(pin).then(() => null, (x: Error) => x);
      expect(e?.message, String(pin)).toBe("a PIN has 6 to 12 digits and nothing else");
    }
    for (const pin of ["111111", "123456", "654321", "7890123", "210987", "000000000000"]) {
      const e = await s.setPin(pin).then(() => null, (x: Error) => x);
      expect(e?.message, pin).toContain("too easy to guess");
      expect(e?.message).not.toContain(pin);
    }
    expect(await s.tryPin(PIN)).toEqual({ code: "pin_missing" });
    expect(existsSync(file(dir))).toBe(false);
  });

  it("is kept as a salted hash, next to the rest", async () => {
    const { dir, s } = await withPin();
    await s.setChats(false);
    const text = readFileSync(file(dir), "utf8");
    expect(text).not.toContain(PIN);
    expect(JSON.parse(text)).toMatchObject({ chats: false, pin: { salt: expect.stringMatching(/^[0-9a-f]{32}$/) as string, wrong: 0 } });
    const { dir: other } = await withPin();
    expect((JSON.parse(readFileSync(file(other), "utf8")) as { pin: { hash: string } }).pin.hash).not.toBe((JSON.parse(text) as { pin: { hash: string } }).pin.hash);
    expect(await new PhoneSettings(dir).view()).toEqual({ projects: [], chats: false, approve: false, pin: "set" });
    expect(await new PhoneSettings(dir).tryPin(PIN)).toEqual({ ok: true });
  });

  it("is locked after five wrong tries, over a restart, until a new one is set", async () => {
    const { dir, s } = await withPin();
    for (const left of [4, 3]) expect(await s.tryPin(WRONG)).toEqual({ code: "pin_wrong", left });
    for (const pin of ["12", "", undefined, 314159]) expect(await s.tryPin(pin), "no try").toEqual({ code: "pin_format" });
    expect(await s.tryPin(PIN), "begins anew").toEqual({ ok: true });
    for (const left of [4, 3, 2]) expect(await s.tryPin(WRONG)).toEqual({ code: "pin_wrong", left });
    const again = new PhoneSettings(dir);
    expect(await again.tryPin(WRONG)).toEqual({ code: "pin_wrong", left: 1 });
    expect(await again.tryPin(WRONG)).toEqual({ code: "pin_locked", now: true });
    for (const x of [again, new PhoneSettings(dir)]) {
      expect(await x.tryPin(PIN), "the right one too").toEqual({ code: "pin_locked" });
      expect((await x.view()).pin).toBe("locked");
    }
    await again.setChats(true);
    expect((await again.view()).pin, "another setting does not open it").toBe("locked");
    await again.setPin("161803");
    expect(await again.tryPin(PIN)).toEqual({ code: "pin_wrong", left: 4 });
    expect(await again.tryPin("161803")).toEqual({ ok: true });
  });

  it("gives five tries to many that come at once", async () => {
    const { s } = await withPin();
    const all = await Promise.all([...Array.from({ length: 20 }, () => s.tryPin(WRONG)), s.tryPin(PIN)]);
    expect(all.filter((x) => "code" in x && x.code === "pin_wrong")).toHaveLength(4);
    expect(all.filter((x) => "now" in x)).toHaveLength(1);
    expect(all.at(-1)).toEqual({ code: "pin_locked" });
  });

  it("refuses the right one when the try cannot be counted, and lets it in when only the way back to zero fails", async () => {
    const { dir, s } = await withPin();
    const text = readFileSync(file(dir), "utf8");
    rmSync(file(dir));
    mkdirSync(file(dir)); // nothing can be written there
    await expect(s.tryPin(PIN)).rejects.toThrow();
    rmdirSync(file(dir));
    writeFileSync(file(dir), text);
    const save = vi.spyOn(s as unknown as { save: (x: { pin: { wrong: number } }) => Promise<void> }, "save");
    const real = save.getMockImplementation() ?? Object.getPrototypeOf(s).save.bind(s);
    save.mockImplementation((x) => (x.pin.wrong === 0 ? Promise.reject(new Error("disk full")) : real(x)));
    expect(await s.tryPin(PIN)).toEqual({ ok: true });
    save.mockRestore();
    expect(await s.tryPin(WRONG), "the try that went well does not count").toEqual({ code: "pin_wrong", left: 4 });
  });

  it("is forgotten when it is removed, locked or not, and nothing else is (T-319)", async () => {
    for (const locked of [false, true]) {
      const { dir, s } = await withPin();
      await s.setChats(false);
      const p = await s.allow(repoWith({ "a.txt": "1\n" }));
      for (let i = 0; i < (locked ? 5 : 2); i++) await s.tryPin(WRONG);
      expect((await s.view()).pin).toBe(locked ? "locked" : "set");
      await s.removePin();
      expect(JSON.parse(readFileSync(file(dir), "utf8")), "no salt, no hash, no count").toEqual({ projects: [p], chats: false });
      for (const x of [s, new PhoneSettings(dir)]) {
        for (const pin of [PIN, WRONG, "", undefined]) expect(await x.tryPin(pin)).toEqual({ code: "pin_missing" });
        expect(await x.view()).toMatchObject({ projects: [{ id: p.id }], chats: false, pin: "none" });
      }
      await s.removePin();
      await s.setPin(PIN);
      expect(await s.tryPin(WRONG), "counts from the start").toEqual({ code: "pin_wrong", left: 4 });
    }
  });

  it("goes with a reset of the broken file", async () => {
    const dir = data();
    writeFileSync(file(dir), "{");
    const s = new PhoneSettings(dir);
    await expect(s.setPin(PIN)).rejects.toThrow("Reset them first");
    await expect(s.removePin()).rejects.toThrow("Reset them first");
    expect(await s.tryPin(PIN)).toEqual({ code: "pin_missing" });
    await s.reset();
    await s.setPin(PIN);
    expect(await s.tryPin(PIN)).toEqual({ ok: true });
  });
});
