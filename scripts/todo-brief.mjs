#!/usr/bin/env node
// Tóm tắt vài dòng việc ở Now / Next trong todo/README.md cho hook SessionStart của Claude Code:
// mã phiên này, ai đang giữ việc nào (scripts/todo-claims.mjs), việc tiếp theo kèm gợi ý model và effort,
// master hiện tại và ≤3 sự kiện mới liên quan từ sổ chung (scripts/todo-events.mjs).
// Stdout được nạp vào ngữ cảnh đầu phiên. Không có todo/ hay lỗi đọc thì im lặng, exit 0.
// Chạy: node scripts/todo-brief.mjs   (hook truyền JSON có session_id qua stdin)
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { claimsPath, touchSession, short, ago, isStale, readHookInput, pullEvents, mainNews, applyNews, children, nextChild, childPath } from "./todo-claims.mjs";
import { load, updateOrPeek, cleanTmp, START_WAIT_MS } from "./todo-store.mjs";
import { eventsPathFor, readEvents, TASK_ID, taskIdsIn, isChildId, parentOf } from "./todo-events.mjs";
import { ensureChat, mainRootOf, worktreesHome, strayWorktrees } from "./todo-owner.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Dòng nhắc dọn thư mục worktree thừa (T-020): agent tự xoá thư mục đạt 3 điều kiện, hỏi phần còn lại. */
export function strayLine(strays) {
  if (!strays.length) return null;
  const list = strays.slice(0, 4).map((s) => `${path.posix.basename(s.path)} (${s.why})`).join(", ");
  return `[todo] Thư mục worktree có thể dọn: ${list}${strays.length > 4 ? ` +${strays.length - 4}` : ""}. Chạy node scripts/worktree-clean.mjs để tự xoá cái sạch, đã merge, không chat khác giữ (skill todo → Dọn worktree); chỉ hỏi user cái script giữ lại.`;
}

