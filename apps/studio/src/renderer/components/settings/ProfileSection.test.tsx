import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext, translator } from "../../i18n";
import { searchSettings } from "../../settingsIndex";
import { fileText, ProfileView, type ProfileStatus } from "./ProfileSection";

const vi = translator("vi");
const html = (status: ProfileStatus) =>
  renderToStaticMarkup(
    <LangContext.Provider value="vi">
      <ProfileView load={{ state: "ok", status }} />
    </LangContext.Provider>,
  );

const full: ProfileStatus = {
  home: "C:/Users/me/.silence",
  profile: { path: "C:/Users/me/.silence/profile.md", lines: 28, loaded: true },
  projectName: "shop",
  skills: ["pr-flow", "verify"],
  cli: {
    claudeMd: "C:/Users/me/.claude/CLAUDE.md",
    importLine: "@~/.silence/profile.md",
    profileImported: true,
    skillsDir: "C:/Users/me/.claude/skills",
    skills: [
      { name: "pr-flow", state: "linked" },
      { name: "verify", state: "linked" },
    ],
  },
  warnings: [],
};

describe("ProfileView", () => {
  it("shows the profile and skills that Claude CLI loads", () => {
    const out = html(full);
    expect(out).toContain("profile.md · 28 dòng · Claude CLI nạp ở mọi chat");
    expect(out).toContain("pr-flow, verify · đã nối vào ~/.claude/skills");
    expect(out).not.toContain("Hồ sơ project");
    expect(out).not.toContain("Cảnh báo");
  });

  it("says what Claude CLI does not get yet, with the warnings", () => {
    const cli = { ...full.cli!, profileImported: false, skills: [{ name: "pr-flow", state: "linked" as const }, { name: "verify", state: "conflict" as const }] };
    const out = html({ ...full, cli, warnings: ["Claude CLI chưa nạp hồ sơ"] });
    expect(out).toContain("Claude CLI chưa nạp (xem Cảnh báo)");
    expect(out).toContain("chưa nối: verify");
    expect(out).toContain("<li>Claude CLI chưa nạp hồ sơ</li>");
  });

  it("marks a refused profile and an empty skills folder", () => {
    const out = html({ ...full, profile: { ...full.profile!, loaded: false }, skills: [], warnings: ["profile.md có thứ trông như secret"] });
    expect(out).toContain("không nạp (xem Cảnh báo)");
    expect(out).toContain("Chưa có skill: C:/Users/me/.silence/plugin/skills");
  });

  it("says the core is needed when it is off", () => {
    expect(html({ available: false })).toContain("lõi đang không chạy");
  });
});

describe("profile settings", () => {
  it("fileText covers missing, empty and loaded files", () => {
    expect(fileText(vi, null, "/h/profile.md")).toBe("Chưa có file: /h/profile.md");
    expect(fileText(vi, { path: "/h/p.md", lines: 0, loaded: false }, "")).toBe("/h/p.md · trống");
  });

  it("is reachable from the settings search", () => {
    expect(searchSettings("hồ sơ", vi).some((e) => e.section === "profile")).toBe(true);
    expect(searchSettings("skill", vi).some((e) => e.id === "profile-skills")).toBe(true);
  });
});
