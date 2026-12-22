import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cutPoint } from "../sessions/rewind.js";
import { ChatLog } from "./chatLog.js";
import { EventLog } from "./eventLog.js";
import { redact } from "./redact.js";

// Fake blocks, put together here so that no key-shaped text is in the repo.
const begin = (label: string) => `-----${"BEGIN"} ${label}-----`;
const end = (label: string) => `-----${"END"} ${label}-----`;
const FAKE = "FakeBodyNotAKey0+/".repeat(20);
const LINES = [...(FAKE.match(/.{1,64}/g) ?? []).slice(0, 5), "FakeLastLine0=="];
const block = (label: string, lines = LINES) => [begin(label), ...lines, end(label)].join("\n");
const KEY = block("PRIVATE KEY");
/** No piece of the body is left. */
const expectNoBody = (text: string) => expect(text).not.toMatch(/Fake|NotAKey/);

const LABELS = ["PRIVATE KEY", "RSA PRIVATE KEY", "EC PRIVATE KEY", "DSA PRIVATE KEY", "OPENSSH PRIVATE KEY", "ENCRYPTED PRIVATE KEY", "PGP PRIVATE KEY BLOCK"];

/** The ways a line break reaches a log. */
const BREAKS: Record<string, string> = { "\\n": "\n", "\\r\\n": "\r\n", "\\n in JSON text": "\\n", "\\r\\n in JSON text": "\\r\\n", "\\n in JSON in JSON": "\\\\n" };

