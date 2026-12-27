import type { ChatDot as Dot } from "../attention";
import { useT } from "../i18n";

/** The coloured dot of a chat (`attention.ts::dotOf`, T-372.2). Nothing to tell: an empty place, so the names line up. */
export function ChatDot(props: { dot?: Dot }) {
  const t = useT();
  if (!props.dot) return <span className="history-dot" aria-hidden />;
  const label = t(props.dot.label);
  return <span className={`history-dot ${props.dot.state}`} role="img" aria-label={label} title={label} />;
}
