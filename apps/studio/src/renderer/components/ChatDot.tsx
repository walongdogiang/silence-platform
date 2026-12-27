import type { ChatDot as Dot } from "../attention";
import { useT } from "../i18n";

/**
 * The coloured dot of a chat (`attention.ts::dotOf`, T-372.2). Nothing to tell: an empty place, so the names line up.
 * `quiet`: no tooltip, where the chat's card says it (T-372.3). `name`: what it says in place of the state's own words.
 */
export function ChatDot(props: { dot?: Dot; quiet?: boolean; name?: string }) {
  const t = useT();
  if (!props.dot) return <span className="history-dot" aria-hidden />;
  const label = props.name ?? t(props.dot.label);
  return <span className={`history-dot ${props.dot.state}`} role="img" aria-label={label} title={props.quiet ? undefined : label} />;
}
