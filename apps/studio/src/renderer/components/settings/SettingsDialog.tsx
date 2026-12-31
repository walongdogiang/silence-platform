import { useEffect, useRef, useState } from "react";
import { Bell, Bot, Database, Info, Keyboard, KeyRound, MessageSquare, Palette, Search, Settings2, ShieldCheck, Smartphone, UserRound, UsersRound, Wrench, X } from "lucide-react";
import { withKeys } from "../../appMenu";
import { useT } from "../../i18n";
import type { Appearance } from "../../theme/appearance";
import type { Prefs } from "../../prefs";
import type { UiPermMode } from "../../permissionUi";
import type { CliId } from "../../types";
import {
  SECTIONS,
  saveSettingsSection,
  searchSettings,
  type SettingEntry,
  type SettingsSection,
} from "../../settingsIndex";
import { PermissionsSection } from "../PermissionsSection";
import { AboutSection } from "./AboutSection";
import type { SignInBlocked } from "../SignInSteps";
import { AccountsSection } from "./AccountsSection";
import { AisSection } from "./AisSection";
import { AppearanceSection } from "./AppearanceSection";
import { ChatSection } from "./ChatSection";
import { DataSection } from "./DataSection";
import { NotificationsSection } from "./NotificationsSection";
import type { Remote } from "../RemotePanel";
import { PhoneSection } from "./PhoneSection";
import { ProfileSection } from "./ProfileSection";
import { RolesSection } from "./RolesSection";
import { GeneralSection } from "./GeneralSection";
import { ShortcutsSection } from "./ShortcutsSection";
import { ToolsSection, type InnerPages } from "./ToolsSection";

const ICONS: Record<SettingsSection, typeof Settings2> = {
  general: Settings2,
  appearance: Palette,
  chat: MessageSquare,
  profile: UserRound,
  ais: Bot,
  roles: UsersRound,
  accounts: KeyRound,
  tools: Wrench,
  notifications: Bell,
  phone: Smartphone,
  permissions: ShieldCheck,
  data: Database,
  shortcuts: Keyboard,
  about: Info,
};

/** Sections shown under the divider in the left column. */
const LOWER: SettingsSection[] = ["shortcuts", "about"];

/**
 * Settings dialog (Claude-style): search + sections on the left, rows on the right. Every setting
 * applies at once.
 */
