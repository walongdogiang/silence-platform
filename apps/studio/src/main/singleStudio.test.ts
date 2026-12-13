import { describe, expect, it } from "vitest";
import { sameDir, secondStudioNotice, studioUserData } from "./singleStudio";

describe("studioUserData (T-212)", () => {
  const def = "C:\\Users\\me\\AppData\\Local\\silence\\core";

  it("keeps the default profile on the default data dir", () => {
    expect(studioUserData(def, def, "win32")).toBeNull();
  });

  it("treats case and a trailing separator as the same folder on Windows", () => {
    expect(studioUserData("c:\\users\\ME\\appdata\\local\\silence\\core\\", def, "win32")).toBeNull();
    expect(sameDir("C:\\a\\..\\b", "c:\\B", "win32")).toBe(true);
  });

  it("puts the profile inside another data dir", () => {
    expect(studioUserData("D:\\test\\core-data", def, "win32")).toBe("D:\\test\\core-data\\studio-profile");
    expect(studioUserData("/tmp/x/core-data/", "/home/me/.local/share/silence/core", "linux")).toBe("/tmp/x/core-data/studio-profile");
  });

  it("is case-sensitive off Windows", () => {
    expect(sameDir("/data/Core", "/data/core", "linux")).toBe(false);
    expect(sameDir("/data/core/", "/data/core", "linux")).toBe(true);
    expect(sameDir("/", "/", "linux")).toBe(true);
  });

  it("tells a losing Studio how to run separately", () => {
    expect(secondStudioNotice("D:\\x")).toContain("SILENCE_CORE_DATA");
  });
});
