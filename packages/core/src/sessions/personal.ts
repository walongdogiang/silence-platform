// Personal layer from `~/.silence` (private repo `silence-home`, ADR 0004 pillars 1 and 3): the profile
// and personal skills. Claude CLI loads them itself (T-091): `~/.claude/CLAUDE.md` imports the profile
// and each skill is a junction in `~/.claude/skills/`, so a chat in the terminal and in 5ilence get the
// same thing, once. The core only links them (`linkPersonalToCli`) and reports their state. Any other AI
// gets them from the core when a chat opens it (`personalText`, T-367.10).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, readlink, realpath, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { holdsSecret } from "../store/redactNamed.js";

/** `SILENCE_HOME` or `~/.silence`. */
export function silenceHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.SILENCE_HOME || path.join(os.homedir(), ".silence");
}

/** Where the core keeps its own data (`events.jsonl`, `audit.jsonl`): `SILENCE_CORE_DATA` or `%LOCALAPPDATA%/silence/core`. */
export function coreDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SILENCE_CORE_DATA) return env.SILENCE_CORE_DATA;
  const base = env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
  return path.join(base, "silence", "core");
}

/** ADR 0004: the profile stays short. Longer still loads, with a warning. */
export const PROFILE_MAX_LINES = 60;
const MAX_PROFILE_BYTES = 64 * 1024;

/** Secrets never go into a prompt. Fewer than the logs mask, as one find refuses a whole profile: no false alarm on "bearer token". */
const SECRET_PATTERNS = [
  /(api[_-]?key|secret|token|password)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{16,}/i,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b(ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text)) || holdsSecret(text);
}

export interface ProfileFile {
  path: string;
  lines: number;
  /** Non-empty and free of secrets (false when empty or refused). */
  loaded: boolean;
}

export interface SkillLink {
  name: string;
  /** `linked`: `~/.claude/skills/<name>` is this skill. `missing`: not linked yet. `conflict`: another folder has the name. */
  state: "linked" | "missing" | "conflict";
}

/** How `~/.silence` reaches Claude CLI. */
export interface CliLink {
  claudeMd: string;
  /** The line `~/.claude/CLAUDE.md` needs, e.g. `@~/.silence/profile.md`. */
  importLine: string;
  profileImported: boolean;
  skillsDir: string;
  skills: SkillLink[];
  /** `~/.claude/output-styles`, a junction to `~/.silence/plugin/output-styles` (T-093). `none`: no personal styles. */
  outputStylesDir: string;
  outputStyles: SkillLink["state"] | "none";
}

export interface Personal {
  home: string;
  profile: ProfileFile | null;
  /** Project name for the workspace (set whenever a workspace was given). */
  projectName?: string;
  /** Skills in `~/.silence/plugin/skills/` (folders with a SKILL.md). */
  skills: string[];
  /** Null when no Claude config folder was given. */
  cli: CliLink | null;
  /** Vietnamese, for the user (UI / trace). */
  warnings: string[];
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 10_000, windowsHide: true }, (err, out) => resolve(err ? null : out.trim()));
  });
}

/** Main checkout of a workspace, so every git worktree of a repo shares it. Outside git, the workspace. */
export async function projectFolder(workspace: string): Promise<string> {
  const common = await git(workspace, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return path.resolve(workspace);
  return path.basename(common) === ".git" ? path.dirname(common) : common.replace(/\.git$/, "");
}

/** Name of the project for a workspace: the name of that folder. */
export async function projectName(workspace: string): Promise<string> {
  return path.basename(await projectFolder(workspace)) || path.basename(path.resolve(workspace));
}

async function readProfile(file: string, label: string, warnings: string[]): Promise<ProfileFile | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return null;
  }
  const body = text.replace(/^﻿/, "").slice(0, MAX_PROFILE_BYTES).trim();
  const lines = body ? body.split(/\r?\n/).length : 0;
  if (!body) return { path: file, lines: 0, loaded: false };
  if (looksLikeSecret(body)) {
    warnings.push(`${label} contains something that looks like a secret (key/token/password). 5ilence does not give this file to any AI; if it is already linked into Claude CLI, Claude still reads it: remove the secret now.`);
    return { path: file, lines, loaded: false };
  }
  if (lines > PROFILE_MAX_LINES) warnings.push(`${label} is ${lines} lines long (keep it under ${PROFILE_MAX_LINES}): a long profile costs context on every turn.`);
  return { path: file, lines, loaded: true };
}

