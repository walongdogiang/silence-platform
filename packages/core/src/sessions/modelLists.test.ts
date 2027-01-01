// The models of an AI by account (T-418.3): plans differ, and a live session says only what its own account has.
import { expect, it } from "vitest";
import type { Backend, BackendModel } from "../backends/types.js";
import { AccountsInUse } from "./inUse.js";
import type { Session } from "./manager.js";
import { ModelLists } from "./modelLists.js";

const model = (id: string): BackendModel => ({ id, label: id, efforts: [] });

it("each account has its own list, asked once; a switch asks the new one", async () => {
  const inUse = new AccountsInUse();
  inUse.switched("codex", "a");
  const asked: Array<string | undefined> = [];
  const lists = new ModelLists({ inUse, open: () => [], stale: () => false, on: () => ({ cli: "codex", account: "a" }) });
  const backend = { listModels: async (account?: string) => (asked.push(account), [model(account ?? inUse.of("codex"))]) } as unknown as Backend;
  const ids = async (x: Parameters<typeof lists.get>[0]) => (await lists.get(x, backend))?.map((m) => m.id);
  expect([await ids("codex"), await ids({ cli: "codex", account: "b" }), await ids({ cli: "codex", account: "a" })]).toEqual([["a"], ["b"], ["a"]]);
  expect(asked).toEqual([undefined, "b"]);
  inUse.switched("codex", "b");
  lists.forget("codex");
  expect(await ids("codex")).toEqual(["b"]);
  expect(asked).toHaveLength(3);
});

it("a live session answers for its own account only", async () => {
  const session = (account: string) => ({ backend: "claude", backendSessionId: "s", handle: { models: async () => [model(`of-${account}`)] }, accounts: new Map([["claude", account]]) }) as unknown as Session;
  const lists = new ModelLists({ inUse: new AccountsInUse(), open: () => [session("a"), session("b")], stale: () => false, on: (s) => ({ cli: "claude", account: s.accounts.get("claude")! }) });
  const backend = { fallbackModels: [] } as unknown as Backend;
  expect((await lists.get({ cli: "claude", account: "b" }, backend))?.map((m) => m.id)).toEqual(["of-b"]);
  expect(await lists.get("claude", backend)).toBeNull();
});
