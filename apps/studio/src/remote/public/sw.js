// Service worker of the phone app (T-280.10): shows the core's notices, opens the app from one, and says why the app
// cannot be loaded. It keeps no copy of the app, so an old one never talks to a newer core.
const TEXT = {
  done: "Away job done.",
  need: "Away job needs you.",
  fail: "Away job failed.",
  chat: "A chat is waiting for you.",
  test: "This is a test. Notices arrive like this.",
};

const UNREACHABLE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>5ilence</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:20vh auto 0;padding:0 24px}a{display:inline-block;margin-top:8px;padding:10px 16px;border:1px solid;border-radius:10px;color:inherit;text-decoration:none}</style>
<h1>Your computer cannot be reached</h1><p>One of these is the reason:</p><ul><li>Tailscale is off on this phone.</li><li>The computer is off or asleep, or has no network.</li><li>5ilence is closed, or Phone access is off.</li></ul><a href="./">Try again</a></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let what = "";
  try {
    what = e.data.text();
  } catch {
    // Shown all the same: iPhone takes the permission away from an app that stays silent.
  }
  const body = Object.hasOwn(TEXT, what) ? TEXT[what] : "There is news about an away job.";
  e.waitUntil(self.registration.showNotification("5ilence", { body, tag: what === "chat" ? "chat" : "away-job", renotify: true, icon: "icon-192.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const home = e.notification.tag === "chat";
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
