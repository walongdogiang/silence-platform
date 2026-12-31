/** Texts about an account that has to be verified before its AI answers (T-417); a part of `i18n.ts`. */
export const VERIFY_TEXT = {
  "err.VERIFY.title": "Verify your {cli} account",
  "err.VERIFY.body": "Google wants you to verify {account} before {cli} can answer.",
  "err.VERIFY.account": "the account it uses",
  "err.VERIFY.hint": "Run `agy` in a terminal and open the link it shows. Then come back and retry.",
  "err.VERIFY.hint.saved": "Run `agy` in a terminal, sign in there with {account}, and open the link it shows. Then come back and retry.",
  "err.VERIFY.hint.button": "Click Verify: `agy` opens in the terminal and shows a link. Open it, finish in your browser, then retry.",
  "err.VERIFY.button": "Verify",
  "err.VERIFY.show": "Show terminal",
  "err.VERIFY.other_account": "Antigravity uses another account now, so there is nothing to verify here. Just retry.",
  "verify.needed": "Needs verification",
  "verify.account": "Google wants this account verified: run `agy` in a terminal and open the link it shows.",
  "verify.account.saved": "Google wants this account verified: run `agy` in a terminal, sign in there with it, and open the link it shows.",
} as const;
