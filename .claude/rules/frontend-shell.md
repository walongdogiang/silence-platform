---
paths:
  - "apps/studio/src/renderer/App.tsx"
  - "apps/studio/src/renderer/styles.css"
  - "apps/studio/src/renderer/components/{TitleBar,ChatTabBar,ChatHistoryPanel,chatMenu,ChatPane,DiffPane,SidePanel,PreviewPane,Explorer}.tsx"
  - "apps/studio/src/renderer/{fileTree,fileIcons,monaco,syntax}.ts"
---

# Shell

- Full-width titlebar (logo, File…Help, ← →, folder name, Toggle Primary Side Bar, Toggle Panel, Preview, Chat, Evals, Metrics, Settings, − □ ×). Chat icon sits right after the panel toggle. Evals icon (dev checkout only) opens the Evals page and shows a progress chip while a run is going. Metrics icon (only while the TS core runs) opens the Metrics page. No left vertical activity bar.
- PanelRight (Ctrl+J) toggles the pane column: the outermost right column of the shell, after chat + history (never between them). No bottom panel. Tabs: Terminal, Output, Ports, Preview, Agent browser, Problems/Debug (stub). Resizable from its left edge (`silence.shell.paneWidth`), maximize hides the Chat Workspace, close. It does not hide the composer.
- Preview (Globe icon, Ctrl+Shift+B): main owns one `WebContentsView` (sandbox, no preload, in-memory partition, loopback only, permissions denied, downloads cancelled); the renderer draws the toolbar + a placeholder and sends bounds. Hide the view while a dialog/menu/toast overlaps it. Localhost links in chat and Ports URLs open here; Ctrl+click opens the system browser.
- Chat icon toggles the entire Chat Workspace. Hidden = empty main, titlebar remains.
- Explorer (`Explorer.tsx`) is the outermost LEFT column, outside `.shell` (both inside `.shell-row`), never inside Chat Workspace or the history panel. PanelLeft button + Ctrl+B toggle it (skip Ctrl+B when focus is in xterm; `previewKeys.ts` forwards it from Preview). Persist `silence.shell.explorer`, `silence.shell.explorerWidth` (180–480). Tree from `fs.tree` (5000 entries, separate from the composer list); folders first; filter keeps parents; reveal the file open in DiffPane; `M`/`A` badges from the open diff. Icons: local SVGs in `assets/file-icons/` (material-icon-theme, MIT) via `fileIcons.ts` — add new types there, the test checks every SVG exists.
- File view in DiffPane is read-only (no save yet) with VS Code options (line highlight, folding, bracket pairs, sticky scroll); language from `syntax.ts → languageFor`; Monaco token colours come from `--syn-*` so files match chat code blocks.
- Chat Workspace: horizontal Cursor-style tabs (icon + title + close, + = New Agent) above the conversation | conversation + composer | history. Tabs do not overlay the history panel. Closing a tab does not delete history. Right-click (or Shift+F10) on a tab opens the shared chat menu from `chatMenu.tsx` (same items as history ⋯, no Delete): Rename R · Fork F · Pin P | Copy Markdown · Copy session ID | Close · Close others · Close to the right · Close all | Archive A. Double-click renames in place; middle-click closes.
- Agents sidebar toggle (PanelRight on the history header, Ctrl+Alt+U) hides only the right history rail. Restore via the same shortcut or the button on the tab bar.
- Hide Diff/Changes until `(diff || file)` AND the user opened it (diff card, file chip). A new diff never auto-opens the panel. History: New Agent, Search, Automations (stub), Customize. Each row has a ⋯ menu (open in new tab, pin P, mark unread U, rename R, fork F, copy Markdown, copy session ID, archive A, delete D opens a confirm dialog: chat name + message count, focus on Cancel, Esc/backdrop cancel, "Archive instead" when not archived; after delete a "Deleted · Undo" toast at top-centre (never over the composer) with a seconds countdown + progress bar for 8s, hover/focus pauses it, Ctrl+Z also undoes). Pinned group first; archived chats leave tabs and sit in a collapsed "Archived" group at the end.
- Persist `silence.shell.view` (`chat` | `hidden`), `silence.shell.openTabs`, other `silence.shell.*`, and `silence.chat.history`. Opening a thread shows Chat Workspace, composer, and focuses it.
- `.log { min-height: 0 }` so the empty hub cannot clip the composer.
- Keep graphite + copper tokens (`docs/frontend/tokens.md`).
