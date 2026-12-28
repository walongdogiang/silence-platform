import { expect, test } from "./fixtures";

// T-221: each colour has one meaning. "Waiting for you" keeps one fixed yellow mark (T-329) whatever
// accent the user picks; text drawn in the accent switches to a darker shade in the light theme. Theme and
// accent are changed the way a user does it (Settings → Appearance), and every combination is screenshotted
// into the test output folder for a look by eye.
const ACCENTS = ["Orange", "Sky blue", "Pink"];

const rgb = (hex: string) => {
  const h = hex.trim().replace("#", "");
  return `rgb(${[0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")})`;
};

test("waiting keeps its own colour under every accent, accent text follows the theme", async ({ studio }) => {
  const { win } = studio;
  await studio.send("question");
  const card = win.getByRole("dialog", { name: "Claude is asking you" });
  await expect(card).toBeVisible();
  const waiting = win.locator(".msg-pulse");
  const shape = waiting.locator("svg.lucide-message-circle-question > :first-child");
  await expect(win.getByRole("button", { name: "1 waiting" })).toBeVisible();
  await expect(shape).toHaveCount(1);
  const badge = card.locator(".q-rec-badge");
  await expect(badge).toBeVisible();
  const send = card.getByRole("button", { name: /Send/ });

  for (const theme of ["Dark", "Light"]) {
    const waitingColours = new Set<string>();
    for (const accent of ACCENTS) {
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      const dialog = win.getByRole("dialog", { name: "Settings" });
      await dialog.getByRole("button", { name: "Appearance" }).click();
      await dialog.getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: theme }).click();
      await dialog.getByRole("radiogroup", { name: "Accent Color" }).getByRole("radio", { name: accent }).click();
      await win.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      const vars = await win.evaluate(() => {
        const s = getComputedStyle(document.documentElement);
        return { accent: s.getPropertyValue("--accent"), btn: s.getPropertyValue("--btn"), text: s.getPropertyValue("--accent-text"), theme: document.documentElement.dataset.theme };
      });
      expect(vars.theme).toBe(theme.toLowerCase());
      const colour = await shape.evaluate((el) => getComputedStyle(el).fill);
      expect(colour, `${theme}/${accent}: waiting is not the accent`).not.toBe(rgb(vars.accent));
      waitingColours.add(colour);
      // Buttons are grey or white under every accent (T-372.2); the "Recommended" tag is not drawn in it either.
      expect(await send.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(rgb(vars.btn));
      expect(await badge.evaluate((el) => getComputedStyle(el).color)).not.toBe(rgb(vars.text));
      // Accent-coloured text uses --accent-text: the accent in dark, darker in light.
      if (theme === "Dark") expect(vars.text.trim().toLowerCase()).toBe(vars.accent.trim().toLowerCase());
      else expect(vars.text.trim().toLowerCase()).not.toBe(vars.accent.trim().toLowerCase());

      await win.screenshot({ path: test.info().outputPath(`colors-${theme.toLowerCase()}-${accent.toLowerCase()}.png`) });
    }
    expect([...waitingColours], `${theme}: one waiting colour for all accents`).toHaveLength(1);
  }
});
