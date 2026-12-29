// The core's side of a fork (T-032.3, T-383): `session.fork` copies the parent's model history, cut like the lines on screen.
// A chat of an earlier run is open in the core only after its first message, so it is reopened before it is copied. When the
// history cannot be carried over, the fork is an empty chat and `forgot` says so.

export type ForkCut = { keep_user_turns?: number; text?: string };

export type ForkCore = {
  /** `session.fork`. */
  fork(sessionId: string, cut: ForkCut): Promise<{ session_id: string; ai_lost?: string }>;
  /** `session.folder`: null when the chat cannot be opened again (its folder or its history is gone). */
  folder(sessionId: string): Promise<string | null>;
  /** Open a chat of an earlier run again. Another id back: the core no longer has that chat, and this is a new, empty one. */
  reopen(sessionId: string): Promise<string>;
  /** A new, empty chat. */
  create(): Promise<string>;
  /** Start the shell of the copy (`reopen` and `create` start their own). */
  shell(sessionId: string): Promise<unknown>;
  /** The history could not be copied, for this reason. */
  failed(message: string): void;
  /** The error of a Cancel on the repo config card: the fork stops there, with no chat, and the error goes on to the caller. */
  cancelText: string;
};

export type ForkResult = {
  /** The new chat; "" when none was made (`hung`). */
  id: string;
  /** The history was copied, but the AI did not go on with it (T-381). */
  lost?: string;
  /** The new chat's AI has nothing of the parent's history. */
  forgot?: boolean;
  /** The AI did not answer in time (T-381): an empty chat in place of the copy would only hang as well. */
  hung?: string;
};

export async function forkSession(core: ForkCore, parentSid: string, cut: ForkCut): Promise<ForkResult> {
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  /** Why a call failed; thrown on when the user is the reason. */
  const failure = (e: unknown): string => {
    if (why(e).includes(core.cancelText)) throw e;
    return why(e);
  };
  const copy = async (): Promise<ForkResult> => {
    const r = await core.fork(parentSid, cut);
    await core.shell(r.session_id).catch(() => undefined);
    return { id: r.session_id, ...(r.ai_lost ? { lost: r.ai_lost } : {}) };
  };
  /** The copy failed: null = an empty chat takes its place. */
  const dropped = (e: unknown): ForkResult | null => {
    const message = failure(e);
    if (/did not answer within/i.test(message)) return { id: "", hung: message };
    core.failed(message);
    return null;
  };
  /** The copy, or the chat that stands in for it; null = an empty one is still to be made. */
  const carry = async (): Promise<ForkResult | null> => {
    try {
      return await copy();
    } catch (e) {
      if (!/unknown session/i.test(why(e))) return dropped(e);
      // Reopening a chat that cannot be would make another in its place, and the core moves the chat's PRs to that one; the
      // parent stays in the list, so they stay with it.
      if ((await core.folder(parentSid).catch(() => undefined)) === null) {
        core.failed(why(e));
        return null;
      }
    }
    let opened: string;
    try {
      opened = await core.reopen(parentSid);
    } catch (e) {
      // Also when it took too long: what hangs here is the parent, not the empty chat.
      core.failed(failure(e));
      return null;
    }
    // The empty chat just made is the fork: no second one is left in the core.
    if (opened !== parentSid) return { id: opened, forgot: true };
    return copy().catch(dropped);
  };
  return (parentSid ? await carry() : null) ?? { id: await core.create(), forgot: true };
}
