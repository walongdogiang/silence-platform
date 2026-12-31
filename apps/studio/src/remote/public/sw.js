// Service worker of the phone app (T-280.10): shows the core's notices, opens the app from one, and says why the app
// cannot be loaded. It keeps no copy of the app, so an old one never talks to a newer core.
// Its address says in which language it speaks (`notices.ts`): it has no storage of its own.
const LANG = new URLSearchParams(self.location.search).get("lang") === "vi" ? "vi" : "en";
const TEXTS = {
  en: {
    done: "Away job done.",
    need: "Away job needs you.",
    fail: "Away job failed.",
    chat: "A chat is waiting for you.",
    acct: "An AI account has to be verified on your computer.",
    halt: "A chat was interrupted. Open it to let it go on.",
    test: "This is a test. Notices arrive like this.",
  },
  vi: {
    done: "Việc nền đã xong.",
    need: "Việc nền cần bạn.",
    fail: "Việc nền bị lỗi.",
    chat: "Một chat đang chờ bạn.",
    acct: "Một tài khoản AI cần xác minh trên máy tính.",
    halt: "Có chat bị ngắt giữa chừng. Mở ra để cho chạy tiếp.",
    test: "Đây là thông báo thử. Thông báo sẽ hiện như thế này.",
  },
};
const TEXT = TEXTS[LANG];
const NEWS = { en: "There is news about an away job.", vi: "Có tin mới về một việc nền." }[LANG];

const WHY = {
  en: `<h1>Your computer cannot be reached</h1><p>One of these is the reason:</p><ul><li>Tailscale is off on this phone.</li><li>The computer is off or asleep, or has no network.</li><li>5ilence is closed, or its Remote control is off.</li></ul><a href="./">Try again</a>`,
  vi: `<h1>Không nối được tới máy tính</h1><p>Do một trong các lý do sau:</p><ul><li>Tailscale trên điện thoại này đang tắt.</li><li>Máy tính đang tắt, đang ngủ hoặc mất mạng.</li><li>5ilence đã đóng, hoặc Remote control đang tắt.</li></ul><a href="./">Thử lại</a>`,
};
const UNREACHABLE = `<!doctype html><html lang="${LANG}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>5ilence</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:20vh auto 0;padding:0 24px}a{display:inline-block;margin-top:8px;padding:10px 16px;border:1px solid;border-radius:10px;color:inherit;text-decoration:none}</style>
${WHY[LANG]}</html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let what = "";
  try {
    what = e.data.text();
  } catch {
    // Shown all the same: iPhone takes the permission away from an app that stays silent.
  }
  const body = Object.hasOwn(TEXT, what) ? TEXT[what] : NEWS;
  e.waitUntil(self.registration.showNotification("5ilence", { body, tag: what === "halt" ? "chat-halt" : what === "acct" ? "chat-acct" : what === "chat" ? "chat" : "away-job", renotify: true, icon: "icon-192.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const home = String(e.notification.tag).startsWith("chat");
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
      if (!open.length) return self.clients.openWindow(home ? "./" : "./#jobs");
      open[0].postMessage({ open: home ? "home" : "jobs" });
      return open[0].focus();
    }),
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  const sorry = () => new Response(UNREACHABLE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  // A proxy such as `tailscale serve` answers 502 itself while the core does not listen.
  e.respondWith(fetch(e.request).then((r) => (r.status >= 502 && r.status <= 504 ? sorry() : r), sorry));
});
