import { Fragment } from "react";
import { TokenLine } from "../CodeView";

/** Words of a server or a user as they are: no Markdown, and a character that shows nothing or turns the text around is told by its code. */
export function PlainText({ text }: { text: string }) {
  const lines = text.split("\n");
  return lines.map((l, i) => (
    <Fragment key={i}>
      <TokenLine text={l} />
      {i < lines.length - 1 ? "\n" : null}
    </Fragment>
  ));
}
