// T-314: "bearer" and a word is a sentence; `Authorization: Bearer x` and what looks like a key are masked.
// Every key is fake and put together here, so that no key-shaped text is in the repo.
import { describe, expect, it } from "vitest";
import { maskings, redact, redactBefore314, redactBeforeNames, redactBroad, redactValue } from "./redact.js";

/** 16 characters with a digit: the shortest that is masked anywhere. */
const KEY16 = "abcdefghijklmno" + "7";
const KEY = "aB3-xY_9.".repeat(5);
const PASS = "hunter2".repeat(2);
/** As JSON text, `n` times over. */
const json = (s: string, n: number): string => (n ? json(JSON.stringify({ out: s }), n - 1) : s);

describe("redact: bearer (T-314)", () => {
  it.each([
    "Use Bearer authentication",
    "use bearer token from env, please",
    "Dùng Bearer xác thực cho API",
    "Missing bearer or basic authentication in header",
    "Bearer authentication-with-a-long-word-in-it",
    "Bearer oauth2 or basic",
    `Bearer ${KEY16.slice(1)}`, // 15 characters
    `Bearer ${"abcdefgh".repeat(4)}`, // letters only: the user knows
    "WWW-Authenticate: Bearer realm",
    "The Authorization header, then Bearer tokens",
    "Set Authorization: Bearer $TOKEN",
    "Set `Authorization: Bearer <token>`",
    "headers: { Authorization: `Bearer ${token}` }",
    "token_type: Bearer",
    "Headers such as `Authorization`, bearer tokens and cookies",
    "Settings > Authorization > Bearer Token",
    "use bearer auth:Bearer token please",
  ])("leaves %s", (text) => {
    for (const n of [0, 1, 2]) expect(redact(json(text, n))).toBe(json(text, n));
  });

  it.each([
    ["Authorization: Bearer xyz", "xyz"],
    ["authorization:Bearer xyz", "xyz"],
    ["Authorization: Bearer  secretword", "secretword"],
    ["Proxy-Authorization: Bearer xyz", "xyz"],
    ["HTTP_AUTHORIZATION=Bearer xyz", "xyz"],
    ["Authorization: Bearer Bearer xyz", "xyz"],
    ["Authorization: Bearer 1|xyz", "xyz"],
    ["Authorization:\n  Bearer xyz", "xyz"],
    [`curl -H "Authorization: Bearer xyz" https://a.b`, "xyz"],
    [`curl -H 'authorization: bearer xyz' https://a.b`, "xyz"],
    [`{"Authorization": "Bearer xyz"}`, "xyz"],
    [`{"Authorization":"Bearer xyz","a":1}`, "xyz"],
    [`{'Authorization': 'Bearer xyz'}`, "xyz"],
    [`{b'Authorization': b'Bearer xyz'}`, "xyz"],
    [`headers["authorization"] = "Bearer xyz"`, "xyz"],
    [`@{ Authorization = "Bearer xyz" }`, "xyz"],
    [`req.Header.Set("Authorization", "Bearer xyz")`, "xyz"],
    [`{"name": "Authorization", "value": "Bearer xyz"}`, "xyz"],
    [`{\n  "name": "Authorization",\n  "value": "Bearer xyz"\n}`, "xyz"],
    ["map[Authorization:[Bearer xyz]]", "xyz"],
    [`{"authorization": ["Bearer xyz"]}`, "xyz"],
    ["- name: Authorization\n  value: Bearer xyz", "xyz"],
    [`<add name="Authorization" value="Bearer xyz" />`, "xyz"],
    ["<Authorization>Bearer xyz</Authorization>", "xyz"],
    [`.header(AUTHORIZATION, "Bearer xyz")`, "xyz"],
    [`const authorization: string = "Bearer xyz"`, "xyz"],
    ["**Authorization:** Bearer xyz", "xyz"],
    ["Authorization: Bearer \\/xyz", "xyz"],
    [`{\n  "name": "Authorization",\n${" ".repeat(40)}"value": "Bearer xyz"\n}`, "xyz"],
    [`"authorization": [\n${" ".repeat(40)}"Bearer xyz"\n]`, "xyz"],
    [`authorization: Some("Bearer xyz")`, "xyz"],
    [`"Authorization": []string{"Bearer xyz"}`, "xyz"],
    ["authorization: |\n  Bearer xyz", "xyz"],
    [`apiKey="Authorization: Bearer xyz"`, "xyz"],
    // Two in one run without a space.
    [`Use bearer auth:Bearer ${KEY16}`, KEY16],
    [`Bearer xyz|Bearer ${KEY16}`, KEY16],
    [`Bearer ${KEY16}|Bearer ${KEY}`, KEY],
    [`Authorization: Bearer xyz:Bearer ${KEY16}`, KEY16],
    [`Bearer ${KEY16}`, KEY16],
    [`sent bearer ${KEY}, got 401`, KEY],
    [`Bearer Bearer ${KEY}`, KEY],
    [`"Bearer ${KEY}"`, KEY],
    [`curl --oauth2-bearer ${KEY}`, KEY],
    [`Bearer 12|${KEY}`, KEY],
  ])("masks %s", (text, secret) => {
    for (const n of [0, 1, 2, 3]) {
      const out = redact(json(text, n));
      expect(out, out).toContain("[REDACTED]");
      expect(out).not.toContain(secret);
      expect(redact(out)).toBe(out);
    }
  });

  it.each([
    `authorization: bearer\npassword: ${PASS}`,
    `authorization: bearer\r\n  DB1_PASSWORD_PROD: ${PASS}`,
    `authorization = bearer\ntoken = ${PASS}`,
    `authorization: bearer password: ${PASS}`,
    `authorization: bearer MYSQL_PASS: ${PASS}`,
    `authorization: bearer secretKey = ${PASS}`,
    `authorization: bearer x|password: ${PASS}`,
    `authorization=bearer password=ab,${PASS}`,
    `authorization=bearer db=postgres://user:ab,${PASS}@host`,
  ])("does not take the name away from the secret behind it: %s", (text) => {
    expect(redact(text)).not.toContain("hunter2");
    expect(redact(redact(text))).toBe(redact(text));
  });

  it("masks a key that has a word for a secret in it", () => {
    for (const key of ["aB3pwdxY9kLm2nQ4rS6t", "secret_9f8e7d6c5b4a3f2e", "token-4711", "my-secret-token-123", "test-api-key-001", "aB3dE9/xxTokenyy"]) {
      for (const end of ["", ": 401", "= x", " = x", '": 401', "' => 1", ",Authorization: Bearer xyz"]) {
        const out = redact(`Authorization: Bearer ${key}${end}`);
        expect(out).toMatch(/^Authorization: \[REDACTED\]/);
        expect(out).not.toMatch(/pwd|9f8e|4711|xyz|secret|api|yy/);
      }
    }
    expect(redact("Authorization: Bearer password=xyz")).toBe("Authorization: [REDACTED]");
    expect(redact('error "Authorization: Bearer my-secret-token": 401')).toBe('error "Authorization: [REDACTED]": 401');
    expect(redact("Authorization: Bearer my-secret-token\n=====")).toBe("Authorization: [REDACTED]\n=====");
    expect(redact("Bearer my-secret-token-123: 401")).not.toContain("secret");
    expect(redact(`Authorization: Bearer token=abc,d\\npassword: ${PASS}`)).not.toContain("hunter2");
  });

  it("keeps what is around it", () => {
    expect(redact(`curl -H "Authorization: Bearer xyz" https://a.b`)).toBe(`curl -H "Authorization: [REDACTED]" https://a.b`);
    expect(redact(json(`{"Authorization":"Bearer xyz","a":1}`, 1))).toBe(json(`{"Authorization":"[REDACTED]","a":1}`, 1));
    expect(redact(`{"h":"Bearer aB3xxxx\\/yyyyyyyyyyyy\\u003d"}`)).toBe('{"h":"[REDACTED]"}'); // JSON of PHP
  });

  it("knows the name of a field", () => {
    expect(redactValue({ headers: { Authorization: "Bearer xyz", accept: ["authorization", "Bearer x"] } })).toEqual({ headers: { Authorization: "[REDACTED]", accept: ["authorization", "Bearer x"] } });
    expect(redactValue({ authorization: ["Bearer xyz", 1] })).toEqual({ authorization: ["[REDACTED]", 1] });
    expect(redactValue([{ kind: "env", name: "AUTHORIZATION", detail: "Bearer xyz" }, { name: "Proxy-Authorization", value: "Bearer xyz" }])).toEqual([{ kind: "env", name: "AUTHORIZATION", detail: "[REDACTED]" }, { name: "Proxy-Authorization", value: "[REDACTED]" }]);
    expect(redactValue({ authorizationHeader: "Bearer xyz", tokenAuthorization: "hunter2" + "hunter2" })).toEqual({ authorizationHeader: "[REDACTED]", tokenAuthorization: "[REDACTED]" });
    const plain = { authorization: { by: "user" }, note: "Use Bearer authentication" };
    expect(redactValue(plain)).toEqual(plain);
  });

  it("is quick on large and hostile text, and does not overflow", () => {
    const many = (s: string, n = 1_000_000) => s.repeat(Math.ceil(n / s.length));
    const texts = [`Bearer ${many("aB3/", 16_000_000)}`, `Authorization: Bearer ${many("a\\/", 8_000_000)}`, `bearer${many(" ")}`, many("bearer "), many("x:bearer "), many("authorization: bearer x:"), `bearer ${many("bearer:")}`, many(`authorization${" ".repeat(99)},${" ".repeat(98)}`), many("bearer \n  "), many("authorization: "), many('authorization"'), many("Authorization:\\\\\\\\n"), many(`authorization${" ".repeat(20)}`), many("authorization,value"), `authorization: bearer ${many("password")}`, `authorization: bearer ${many("password=a,")}`, many("authorization: bearer password=a,"), many("authorization: bearer\npassword: "), `authorization: bearer ${many("|a.b-")}`];
    for (const text of texts) {
      const t0 = performance.now();
      redact(text);
      expect(performance.now() - t0, text.slice(0, 40)).toBeLessThan(5000); // under 1 s here; one that grows with the square takes minutes
    }
  }, 60_000);
});

