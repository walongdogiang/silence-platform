import type { MsgKey, T } from "./i18n";

/** Left-column sections of the Settings dialog. */
export type SettingsSection =
  | "general"
  | "appearance"
  | "chat"
  | "profile"
  | "ais"
  | "roles"
  | "accounts"
  | "tools"
  | "notifications"
  | "phone"
  | "permissions"
  | "data"
  | "shortcuts"
  | "about";

export const SECTIONS: { id: SettingsSection; label: MsgKey }[] = [
  { id: "general", label: "settings.general" },
  { id: "appearance", label: "settings.appearance" },
  { id: "chat", label: "settings.chat" },
  { id: "profile", label: "settings.profile" },
  { id: "ais", label: "settings.ais" },
  { id: "roles", label: "settings.roles" },
  { id: "accounts", label: "settings.accounts" },
  { id: "tools", label: "settings.tools" },
  { id: "notifications", label: "settings.notifications" },
  { id: "phone", label: "settings.phone" },
  { id: "permissions", label: "settings.permissions" },
  { id: "data", label: "settings.data" },
  { id: "shortcuts", label: "settings.shortcuts" },
  { id: "about", label: "settings.about" },
];

export function isSettingsSection(v: unknown): v is SettingsSection {
  return SECTIONS.some((s) => s.id === v);
}

const KEY = "silence.settings.section";

export function loadSettingsSection(): SettingsSection {
  try {
    const v = localStorage.getItem(KEY);
    return isSettingsSection(v) ? v : "general";
  } catch {
    return "general";
  }
}

export function saveSettingsSection(s: SettingsSection) {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    /* storage blocked: Settings opens on General next time */
  }
}

/**
 * One searchable setting. `id` matches `data-setting` on its row.
 * `keywords` are extra English words a user may search for (synonyms of the label).
 */
export type SettingEntry = {
  id: string;
  section: SettingsSection;
  label: MsgKey;
  desc?: MsgKey;
  keywords?: string;
};

