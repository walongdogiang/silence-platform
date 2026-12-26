// Đọc và ghi sổ giữ việc `todo-claims.json` (T-318). Hook và lệnh của mọi chat cùng dùng một file, nên:
// - Chỉ ghi qua `update`: khoá → đọc bản mới nhất → sửa → ghi → mở khoá. Không giữ khoá khi gọi git hay mạng.
// - Hook dùng `updateOrPeek`: sổ bận hay hỏng thì vẫn trả lời theo bản đang có, chỉ bỏ lần ghi đó.
// Khoá là thư mục `todo-claims.json.lock` chứa đúng một file tên `<pid>-<ms>-<ngẫu nhiên>` của chủ khoá:
// - Lấy: dựng sẵn thư mục riêng có file chủ rồi đổi tên thành thư mục khoá. Đích còn file chủ thì hệ điều hành từ chối,
//   nên chỉ một tiến trình được.
// - Gỡ khoá bỏ lại: xoá đúng file của chủ đã chết rồi `rmdir`. Kẻ gỡ chậm chân không đụng được khoá của chủ mới: tên file khác,
//   và `rmdir` không xoá thư mục còn file.
// Bản script cũ (worktree chưa cập nhật) không biết khoá này, vẫn ghi đè được.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isAbs } from "./todo-owner.mjs";

/** Lệnh chờ khoá tối đa. Dài hơn LOCK_STALE_MS: khoá bỏ lại không làm lệnh hỏng. */
export const CLI_WAIT_MS = 15_000;
/** Hook chờ khoá tối đa: hook bị cắt sau 10 giây và chạy ở mọi lệnh của chat. */
export const HOOK_WAIT_MS = 1_500;
/** Hook đầu phiên chờ lâu hơn: chạy một lần, và chỉ nó được báo phiên là fork (`source`); mất lần ghi này thì fork bị coi là chat cha. */
export const START_WAIT_MS = 4_000;
/** Giữ khoá quá chừng này là bỏ lại, dù pid còn sống (pid đã cấp cho tiến trình khác, máy vừa ngủ dậy). Bình thường chỉ vài chục ms. */
export const LOCK_STALE_MS = 10_000;
/** Thử lại khi Windows tạm từ chối vì file đang được đọc hoặc đang được thay. */
const READ_RETRY_MS = 500;
/** Không thấy file: có thể chưa có sổ, có thể đang được thay đúng lúc đó. Chờ chừng này mới tin là chưa có. */
const MISSING_RETRY_MS = 100;
const RENAME_RETRY_MS = 2_000;
/** File tạm trẻ hơn chừng này thì chưa dọn. */
const TMP_KEEP_MS = 3_600_000;

const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function emptyBook() {
  return { claims: {}, sessions: {}, moved: {}, master: null, worktrees: {} };
}

/** Chạy `fn`; lỗi mà `again(e)` nhận thì thử lại tới hết `ms`. */
function retry(ms, again, fn) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return fn();
    } catch (e) {
      if (!again(e) || Date.now() >= end) throw e;
      sleep(20);
    }
  }
}

/** Đọc sổ. Chưa có sổ → sổ trống. Không đọc được → ném lỗi: ghi tiếp trên sổ trống sẽ xoá lượt nhận của mọi chat. */
export function readBook(file) {
  let raw;
  try {
    raw = retry(MISSING_RETRY_MS, (e) => e.code === "ENOENT", () => retry(READ_RETRY_MS, (e) => TRANSIENT.has(e.code), () => readFileSync(file, "utf8")));
  } catch (e) {
    if (e.code === "ENOENT") return emptyBook();
    throw e;
  }
  let book;
  try {
    book = { ...emptyBook(), ...JSON.parse(raw) };
  } catch {
    throw new Error(`Sổ giữ việc hỏng, không đọc được JSON: ${file}. Sửa hoặc đổi tên file này rồi chạy lại; các chat phải nhận lại việc.`);
  }
  // Mục không tuyệt đối (vd ".") là lỗi của bản cũ (T-284): bỏ, lần ghi sau xoá khỏi sổ.
  book.worktrees = Object.fromEntries(Object.entries(book.worktrees ?? {}).filter(([, o]) => isAbs(o?.path)));
  return book;
}

/** Đọc sổ để xem, không để ghi lại: không đọc được thì coi như trống. */
export function load(file) {
  try {
    return readBook(file);
  } catch {
    return emptyBook();
  }
}

