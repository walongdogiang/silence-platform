// Short replies the AI offers under its last answer (T-390): a tap sends the words on the button, so they are shown whole.
import type { ReplyOffer } from "../renderer/types";
import { t } from "./i18n";

export function Replies({ offer, off, onReply }: { offer: ReplyOffer; off: boolean; onReply: (text: string) => void }) {
  return (
    <div className="replies" role="group" aria-label={t("chat.replies")}>
      {offer.items.map((text, i) => (
        <button key={text} className={i === 0 ? "primary" : undefined} disabled={off} onClick={() => onReply(text)}>
          {text}
        </button>
      ))}
    </div>
  );
}