describe("redact: private key blocks", () => {
  describe.each(Object.entries(BREAKS))("line break %s", (_name, br) => {
    const as = (s: string) => s.replaceAll("\n", br);

    it.each(LABELS)("masks a whole %s", (label) => {
      expect(redact(as(`before\n${block(label)}\nafter`))).toBe(as("before\n[REDACTED]\nafter"));
    });

    it("masks a key cut off before its END line, at any length", () => {
      const cut = as([begin("RSA PRIVATE KEY"), ...LINES].join("\n"));
      // The first characters of a key say what it is, not what it holds.
      for (let n = as(`${begin("RSA PRIVATE KEY")}\n`).length + 8; n <= cut.length; n++) expectNoBody(redact(cut.slice(0, n)));
      expect(redact(as(`${[begin("PRIVATE KEY"), ...LINES.slice(0, 2)].join("\n")}\n\nnext command: done`))).toBe(as("[REDACTED]\n\nnext command: done"));
    });

    it("masks a key whose BEGIN line was cut off", () => {
      const tail = as(`${LINES.join("\n")}\n${end("PRIVATE KEY")}\nafter`);
      for (let n = 0; n < as(LINES.join("\n")).length - 8; n++) {
        const out = redact(`…${tail.slice(n)}`);
        expectNoBody(out);
        expect(out).toMatch(/\[REDACTED\].*after$/s);
      }
    });

    it.each([
      ["line numbers", (l: string, i: number) => `${String(i + 9).padStart(6)}→${l}`],
      ["cat -n", (l: string, i: number) => `${String(i + 9).padStart(6)}\t${l}`],
      ["added lines", (l: string) => `+${l}`],
      ["removed lines", (l: string) => `-${l}`],
      ["a quote", (l: string) => `> ${l}`],
      ["YAML", (l: string) => `    ${l}`],
      ["source code", (l: string) => `  "${l}" +`],
    ] as const)("masks a key with %s", (_n, prefix) => {
      const lines = KEY.split("\n").map(prefix);
      expectNoBody(redact(as(lines.join("\n"))));
      expectNoBody(redact(as(lines.slice(0, -1).join("\n"))));
      expectNoBody(redact(as(lines.slice(1).join("\n"))));
    });
  });

  it("masks a key with a prefix it does not know, but for a piece under 20 characters at a cut", () => {
    for (const prefix of ["keys/a.pem:12:", "\u001b[32m+\u001b[m\u001b[32m", "[12:01:33] ", "// "]) {
      const text = KEY.split("\n").map((l) => prefix + l).join("\n");
      expectNoBody(redact(text));
      for (let n = 0; n < text.length; n++) {
        for (const out of [redact(text.slice(0, n)), redact(text.slice(n))]) {
          expect((out.match(/[A-Za-z0-9+/=]{20,}/g) ?? []).filter((run) => LINES.some((l) => l.includes(run)))).toEqual([]);
        }
      }
    }
  });

  it("masks PEM headers and PGP checksums with the body", () => {
    const rsa = block("RSA PRIVATE KEY", ["Proc-Type: 4,ENCRYPTED", `DEK-Info: AES-128-CBC,${"0A1B".repeat(8)}`, "", ...LINES]);
    expect(redact(rsa)).toBe("[REDACTED]");
    expect(redact(block("PGP PRIVATE KEY BLOCK", ["Version: Fake 1.0", "", ...LINES, "=aB3d"]))).toBe("[REDACTED]");
    expectNoBody(redact(rsa.slice(0, -40)));
    const comments = ["Version: GnuPG v2.0.22 (GNU/Linux)", ...Array(3).fill("Comment: a comment of the usual length, as mail programs add"), "", ...LINES];
    expectNoBody(redact([begin("PGP PRIVATE KEY BLOCK"), ...comments].join("\n")));
  });

  it("masks every key of a text, and one with a note inside", () => {
    expect(redact(`a\n${KEY}\nb\n${block("EC PRIVATE KEY")}\nc`)).toBe("a\n[REDACTED]\nb\n[REDACTED]\nc");
    expect(redact(`${[begin("PRIVATE KEY"), ...LINES].join("\n")}\n${KEY}`)).toBe("[REDACTED]\n[REDACTED]");
    expect(redact(block("PRIVATE KEY", [LINES[0]!, "[… 30 lines hidden …]", LINES[1]!]))).toBe("[REDACTED]");
  });

  it("masks a key whose line breaks became spaces (one-line tool summary) or are gone", () => {
    const flat = KEY.replaceAll("\n", " ");
    expect(redact(`echo "${flat}" > k`)).toBe('echo "[REDACTED]" > k');
    for (let n = begin("PRIVATE KEY").length + 21; n < flat.length; n++) expectNoBody(redact(`${flat.slice(0, n)}…`));
    expect(redact(KEY.replaceAll("\n", ""))).toBe("[REDACTED]");
  });

  it("masks the pieces at a cut inside a JSON string", () => {
    expect(redact(JSON.stringify({ out: [begin("PRIVATE KEY"), LINES[0], LINES[1]!.slice(0, 14)].join("\n"), n: 1 }))).toBe('{"out":"[REDACTED]","n":1}');
    expect(redact(JSON.stringify({ out: [LINES[0]!.slice(-14), LINES[1], LINES[5], end("PRIVATE KEY")].join("\n"), n: 1 }))).toBe('{"out":"[REDACTED]","n":1}');
    expect(redact(JSON.stringify({ out: [LINES[0]!.slice(-14), LINES[5], end("PRIVATE KEY")].join("\n") }))).toBe('{"out":"[REDACTED]"}');
  });

  it("masks a key in the format of ssh.com", () => {
    expect(redact(["---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----", 'Comment: "me"', ...LINES, "---- END SSH2 ENCRYPTED PRIVATE KEY ----"].join("\n"))).toBe("[REDACTED]");
  });

  it("masks a body with JSON-escaped base64 characters", () => {
    expect(redact(JSON.stringify({ k: KEY }).replaceAll("/", "\\/").replaceAll("+", "\\u002B"))).toBe('{"k":"[REDACTED]"}');
  });

  it("keeps the JSON around a key cut off inside it", () => {
    const text = JSON.stringify({ key: [begin("PRIVATE KEY"), LINES[0], LINES[1]].join("\n"), createdByServiceAccountEmail: "a@b.c" });
    expect(redact(text)).toBe('{"key":"[REDACTED]","createdByServiceAccountEmail":"a@b.c"}');
  });

  it("masks the key after `secret:`", () => {
    expectNoBody(redact(`secret: ${KEY}`));
    expectNoBody(redact(`password=${KEY}`));
  });

  it("leaves public keys and certificates alone", () => {
    for (const label of ["PUBLIC KEY", "RSA PUBLIC KEY", "CERTIFICATE", "CERTIFICATE REQUEST", "PGP PUBLIC KEY BLOCK", "PGP SIGNATURE"]) {
      expect(redact(block(label))).toBe(block(label));
      expect(redact(`${KEY}\n${block(label)}`)).toBe(`[REDACTED]\n${block(label)}`);
      expect(redact(`${block(label)}\n${KEY}`)).toBe(`${block(label)}\n[REDACTED]`);
      expect(redact(`${begin("PRIVATE KEY")}\n${block(label)}`)).toBe(`${begin("PRIVATE KEY")}\n${block(label)}`);
    }
    const pub = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA${FAKE.slice(0, 40)} me@host`;
    for (const line of [pub, `256 SHA256:${FAKE.slice(0, 43)} me@host (ED25519)`, `integrity: sha512-${FAKE.slice(0, 86)}==`]) {
      expect(redact(`${begin("OPENSSH PRIVATE KEY")}\n${line}`)).toBe(`${begin("OPENSSH PRIVATE KEY")}\n${line}`);
    }
  });

  it.each([
    `The file starts with ${begin("PRIVATE KEY")} and ends with ${end("PRIVATE KEY")}.`,
    `A key file has\n${begin("RSA PRIVATE KEY")}\nand then\n${end("RSA PRIVATE KEY")}\nat the end`,
    `${begin("PRIVATE KEY")}\n...\n${end("PRIVATE KEY")}`,
    `${begin("PRIVATE KEY")}\nMIIE...\n${end("PRIVATE KEY")}`,
    `/-----BEGIN [A-Z ]*PRIVATE KEY-----/,\n];\nexport function looksLikeSecret(text: string): boolean {`,
    `s.replace("${begin("PRIVATE KEY")}", "").replace("${end("PRIVATE KEY")}", "")`,
    `expect(looksLikeSecret("${begin("OPENSSH PRIVATE KEY")}")).toBe(true);`,
    `- \`${begin("PRIVATE KEY")}\`\n- \`${begin("PGP PRIVATE KEY BLOCK")}\`\n\nNext section`,
    `${begin("PRIVATE KEY")}\nREADME\npackage\n`,
    `if (text.startsWith("${begin("PRIVATE KEY")}")) {\n  showPrivateKeyWarningDialog(text);\n  return renderPrivateKeyErrorBanner(text);\n}\nconst parsedKey = createPrivateKeyFromPemString(text);`,
    `error: the file has ${begin("PRIVATE KEY")} in it\n    at fn0 (/home/Alice/projects/app2/packages/core/src/store/file0.js:10:0)`,
    `{"hint":"must start with ${begin("PRIVATE KEY")}","serviceAccountTokenCreatorRole":"x"}`,
    `const BEGIN = "${begin("PRIVATE KEY")}";\nimport { createPrivateKeyObject } from "./disk.js";\nconst END = "${end("PRIVATE KEY")}";`,
  ])("leaves a mention alone: %s", (text) => {
    expect(redact(text)).toBe(text);
  });

  it("gives the same text when run twice (rewind compares redacted text)", () => {
    for (const text of [KEY, `secret: ${KEY}`, `${begin("PRIVATE KEY")} then ${KEY} then ${end("PRIVATE KEY")}`]) {
      expect(redact(redact(text))).toBe(redact(text));
    }
  });

  it("finds the rewind point of a message with a key, from its redacted copy", () => {
    const typed = `why is this key refused?\n${KEY}\nthanks`;
    const messages = [{ type: "user", uuid: "u1", message: { content: `${typed}\n\n<context>more</context>` } }] as unknown as Parameters<typeof cutPoint>[0];
    expect(cutPoint(messages, 0, redact(typed))).toEqual({ userUuid: "u1" });
    expect(cutPoint(messages, 0, "another message")).toBeNull();
    const cut = `${KEY.slice(0, 157)}\n\nwhy is it refused?`;
    const withPath = [{ type: "user", uuid: "u1", message: { content: `${cut}\n\n<context>\nopen file: /home/Alice/projects/App2/src/store/redact.ts` } }] as unknown as typeof messages;
    expect(cutPoint(withPath, 0, redact(cut))).toEqual({ userUuid: "u1" });
  });

  it("is quick on large text", () => {
    const n = 2_000_000;
    const texts = {
      "one long body": `${begin("PRIVATE KEY")}\n${"aB3/".repeat(n)}`,
      "many mentions": `${begin("PRIVATE KEY")} x `.repeat(n / 30),
      "many END lines": `${FAKE.slice(0, 64)}\n${end("PRIVATE KEY")}\n`.repeat(n / 100),
      "many short lines": `${begin("PRIVATE KEY")}\n${"aB3dE5gH\n".repeat(n / 9)}`,
      dashes: `${begin("PRIVATE KEY")}${"-".repeat(n)}`,
      backslashes: `${begin("PRIVATE KEY")}${"\\".repeat(n)}`,
      spaces: `${begin("PRIVATE KEY")}\n${" ".repeat(n)}${end("PRIVATE KEY")}`,
      "blank lines": `${begin("PRIVATE KEY")}${"\n".repeat(n)}${end("PRIVATE KEY")}`,
      "blank CRLF lines": `${begin("PRIVATE KEY")}${"\r\n".repeat(n / 2)}x`,
      "short lines before END": `${"aB3dE5gH\n".repeat(n / 9)}${end("PRIVATE KEY")}`,
      "one long line before END": `${"aB3/".repeat(n)}\n${end("PRIVATE KEY")}`,
      "plain words": `${begin("PRIVATE KEY")}\n${"some words of prose, then more. ".repeat(n / 32)}${end("PRIVATE KEY")}`,
    };
    const slow: string[] = [];
    for (const [name, text] of Object.entries(texts)) {
      const t0 = performance.now();
      redact(text);
      const ms = Math.round(performance.now() - t0);
      if (process.env.PEM_TIMES) console.log(name, ms);
      if (ms > 2000) slow.push(`${name}: ${ms} ms`);
    }
    expect(slow).toEqual([]);
  });
});

describe("private keys in the stores", () => {
  it.each(Object.entries({ "real line breaks": KEY, "JSON text": JSON.stringify({ file: KEY }), "cut off": KEY.slice(0, 150), "cut off, JSON text": JSON.stringify(KEY).slice(0, 150) }))("chat.jsonl and events.jsonl: %s", async (_n, text) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "core-pem-"));
    const chats = new ChatLog(dir);
    const log = new EventLog(dir);
    await chats.append("c1", { type: "user", turn: 1, text });
    await chats.append("c1", { type: "assistant", turn: 1, cli: "claude", text: `Here it is:\n${text}` });
    await log.append("c1", { type: "verify", ok: false, commands: ["cat key"], output: text });
    for (const file of [chats.file("c1"), log.file("c1")]) {
      const written = readFileSync(file, "utf8");
      expectNoBody(written);
      expect(written).toContain("[REDACTED]");
    }
  });
});
