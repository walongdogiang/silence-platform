import { X } from "lucide-react";
import { useT } from "../i18n";
import { ImageFrame } from "./ImageFrame";

/** The number in the corner of an image, shown while the pointer or the focus is in its row (T-372.16): a click names the image in the box. */
function ImageNumber(props: { n: number; onMention: (n: number) => void }) {
  const t = useT();
  return (
    <button type="button" className="img-num" title={t("img.numberTip", { n: props.n })} aria-label={t("img.mention", { n: props.n })} onClick={() => props.onMention(props.n)}>
      {props.n}
    </button>
  );
}

/** Images of the message being written. */
export function DraftImages(props: { images: string[]; from: number; onOpen: (index: number) => void; onRemove: (index: number) => void; onMention: (n: number) => void }) {
  const t = useT();
  return (
    <div className="composer-images">
      {props.images.map((src, i) => (
        <div key={`${i}-${src.length}`} className="composer-image">
          <button type="button" className="img-zoom" title={t("img.zoom")} onClick={() => props.onOpen(i)}>
            <img src={src} alt={t("composer.pastedAlt", { n: props.from + i })} />
          </button>
          <button type="button" className="composer-image-remove" title={t("composer.removeImage")} aria-label={t("composer.removeImageN", { n: props.from + i })} onClick={() => props.onRemove(i)}>
            <X size={11} />
          </button>
          <ImageNumber n={props.from + i} onMention={props.onMention} />
        </div>
      ))}
    </div>
  );
}

/** More than these are shown small, or they would push the answer off the screen. */
const LARGE_MAX = 3;

/** Images of a message that was sent. `from`: missing when the AI was told no numbers (an older chat), so none are shown. */
export function SentImages(props: { images: string[]; count: number; from?: number; onOpen: (index: number) => void; onEdit?: (src: string) => void; onMention?: (n: number) => void }) {
  const t = useT();
  const { images, count, from } = props;
  if (!images.length) {
    if (!count) return null;
    const which = from ? (count > 1 ? `#${from}–#${from + count - 1}` : `#${from}`) : "";
    return <span className="msg-images-note">{which ? t("chat.imagesNotSavedN", { n: count, which }) : t("chat.imagesNotSaved", { n: count })}</span>;
  }
  const small = images.length > LARGE_MAX;
  return (
    <div className={`msg-images${small ? " many" : ""}`}>
      {images.map((src, i) => (
        <span key={i} className="msg-image">
          <ImageFrame src={src} compact={small} alt={t("img.alt", { n: (from || 1) + i })} title={t("img.zoom")} onOpen={() => props.onOpen(i)} onEdit={props.onEdit ? () => props.onEdit!(src) : undefined} />
          {from && images.length === count && props.onMention ? <ImageNumber n={from + i} onMention={props.onMention} /> : null}
        </span>
      ))}
    </div>
  );
}