describe("maskings: copies of every time (T-314)", () => {
  const typed = `Use Bearer authentication, password: getPassword(), Authorization: Bearer xyz, "password": "${"hunter2".repeat(2)}"`;

  it("the older maskings still give what is on the disk", () => {
    expect(redactBroad("Use Bearer authentication")).toBe("Use [REDACTED]");
    expect(redactBefore314("Use Bearer authentication")).toBe("Use [REDACTED]");
    expect(redactBroad("password: getPassword() x")).toBe("[REDACTED] x");
    expect(redactBefore314("password: getPassword() x")).toBe("password: getPassword() x");
  });

  it("knows a copy written at any time, and copied again later by a fork", () => {
    const forms = maskings(typed);
    const eras = [redactBroad, redactBefore314, redact];
    for (const [i, first] of eras.entries()) {
      expect(forms).toContain(first(typed));
      for (const [j, second] of eras.entries()) {
        if (j <= i) continue;
        expect(forms).toContain(second(first(typed)));
        if (i === 0 && j === 1) expect(forms).toContain(redact(second(first(typed))));
      }
    }
  });

  it("knows a copy from when Bearer took the name of a secret away", () => {
    const text = "Set authorization: bearer\npassword: abcdefgh9";
    expect(redactBeforeNames(text)).toBe("Set authorization: [REDACTED] abcdefgh9");
    expect(redact(text)).toBe("Set authorization: bearer\n[REDACTED]");
    expect(maskings(text)).toEqual(expect.arrayContaining([redactBeforeNames(text), redact(text)]));
  });

  it("one form for a text with nothing to mask", () => expect(maskings("hello")).toEqual(["hello"]));
});