const norm = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/** `@~/.silence/profile.md` for the default home, else an absolute path. */
export function profileImportLine(home: string): string {
  if (samePath(home, path.join(os.homedir(), ".silence"))) return "@~/.silence/profile.md";
  return `@${path.join(home, "profile.md").replace(/\\/g, "/")}`;
}

function hasImport(claudeMd: string, home: string): boolean {
  const target = path.join(home, "profile.md");
  return claudeMd.split(/\r?\n/).some((l) => {
    const t = l.trim();
    if (!t.startsWith("@")) return false;
    const p = t.slice(1);
    return samePath(p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p, target);
  });
}

async function personalSkills(home: string): Promise<string[]> {
  const dir = path.join(home, "plugin", "skills");
  try {
    const out: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory() && existsSync(path.join(dir, e.name, "SKILL.md"))) out.push(e.name);
    }
    return out.sort();
  } catch {
    return [];
  }
}

/** Skills an AI is told of, and how much of each description: they are in front of every chat. */
const MAX_SKILLS = 30;
const MAX_DESCRIPTION = 300;

/** What a skill says it is for; undefined: nothing, its file looks like it holds a secret, or the user keeps it for themself (`disable-model-invocation`). */
async function skillDescription(file: string): Promise<string | undefined> {
  const all = await readFile(file, "utf8");
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(all)?.[1];
  if (head === undefined || looksLikeSecret(all)) return undefined;
  let meta: Record<string, unknown> | null;
  try {
    meta = parseYaml(head) as Record<string, unknown> | null;
  } catch {
    // `description: Use when: …` is no YAML, but people write it.
    const line = (key: string) => new RegExp(`^${key}:[ \\t]*(.+)$`, "m").exec(head)?.[1]?.trim();
    meta = { description: line("description"), "disable-model-invocation": line("disable-model-invocation") === "true" };
  }
  if (typeof meta?.description !== "string" || meta["disable-model-invocation"] === true) return undefined;
  const text = meta.description.replace(/\s+/g, " ").trim();
  return text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION)}…` : text;
}

/**
 * The profile and the list of skills for an AI that does not load them itself (`StartOptions.personal`, T-367.10); "" when there is nothing.
 * It opens the file of a skill when it needs one (`risk/skills.ts` lets it). A part that looks like it holds a secret is left out, and so is
 * one that cannot be read: a chat always opens.
 */
export async function personalText(home: string): Promise<string> {
  const profile = (await readFile(path.join(home, "profile.md"), "utf8").catch(() => "")).replace(/^\uFEFF/, "").slice(0, MAX_PROFILE_BYTES).trim();
  const skills: string[] = [];
  for (const name of (await personalSkills(home)).slice(0, MAX_SKILLS)) {
    const file = path.join(home, "plugin", "skills", name, "SKILL.md");
    const about = await skillDescription(file).catch(() => undefined);
    if (about) skills.push(`- ${name}: ${about} (${file})`);
  }
  return [
    ...(profile && !looksLikeSecret(profile) ? [`The user's own profile, for every project. This project's instructions and what the user says here win over it.\n\n${profile}`] : []),
    ...(skills.length ? [`The user's skills: instructions for certain kinds of work. Before you do work that one of them is for, read its file and follow it.\n\n${skills.join("\n")}`] : []),
  ].join("\n\n");
}

async function skillState(src: string, dst: string): Promise<SkillLink["state"]> {
  try {
    await lstat(dst);
  } catch {
    return "missing";
  }
  try {
    if (samePath(await realpath(dst), await realpath(src))) return "linked";
  } catch {
    /* dangling link or unreadable: not ours to judge */
  }
  return "conflict";
}

async function cliStatus(home: string, claudeDir: string, skills: string[]): Promise<CliLink> {
  const claudeMd = path.join(claudeDir, "CLAUDE.md");
  const skillsDir = path.join(claudeDir, "skills");
  const text = await readFile(claudeMd, "utf8").catch(() => "");
  const links: SkillLink[] = [];
  for (const name of skills) links.push({ name, state: await skillState(path.join(home, "plugin", "skills", name), path.join(skillsDir, name)) });
  const stylesSrc = path.join(home, "plugin", "output-styles");
  const outputStylesDir = path.join(claudeDir, "output-styles");
  const outputStyles = existsSync(stylesSrc) ? await skillState(stylesSrc, outputStylesDir) : "none";
  return { claudeMd, importLine: profileImportLine(home), profileImported: hasImport(text, home), skillsDir, skills: links, outputStylesDir, outputStyles };
}

