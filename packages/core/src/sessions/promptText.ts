/**
 * What the CLI gets as the user's text. A message of images only gets the placeholders a pasted image has in the
 * terminal CLIs (T-342): the API refuses a blank text block, and a prompt with no text at all is not counted as one the
 * user typed (`typedPrompt`), so a later rewind would cut in the wrong place. `chat.jsonl` keeps the text as typed: "".
 */
export function promptText(text: string, images: number): string {
  if (text.trim() || !images) return text;
  return Array.from({ length: images }, (_, i) => `[Image #${i + 1}]`).join(" ");
}
