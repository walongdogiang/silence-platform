import { expect, test } from "./fixtures";

test("send a message, get the reply, delete the chat", async ({ studio }) => {
  const { win } = studio;
  await studio.send("hello e2e");
  await expect(win.getByText("Fake reply: hello e2e")).toBeVisible();
  await expect(win.getByText(/^Worked/)).toBeVisible();

  const agents = win.getByRole("complementary").filter({ has: win.getByRole("button", { name: "Hide chat history" }) });
  await agents.getByText("Hello e2e").hover();
  await agents.getByRole("button", { name: "More actions" }).click();
  await win.getByRole("menuitem", { name: /^Delete/ }).click();
  await win.locator(".delete-chat-confirm").click();
  await expect(agents.getByText("No chats yet.")).toBeVisible();
});