/**
 * Make Claude CLI load `~/.silence` (T-091): add the profile import to `~/.claude/CLAUDE.md` (append
 * only, never rewrite the user's text) and a junction per personal skill in `~/.claude/skills/`.
 * Never replaces a folder that is not ours; removes only our junctions whose skill is gone.
 * Idempotent. Returns what it did (empty when nothing changed).
 */
export async function linkPersonalToCli(home: string, claudeDir: string): Promise<string[]> {
  const done: string[] = [];
  const profileText = await readFile(path.join(home, "profile.md"), "utf8").catch(() => null);
  if (profileText !== null && profileText.trim() && !looksLikeSecret(profileText)) {
    const claudeMd = path.join(claudeDir, "CLAUDE.md");
    const cur = await readFile(claudeMd, "utf8").catch(() => null);
    if (cur === null || !hasImport(cur, home)) {
      await mkdir(claudeDir, { recursive: true });
      const sep = cur && !cur.endsWith("\n") ? "\n" : "";
      await writeFile(claudeMd, `${cur ?? ""}${sep}${profileImportLine(home)}\n`, "utf8");
      done.push(`import → ${claudeMd}`);
    }
  }
  const skillsSrc = path.join(home, "plugin", "skills");
  const skillsDir = path.join(claudeDir, "skills");
  for (const name of await personalSkills(home)) {
    const dst = path.join(skillsDir, name);
    if ((await skillState(path.join(skillsSrc, name), dst)) !== "missing") continue;
    await mkdir(skillsDir, { recursive: true });
    await symlink(path.join(skillsSrc, name), dst, "junction");
    done.push(`skill ${name}`);
  }
  // Output styles (T-093): one junction for the whole folder, since a file link on Windows needs admin
  // or Developer Mode. Claude reads `~/.claude/output-styles`; an existing folder there is the user's.
  const stylesSrc = path.join(home, "plugin", "output-styles");
  const stylesDst = path.join(claudeDir, "output-styles");
  if (existsSync(stylesSrc) && (await skillState(stylesSrc, stylesDst)) === "missing") {
    await mkdir(claudeDir, { recursive: true });
    await symlink(stylesSrc, stylesDst, "junction");
    done.push("output-styles");
  }
  // Our junctions left behind by a deleted skill (never a real folder, never someone else's link).
  for (const e of await readdir(skillsDir, { withFileTypes: true }).catch(() => [])) {
    const dst = path.join(skillsDir, e.name);
    try {
      if (!(await lstat(dst)).isSymbolicLink()) continue;
      const to = await readlink(dst);
      if (!samePath(path.dirname(to), skillsSrc) || existsSync(to)) continue;
      await unlink(dst);
      done.push(`removed ${e.name}`);
    } catch {
      /* leave it */
    }
  }
  return done;
}

/** Read the personal layer (for a session in `workspace`) and, given `claudeDir`, how it reaches Claude CLI. */
export async function loadPersonal(home: string, workspace?: string, claudeDir?: string | null): Promise<Personal> {
  const warnings: string[] = [];
  const profile = await readProfile(path.join(home, "profile.md"), "profile.md", warnings);
  const out: Personal = { home, profile, skills: await personalSkills(home), cli: null, warnings };
  if (workspace) out.projectName = await projectName(workspace);
  if (claudeDir) {
    out.cli = await cliStatus(home, claudeDir, out.skills);
    if (profile?.loaded && !out.cli.profileImported) warnings.push(`Claude CLI does not load the profile: ${out.cli.claudeMd} lacks the line ${out.cli.importLine}.`);
    for (const s of out.cli.skills) {
      if (s.state === "conflict") warnings.push(`${path.join(out.cli.skillsDir, s.name)} is another folder with the same name, so skill ${s.name} in ~/.silence is not linked.`);
    }
    if (out.cli.outputStyles === "conflict") warnings.push(`${out.cli.outputStylesDir} is another folder, so the answer styles in ~/.silence/plugin/output-styles are not linked. Move its files into ~/.silence, then delete the folder so 5ilence can link it again.`);
  }
  return out;
}
