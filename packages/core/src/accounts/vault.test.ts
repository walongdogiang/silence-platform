import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccountStore, AccountsUnavailable, Vault } from "./vault.js";
import { jwtPayload } from "./profile.js";
import { codexWho } from "./slots.js";

const SECRET = "tok-SECRET-123456789";
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "acc-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const keyed = () => {
  const v = new Vault();
  v.setKey(randomBytes(32));
  return v;
};

describe("Vault", () => {
  it("seals and opens; another key cannot open", () => {
    const v = keyed();
    const sealed = v.seal(Buffer.from(SECRET));
    expect(sealed.toString("utf8")).not.toContain(SECRET);
    expect(v.open(sealed).toString()).toBe(SECRET);
    expect(() => keyed().open(sealed)).toThrow(AccountsUnavailable);
  });

  it("without a key nothing works", () => {
    const v = new Vault();
    expect(v.ready).toBe(false);
    expect(() => v.seal(Buffer.from("x"))).toThrow(AccountsUnavailable);
  });
});

describe("AccountStore", () => {
  it("keeps secrets out of the index and updates the entry of the same identity", async () => {
    const s = new AccountStore(dir, keyed());
    const a = await s.put("codex", { key: "codex:1:a@x", email: "a@x" }, Buffer.from(SECRET));
    const again = await s.put("codex", { key: "codex:1:a@x", email: "a@x" }, Buffer.from(`${SECRET}-2`));
    expect(again.id).toBe(a.id);
    expect(await s.list("codex")).toHaveLength(1);
    expect((await s.get("codex", a.id)).secret.toString()).toBe(`${SECRET}-2`);
    const index = await readFile(path.join(dir, "accounts", "index.json"), "utf8");
    expect(index).not.toContain(SECRET);
    expect(index).toContain("a@x");
  });

  it("rename and remove; remove deletes only Studio's copy", async () => {
    const s = new AccountStore(dir, keyed());
    const a = await s.put("codex", { key: "k1" }, Buffer.from(SECRET));
    expect((await s.rename("codex", a.id, "Work")).label).toBe("Work");
    await s.remove("codex", a.id);
    expect(await s.list("codex")).toEqual([]);
    expect(await readdir(path.join(dir, "accounts", "codex"))).toEqual([]);
  });

  it("refuses to write without a key", async () => {
    const s = new AccountStore(dir, new Vault());
    await expect(s.put("codex", { key: "k" }, Buffer.from(SECRET))).rejects.toThrow(AccountsUnavailable);
  });
});

const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

describe("codexWho", () => {
  it("reads who is logged in from the id_token, never the token", () => {
    const who = codexWho(Buffer.from(JSON.stringify({ tokens: { id_token: jwt({ email: "a@x" }), access_token: SECRET, refresh_token: SECRET, account_id: "acc-1" } })));
    expect(who).toEqual({ key: "codex:acc-1:a@x", email: "a@x" });
  });

  it("an API key is known by a hash of it, never by the key", () => {
    const key = (k: string) => codexWho(Buffer.from(JSON.stringify({ OPENAI_API_KEY: k })))?.key;
    expect(key(SECRET)).toMatch(/^codex:key:[a-f0-9]{24}$/);
    expect(key(SECRET)).toBe(key(SECRET));
    expect(key("other")).not.toBe(key(SECRET));
  });

  it("half a file, or none, is nobody", () => {
    for (const text of ["{}", '{"tokens": {"id_tok', "null", ""]) expect(codexWho(Buffer.from(text))).toBeNull();
  });

  it("jwtPayload ignores junk", () => {
    expect(jwtPayload("nope")).toBeNull();
    expect(jwtPayload(42)).toBeNull();
  });
});
