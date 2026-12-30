// The core's side of a fork (T-032.3, T-383): `session.fork` copies the parent's model history, cut like the lines on screen.
// A chat of an earlier run is open in the core only after its first message, so it is reopened before it is copied. When the
// history cannot be carried over, the fork is an empty chat and `forgot` says so.

import type { CutParams } from "./messageMenu";

export type ForkCut = CutParams;

export type ForkCore = {
  /** `session.fork`. */
  fork(sessionId: string, cut: ForkCut): Promise<{ session_id: string; ai_lost?: string }>;
  /**
   * Open a chat of an earlier run again; fails when the chat or its folder is gone (`only_reopen`). The core must not make another
   * in its place: that one would get the parent's PRs, and the parent stays in the list.
   */
  reopen(sessionId: string): Promise<unknown>;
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
  /** The AI did not answer in time (T-381), or the message is not known: an empty chat in place of the copy would only hang as well. */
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
    // Nor when the core cannot tell which message is meant (T-405): the user picks another one.
    if (/did not answer within|message not found in the chat/i.test(message)) return { id: "", hung: message };
    core.failed(message);
    return null;
  };
  /** The copy; null = an empty chat is still to be made. */
  const carry = async (): Promise<ForkResult | null> => {
    try {
      return await copy();
    } catch (e) {
      if (!/unknown session/i.test(why(e))) return dropped(e);
    }
    try {
      await core.reopen(parentSid);
    } catch (e) {
      // Also when it took too long: what hangs here is the parent, not the empty chat.
      core.failed(failure(e));
      return null;
    }
    return copy().catch(dropped);
  };
  return (parentSid ? await carry() : null) ?? { id: await core.create(), forgot: true };
}
