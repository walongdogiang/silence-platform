import { useState } from "react";
import { useT } from "../i18n";
import type { ReplyOffer } from "../types";

/**
 * Short replies under the last answer (T-390): the AI's words, the recommended one first and white. A click sends them as the user's
 * message, so they are shown whole. `key` them by `offer.id`: one click per offer.
 */
export function ReplyButtons({ offer, onReply }: { offer: ReplyOffer; onReply: (text: string, id: string) => void }) {
  const t = useT();
  const [sent, setSent] = useState(false);
  return (
    <div className="reply-row" role="group" aria-label={t("replies.label")}>
      {offer.items.map((text, i) => (
        <button
          key={text}
          type="button"
          className={`perm-btn ${i === 0 ? "perm-allow" : "perm-ghost"}`}
          disabled={sent}
          onClick={() => {
            setSent(true);
            onReply(text, offer.id);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
