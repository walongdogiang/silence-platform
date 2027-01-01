// Turns that wait for a free slot, in the order they were sent. One that the phone started is asked about again when its turn comes: the
// user may have taken the phone's rights away since (T-429). How a turn starts and ends is in `manager.ts`.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { within } from "./common.js";
import type { Session } from "./manager.js";
import { inBypass } from "./phoneMessage.js";

/** How often "stop everything" was pressed, and the phone was thrown out, when the phone called. */
export type PhoneCall = { stops: number; outs: number };

/** `may`: refuses a folder the phone may not use, when that was asked at the tap as well. */
export type PhoneTurn = { outs: number; may?: () => Promise<void> };

export interface LineTurn {
  s: Session;
  cli: string;
  start: () => Promise<void>;
  /** A button on the phone started it. */
  phone?: PhoneTurn;
  /** It is being asked about: still in line, and nobody takes it a second time. */
  asked?: true;
}

const refusal = (message: string, code: string) => new RpcFailure(ErrorCodes.NotAllowedRemotely, message, { code });
export const chatsOff = () => refusal("messages from the phone to chats are off", "chats_off");
export const phoneOut = () => refusal("the phone that started this was disconnected from 5ilence", "phone_out");
const noAnswer = () => refusal("5ilence could not check in time whether the phone may still do this", "phone_unchecked");

export class TurnLine {
  private turns: LineTurn[] = [];
  /** Grows each time the phone loses its place: what it started before that does not go out. */
  outs = 0;
  /** A folder on a drive that does not answer must not hold a slot for long. */
  askMs = 15_000;

  constructor(private readonly mayWrite: () => Promise<boolean | undefined>) {}

  get size(): number {
    return this.turns.length;
  }

  add(t: LineTurn): void {
    this.turns.push(t);
  }

  clear(): void {
    this.turns = [];
  }

  /** The chat was stopped or closed. */
  drop(s: Session): void {
    this.turns = this.turns.filter((t) => t.s !== s);
  }

  /** False: it is not in line any more, whoever took it out. */
  take(t: LineTurn): boolean {
    const i = this.turns.indexOf(t);
    if (i >= 0) this.turns.splice(i, 1);
    return i >= 0;
  }

  next(): LineTurn | undefined {
    return this.turns.find((t) => !t.asked);
  }

  /** The phone is out: what it started and is still in line, with why it does not go out. */
  ofPhone(): Array<[LineTurn, RpcFailure]> {
    return this.turns.filter((t) => t.phone).map((t) => [t, phoneOut()]);
  }

  /** May the phone still do what it started? Why not, or null. The switch is asked last: the folder takes git a while. */
  async refuses(t: LineTurn): Promise<RpcFailure | null> {
    const { outs, may } = t.phone!;
    t.asked = true;
    const ask = async (): Promise<RpcFailure | null> => {
      try {
        await may?.();
        return (await this.mayWrite()) === false ? chatsOff() : null;
      } catch (e) {
        return e instanceof RpcFailure ? e : noAnswer();
      }
    };
    const why = await within(ask(), this.askMs);
    if (this.outs !== outs) return phoneOut();
    if (why === undefined) return noAnswer();
    return why ?? (t.s.permMode === "bypass" ? inBypass() : null);
  }
}
