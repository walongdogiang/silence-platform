import { CircleAlert, MessageCircleQuestion } from "lucide-react";

/**
 * "Waiting for you", the shapes of the phone app (T-329, `remote/marks.tsx`): a filled circle with `!` = something to
 * approve, a filled speech bubble with `?` = the AI asks. Only the shape is yellow; the words beside it keep the text colour.
 */
export function WaitMark(props: { ask?: boolean; size?: number }) {
  const Icon = props.ask ? MessageCircleQuestion : CircleAlert;
  return <Icon className="wait-mark" size={props.size ?? 14} aria-hidden="true" />;
}
