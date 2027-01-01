// Hạn mức của tài khoản Codex đang đăng nhập ở máy này. scripts/pr-review.mjs gọi sau mỗi lần soát, để nhắc user đổi tài khoản trước khi hết.
import { spawn } from "node:child_process";

/** Dùng tới chừng này % thì nhắc user (user chốt 2027-01-02). */
export const REMIND_AT = 95;

/** Trả lời của `account/rateLimits/read` và `account/read` → { usedPercent, resetsAt (ms), account }, lấy khung giờ dùng nhiều nhất. Thiếu số thì null. */
export function toUsage(limits, who) {
  const all = [limits?.rateLimits, ...Object.values(limits?.rateLimitsByLimitId ?? {})];
  const windows = all.flatMap((l) => [l?.primary, l?.secondary]).filter((w) => typeof w?.usedPercent === "number");
  if (!windows.length) return null;
  const top = windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
  return { usedPercent: top.usedPercent, resetsAt: top.resetsAt ? top.resetsAt * 1000 : null, account: who?.account?.email ?? null };
}

/** Dòng nhắc user, hoặc null khi chưa tới ngưỡng hay không đọc được. */
export function usageReminder(u) {
  if (!u || u.usedPercent < REMIND_AT) return null;
  const reset = u.resetsAt ? `, đầy lại lúc ${new Date(u.resetsAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}` : "";
  return `⚠️ NHẮC USER (luôn báo lại trong tin cuối, không chép lên GitHub): tài khoản Codex ${u.account ?? "(không rõ tên)"} đã dùng ${u.usedPercent}% hạn mức${reset}. Đổi tài khoản: chạy \`codex login\` trong terminal. Hết hạn mức thì chỉ còn Claude soát PR.`;
}

/** Hỏi Codex qua `codex app-server`; không gọi model nên không tốn hạn mức. Lỗi hoặc quá giờ thì null: không được cản việc merge. */
export function readCodexUsage(exe, { limitMs = 15_000, run = spawn } = {}) {
  return new Promise((resolve) => {
    if (!exe) return resolve(null);
    const child = run(exe, ["app-server"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const end = (v) => (clearTimeout(timer), child.kill(), resolve(v));
    const timer = setTimeout(() => end(null), limitMs);
    const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
    const got = {};
    let buf = "";
    child.on("error", () => end(null));
    child.on("close", () => end(null));
    child.stdin.on("error", () => {});
    child.stdout.on("data", (d) => {
      const lines = (buf += d).split("\n");
      buf = lines.pop();
      for (const line of lines) {
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "account/rateLimits/read" });
          send({ id: 3, method: "account/read", params: {} });
        } else if (m.id === 2 || m.id === 3) got[m.id] = m.result ?? null;
      }
      if (2 in got && 3 in got) end(toUsage(got[2], got[3]));
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "pr-review", version: "1" } } });
  });
}
