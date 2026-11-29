import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { allIconNames, iconName, iconUrl } from "./fileIcons";

describe("iconName", () => {
  it("exact file name wins over the extension", () => {
    expect(iconName("package.json", false)).toBe("nodejs");
    expect(iconName("tsconfig.json", false)).toBe("tsconfig");
    expect(iconName("README.md", false)).toBe("readme");
    expect(iconName("Dockerfile", false)).toBe("docker");
    expect(iconName(".dockerignore", false)).toBe("docker");
    expect(iconName(".gitignore", false)).toBe("git");
    expect(iconName("CLAUDE.md", false)).toBe("claude");
  });

  it("name patterns: env files, configs, tests", () => {
    expect(iconName(".env", false)).toBe("tune");
    expect(iconName(".env.example", false)).toBe("tune");
    expect(iconName("vite.config.ts", false)).toBe("vite");
    expect(iconName("App.test.tsx", false)).toBe("test-ts");
    expect(iconName("a.spec.mjs", false)).toBe("test-js");
  });

  it("extensions, case-insensitive, with a generic fallback", () => {
    expect(iconName("App.tsx", false)).toBe("react_ts");
    expect(iconName("index.HTML", false)).toBe("html");
    expect(iconName("song.mp3", false)).toBe("audio");
    expect(iconName("photo.JPG", false)).toBe("image");
    expect(iconName("Makefile", false)).toBe("file");
    expect(iconName("weird.xyz", false)).toBe("file");
  });

  it("special folders have their own open/closed icons", () => {
    expect(iconName("src", true)).toBe("folder-src");
    expect(iconName("src", true, true)).toBe("folder-src-open");
    expect(iconName("node_modules", true)).toBe("folder-node");
    expect(iconName(".github", true)).toBe("folder-github");
    expect(iconName("legacy", true)).toBe("folder");
    expect(iconName("legacy", true, true)).toBe("folder-open");
  });
});

describe("icon files", () => {
  it("every name in the tables has an SVG", () => {
    const missing = allIconNames().filter(
      (n) => !existsSync(fileURLToPath(new URL(`./assets/file-icons/${n}.svg`, import.meta.url))),
    );
    expect(missing).toEqual([]);
  });

  it("resolves a URL, falling back to the generic file icon", () => {
    expect(iconUrl("a.ts", false)).toBeTruthy();
    expect(iconUrl("zzz", false)).toBe(iconUrl("x.unknown", false));
  });
});
