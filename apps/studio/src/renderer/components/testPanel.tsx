import type { ComponentProps } from "react";
import { useChatList } from "../chatListState";
import { ChatHistoryPanel } from "./ChatHistoryPanel";

type Props = ComponentProps<typeof ChatHistoryPanel>;
const noop = () => {};

/** Tests only: the chat list with the state App holds for it. */
export function TestPanel(props: Partial<Props> & Pick<Props, "threads" | "activeId">) {
  const list = useChatList({ threads: props.threads, workspace: props.workspace ?? "D:/w", activeId: props.activeId, top: "", dots: props.dots ?? {} });
  return (
    <ChatHistoryPanel
      width={220}
      onResize={noop}
      onReset={noop}
      workspace="D:/w"
      onNewChat={noop}
      onSelect={noop}
      onDelete={noop}
      onRename={noop}
      onSettings={noop}
      onHide={noop}
      onSearch={noop}
      waiting={0}
      onNextWaiting={noop}
      more={{ items: [] }}
      {...props}
      list={list}
    />
  );
}
