import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { t } from "./i18n";

const PLUGINS = [remarkGfm];

/**
 * AI replies on the phone. Same safety as Studio's `MarkdownMessage`: no raw HTML (no rehype-raw), the
 * default `urlTransform` drops `javascript:` and odd schemes, images are never loaded (an image URL is a
 * leak channel under prompt injection; the page CSP blocks remote images too), only http(s) links open.
 */
const COMPONENTS: Components = {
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
