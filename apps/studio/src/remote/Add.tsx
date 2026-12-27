// The + beside a box to write in (T-327.6): pictures, and what one asks for often without typing it.
import { AlignLeft, FlaskConical, GitPullRequest, Image as Picture, Plus, Slash, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { t } from "./i18n";
import { addImages, type ImageProblem, MAX_IMAGES } from "./images";
import { Sheet } from "./Sheet";

const PROBLEM = { unreadable: "img.unreadable", tooMany: "img.tooMany", tooBig: "img.tooBig" } as const satisfies Record<ImageProblem, string>;

export interface AddProps {
  images: string[];
  onImages: (images: string[]) => void;
  /** Why no picture can be added: the AI takes none. */
  noImages?: string;
  /** What went wrong with a picture; "" when they all fit. */
  onProblem: (text: string) => void;
  /** Puts it into the box, for the user to send. */
  onWrite: (text: string) => void;
  /** Sends it as it is. Not there on the home screen: what begins a chat is always seen first. */
  onAsk?: (text: string) => void;
  /** Puts "/" in front, and the cursor behind it. */
  onCommand: () => void;
  /** Pictures are being read: a message sent now would go without them. */
  onReading: (reading: boolean) => void;
  disabled: boolean;
}

export function Add(props: AddProps) {
  const { onWrite, onAsk, onCommand, disabled } = props;
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** What it is when a picture is ready, not when it was picked: the user may write meanwhile. */
  const latest = useRef(props);
  latest.current = props;
  const row = (icon: ReactNode, text: string, go: () => void, off = false) => (
    <button
      className="sheet-row"
      disabled={off}
      onClick={() => {
        flushSync(() => setOpen(false)); // while the panel is open nothing behind it takes the cursor
        go();
      }}
    >
      {icon}
      {text}
    </button>
  );
  const ask = onAsk ?? onWrite;
  return (
    <>
      <button type="button" className="icon add" disabled={disabled || reading} onClick={() => setOpen(true)} aria-label={t("add.title")} aria-haspopup="dialog">
        <Plus size={22} aria-hidden />
      </button>
      {/* Outside the panel: that is gone by the time the picture is picked. */}
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // the same picture can be picked again
          if (!files.length) return;
          setReading(true);
          latest.current.onReading(true);
          void addImages(latest.current.images, files).then(({ images: next, problem }) => {
            setReading(false);
            latest.current.onReading(false);
            latest.current.onImages(next);
            latest.current.onProblem(problem ? t(PROBLEM[problem], { n: MAX_IMAGES }) : "");
          });
        }}
      />
      {open && (
        <Sheet title={t("add.title")} onClose={() => setOpen(false)}>
          {row(<Picture className="c-run" size={20} aria-hidden />, props.noImages ?? t("add.photo"), () => picker.current?.click(), props.noImages !== undefined)}
          {row(<Slash size={20} aria-hidden />, t("add.command"), onCommand)}
          {row(<FlaskConical size={20} aria-hidden />, t("add.tests"), () => ask(t("ask.tests")))}
          {row(<GitPullRequest className="c-ok" size={20} aria-hidden />, t("add.pr"), () => onWrite(t("ask.pr")))}
          {onAsk && row(<AlignLeft size={20} aria-hidden />, t("add.sum"), () => ask(t("ask.sum")))}
        </Sheet>
      )}
    </>
  );
}

/** The pictures that go with the next message. */
export function Thumbs({ images, onRemove }: { images: string[]; onRemove?: (at: number) => void }) {
  if (!images.length) return null;
  return (
    <div className="thumbs">
      {images.map((src, i) => (
        <span key={i}>
          <img src={src} alt={t("img.n", { n: i + 1 })} />
          {onRemove && (
            <button type="button" className="icon" onClick={() => onRemove(i)} aria-label={t("img.remove", { n: i + 1 })}>
              <X size={16} aria-hidden />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
