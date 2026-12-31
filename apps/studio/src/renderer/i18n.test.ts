import { describe, expect, it } from "vitest";
import { MSG_KEYS, escalationText, translate, type MsgKey } from "./i18n";

describe("i18n", () => {
  it("interpolates", () => {
    expect(translate("en", "auto.used", { usd: "$1" })).toBe("Used $1");
    expect(translate("en", "model.search")).toBe("Search all models");
  });

  it("every key has English text", () => {
    expect(MSG_KEYS.filter((k) => !translate("en", k).trim())).toEqual([]);
  });

  it("has no Vietnamese text left (UI is English only, T-117)", () => {
    const VI = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
    expect(MSG_KEYS.filter((k) => VI.test(translate("en", k)))).toEqual([]);
  });

  it("maps Engine escalation phrases, passes unknown text through", () => {
    const t = (k: MsgKey, v?: Record<string, string | number>) => translate("en", k, v);
    expect(escalationText("grep failed 2 times", t)).toBe(translate("en", "why.toolFail", { tool: "grep", n: 2 }));
    expect(escalationText("something new", t)).toBe("something new");
  });
});
