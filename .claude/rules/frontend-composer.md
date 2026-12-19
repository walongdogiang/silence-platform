---
paths:
  - "apps/studio/src/renderer/components/Composer.tsx"
---

# Composer

Full spec: `docs/frontend/composer.md`.

- Layout (T-139): inside the box only the textarea, paperclip and send/Stop. Settings row under the box (`.composer-bar`), outside the form: mode menu, permission menu, worktree switch · spacer · one AI·model·effort trigger, context gauge. Menus open upward over the box; the model menu is anchored right.
- Work mode order: Ask, Agent, Plan; the empty-chat hub shows the same three cards. Do not show modes that are not built (T-222). No MultiTask. Mode trigger: pill, `--accent` fill, `--on-accent` text.
- Permission menu (`PermModeMenu`: Auto, Manual, Accept edits, Bypass permissions; no "(default)" label) right after the mode menu; Bypass keeps it red. In Ask / Plan it is replaced by a "Read-only" label (`readOnly`, not clickable): the core allows only reads there whatever the mode.
- Worktree switch (`WorktreeMenu`, core + workspace only): short label (Auto / Always / Never), shown only before the first message; afterwards it is gone and `WorktreeBanner` at the top of the chat shows where the chat runs. Auto (T-228) splits mid-turn when the AI first changes something: the banner appears on the `worktree_split` event, and folder, file tree and merge card follow it.
- AI · model · effort: one trigger "Claude · Opus · Medium". Its menu starts with a segmented AI switch (Claude / Codex / agy, T-103.5; only when the chat exists, `onCli`) that stays open so a model can be picked next, then search + models + Effort row. AI is per chat (`ChatThread.cli`), sent as `cli` on every `session.prompt`; switching starts it on its default (Settings default for that AI, else "<CLI> default model" + Auto; T-132). Under Effort a **Review** row (T-133, core only) opens `ReviewersEditor`: 0–3 reviewers per chat (`ChatThread.reviewers`, `reviewers.ts`), each AI + a concrete model (no Default row) + optional effort, sent as `reviewers` on every `session.prompt`; new chats copy Settings → Reviewers for new chats (empty = no review); trigger adds ` · Review n`.
- Placeholder from `i18n.ts` (`composer.placeholder`): `Describe a task, / for skills, @ for context` (not "Ask…": that is a mode name).
- No "N Files" chip above the input (T-222); the worktree chip spells out "Worktree: auto" and shrinks first in a narrow bar.
- Permission card docks right above the composer (`ChatPane` `.perm-dock`, outside the scroll). "Deny with a note" (or typing while a TS core card waits) puts the composer in note mode: `--warning` border, chip + Cancel (Esc), Enter denies, aborts the turn and sends the note as the next message (`App.denyWithNote`). Spec: `docs/frontend/chat.md` → "Card xin quyền".
- Send button always shown, disabled while nothing to send; no mic or waveform until voice is built. Clear the input **before** `session.prompt`.
- Images: paste (Ctrl+V), drag-drop onto the composer, or the paperclip (opens the file picker directly, tooltip "Add images"); all go through `imagesFromFiles` (auto-downscale to 2048px / ≤5 MB, GIF untouched). Thumbnails above the textarea: click = lightbox, × = remove; sent as `images` (data URLs) on `session.prompt`, max 4. Text or an image enables Enter. Model without `vision` → hint + "Use the default model", send blocked. History: localStorage keeps `imageIds` + count, the images live in IndexedDB (`imageStore.ts`).
- Lightbox (`ImageLightbox.tsx`): Esc / backdrop / × close, ←/→, click toggles fit ↔ actual size, Copy (PNG) and Save / Lưu (Electron save dialog).
- Gauge = Show context usage of the **current session** (`session.context` with the UI's mode/model), never `cost.summary` (global cost). Fill = `used / window` (window = that model's `context_window`). Warning color ≥70% (engine auto-compacts there), error ≥90%. `~` prefix = estimate. Opens the report panel above the input.
- Model menu (T-034, T-132): the chat's AI's models, from the core's `models.list {cli}`; first row "Default" (Codex/agy: "<CLI> default model"; value `auto`, sends no model). Model + effort live on the chat (`ChatThread.model`/`effort`, `chatPick.ts`), sent with `cli` on every `session.prompt`; new chats take Settings → Default for new chats (`prefs.newChatPick`). No Auto presets, model sources, API keys, budget cap or per-model switches.
