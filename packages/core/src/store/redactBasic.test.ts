// T-323: `Authorization: Basic x` is `user:password` in base64 and is masked; "Basic" and a word anywhere else is a sentence.
import { describe, expect, it } from "vitest";
import { maskings, redact, redactBefore323, redactBefore340, redactValue } from "./redact.js";

/** Put together here, so that no credential is in the repo. */
const CRED = Buffer.from("aladdin:" + "opensesame").toString("base64");
const PASS = "hunter2".repeat(2);
/** As JSON text, `n` times over. */
const json = (s: string, n: number): string => (n ? json(JSON.stringify({ out: s }), n - 1) : s);

describe("redact: basic (T-323)", () => {
  it.each([
    "Use Basic authentication",
    "Basic auth",
    "Dùng Basic auth cho API này",
    "Missing bearer or basic authentication in header",
    `Basic ${CRED}`, // no `Authorization`: the user knows
    'WWW-Authenticate: Basic realm="x"',
    "The Authorization header, then Basic auth",
    "Headers such as `Authorization`, basic auth and cookies",
    "Settings > Authorization > Basic Auth",
    "Set Authorization: Basic $CREDENTIALS",
    "Set `Authorization: Basic <base64>`",
    "headers: { Authorization: `Basic ${encoded}` }",
    `headers: { Authorization: "Basic " + btoa(login) }`,
    "Authorization: 'Basic %s' % encoded",
    "authorization: BasicAuth",
    "authorization: Basic | Bearer",
    "authorization: basic\nusername: bob",
    "authorization = basic\nretries = 3",
    "Authorization: Basic\nContent-Type: text/plain",
    "Authorization: Basic\n\nIntroduction\n\nText",
    "authorization: basic\n  enabled",
    "Authorization: Basic\n\nOnly admins may call this.",
    // Only space between the name and the quote (T-340): a word is a sentence.
    'Turn on the Authorization "Basic auth" setting',
    'the Authorization "Basic" scheme',
    "Authorization 'Basic authentication' is off",
    'Authorization "Basic username/password" is asked for',
    'Authorization "BASIC AUTH"',
    'proxy_set_header Authorization "Basic $credentials";',
    'proxy_set_header Authorization $http_authorization;\nauth_basic "Admin area 51";',
    'auth_basic "Basic area2";',
    'Authorization "Basic ..."',
    'Authorization "Basic / Digest"',
    'Authorization "Basic + Bearer"',
    'Authorization "Basic -> Bearer"',
    'Authorization "Basic base64(user:pass)"',
    'Kiểu Authorization "Basic xác thực" đang bật',
    'needs Authorization "Basic tier2" or auth-2',
    // A word on the line behind a login (T-338).
    "Authorization: Basic\nenabled\ndone",
  ])("leaves %s", (text) => {
    for (const n of [0, 1, 2]) expect(redact(json(text, n))).toBe(json(text, n));
  });

  it.each([
    ["Authorization: Basic xyz", "xyz"],
    ["authorization:basic xyz", "xyz"],
    ["Authorization: Basic  xyz", "xyz"],
    ["Proxy-Authorization: Basic xyz", "xyz"],
    ["HTTP_AUTHORIZATION=Basic xyz", "xyz"],
    ["Authorization: Basic Basic xyz", "xyz"],
    ["Authorization: Bearer Basic xyz", "xyz"],
    ["Authorization: Basic Bearer xyz", "xyz"],
    ["Authorization:\n  Basic xyz", "xyz"],
    [`curl -H "Authorization: Basic xyz" https://a.b`, "xyz"],
    [`curl -H 'authorization: basic xyz' https://a.b`, "xyz"],
    [`{"Authorization": "Basic xyz"}`, "xyz"],
    [`{"Authorization":"Basic xyz","a":1}`, "xyz"],
    [`{b'Authorization': b'Basic xyz'}`, "xyz"],
    [`headers["authorization"] = "Basic xyz"`, "xyz"],
    [`@{ Authorization = "Basic xyz" }`, "xyz"],
    [`req.Header.Set("Authorization", "Basic xyz")`, "xyz"],
    [`{"name": "Authorization", "value": "Basic xyz"}`, "xyz"],
    [`{\n  "name": "Authorization",\n  "value": "Basic xyz"\n}`, "xyz"],
    ["map[Authorization:[Basic xyz]]", "xyz"],
    [`{"authorization": ["Basic xyz"]}`, "xyz"],
    ["- name: Authorization\n  value: Basic xyz", "xyz"],
    [`<add name="Authorization" value="Basic xyz" />`, "xyz"],
    ["<Authorization>Basic xyz</Authorization>", "xyz"],
    [`const authorization: string = "Basic xyz"`, "xyz"],
    ["**Authorization:** Basic xyz", "xyz"],
    [`authorization: Some("Basic xyz")`, "xyz"],
    ["authorization: |\n  Basic xyz", "xyz"],
    [`apiKey="Authorization: Basic xyz"`, "xyz"],
    [`Authorization: Basic ${CRED}`, CRED],
    [`Authorization: Basic ${CRED}: 401`, CRED],
    [`Authorization: Basic ab\\/xyz+/==`, "xyz"],
    ["Authorization: Basic user:xyz", "xyz"],
    // nginx, Apache, HAProxy, Caddy, a map of Clojure: no `:` and no `=` (T-340).
    [`proxy_set_header Authorization "Basic ${CRED}";`, CRED],
    [`proxy_set_header Authorization 'Basic ${CRED}';`, CRED],
    [`proxy_set_header  Authorization\t"Basic ${CRED}";`, CRED],
    [`proxy_set_header Authorization\n    "Basic ${CRED}";`, CRED],
    [`+  proxy_set_header Authorization\n+    "Basic ${CRED}";`, CRED],
    [`-  proxy_set_header Authorization\r\n-    "Basic ${CRED}";`, CRED],
    [`proxy_set_header Proxy-Authorization "Basic ${CRED}";`, CRED],
    [`RequestHeader set Authorization "Basic ${CRED}"`, CRED],
    [`http-request set-header Authorization "Basic ${CRED}"`, CRED],
    [`header_up Authorization "Basic ${CRED}"`, CRED],
    [`{"Authorization" "Basic ${CRED}"}`, CRED],
    [`proxy_set_header Authorization "Basic user:xyz9";`, "xyz9"],
    // Two in one run without a space.
    ["Authorization: Basic ab|Authorization: Basic xyz", "xyz"],
    ["Authorization: Basic ab|Proxy-Authorization: Bearer xyz", "xyz"],
    ["Authorization: Basic ab|Bearer abcdefghijklmno7", "mno7"],
  ])("masks %s", (text, secret) => {
    for (const n of [0, 1, 2, 3]) {
      const out = redact(json(text, n));
      expect(out, out).toContain("[REDACTED]");
      expect(out).not.toContain(secret);
      expect(redact(out)).toBe(out);
    }
  });

  it("knows base64 that a terminal wrapped to the next line", () => {
    expect(redact(`Authorization: Basic\n${CRED}\nAccept: */*`)).toBe("Authorization: Basic\n[REDACTED]\nAccept: */*");
    expect(redact(`curl -H "Authorization: Basic\n  ${CRED}" https://a.b`)).toBe(`curl -H "Authorization: Basic\n  [REDACTED]" https://a.b`);
  });

  it.each(["", "+", "-", " ", "> ", "12\t", "12→", "12-", "// ", " * ", "< "])("masks every part of a login that goes on over several lines, with %j in front (T-338)", (sign) => {
    const login = Buffer.from(`some.body@example.com:${PASS}-${"Zq7".repeat(20)}`).toString("base64");
    for (const size of [30, 64, 76]) {
      for (const [before, after] of [["Authorization: Basic ", ""], ["Authorization: Basic\n", ""], ['proxy_set_header Authorization "Basic ', '";'], ['proxy_set_header Authorization "Basic\n', '";']]) {
        const text = `${before}${login.replace(new RegExp(`.{${size}}(?=.)`, "g"), "$&\n  ")}${after}\nHost: a.b\nenabled`.split("\n").map((l) => sign + l).join("\n");
        for (const n of [0, 1, 2]) {
          const out = redact(json(text, n));
          for (let i = 0; i + 12 <= login.length; i++) expect(out).not.toContain(login.slice(i, i + 12));
          expect(out).toContain("Host: a.b");
          expect(out).toContain("enabled");
          expect(redact(out)).toBe(out);
          if (!n) expect(out.split("\n")).toHaveLength(text.split("\n").length);
        }
      }
    }
  });

  it("knows a part that begins with a plus, which is no sign of a diff", () => {
    const login = Buffer.from("bob:~~~>>>" + PASS).toString("base64");
    const at = login.indexOf("+");
    expect(at).toBeGreaterThan(5);
    for (const sign of ["", "+"]) expect(redact(`${sign}Authorization: Basic ${login.slice(0, at)}\n${sign}${login.slice(at)}`)).toBe(`${sign}Authorization: Basic [REDACTED]\n${sign}[REDACTED]`);
  });

  it("masks the old and the new value of a diff, whatever the old one ends with", () => {
    for (const user of ["bob", "carl", "alice"]) {
      const [a, b] = ["old", "new"].map((w) => Buffer.from(`${user}:${w}-${PASS}-${"Zq7".repeat(9)}`).toString("base64")) as [string, string];
      const x = "[REDACTED]";
      expect(redact(` Authorization: Basic\n-  ${a}\n+  ${b}\n end`)).toBe(` Authorization: Basic\n-  ${x}\n+  ${x}\n end`);
      expect(redact(` Authorization: Basic ${a.slice(0, 5)}\n-  ${a.slice(5, 40)}\n-  ${a.slice(40)}\n+  ${b.slice(5, 40)}\n+  ${b.slice(40)}\n end`)).toBe(` Authorization: Basic ${x}\n-  ${x}\n-  ${x}\n+  ${x}\n+  ${x}\n end`);
      expect(redact(`   "Authorization: Basic " +\n-    "${a}",\n+    "${b}",`)).toBe(`   "Authorization: Basic " +\n-    "${x}",\n+    "${x}",`);
    }
  });

  it("masks the new value of a diff behind a line number, a space or a quote", () => {
    const [a, b] = ["old", "new"].map((w) => Buffer.from(`carl:${w}-${PASS}`).toString("base64")) as [string, string];
    for (const [minus, plus] of [["13 -   ", "13 +   "], ["  -", "  +"], ["> -  ", "> +  "], ["13\t-", "13\t+"]]) expect(redact(`Authorization: Basic\n${minus}${a}\n${plus}${b}\nend`)).toBe(`Authorization: Basic\n${minus}[REDACTED]\n${plus}[REDACTED]\nend`);
  });

  it("masks a last part of only =, or with something behind it", () => {
    const login = Buffer.from(`bob:${PASS}-${"Zq7".repeat(9)}x`).toString("base64");
    expect(login).toMatch(/[^=]=$/);
    const two = Buffer.from(`bob:${PASS}-${"Zq7".repeat(9)}`).toString("base64");
    expect(two).toMatch(/==$/);
    const x = "[REDACTED]";
    expect(redact(`Authorization: Basic ${login.slice(0, -1)}\n=\nend`)).toBe(`Authorization: Basic ${x}\n${x}\nend`);
    expect(redact(`Authorization: Basic ${two.slice(0, -1)}\n=\nend`)).toBe(`Authorization: Basic ${x}\n${x}\nend`);
    expect(redact(` Authorization: Basic\n-${two.slice(0, -2)}\n-==\n+${login.slice(0, 30)}\n+${login.slice(30)}`)).toBe(` Authorization: Basic\n-${x}\n-${x}\n+${x}\n+${x}`);
    for (const end of [", Accept=*/*}", "}", "]", ".", "</code>", " HTTP/1.1", "  # comment", ": 401"]) expect(redact(`{Authorization=Basic ${login.slice(0, 30)}\n${login.slice(30)}${end}`)).toBe(`{Authorization=Basic ${x}\n${x}${end}`);
  });

  it("masks a very long login over 40 lines", () => {
    const login = Buffer.from(`AWS:${"Zq7x".repeat(480)}`).toString("base64");
    expect(redact(`Authorization: Basic ${login.replace(/.{64}(?=.)/g, "$&\n")}`)).toMatch(/^Authorization: Basic \[REDACTED\](?:\n\[REDACTED\])+$/);
  });

  it("leaves the line behind a whole login", () => {
    for (const next of ["Host", "localhost", "production", "end", "EOF", "id", "env", "---", "}", "Question about it", "Installs the package", "User", "Only", "List", "1500", "- User", "2400"]) expect(redact(`Authorization: Basic ${CRED}\n${next}\n`)).toBe(`Authorization: Basic [REDACTED]\n${next}\n`);
  });

  it.each([
    `authorization: basic\npassword: ${PASS}`,
    `Authorization: Basic ${CRED}\npassword: ${PASS}`,
    `Authorization: Basic ${CRED.slice(0, 16)}\npassword: ${PASS}`,
    `proxy_set_header Authorization "Basic password: ${PASS}"`,
    `Authorization "Basic x9|password: ${PASS}"`,
    `authorization = basic\npassword = ${PASS}`,
    `authorization: basic password: ${PASS}`,
    `authorization: basic password = ${PASS}`,
    `authorization=basic password=ab,${PASS}`,
    `authorization=basic db=postgres://user:ab,${PASS}@host`,
    `authorization: basic bearer: ${PASS}`,
    `authorization: basic password_hash: ${PASS}`,
    `authorization: basic secretKey: ${PASS}`,
    `authorization: basic MYSQL_PASS: ${PASS}`,
    `authorization=basic a_PASS: ${PASS} host=db1`,
    `authorization=basic password_prod: ${PASS}`,
    `authorization: basic tokenValue = ${PASS}`,
  ])("does not take the name away from the secret behind it: %s", (text) => expect(redact(text)).not.toContain("hunter2"));

  it("masks all of a login that has a word for a secret in it by chance", () => {
    for (const pass of ["1wh*pwx#u", "d%nj#8jpt", "*pwb7d11t"]) {
      const login = Buffer.from(`bob:${pass}`).toString("base64");
      expect(login).toMatch(/pwd/i);
      for (const end of ["", ": 401", " = x", "\nHost: a.b"]) expect(redact(`Authorization: Basic ${login}${end}`)).toMatch(/^Authorization: Basic \[REDACTED\](?:$| |\n)/);
    }
  });

  it("keeps what is around it", () => {
    expect(redact(`curl -H "Authorization: Basic ${CRED}" https://a.b`)).toBe(`curl -H "Authorization: Basic [REDACTED]" https://a.b`);
    expect(redact(json(`{"Authorization":"Basic ${CRED}","a":1}`, 1))).toBe(json(`{"Authorization":"Basic [REDACTED]","a":1}`, 1));
  });

  it("knows the name of a field", () => {
    expect(redactValue({ headers: { Authorization: "Basic xyz", accept: ["authorization", "Basic x"] } })).toEqual({ headers: { Authorization: "Basic [REDACTED]", accept: ["authorization", "Basic x"] } });
    expect(redactValue({ "proxy-authorization": ["Basic xyz", 1] })).toEqual({ "proxy-authorization": ["Basic [REDACTED]", 1] });
    expect(redactValue([{ name: "AUTHORIZATION", detail: "Basic xyz" }, { name: "Proxy-Authorization", value: "Basic xyz" }])).toEqual([{ name: "AUTHORIZATION", detail: "Basic [REDACTED]" }, { name: "Proxy-Authorization", value: "Basic [REDACTED]" }]);
    const plain = { authorization: { type: "basic" }, auth: "Basic auth", note: "Use Basic authentication" };
    expect(redactValue(plain)).toEqual(plain);
  });

  it("is quick on large and hostile text, and does not overflow", () => {
    const many = (s: string, n = 1_000_000) => s.repeat(Math.ceil(n / s.length));
    const texts = [`Authorization: Basic ${many("aB3/", 16_000_000)}`, `Authorization: Basic ${many("a\\/", 8_000_000)}`, `Authorization: Basic${many(" ")}`, `Authorization: Basic\n${many("aB3/")} x`, many("authorization: basic "), many("authorization: basic\n"), many("authorization: basic x|"), many("authorization: basic basic "), `authorization: basic ${many("authorization:")}`, `authorization: basic ${many("password")}`, `authorization: basic ${many("password:")}`, `authorization: basic x${many(" ")}`, `authorization: basic ${many("a.b-")}`, `authorization${many(" ")}"basic x`, many(`authorization${" ".repeat(98)}`), many('authorization "basic '), many('authorization\\\\n"'), many('authorization "basic x9|'), `authorization "basic ${many("ab-")}`, many("authorization: basic\nYTpi\n"), many("authorization: basic YTpi\n"), `authorization: basic ${many("YTpi\n")}`, many(`authorization: basic ${"YTpi".repeat(250)}\n`), `authorization: basic${many("\\")}`, `authorization: basic\n${many("+")}`, many(`authorization: basic\n${"+ ".repeat(40)}`), `authorization: basic\n${many("1 ")}`, `authorization "basic ${many("a-", 9_000_000)}`, ...['\\\\\\\\"', '\\\\"', '\\"', '\\', '"', "\\'+ ", '"\n"'].flatMap((q) => [10, 40, 200].map((n) => many(`authorization: basic${q.repeat(n)} x `, 100_000))), many(`authorization: basic x\n${'\\\\"'.repeat(20)}1 ${'\\\\"'.repeat(20)}x `, 100_000), many(`authorization: basic${" ".repeat(60)}\n${"+".repeat(40)}1 ${"+".repeat(40)}a${" ".repeat(139)}x `, 200_000), many(`authorization: basic${" ".repeat(60)}\n${"-".repeat(80)}${" ".repeat(60)}x\n`, 200_000), many(`authorization: basic${" ".repeat(60)}\n${"+-".repeat(20)}${"\t".repeat(200)}a${"-".repeat(139)}${" ".repeat(40)}x `, 200_000), many(`authorization: basic YTpi\n${`${"YTpi".repeat(250)}\n`.repeat(70)}`, 1_000_000)];
    for (const text of texts) {
      const t0 = performance.now();
      redact(text);
      expect(performance.now() - t0, text.slice(0, 40)).toBeLessThan(5000); // one that grows with the square takes minutes
    }
  }, 60_000);
});

