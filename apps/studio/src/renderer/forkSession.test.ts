import { describe, expect, it, vi } from "vitest";
import { forkSession, type ForkCore } from "./forkSession";

const unknown = () => new Error("unknown session: parent");
const silent = () => new Error("Claude did not answer within 30 seconds");
const cut = { keep_user_turns: 2, text: "second" };
const cancelText = "Cancelled: the repo config was not approved.";
// As it comes back over IPC.
const cancel = () => new Error(cancelText);

/** A core that does all it is asked; a test says what goes wrong. */
function core(over: Partial<ForkCore> = {}) {
  const all: ForkCore = {
    fork: async () => ({ session_id: "copy" }),
    folder: async () => "D:/project",
    reopen: async (id) => id,
    create: async () => "blank",
    shell: async () => undefined,
    failed: () => undefined,
    cancelText,
    ...over,
  };
  return {
    cancelText: all.cancelText,
    fork: vi.fn(all.fork),
    folder: vi.fn(all.folder),
    reopen: vi.fn(all.reopen),
    create: vi.fn(all.create),
    shell: vi.fn(all.shell),
    failed: vi.fn(all.failed),
  };
}

/** `session.fork` that fails with each of `errors` in turn, then works. */
const failing = (...errors: Error[]) => async () => {
  const e = errors.shift();
  if (e) throw e;
  return { session_id: "copy" };
};

describe("forkSession", () => {
  it("copies an open chat, with what the core says about its AI, and reopens nothing", async () => {
    const c = core({ fork: async () => ({ session_id: "copy", ai_lost: "too slow" }) });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "copy", lost: "too slow" });
    expect(c.fork).toHaveBeenCalledExactlyOnceWith("parent", cut);
    expect(c.shell).toHaveBeenCalledExactlyOnceWith("copy");
    expect(c.folder).not.toHaveBeenCalled();
    expect(c.reopen).not.toHaveBeenCalled();
    expect(c.create).not.toHaveBeenCalled();
  });

  it("is not stopped by a shell that does not start", async () => {
    const c = core({ shell: async () => Promise.reject(new Error("no shell")) });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "copy" });
    expect(c.create).not.toHaveBeenCalled();
  });

  it("reopens a chat of an earlier run once, then copies it with the same cut", async () => {
    const c = core({ fork: failing(unknown()) });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "copy" });
    expect(c.folder).toHaveBeenCalledExactlyOnceWith("parent");
    expect(c.reopen).toHaveBeenCalledExactlyOnceWith("parent");
    expect(c.fork.mock.calls).toEqual([["parent", cut], ["parent", cut]]);
    expect(c.create).not.toHaveBeenCalled();
    expect(c.failed).not.toHaveBeenCalled();
  });

  // A reopen would make another chat in its place, and the core would move the parent's PRs to it.
  it("does not reopen a chat whose folder or history is gone: an empty chat, and why", async () => {
    const c = core({ fork: failing(unknown()), folder: async () => null });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "blank", forgot: true });
    expect(c.reopen).not.toHaveBeenCalled();
    expect(c.fork).toHaveBeenCalledOnce();
    expect(c.create).toHaveBeenCalledOnce();
    expect(c.failed).toHaveBeenCalledExactlyOnceWith(unknown().message);
  });

  it("reopens when the core cannot say whether the folder is there", async () => {
    const c = core({ fork: failing(unknown()), folder: async () => Promise.reject(new Error("no answer")) });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "copy" });
    expect(c.reopen).toHaveBeenCalledOnce();
    expect(c.create).not.toHaveBeenCalled();
  });

  it.each([
    ["the first copy", { fork: failing(cancel()) }, 1, 0],
    ["the reopen", { fork: failing(unknown()), reopen: async () => Promise.reject(cancel()) }, 1, 1],
    ["the copy after a reopen", { fork: failing(unknown(), cancel()) }, 2, 1],
  ])("makes no chat when the user cancels the repo config card at %s", async (_name, over, forks, reopens) => {
    const c = core(over);
    await expect(forkSession(c, "parent", cut)).rejects.toThrow(cancelText);
    expect(c.fork).toHaveBeenCalledTimes(forks);
    expect(c.reopen).toHaveBeenCalledTimes(reopens);
    expect(c.create).not.toHaveBeenCalled();
    expect(c.failed).not.toHaveBeenCalled();
  });

  it("takes the empty chat a reopen made, when the core no longer has this one, as the fork", async () => {
    const c = core({ fork: failing(unknown()), reopen: async () => "other" });
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "other", forgot: true });
    expect(c.fork).toHaveBeenCalledOnce();
    expect(c.create).not.toHaveBeenCalled();
    // The reopen started its shell already.
    expect(c.shell).not.toHaveBeenCalled();
  });

  it.each([
    ["the reopen fails", { fork: failing(unknown()), reopen: async () => Promise.reject(new Error("no folder")) }, "no folder", 1],
    ["the reopen takes too long", { fork: failing(unknown()), reopen: async () => Promise.reject(silent()) }, silent().message, 1],
    ["the second copy fails", { fork: failing(unknown(), new Error("disk full")) }, "disk full", 1],
    ["the core does not have it the second time either", { fork: failing(unknown(), unknown()) }, unknown().message, 1],
    ["the copy fails for another reason", { fork: failing(new Error("disk full")) }, "disk full", 0],
  ])("starts an empty chat and says why when %s", async (_name, over, reason, reopens) => {
    const c = core(over);
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "blank", forgot: true });
    expect(c.reopen).toHaveBeenCalledTimes(reopens);
    expect(c.create).toHaveBeenCalledOnce();
    expect(c.failed).toHaveBeenCalledExactlyOnceWith(reason);
  });

  it.each([
    ["the first copy", { fork: failing(silent()) }, 0],
    ["the copy after a reopen", { fork: failing(unknown(), silent()) }, 1],
  ])("makes no chat when the AI hangs in %s", async (_name, over, reopens) => {
    const c = core(over);
    expect(await forkSession(c, "parent", cut)).toEqual({ id: "", hung: silent().message });
    expect(c.reopen).toHaveBeenCalledTimes(reopens);
    expect(c.create).not.toHaveBeenCalled();
    expect(c.failed).not.toHaveBeenCalled();
  });

  it("starts an empty chat for one the core never had", async () => {
    const c = core();
    expect(await forkSession(c, "", cut)).toEqual({ id: "blank", forgot: true });
    expect(c.create).toHaveBeenCalledOnce();
    expect(c.fork).not.toHaveBeenCalled();
    expect(c.reopen).not.toHaveBeenCalled();
    expect(c.failed).not.toHaveBeenCalled();
  });

  it.each([
    ["the copy fails", { fork: failing(new Error("disk full")) }],
    ["the reopen fails", { fork: failing(unknown()), reopen: async () => Promise.reject(new Error("folder gone")) }],
  ])("passes on the error when %s and no empty chat can be made either", async (_name, over) => {
    const c = core({ ...over, create: async () => Promise.reject(new Error("folder gone")) });
    await expect(forkSession(c, "parent", cut)).rejects.toThrow("folder gone");
    expect(c.create).toHaveBeenCalledOnce();
  });
});