export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH";
  }
}

/** Khoá do `owner` để lại: tiến trình đã chết, hoặc giữ quá lâu. */
function abandoned(owner) {
  const [pid, at] = owner.split("-").map(Number);
  return !(Math.abs(Date.now() - at) <= LOCK_STALE_MS) || !pidAlive(pid);
}

const quiet = (fn) => {
  try {
    fn();
  } catch {
    // tiến trình khác đã làm, hoặc Windows đang giữ: lần sau xử lý
  }
};

/** Chạy `fn(stillMine)` khi giữ khoá của sổ. Chờ quá `wait` ms → ném lỗi, `fn` không chạy. */
export function withLock(file, wait, fn) {
  const lock = `${file}.lock`;
  const own = `${file}.${process.pid}.lock.tmp`;
  const newOwner = () => `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  let owner = newOwner();
  rmSync(own, { recursive: true, force: true });
  mkdirSync(own);
  try {
    writeFileSync(path.join(own, owner), "");
    const end = Date.now() + wait;
    for (;;) {
      try {
        // Giờ trong tên phải là lúc lấy được khoá, không phải lúc bắt đầu chờ.
        const next = newOwner();
        renameSync(path.join(own, owner), path.join(own, next));
        owner = next;
        renameSync(own, lock);
        break;
      } catch (e) {
        if (Date.now() >= end) throw new Error(`Sổ giữ việc đang bận, chưa ghi được sau ${Math.round(wait / 1000)} giây (${e.code}). Chạy lại lệnh.`);
      }
      let owners = [];
      quiet(() => (owners = readdirSync(lock)));
      for (const o of owners) if (abandoned(o)) quiet(() => unlinkSync(path.join(lock, o)));
      quiet(() => rmdirSync(lock)); // chỉ xoá được khi trống
      sleep(10 + Math.random() * 20);
    }
  } catch (e) {
    quiet(() => rmSync(own, { recursive: true, force: true }));
    throw e;
  }
  const mine = path.join(lock, owner);
  try {
    return fn(() => existsSync(mine));
  } finally {
    quiet(() => unlinkSync(mine));
    quiet(() => rmdirSync(lock));
  }
}

function writeBook(file, book, stillMine) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(book, null, 2));
    retry(
      RENAME_RETRY_MS,
      (e) => TRANSIENT.has(e.code),
      () => {
        if (!stillMine()) throw new Error("Mất khoá sổ giữ việc giữa chừng (máy vừa ngủ hoặc quá chậm), chưa ghi gì. Chạy lại lệnh.");
        renameSync(tmp, file);
      },
    );
  } catch (e) {
    quiet(() => rmSync(tmp, { force: true }));
    throw e;
  }
}

/** Sửa sổ: `fn(book)` nhận bản mới nhất, sửa tại chỗ; trả kết quả của `fn` sau khi đã ghi xong. Không ghi được → ném lỗi. */
export function update(file, fn, { wait = CLI_WAIT_MS } = {}) {
  return withLock(file, wait, (stillMine) => {
    const book = readBook(file);
    const out = fn(book);
    writeBook(file, book, stillMine);
    return out;
  });
}

/** `update` cho hook: không ghi được thì chạy `fn` trên bản đọc được và bỏ phần ghi. Trả { out, error }; error = null khi đã ghi. */
export function updateOrPeek(file, fn, { wait = HOOK_WAIT_MS } = {}) {
  try {
    return { out: update(file, fn, { wait }), error: null };
  } catch (error) {
    return { out: fn(load(file)), error };
  }
}

/**
 * Dọn file tạm bỏ lại cạnh sổ (`todo-claims.json.<pid>.tmp`, `….<pid>.lock.tmp`): chỉ khi đã cũ và tiến trình ghi nó không còn chạy.
 * Trả số file đã xoá.
 */
export function cleanTmp(file, now = Date.now()) {
  const dir = path.dirname(file);
  let n = 0;
  for (const name of readdirSync(dir)) {
    const m = name.match(/^todo-claims\.json\.(\d+)(?:\.lock)?\.tmp$/);
    if (!m) continue;
    quiet(() => {
      const f = path.join(dir, name);
      if (now - statSync(f).mtimeMs < TMP_KEEP_MS || pidAlive(Number(m[1]))) return;
      rmSync(f, { recursive: true, force: true });
      n++;
    });
  }
  return n;
}