export function SettingsDialog(props: {
  /** Section to show; `n` changes on every open so the same section can be re-requested. `ai`: the page of this one in AIs (T-367.8). */
  open: { section: SettingsSection; n: number; ai?: CliId; /** In Accounts: the sign-in a chat asked for could not begin (T-421). */ blocked?: SignInBlocked };
  onClose: () => void;
  appearance: Appearance;
  onAppearance: (next: Appearance) => void;
  prefs: Prefs;
  onPrefs: (next: Prefs) => void;
  chatCount: number;
  onClearHistory: () => Promise<number>;
  workspace: string;
  permMode: UiPermMode;
  onPermMode: (m: UiPermMode) => void;
  coreOn: boolean;
  bypassEnabled: boolean;
  onBypassEnabled: (on: boolean) => void;
  /** Settings → Phone shows the title bar's Remote control panel too (T-345). */
  remote: Remote;
  /** A CLI now runs on another account (T-227.2): its quota mark is stale. */
  onAccountSwitched: (cli: CliId) => void;
}) {
  const t = useT();
  const [section, setSectionState] = useState<SettingsSection>(props.open.section);
  const [ai, setAi] = useState(props.open.ai);
  const [query, setQuery] = useState("");
  const [flashId, setFlashId] = useState<{ id: string; n: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** A section with pages of its own (Tools, AIs): Esc goes back there first, and what is typed there is not lost by a click elsewhere. */
  const inner = useRef<InnerPages | null>(null);
  const leave = (go: () => void) => (inner.current ? inner.current.leave(go) : go());

  function setSection(s: SettingsSection) {
    setSectionState(s);
    setAi(undefined);
    saveSettingsSection(s);
  }

  useEffect(() => {
    setSectionState(props.open.section);
    setAi(props.open.ai);
    saveSettingsSection(props.open.section);
  }, [props.open.n, props.open.section, props.open.ai]);

  useEffect(() => {
    // Back to where the user was, such as a card that answers to keys.
    const opener = document.activeElement as HTMLElement | null;
    searchRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener && opener !== document.body && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, []);

  function close() {
    leave(props.onClose);
  }

  function openEntry(e: SettingEntry) {
    setQuery("");
    setSection(e.section);
    setFlashId({ id: e.id, n: Date.now() });
  }

  // Scroll to and flash the row a search result points at.
  useEffect(() => {
    if (!flashId) return;
    const el = contentRef.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(flashId.id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("set-flash");
    void el.offsetWidth;
    el.classList.add("set-flash");
  }, [flashId, section]);

  // Esc closes; Tab stays inside.
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) setQuery("");
      else if (!inner.current?.back()) close();
      return;
    }
    if (e.key !== "Tab" || !dialogRef.current) return;
    const items = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((x) => x.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  const results = searchSettings(query, t);
  const sectionLabel = (s: SettingsSection) => t(SECTIONS.find((x) => x.id === s)!.label);

  function navItem(s: SettingsSection) {
    const Icon = ICONS[s];
    const on = !query && section === s;
    return (
      <button
        key={s}
        type="button"
        className={`set-nav-item${on ? " on" : ""}`}
        aria-current={on ? "page" : undefined}
        onClick={() =>
          leave(() => {
            setQuery("");
            setSection(s);
          })
        }
      >
        <Icon size={16} aria-hidden="true" />
        {sectionLabel(s)}
      </button>
    );
  }

  return (
    <div className="set-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialogRef}
        className="set-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-title"
        onKeyDown={onKeyDown}
      >
        <header className="set-head">
          <h2 id="set-title">{t("settings.title")}</h2>
          <button type="button" className="icon-btn" onClick={close} title={withKeys(t("common.close"), "close")} aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </header>
        <div className="set-body">
          <nav className="set-nav" aria-label={t("settings.title")}>
            <label className="set-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  const text = e.target.value;
                  // The results take the place of the section.
                  leave(() => {
                    setQuery(text);
                    searchRef.current?.focus();
                  });
                }}
                placeholder={t("settings.search")}
                aria-label={t("settings.search")}
              />
            </label>
            {SECTIONS.filter((s) => !LOWER.includes(s.id)).map((s) => navItem(s.id))}
            <hr />
            {LOWER.map(navItem)}
          </nav>

          <div className="set-content" ref={contentRef}>
            {query ? (
              <>
                <h2 className="set-content-title">{t("settings.results")}</h2>
                {results.length === 0 ? (
                  <p className="set-empty">{t("settings.noResults")}</p>
                ) : (
                  <ul className="set-results">
                    {results.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => openEntry(r)}>
                          <span className="set-result-section">{sectionLabel(r.section)}</span>
                          <b>{t(r.label)}</b>
                          {r.desc ? <small>{t(r.desc)}</small> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <h2 className="set-content-title">{sectionLabel(section)}</h2>
                {section === "general" ? (
                  <GeneralSection
                    appearance={props.appearance}
                    onAppearance={props.onAppearance}
                    prefs={props.prefs}
                    onPrefs={props.onPrefs}
                  />
                ) : null}
                {section === "appearance" ? (
                  <AppearanceSection
                    value={props.appearance}
                    onChange={props.onAppearance}
                    prefs={props.prefs}
                    onPrefs={props.onPrefs}
                  />
                ) : null}
                {section === "chat" ? <ChatSection prefs={props.prefs} onPrefs={props.onPrefs} /> : null}
                {section === "profile" ? <ProfileSection workspace={props.workspace} /> : null}
                {section === "ais" ? <AisSection inner={inner} coreOn={props.coreOn} open={ai} /> : null}
                {section === "roles" ? <RolesSection prefs={props.prefs} onPrefs={props.onPrefs} /> : null}
                {section === "accounts" ? <AccountsSection blocked={props.open.blocked} onSwitched={props.onAccountSwitched} /> : null}
                {section === "tools" ? <ToolsSection inner={inner} /> : null}
                {section === "notifications" ? (
                  <NotificationsSection prefs={props.prefs} onPrefs={props.onPrefs} />
                ) : null}
                {section === "phone" ? <PhoneSection workspace={props.workspace} remote={props.remote} /> : null}
                {section === "permissions" ? (
                  <PermissionsSection
                    workspace={props.workspace}
                    mode={props.permMode}
                    onMode={props.onPermMode}
                    coreOn={props.coreOn}
                    bypassEnabled={props.bypassEnabled}
                    onBypassEnabled={props.onBypassEnabled}
                    onTools={() => setSection("tools")}
                  />
                ) : null}
                {section === "data" ? (
                  <DataSection
                    prefs={props.prefs}
                    onPrefs={props.onPrefs}
                    chatCount={props.chatCount}
                    onClearHistory={props.onClearHistory}
                  />
                ) : null}
                {section === "shortcuts" ? <ShortcutsSection /> : null}
                {section === "about" ? <AboutSection /> : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
