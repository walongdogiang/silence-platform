import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccountStore, AccountsUnavailable, Vault } from "./vault.js";
import { CodexSlot, jwtPayload } from "./slots.js";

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

describe("CodexSlot", () => {
  it("reads who is logged in from the id_token, never the token", () => {
    const slot = new CodexSlot({ CODEX_HOME: dir });
    const auth = Buffer.from(JSON.stringify({ tokens: { id_token: jwt({ email: "a@x" }), access_token: SECRET, refresh_token: SECRET, account_id: "acc-1" } }));
    const who = slot.identity(auth, () => "fp");
    expect(who).toEqual({ key: "codex:acc-1:a@x", email: "a@x" });
    expect(JSON.stringify(who)).not.toContain(SECRET);
  });

  it("an API-key login gets a keyed hash, not the key", () => {
    const v = keyed();
    const slot = new CodexSlot({ CODEX_HOME: dir });
    const who = slot.identity(Buffer.from(JSON.stringify({ OPENAI_API_KEY: SECRET })), (s) => v.fingerprint(s));
    expect(who?.key).toMatch(/^codex:fp:[a-f0-9]{24}$/);
    expect(who?.key).not.toContain(SECRET);
  });

  it("reads and writes $CODEX_HOME/auth.json", async () => {
    const slot = new CodexSlot({ CODEX_HOME: dir });
    expect(await slot.read()).toBeNull();
    await slot.write(Buffer.from("{}"));
    expect((await slot.read())?.toString()).toBe("{}");
    expect(await readdir(dir)).toEqual(["auth.json"]);
  });

  it("jwtPayload ignores junk", () => {
    expect(jwtPayload("nope")).toBeNull();
    expect(jwtPayload(42)).toBeNull();
  });
});
