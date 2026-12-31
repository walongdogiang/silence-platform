// "Verify" while adding an account (T-421): the core has the page's link, main opens it in the browser. The renderer only hears that it
// was opened: whoever has the link acts for the account.
const PAGES = new Set(["https://accounts.google.com"]);

export async function openVerifyPage(ask: () => Promise<unknown>, open: (url: string) => Promise<unknown>): Promise<{ opened: true }> {
  const { url } = ((await ask()) ?? {}) as { url?: unknown };
  const page = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
  // Not said which link it was.
  if (!page || !PAGES.has(page.origin) || page.username || page.password) throw new Error("that page cannot be opened from here");
  await open(page.href).catch(() => {
    throw new Error("the browser could not be opened");
  });
  return { opened: true };
}
