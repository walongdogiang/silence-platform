import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findTranscript, IMAGE_LIMIT, repairTranscript } from "./repair.js";

const big = "A".repeat(6 * 1024 * 1024);
const line = (o: unknown) => JSON.stringify(o);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "repair-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("repairTranscript (T-172)", () => {
  it("drops blank text blocks, fills sole ones, and replaces oversized images, keeping other lines byte for byte", async () => {
    const lines = [
      `{"type":"summary","note":"untouched" }`,
      line({ type: "user", uuid: "u1", message: { role: "user", content: [{ type: "text", text: "hi" }, { type: "text", text: "" }] } }),
      line({ type: "assistant", uuid: "a1", parentUuid: "u1", message: { role: "assistant", content: [{ type: "text", text: " \n\t" }] } }),
      line({ type: "user", uuid: "u2", parentUuid: "a1", message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: big } }, { type: "text", text: "look" }] } }),
      line({ type: "user", uuid: "u3", parentUuid: "u2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: big } }, { type: "text", text: "" }] }] } }),
      "{not json",
      line({ type: "assistant", uuid: "a2", message: { role: "assistant", content: [{ type: "text", text: "fine" }] } }),
    ];
    const file = path.join(dir, "s.jsonl");
    await writeFile(file, lines.join("\n") + "\n");

    const r = await repairTranscript(file);
    expect(r).toEqual({ emptyText: 3, images: 2 });

    const out = (await readFile(file, "utf8")).split("\n");
    expect(out[0]).toBe(lines[0]);
    expect(out[5]).toBe("{not json");
    expect(out[6]).toBe(lines[6]);
    expect(out[7]).toBe("");
    const u1 = JSON.parse(out[1]!);
    expect(u1.message.content).toEqual([{ type: "text", text: "hi" }]);
    expect(u1.uuid).toBe("u1");
    expect(JSON.parse(out[2]!).message.content).toEqual([{ type: "text", text: "(empty)" }]);
    const u2 = JSON.parse(out[3]!).message.content;
    expect(u2[0].type).toBe("text");
    expect(u2[0].text).toMatch(/image removed by 5ilence: 6\.0 MB/);
    expect(u2[1]).toEqual({ type: "text", text: "look" });
    const tr = JSON.parse(out[4]!).message.content[0];
    expect(tr.type).toBe("tool_result");
    expect(tr.content).toHaveLength(1);
    expect(tr.content[0].text).toMatch(/image removed by 5ilence/);

    // The original is kept next to it, under a name Claude does not list as a session.
    const baks = (await readdir(dir)).filter((f) => f.endsWith(".5ilence-bak"));
    expect(baks).toHaveLength(1);
    expect(await readFile(path.join(dir, baks[0]!), "utf8")).toBe(lines.join("\n") + "\n");
  });

  it("leaves a healthy transcript alone: no write, no backup", async () => {
    const file = path.join(dir, "ok.jsonl");
    const body = line({ type: "user", message: { content: [{ type: "text", text: "hi" }, { type: "image", source: { type: "base64", data: "AAAA" } }] } }) + "\n";
    await writeFile(file, body);
    const before = (await stat(file)).mtimeMs;
    expect(await repairTranscript(file)).toEqual({ emptyText: 0, images: 0 });
    expect((await stat(file)).mtimeMs).toBe(before);
    expect(await readdir(dir)).toEqual(["ok.jsonl"]);
  });

  it("keeps CRLF line ends and an image right at the limit", async () => {
    const file = path.join(dir, "crlf.jsonl");
    const atLimit = "A".repeat(IMAGE_LIMIT);
    await writeFile(file, [line({ type: "user", message: { content: [{ type: "image", source: { type: "base64", data: atLimit } }, { type: "text", text: "" }, { type: "text", text: "x" }] } }), line({ type: "x" })].join("\r\n"));
    expect(await repairTranscript(file)).toEqual({ emptyText: 1, images: 0 });
    const out = await readFile(file, "utf8");
    expect(out.split("\r\n")).toHaveLength(2);
    expect(out).toContain(atLimit);
  });

  it("does not write when the file changed while it was being read", async () => {
    const file = path.join(dir, "busy.jsonl");
    await writeFile(file, line({ type: "user", message: { content: [{ type: "text", text: "" }, { type: "text", text: "x" }] } }) + "\n");
    const r = await repairTranscript(file, {
      beforeWrite: async () => {
        await writeFile(file, "appended\n", { flag: "a" });
      },
    });
    expect(r).toEqual({ emptyText: 0, images: 0 });
    expect(await readFile(file, "utf8")).toContain("appended");
    expect((await readdir(dir)).some((f) => f.endsWith(".5ilence-bak"))).toBe(false);
  });
});

describe("findTranscript (T-172)", () => {
  it("finds the session in the folder Claude names after the cwd, else in any project folder", async () => {
    const cwd = "D:\\work\\my repo";
    const direct = path.join(dir, "projects", "D--work-my-repo");
    await mkdir(direct, { recursive: true });
    await writeFile(path.join(direct, "s1.jsonl"), "");
    expect(await findTranscript(dir, cwd, "s1")).toBe(path.join(direct, "s1.jsonl"));

    const other = path.join(dir, "projects", "elsewhere");
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, "s2.jsonl"), "");
    expect(await findTranscript(dir, cwd, "s2")).toBe(path.join(other, "s2.jsonl"));

    expect(await findTranscript(dir, cwd, "nope")).toBeUndefined();
    expect(await findTranscript(path.join(dir, "missing"), cwd, "s1")).toBeUndefined();
    expect(await findTranscript(dir, cwd, "../x")).toBeUndefined();
  });
});
