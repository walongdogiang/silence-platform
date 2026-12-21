import { describe, expect, it } from "vitest";
import { errorCopy, errorDetail, errorReason, resetTime } from "./errorCopy";
import { translator } from "./i18n";

const enT = translator("en");

describe("errorCopy", () => {
  it("an AI out of quota (TS core, T-103.7): its name and reset, no retry", () => {
    const c = errorCopy({ code: "quota_exhausted", retryable: false, detail: "You've hit your usage limit · resets 3pm", cli: "codex" }, enT);
    expect(c.title).toBe("Codex usage limit reached");
    expect(c.body).toBe("Codex has no usage left. It resets 3pm.");
    expect(c.canRetry).toBe(false);
    expect(errorCopy({ code: "quota_exhausted", retryable: true, detail: "RESOURCE_EXHAUSTED" }, enT)).toMatchObject({ title: "This AI usage limit reached", canRetry: false });
  });

  it("core codes without their own copy (auth_required, rate_limited…) → general card with the real reason; retry only when retryable", () => {
    const auth = errorCopy({ code: "auth_required", retryable: false, detail: "Claude login required: run `claude` then /login" }, enT);
    expect(auth.title).toBe("This turn could not run");
    expect(auth.body).toBe("Claude login required: run `claude` then /login");
    expect(auth.canRetry).toBe(false);
    expect(errorCopy({ code: "rate_limited", retryable: true, detail: "rate limited" }, enT).canRetry).toBe(true);
    expect(resetTime("You've hit your 5-hour limit · resets 12pm (Asia/Bangkok)")).toBe("12pm (Asia/Bangkok)");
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

  it("chi tiết kỹ thuật gồm mã + detail, không JSON", () => {
    expect(errorDetail({ code: "backend_crashed", retryable: true, detail: "codex app-server exited" }, "x")).toBe("backend_crashed\ncodex app-server exited");
    expect(errorDetail({ code: "internal", retryable: false, detail: "" }, "x")).toBe("internal");
    expect(errorDetail(undefined, "Sidecar: boom")).toBe("Sidecar: boom");
  });
});
