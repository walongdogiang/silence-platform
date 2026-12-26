import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LangContext } from "../i18n";
import { CutOffBar } from "./CutOffBar";

it("says the turn was cut off, by the name of the AI, with one button to go on (T-359)", () => {
  const out = renderToStaticMarkup(
    <LangContext.Provider value="en">
      <CutOffBar cli="codex" onContinue={() => {}} />
    </LangContext.Provider>,
  );
  expect(out).toContain("Interrupted: 5ilence closed before Codex finished.");
  expect(out.match(/<button/g)).toHaveLength(1);
  expect(out).toContain(">Continue</button>");
});
