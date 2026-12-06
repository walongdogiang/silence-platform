import { describe, expect, it } from "vitest";
import { errorCopy, errorDetail, errorReason, resetTime } from "./errorCopy";
import { translator } from "./i18n";

const enT = translator("en");
const en = translator("en");

describe("errorCopy", () => {
  it("an AI out of quota (TS core, T-103.7): its name and reset, no retry", () => {
    const c = errorCopy({ code: "quota_exhausted", retryable: false, detail: "You've hit your usage limit · resets 3pm", cli: "codex" }, enT);
    expect(c.title).toBe("Codex usage limit reached");
    expect(c.body).toBe("Codex has no usage left. It resets 3pm.");
    expect(c.canRetry).toBe(false);
    expect(errorCopy({ code: "quota_exhausted", retryable: true, detail: "RESOURCE_EXHAUSTED" }, enT)).toMatchObject({ title: "This AI usage limit reached", canRetry: false });
  });

  it("hết credit → tiếng Việt, không có nút thử lại", () => {
    const c = errorCopy({ code: "PROVIDER_CREDITS", status: 402, retryable: false, detail: "Insufficient credits" }, enT);
    expect(c.title).toBe("Out of credits or quota");
    expect(c.canRetry).toBe(false);
  });

  it("key sai → không retry", () => {
    const c = errorCopy({ code: "PROVIDER_AUTH", status: 401, retryable: false, detail: "" }, enT);
    expect(c.title).toBe("Invalid API key");
    expect(c.canRetry).toBe(false);
  });

  it.each([
    ["PROVIDER_RATE", "Temporarily rate limited"],
    ["PROVIDER_UNAVAILABLE", "The model server is failing"],
    ["NETWORK", "Network connection lost"],
    ["TIMEOUT", "The model took too long"],
  ])("%s → retry khi Engine báo retryable", (code, title) => {
    const c = errorCopy({ code, retryable: true, detail: "" }, enT);
    expect(c.title).toBe(title);
    expect(c.canRetry).toBe(true);
  });

  it("hết hạn mức gói Claude → nêu giờ reset, không retry, có nút đổi model", () => {
    const info = { code: "CLI_LIMIT", retryable: false, detail: "You've hit your 5-hour limit · resets 12pm (Asia/Bangkok)" };
    const c = errorCopy(info, enT);
    expect(c.title).toBe("Claude usage limit reached");
    expect(c.body).toBe("Your Claude plan has no usage left. It resets 12pm (Asia/Bangkok).");
    expect(c.canRetry).toBe(false);
    expect(c.canSwitchModel).toBe(true);
    expect(errorCopy({ ...info, detail: "usage limit reached" }, enT).body).toContain("no usage left in the current window");
    expect(resetTime(info.detail)).toBe("12pm (Asia/Bangkok)");
  });

  it("UNKNOWN từ Engine: không tự cho thử lại; bỏ dòng mã thừa trong chi tiết", () => {
    const info = { code: "UNKNOWN", retryable: false, detail: "something odd" };
    expect(errorCopy(info, enT).canRetry).toBe(false);
    expect(errorDetail(info, "x")).toBe("something odd");
    expect(errorCopy({ ...info, retryable: true }, enT).canRetry).toBe(true);
  });

  it("thiếu info hoặc mã lạ → tiêu đề chung, nêu lý do thật; lỗi phía Studio vẫn thử lại được", () => {
    const c = errorCopy(undefined, enT, "Error: unknown session abc\n  at foo");
    expect(c.title).toBe("This turn could not run");
    expect(c.body).toBe("unknown session abc");
    expect(c.canRetry).toBe(true);
    expect(errorCopy(undefined, enT).body).toBe("Something went wrong while handling the request.");
    const odd = errorCopy({ code: "WHATEVER", retryable: false, detail: "model not found: x" }, enT);
    expect(odd.title).toBe("This turn could not run");
    expect(odd.body).toBe("model not found: x");
    expect(odd.canRetry).toBe(false);
  });

  it("lý do quá dài được cắt gọn", () => {
    expect(errorReason(undefined, "x".repeat(500)).length).toBe(220);
  });

  it("follows the UI language", () => {
    expect(errorCopy({ code: "NETWORK", retryable: true, detail: "" }, en).title).toBe("Network connection lost");
  });

  it("chi tiết kỹ thuật gồm mã + HTTP + detail, không JSON", () => {
    const d = errorDetail({ code: "PROVIDER_CREDITS", status: 402, retryable: false, detail: "Insufficient credits" }, "x");
    expect(d).toBe("PROVIDER_CREDITS · HTTP 402\nInsufficient credits");
    expect(errorDetail(undefined, "Sidecar: boom")).toBe("Sidecar: boom");
  });
});
