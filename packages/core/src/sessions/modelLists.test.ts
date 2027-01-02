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

it("a switch while the list is on its way: the answer of the old account is neither kept nor given for the new one", async () => {
  const inUse = new AccountsInUse();
  inUse.switched("codex", "a");
  const lists = new ModelLists({ inUse, open: () => [], stale: () => false, on: () => ({ cli: "codex", account: "a" }) });
  const answers: Array<() => void> = [];
  const backend = { listModels: () => { const of = inUse.of("codex"); return new Promise<BackendModel[]>((r) => answers.push(() => r([model(of)]))); } } as unknown as Backend;
  const asked = lists.get("codex", backend);
  inUse.switched("codex", "b");
  lists.forget("codex");
  answers[0]!();
  await new Promise((r) => setTimeout(r, 5));
  answers[1]?.();
  expect((await asked)?.map((m) => m.id)).toEqual(["b"]);
  expect((await lists.get("codex", backend))?.map((m) => m.id)).toEqual(["b"]);
  expect(answers).toHaveLength(2);
});