export const SETTINGS_INDEX: SettingEntry[] = [
  { id: "max-concurrent", section: "general", label: "gen.concurrent", desc: "gen.concurrent.desc", keywords: "parallel concurrent queue worktree" },
  { id: "auto-continue", section: "general", label: "gen.autoContinue", desc: "gen.autoContinue.desc", keywords: "usage limit quota reset resume retry automatic" },
  { id: "open-last-chat", section: "general", label: "gen.restore", desc: "gen.restore.desc", keywords: "startup restore tray new chat" },
  { id: "start-with-windows", section: "general", label: "gen.startup", desc: "gen.startup.desc", keywords: "startup boot login sign in autostart restart phone" },
  { id: "close-to-tray", section: "general", label: "gen.tray", desc: "gen.tray.desc", keywords: "tray background close quit minimize" },
  { id: "theme", section: "appearance", label: "appear.theme", desc: "appear.theme.desc", keywords: "dark light" },
  { id: "palette", section: "appearance", label: "appear.palette", desc: "appear.palette.desc", keywords: "color palette" },
  { id: "accent", section: "appearance", label: "appear.accent", desc: "appear.accent.desc", keywords: "accent color" },
  { id: "density", section: "appearance", label: "appear.density", desc: "appear.density.desc", keywords: "spacing compact" },
  { id: "background", section: "appearance", label: "appear.background", desc: "appear.background.desc", keywords: "wallpaper" },
  { id: "code-font", section: "appearance", label: "code.font", desc: "code.font.desc", keywords: "font editor terminal monospace" },
  { id: "code-size", section: "appearance", label: "code.size", desc: "code.size.desc", keywords: "font size zoom editor terminal" },
  { id: "chat-view", section: "chat", label: "chat.view", desc: "chat.view.desc", keywords: "transcript thinking verbose tool" },
  { id: "chat-style", section: "chat", label: "chat.style", desc: "chat.style.desc", keywords: "style concise explanatory output" },
  { id: "profile-main", section: "profile", label: "profile.main", desc: "set.profile.desc", keywords: "profile silence convention" },
  { id: "profile-skills", section: "profile", label: "profile.skills", desc: "set.profile.desc", keywords: "plugin skill claude cli" },
  { id: "ais", section: "ais", label: "ais.add", desc: "ais.intro", keywords: "add new ai agent cli command acp model provider check remove gemini opencode" },
  { id: "chat-new-pick", section: "roles", label: "chat.newPick", desc: "chat.newPick.desc", keywords: "default model effort thinking claude codex agy antigravity opus new chat" },
  { id: "chat-new-reviewers", section: "roles", label: "chat.newReviewers", desc: "chat.newReviewers.desc", keywords: "review reviewer codex claude agy antigravity model openai anthropic google privacy" },
  { id: "chat-review", section: "roles", label: "chat.review", desc: "chat.review.desc", keywords: "review codex cross check bug" },
  { id: "role-review", section: "roles", label: "roles.review", desc: "roles.review.desc", keywords: "delegate hand over second opinion codex claude agy antigravity model team role" },
  { id: "role-research", section: "roles", label: "roles.research", desc: "roles.research.desc", keywords: "delegate hand over explore search investigate model team role automatic by itself without asking" },
  { id: "chat-review-stats", section: "roles", label: "chat.review.stats", desc: "chat.review.stats.desc", keywords: "review results statistics" },
  { id: "accounts", section: "accounts", label: "accounts.saved", desc: "accounts.saved.desc", keywords: "account login sign in switch codex claude agy antigravity quota limit" },
  { id: "tools", section: "tools", label: "tools.servers", desc: "tools.intro", keywords: "mcp server tool connector plugin secret program always allow revoke" },
  { id: "notif-permission", section: "notifications", label: "notif.permission", desc: "notif.permission.desc", keywords: "notification approve" },
  { id: "notif-done", section: "notifications", label: "notif.done", desc: "notif.done.desc", keywords: "notification done finished" },
  { id: "notif-flash", section: "notifications", label: "notif.flash", desc: "notif.flash.desc", keywords: "taskbar flash" },
  { id: "notif-awake", section: "notifications", label: "notif.keepAwake", desc: "notif.keepAwake.desc", keywords: "sleep awake power" },
  { id: "notif-test", section: "notifications", label: "notif.test", desc: "notif.test.desc", keywords: "test notification" },
  { id: "phone-access", section: "phone", label: "remote.title", desc: "remote.desc", keywords: "phone mobile remote access tailscale pwa pair qr connect address disconnect iphone android" },
  { id: "phone-jobs", section: "phone", label: "phone.jobs", desc: "phone.jobs.desc", keywords: "phone away jobs project allow sandbox" },
  { id: "phone-chats", section: "phone", label: "phone.chats", desc: "phone.chats.desc", keywords: "phone chat message prompt off" },
  { id: "phone-approve", section: "phone", label: "phone.approve", desc: "phone.approve.desc", keywords: "phone approve allow deny permission command remote" },
  { id: "phone-pin", section: "phone", label: "phone.pin", desc: "phone.pin.desc", keywords: "phone pin github push pull request lock unlock remove" },
  { id: "data-retention", section: "data", label: "data.retention", desc: "data.retention.desc", keywords: "history retention delete days" },
  { id: "data-clear", section: "data", label: "data.clear", desc: "data.clear.desc", keywords: "clear delete history privacy" },
  { id: "data-dir", section: "data", label: "data.dir", desc: "data.dir.desc", keywords: "folder logs audit" },
  { id: "appearance-reset", section: "appearance", label: "appear.reset", desc: "appear.resetDesc", keywords: "reset default" },
  { id: "blur", section: "appearance", label: "appear.blur", desc: "appear.blur.desc", keywords: "blur" },
  { id: "motion", section: "appearance", label: "appear.reduceMotion", desc: "appear.reduceMotion.desc", keywords: "animation" },
  { id: "perm-mode", section: "permissions", label: "perms.mode", desc: "perms.mode.desc", keywords: "permission ask manual accept edits auto bypass" },
  { id: "perm-bypass", section: "permissions", label: "perms.bypass", desc: "perms.bypass.desc", keywords: "bypass yolo skip permissions" },
  { id: "perm-rules", section: "permissions", label: "perms.rules", desc: "perms.rules.desc", keywords: "rules allow deny ask" },
  { id: "perm-shared", section: "permissions", label: "perms.shared", desc: "perms.shared.desc", keywords: "mcp always allow revoke tools" },
  { id: "shortcuts", section: "shortcuts", label: "settings.shortcuts", desc: "set.shortcuts.desc", keywords: "keyboard hotkey" },
  { id: "about", section: "about", label: "settings.about", desc: "set.about.desc", keywords: "version engine" },
];

/** Lower-case, no Vietnamese diacritics ("Màu nhấn" → "mau nhan"). */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/** Entries whose label, description or keywords contain every word of `query`. */
export function searchSettings(query: string, t: T, index: SettingEntry[] = SETTINGS_INDEX): SettingEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return index.filter((e) => {
    const hay = fold([t(e.label), e.desc ? t(e.desc) : "", e.keywords ?? ""].join(" "));
    return words.every((w) => hay.includes(w));
  });
}
