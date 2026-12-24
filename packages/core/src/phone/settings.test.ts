import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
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
    expect(await new PhoneSettings(dir).view()).toEqual({ projects: [], chats: true });
    expect(existsSync(path.join(dir, "phone.json"))).toBe(false);
  });

  it("keeps projects and the switch over a restart; allowing a project does not touch the switch", async () => {
    const dir = data();
    const root = repoWith({ "sub/a.txt": "1\n" });
    const s = new PhoneSettings(dir);
    const p = await s.allow(path.join(root, "sub"));
    expect(p).toMatchObject({ name: path.basename(root), folder: path.join(root, "sub") });
    expect(await s.view()).toEqual({ projects: [{ id: p.id, name: p.name, folder: p.folder }], chats: true });
    await s.setChats(false);
    const again = new PhoneSettings(dir);
    expect(await again.view()).toMatchObject({ projects: [{ id: p.id }], chats: false });
    await again.remove(p.id);
    expect(await new PhoneSettings(dir).view()).toEqual({ projects: [], chats: false });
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
    for (const text of ["{", "[]", '{"projects":[{"id":"x"}]}', '{"projects":[],"chats":"yes"}']) {
      writeFileSync(file, text);
      const s = new PhoneSettings(dir);
      expect(await s.view(), text).toEqual({ projects: [], chats: false, broken: true });
      expect(await s.chats()).toBe(false);
      await expect(s.allow(root)).rejects.toThrow("Reset them first");
      await expect(s.setChats(true)).rejects.toThrow("Reset them first");
      expect(readFileSync(file, "utf8")).toBe(text);
      await s.reset();
      expect(await s.view(), "stays off").toEqual({ projects: [], chats: false });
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
    expect(await s.view()).toEqual({ projects: [], chats: true });
  });
});
