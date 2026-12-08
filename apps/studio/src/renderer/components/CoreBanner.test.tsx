import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LangContext } from "../i18n";
import { CoreBanner, type CoreDown } from "./CoreBanner";

const html = (down: CoreDown) =>
  renderToStaticMarkup(
    <LangContext.Provider value="en">
      <CoreBanner down={down} onRestart={async () => {}} />
    </LangContext.Provider>,
  );

describe("CoreBanner (T-155)", () => {
  it("while the core restarts by itself: says so, no button", () => {
    const out = html({ restarting: true, code: 3 });
    expect(out).toContain("The core stopped unexpectedly (exit code 3). Restarting…");
    expect(out).not.toContain("<button");
  });

  it("when it will not restart by itself: the exit code and a Restart core button", () => {
    const out = html({ restarting: false, code: 7 });
    expect(out).toContain("The core stopped (exit code 7)");
    expect(out).toContain("Restart core");
    expect(out).not.toContain("disabled");
  });

  it("a core that never came up has no exit code to show", () => {
    const out = html({ restarting: false });
    expect(out).toContain("The core is not running.");
    expect(out).toContain("Restart core");
  });
});