describe("maskings: copies from before T-323", () => {
  const typed = `Send Authorization: Basic ${CRED}, then Authorization: Bearer xyz`;

  it("the older masking still gives what is on the disk", () => {
    expect(redactBefore323(typed)).toBe(`Send Authorization: Basic ${CRED}, then Authorization: [REDACTED]`);
  });

  it("knows an old copy, and one that a fork copied again", () => {
    const old = redactBefore323(typed);
    expect(maskings(typed)).toEqual(expect.arrayContaining([typed, old, redact(typed), redact(old)]));
  });
});

describe("maskings: copies from before T-340", () => {
  const typed = `Set Authorization "Basic ${CRED}", not Authorization: Basic ${CRED.slice(0, 16)}\n${CRED.slice(16)}`;

  it("the older masking still gives what is on the disk", () => {
    expect(redactBefore340(typed)).toBe(`Set Authorization "Basic ${CRED}", not Authorization: Basic [REDACTED]\n${CRED.slice(16)}`);
    expect(redact(typed)).toBe('Set Authorization "Basic [REDACTED]", not Authorization: Basic [REDACTED]\n[REDACTED]');
  });

  it("knows an old copy, and one that a fork copied again", () => {
    const old = redactBefore340(typed);
    expect(maskings(typed)).toEqual(expect.arrayContaining([typed, old, redact(typed), redact(old)]));
  });
});
