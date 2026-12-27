import { buildMenus } from "../appMenu";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_LANG, LangContext, type Lang } from "../i18n";
import type { ChatLine } from "../models";
import { ChatHistoryPanel } from "./ChatHistoryPanel";
import { ChatPane } from "./ChatPane";
import { Composer } from "./Composer";
import { ConfirmDialog } from "./ConfirmDialog";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { UndoToast } from "./UndoToast";
import { TitleBar } from "./TitleBar";
import { Explorer } from "./Explorer";

/** Vietnamese letters with diacritics: none may show in the English UI (user/agent text aside). */
const VI = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

const inLang = (lang: Lang, node: ReactNode) =>
  renderToStaticMarkup(<LangContext.Provider value={lang}>{node}</LangContext.Provider>);

const noop = () => {};

const lines: ChatLine[] = [
  { kind: "user", text: "explain the project" },
  { kind: "narrate", verb: "Read", detail: "App.tsx (1–40)", file: "src/App.tsx", ranges: [[1, 40]] },
  { kind: "narrate", verb: "Searched", detail: "`foo` in a.ts" },
  { kind: "thought", brief: "Thought", body: "thinking", ms: 3000 },
  { kind: "worked", ms: 21_000, at: 0 },
  { kind: "checkpoint", id: "cp", at: 0, label: "Checkpoint", files: [{ path: "a.ts", before: "", after: "x" }] },
  { kind: "tool", name: "read", output: "ok" },
  { kind: "token", text: "Done." },
  { kind: "error", message: "boom", info: { code: "rate_limited", retryable: true, detail: "" } },
];

const pane = (
  <ChatPane
    lines={lines}
    plan={"1. Add the parser module\n2. Wire it into the CLI"}
    perm={{
      session_id: "s",
      request_id: "r",
      name: "shell",
      input: { command: "npm install zod" },
      reason: "",
      risk: { tier: "ask", reasons: [], pattern: "npm install *" },
    }}
    diff={{ path: "src/a.ts", before: "a\n", after: "b\n" }}
    sessionId="s"
    hasSession
    wsName="demo"
    onApprovePlan={noop}
    onRevisePlan={noop}
    onShowDiff={noop}
    onForkChat={noop}
    onRetry={noop}
    permError
  />
);

const composer = (
  <Composer
    prompt=""
    onPrompt={noop}
    onSend={noop}
    onChip={noop}
    mode="agent"
    model="auto"
    models={[]}
    onModel={noop}
    busy={false}
    disabled={false}
  />
);

const history = (
  <ChatHistoryPanel
    width={220}
    onResize={noop}
    onReset={noop}
    workspace="w"
    threads={[{ id: "1", sessionId: "s", workspace: "w", title: "New chat", preview: "", updatedAt: Date.now(), lines: [{ kind: "user", text: "hi" }] }]}
    activeId="1"
    onNewChat={noop}
    onSelect={noop}
    onDelete={noop}
    onRename={noop}
    onCustomize={noop}
  />
);

const titleBar = (
  <TitleBar
    wsName="demo"
    chatHidden={false}
    panelOpen={false}
    chatsShown
    onToggleChats={noop}
    explorerOpen
    onToggleExplorer={noop}
    details={{ open: true, disabled: false, onToggle: noop }}
    canBack={false}
    canForward={false}
    onBack={noop}
    onForward={noop}
    onTogglePanel={noop}
    previewOpen={false}
    onTogglePreview={noop}
    onToggleChatWorkspace={noop}
    onSettings={noop}
    menus={buildMenus({
      hasWorkspace: true,
      hasTabs: true,
      canCycleTabs: true,
      vscode: true,
      fileShown: true,
      explorerOpen: true,
      chatShown: true,
      agentsShown: true,
      detailsShown: true,
      canToggleDetails: true,
      panelOpen: false,
      previewOpen: false,
      needingYou: false,
      canStop: false,
      mode: "agent",
    })}
    onCommand={noop}
    onQuit={noop}
  />
);

const confirmDialog = (
  <ConfirmDialog title="Rewind?" body="Body" confirmLabel="Rewind" danger onResult={noop} />
);
const deleteDialog = <DeleteChatDialog title="My chat" turns={3} onCancel={noop} onDelete={noop} onArchive={noop} />;
const explorerProps = { wsName: "demo", width: 240, onResize: noop, onOpen: noop, onOpenWorkspace: noop };
const explorer = (
  <Explorer
    {...explorerProps}
    workspace="D:/demo"
    badges={{ "README.md": "M" }}
    initialDirs={new Map([["", { status: "ok", entries: [{ name: "README.md", dir: false }, { name: "src", dir: true }] }]])}
  />
);
const explorerNoWs = <Explorer {...explorerProps} workspace="" />;
const undoToast = <UndoToast title="My chat" onUndo={noop} onDismiss={noop} />;

describe("UI language sweep", () => {
  it.each([
    ["ChatPane", pane],
    ["Composer", composer],
    ["ChatHistoryPanel", history],
    ["TitleBar", titleBar],
    ["ConfirmDialog", confirmDialog],
    ["DeleteChatDialog", deleteDialog],
    ["UndoToast", undoToast],
    ["Explorer", explorer],
    ["Explorer (no workspace)", explorerNoWs],
  ])("%s in English has no Vietnamese text", (_, node) => {
    const out = inLang("en", node);
    const at = out.search(VI);
    // On failure, shows the markup around the first Vietnamese letter.
    expect(at < 0 ? "" : out.slice(Math.max(0, at - 60), at + 20)).toBe("");
  });

  it("shows the English labels", () => {
    expect(inLang("en", pane)).toContain("Explored 1 file");
    expect(inLang("en", history)).toContain("New chat");
    expect(inLang("en", composer)).toContain("Describe a task, / for skills, @ for context");
  });

  it("delete dialog and undo toast show the countdown", () => {
    expect(inLang("en", deleteDialog)).toContain("Delete chat?");
    expect(inLang("en", deleteDialog)).toContain("and its 3 messages");
    expect(inLang("en", undoToast)).toContain("Undo");
    expect(inLang("en", undoToast)).toContain("8s");
  });

  it("Explorer lists folders first and shows badges", () => {
    const out = inLang("en", explorer);
    expect(out.indexOf(">src<")).toBeLessThan(out.indexOf(">README.md<"));
    expect(out).toContain("explorer-badge");
    expect(inLang("en", <Explorer {...explorerProps} workspace="D:/demo" />)).toContain("Loading files…");
    expect(inLang("en", explorer)).toContain("Filter files");
    expect(inLang("en", explorerNoWs)).toContain("Open workspace");
  });

  it("English is the only UI language", () => {
    expect(DEFAULT_LANG).toBe("en");
  });
});