function findStrays(book) {
  const home = worktreesHome(mainRootOf(root));
  if (!home || !existsSync(home)) return [];
  const dirs = readdirSync(home, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${home}/${d.name}`);
  const listed = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" })
    .split(/\r?\n/)
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice(9));
  return strayWorktrees({ dirs, listed, book, mainRoot: mainRootOf(root) });
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const todoDir = path.join(root, "todo");

/**
 * Đọc todo/ từ đâu. Thư mục chỉ chậm hơn origin/main (không có commit riêng) → đọc origin/main đã fetch sẵn
 * (pr-merge.mjs fetch sau mỗi merge), khỏi báo việc đã xong là chưa làm. Có commit riêng (nhánh việc) → đọc file
 * trong thư mục, vì nhánh mang trạng thái của chính việc đó.
 */
export function pickBoard({ behind = 0, ahead = 0 } = {}) {
  return behind > 0 && ahead === 0 ? "origin" : "local";
}

/** Dòng nhắc khi bảng việc đọc từ origin/main vì thư mục đang chậm. */
export function behindLine(behind) {
  return `[todo] Thư mục này chậm ${behind} commit so với origin/main: bảng trên đọc từ origin/main. File task đọc bằng \`git show origin/main:todo/…\`, hoặc pull (\`git pull --ff-only\`) trước khi sửa/chạy ở đây.`;
}

/** Claude CLI trên máy hơn bản kèm Agent SDK bao nhiêu bản thì nhắc (~2 tuần; npm ra bản gần mỗi ngày, T-331). */
export const SDK_LAG = 14;

/**
 * Dòng nhắc khi Agent SDK (`pin`, vd "0.3.358") cũ hơn `claude` trên máy (`cli`, vd "2.1.372 (Claude Code)"): model mới
 * chỉ có trong 5ilence khi nâng SDK. SDK 0.3.N đi kèm Claude Code 2.1.N; dãy số khác thì không so được, cũng nhắc.
 */
export function sdkLine(pin, cli) {
  const sdk = /^0\.(\d+)\.(\d+)$/.exec(pin ?? "");
  const own = /^(\d+)\.(\d+)\.(\d+)\b/.exec((cli ?? "").trim());
  if (!sdk || !own) return null;
  const same = sdk[1] === "3" && own[1] === "2" && own[2] === "1";
  if (same && Number(own[3]) - Number(sdk[2]) < SDK_LAG) return null;
  return `[todo] Agent SDK của Claude (${pin}) đã cũ so với CLI trên máy (${own[0]}): chat Claude trong 5ilence có thể thiếu model mới. Báo user, đề xuất nâng (cách làm: docs/adapters/claude-sdk.md → Tiến trình).`;
}

/** Bản SDK lấy ở origin/main: thư mục chưa pull thì vẫn không nhắc việc đã làm. */
function findSdkLine() {
  const pin = JSON.parse(gitShow("../packages/core/package.json") ?? readFileSync(path.join(root, "packages/core/package.json"), "utf8")).dependencies?.["@anthropic-ai/claude-agent-sdk"];
  return sdkLine(pin, execFileSync("claude", ["--version"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }));
}

function aheadBehind() {
  const out = execFileSync("git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const [behind, ahead] = out.trim().split(/\s+/).map(Number);
  return { behind, ahead };
}

function gitShow(rel) {
  try {
    return execFileSync("git", ["show", `origin/main:${path.posix.join("todo", rel.replace(/\\/g, "/"))}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** Tách README thành các nhóm `## Tên` → danh sách dòng việc `- T-xxx …`. */
export function sections(md) {
  const out = {};
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^##\s+(\S+)/);
    if (h) {
      cur = h[1];
      out[cur] = [];
    } else if (cur && /^-\s+T-\d+/.test(line)) out[cur].push(line.replace(/^-\s+/, ""));
  }
  return out;
}

/** Mã việc, tên ngắn (bỏ link/ghi chú sau " · "), link file chi tiết, các mã chặn. */
export function parseItem(line) {
  const id = line.match(new RegExp(`^${TASK_ID.source}`))[0];
  const parts = line.split(" · ");
  const link = line.match(/\]\((tasks\/[^)]+)\)/)?.[1] ?? null;
  const blockedBy = taskIdsIn(line.match(/blocked-by:\s*([T\-\d.,\s]+)/)?.[1] ?? "");
  return { id, title: parts[0], link, blockedBy };
}

/** Đếm tiêu chí đã tick trong mục "## Tiêu chí xong" của file task. */
export function criteria(taskMd) {
  const m = taskMd.match(/##\s+Tiêu chí xong\s*\n([\s\S]*?)(\n##\s|$)/);
  if (!m) return null;
  const done = (m[1].match(/^\s*-\s+\[x\]/gim) ?? []).length;
  const total = (m[1].match(/^\s*-\s+\[[ x]\]/gim) ?? []).length;
  return total ? { done, total } : null;
}

/** Giá trị một trường đơn trong frontmatter (bỏ chú thích `# …`); rỗng → null. */
export function field(taskMd, name) {
  const fm = taskMd.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const v = fm.match(new RegExp(`^${name}:[ \\t]*([^#\\r\\n]*)`, "m"))?.[1].trim();
  return v ? v : null;
}

/** Có câu hỏi mở chưa tick trong file task. */
export function hasOpenQuestions(taskMd) {
  const m = taskMd.match(/##\s+Câu hỏi mở\s*\n([\s\S]*?)(\n##\s|$)/);
  return !!m && /^\s*-\s+\[ \]/m.test(m[1]);
}

const MODELS = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku" };
const modelName = (v) => MODELS[String(v ?? "").toLowerCase()] ?? null;

/**
 * Model tối thiểu cho pha suy nghĩ (design/plan) — skill todo → "Model".
 * Field `model:` trong file task (họ model, không phiên bản) thắng; không có thì suy từ type/size:
 * mặc định Opus; Sonnet cho chore/docs, hoặc fix size S không còn câu hỏi mở. Không đọc được file → Opus.
 */
export function suggestModel(taskMd) {
  const set = modelName(field(taskMd, "model"));
  if (set) return set;
  const type = field(taskMd, "type");
  const size = field(taskMd, "size");
  if (type === "chore" || type === "docs") return "Sonnet";
  if (type === "fix" && size === "S" && !hasOpenQuestions(taskMd)) return "Sonnet";
  return "Opus";
}

/** Model tối thiểu cho một pha: build/verify dùng `model-build:` nếu có, còn lại như suggestModel. */
export function modelFor(taskMd, phase) {
  const build = modelName(field(taskMd, "model-build"));
  if (build && (phase === "build" || phase === "verify")) return build;
  return suggestModel(taskMd);
}

const EFFORTS = ["low", "medium", "high", "xhigh"];
const effortName = (v) => (EFFORTS.includes(String(v ?? "").toLowerCase()) ? String(v).toLowerCase() : null);

/**
 * Effort tối thiểu cho một pha — skill todo → "Model và effort" (T-215). `effort-build:` (build/verify) rồi `effort:` thắng;
 * trống thì theo model của pha: Opus high, Sonnet/Haiku medium (model đã gồm luật type/size và field model).
 * xhigh/low chỉ ghi tay.
 */
export function effortFor(taskMd, phase = "design") {
  const build = effortName(field(taskMd, "effort-build"));
  if (build && (phase === "build" || phase === "verify")) return build;
  return effortName(field(taskMd, "effort")) ?? (modelFor(taskMd, phase) === "Opus" ? "high" : "medium");
}

/** Effort tối thiểu cho pha suy nghĩ (design/plan). */
export const suggestEffort = (taskMd) => effortFor(taskMd, "design");

/** Model kèm effort cho một pha: "Opus/high". */
export function hintFor(taskMd, phase) {
  return `${modelFor(taskMd, phase)}/${effortFor(taskMd, phase)}`;
}

/** Chuỗi gợi ý cho cả việc: "Opus/high" hoặc "Opus/high, build Sonnet/medium". */
export function modelHint(taskMd) {
  const think = hintFor(taskMd, "design");
  const build = hintFor(taskMd, "build");
  return build === think ? think : `${think}, build ${build}`;
}

export function brief(md, readTask = () => null, { session = null, book = null, events = [], notes = [], now = new Date() } = {}) {
  const s = sections(md);
  const items = new Map(Object.values(s).flat().map((l) => parseItem(l)).map((it) => [it.id, it]));
  const kidsOf = (it) => (it?.link ? children(readTask(it.link) ?? "") : []);
  // Còn mở: dòng còn trong mục lục; việc con (T-039): việc cha còn đó và dòng con chưa tick.
  const isOpen = (id) =>
    isChildId(id) ? items.has(parentOf(id)) && kidsOf(items.get(parentOf(id))).some((k) => k.id === id && !k.done) : items.has(id);
  const claims = book?.claims ?? {};
  const describe = (it, { withModel = false, inNow = false } = {}) => {
    const task = it.link ? readTask(it.link) ?? "" : "";
    const parts = [];
    const kids = children(task);
    const nx = kids.length ? nextChild(kids, isOpen) : null;
    const nxTask = nx ? readTask(childPath(it.link, nx.link)) ?? "" : "";
    const phase = field(task, "phase");
    if (phase) parts.push(`pha ${phase}`);
    const c = criteria(task);
    if (c) parts.push(`tiêu chí ${c.done}/${c.total}`);
    if (kids.length) parts.push(`con ${kids.filter((k) => k.done).length}/${kids.length}${nx ? ` · tiếp: ${nx.id} ${nx.title}` : ""}`);
    const pr = field(task, "pr");
    if (pr) parts.push(`PR #${pr.replace(/^#/, "")}`);
    const cl = claims[it.id];
    if (cl) parts.push(cl.session === session ? "phiên này đang giữ" : `phiên ${short(cl.session)} đang giữ, ${ago(cl.lastSeen, now)}${isStale(cl, now) ? " (im lâu)" : ""}`);
    const kidClaims = Object.entries(claims).filter(([t]) => isChildId(t) && parentOf(t) === it.id);
    for (const [t, kc] of kidClaims) parts.push(`${t} ${kc.session === session ? "phiên này đang giữ" : `phiên ${short(kc.session)} đang giữ, ${ago(kc.lastSeen, now)}${isStale(kc, now) ? " (im lâu)" : ""}`}`);
    if (!cl && !kidClaims.length && book && inNow) parts.push("chưa phiên nào giữ");
    // Việc cha: model theo việc con kế tiếp (đó là việc sắp làm).
    if (withModel) parts.push(`model: ${modelHint(nxTask || task)}`);
    else if (inNow && (nxTask || task)) parts.push(`model: ${nxTask ? modelHint(nxTask) : hintFor(task, phase)}`);
    return parts.length ? `${it.title} (${parts.join(" · ")})` : it.title;
  };
  const lines = [];
  if (session) lines.push(`[todo] Phiên này: ${session}`);
  const now_ = (s.Now ?? []).map(parseItem);
  const next = (s.Next ?? []).map(parseItem);
  if (now_.length) lines.push(`[todo] Đang làm (Now): ${now_.map((it) => describe(it, { inNow: true })).join("; ")}`);
  const ready = next.find((it) => !it.blockedBy.some(isOpen));
  if (ready) lines.push(`[todo] ${now_.length ? "Sau đó" : "Now trống. Việc tiếp theo"}: ${describe(ready, { withModel: true })}`);
  if (!now_.length && !ready) lines.push("[todo] Now và Next đều trống.");
  if (book?.master) lines.push(`[todo] Master: ${book.master.session === session ? "phiên này" : `phiên ${short(book.master.session)}`} (điều phối; báo bằng event note --to master).`);
  for (const l of events) lines.push(l.replace(/^\[todo\] /, "[todo] Từ lần trước — "));
  for (const l of notes) if (l) lines.push(l);
  lines.push("[todo] Danh sách: todo/README.md · skill todo (/todo). Khi user hỏi làm gì tiếp / làm tiếp / việc tiếp theo thì dùng skill todo. Việc do phiên khác giữ thì không làm; hỏi user rồi /todo resume.");
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const readme = path.join(todoDir, "README.md");
    let ab = { behind: 0, ahead: 0 };
    try {
      ab = aheadBehind();
    } catch {
      // chưa có origin/main thì đọc thư mục
    }
    const fromOrigin = pickBoard(ab) === "origin" && gitShow("README.md") !== null;
    if (fromOrigin || existsSync(readme)) {
      const readTask = fromOrigin
        ? (rel) => gitShow(rel)
        : (rel) => {
            const p = path.join(todoDir, rel);
            return existsSync(p) ? readFileSync(p, "utf8") : null;
          };
      const input = readHookInput();
      const file = claimsPath(root);
      let book = file ? load(file) : null;
      let events = [];
      const notes = [];
      try {
        notes.push(findSdkLine());
      } catch {
        // không có CLI, hoặc trả lời chậm: không nhắc
      }
      if (book && input.session_id) {
        // Việc chậm (git) làm trước, trên bản đọc tạm; khoá sổ chỉ để ghi.
        try {
          notes.push(strayLine(findStrays(book)));
        } catch {
          // không liệt kê được thì thôi
        }
        try {
          cleanTmp(file);
        } catch {
          // không dọn được thì lần sau
        }
        const evFile = eventsPathFor(file);
        const news = mainNews(book.mainSeen, root);
        const { out, error } = updateOrPeek(file, (b) => {
          touchSession(b, { session: input.session_id, transcript: input.transcript_path, cwd: input.cwd });
          ensureChat(b, { session: input.session_id, transcript: input.transcript_path, source: input.source });
          applyNews(b, news, evFile);
          return { book: b, events: pullEvents(b, readEvents(evFile), input.session_id) };
        }, { wait: START_WAIT_MS });
        ({ book, events } = out);
        if (error) notes.push(`[todo] Chưa ghi được sổ giữ việc: ${error.message}`);
      }
      if (fromOrigin) notes.push(behindLine(ab.behind));
      const md = fromOrigin ? gitShow("README.md") : readFileSync(readme, "utf8");
      console.log(brief(md, readTask, { session: input.session_id ?? null, book, events, notes }));
    }
  } catch {
    // Hook đầu phiên không được làm hỏng phiên.
  }
}
