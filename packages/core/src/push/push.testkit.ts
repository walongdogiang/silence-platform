import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import type { PushPhone } from "./webPush.js";

const bytes = (s: string) => Buffer.from(s, "base64url");

/** A phone's browser: its subscription, and how it reads a message. */
export function browser(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const e = createECDH("prime256v1");
  const p256dh = e.generateKeys("base64url");
  const auth = Buffer.alloc(16, 7).toString("base64url");
  return {
    subscription: { endpoint, expirationTime: null, keys: { p256dh, auth } },
    phone: { endpoint, p256dh, auth } satisfies PushPhone,
    read(body: Uint8Array): string {
      const b = Buffer.from(body);
      const [salt, point] = [b.subarray(0, 16), b.subarray(21, 86)];
      const ikm = Buffer.from(hkdfSync("sha256", e.computeSecret(point), bytes(auth), Buffer.concat([Buffer.from("WebPush: info\0"), bytes(p256dh), point]), 32));
      const d = createDecipheriv("aes-128-gcm", Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16)), Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12)));
      d.setAuthTag(b.subarray(-16));
      return Buffer.concat([d.update(b.subarray(86, -16)), d.final()]).toString("utf8").replace(/\u0002$/, "");
    },
  };
}
