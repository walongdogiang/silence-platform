/** Texts about a chat that stopped at a usage limit and goes on by itself (T-415.1); a part of `i18n.ts`. */
export const LIMIT_TEXT = {
  "limit.at": "{cli} usage limit reached · continues by itself at {time}",
  "limit.open": "{cli} stopped at its usage limit, which has reset since",
  "limit.account": "{cli} stopped at its usage limit and runs on another account now",
  "limit.failed": "{cli} could not continue by itself: {why}",
  "limit.off.bypass": "does not continue by itself in Bypass",
  "limit.off.far": "does not continue by itself after more than a day",
  "limit.off.tries": "stopped continuing by itself: the limit was reached again and again",
  "limit.off.pictures": "your message with pictures did not reach the AI, send it again",
  "limit.again": "Try again",
  "limit.with": "Continue with {cli}",
  "limit.tip": "Goes on in this chat. The AI is told to check what was already done first.",
  "limit.cancel": "Cancel",
  "limit.cancelTip": "This chat does not continue by itself",
  "limit.auto": "Sent by 5ilence when the usage limit reset",
  "gen.autoContinue": "Continue by itself when a usage limit resets",
  "gen.autoContinue.desc": "A chat that stopped at its AI's usage limit goes on a minute or two after the reset, also when you are away. It keeps its permission mode. Never in Bypass, and not when the reset is more than a day away.",
} as const;
