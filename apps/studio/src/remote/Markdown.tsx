import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { commandOf } from "../renderer/commandBlock";
import { CommandCard } from "./CommandCard";
import { t } from "./i18n";

const PLUGINS = [remarkGfm];

/**
 * AI replies on the phone. Same safety as Studio's `MarkdownMessage`: no raw HTML (no rehype-raw), the
 * default `urlTransform` drops `javascript:` and odd schemes, images are never loaded (an image URL is a
 * leak channel under prompt injection; the page CSP blocks remote images too), only http(s) links open.
 */
const COMPONENTS: Components = {
  pre: ({ children, node }) => {
    // One line in a shell's language is a command for the user (T-394).
    const code = node?.children[0];
    const cls = code?.type === "element" ? code.properties.className : undefined;
    const lang = Array.isArray(cls) ? /^language-(.+)$/.exec(String(cls[0]))?.[1] : undefined;
    const text = code?.type === "element" ? code.children.map((c) => (c.type === "text" ? c.value : "")).join("") : "";
    const command = commandOf(lang, text);
    return command ? <CommandCard command={command} /> : <pre>{children}</pre>;
  },
  img: ({ alt }) => <span className="img-alt">[{alt || t("chat.image")}]</span>,
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
