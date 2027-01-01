// What an AI can ask about its own sign-in. The model knows nothing of it, and the CLI's status command in a shell tells of the terminal's
// login, which need not be the one this chat runs on. Asked each time: a chat can change its account, and a prompt would still name the first.
import type { CoreTool } from "../backends/types.js";

export const ACCOUNT_TOOL = "current_account";

/** `from`: an account saved in Studio, or the login the CLI shares with the terminal. Never a token. */
export interface AccountNow {
  from: "saved" | "terminal";
  email?: string;
  /** The user's own name for a saved account. */
  label?: string;
  signedOut?: boolean;
}

/** `ai`: the AI's name as the user sees it. */
export function accountTool(ai: string, now: () => Promise<AccountNow | undefined>): CoreTool {
  return {
    name: ACCOUNT_TOOL,
    description:
      `Tells which ${ai} account (email) this chat runs on. Call it when the user asks which account, login or email is in use here. ` +
      "Do not look it up with a command: in a shell the CLI tells of the terminal's own login, which may be another one.",
    readOnly: true,
    params: {},
    run: async () => {
      const a = await now().catch(() => undefined);
      const who = a?.email ?? a?.label;
      if (a?.signedOut) return { text: `This chat uses the terminal's own ${ai} login, and that one is signed out now.` };
      if (!a || !who) return { text: `5ilence cannot tell which ${ai} account this chat runs on. The user can look in Settings → Accounts.` };
      const named = a.email && a.label && a.label !== a.email ? `, named ${JSON.stringify(a.label)} in 5ilence` : "";
      return { text: `This chat runs on the ${ai} account ${who}${named} (${a.from === "saved" ? "saved in 5ilence, Settings → Accounts" : "the terminal's own login"}).` };
    },
  };
}
