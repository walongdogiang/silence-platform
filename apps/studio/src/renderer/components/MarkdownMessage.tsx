import { useMemo, useRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { looksLikeDiff, parseUnifiedDiffs } from "../unifiedDiff";
import { commandOf } from "../commandBlock";
import { CodeBlock, DiffBlock } from "./CodeView";
import { CommandCard } from "./CommandCard";
import { parsePathRef } from "../pathRef";
import { workspaceImageSrc } from "../workspaceImages";
import { WorkspaceImage } from "./WorkspaceImage";
import { VisualBlock } from "./VisualBlock";
import type { EditTarget } from "../imageActions";
import { useT } from "../i18n";
import { isLocalUrl } from "../procs";

export { parsePathRef };

const isHttp = (href: string) => /^https?:\/\//i.test(href);
const REMARK_PLUGINS = [remarkGfm];

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

/**
 * Câu trả lời của agent dạng GitHub-flavored Markdown. An toàn theo thiết kế:
 * - không rehype-raw: HTML thô không được render (hiện như chữ);
 * - `urlTransform` mặc định của react-markdown bỏ `javascript:` và scheme lạ;
 * - ảnh từ xa bị chặn (URL ảnh là kênh rò rỉ dữ liệu khi model bị prompt-injection); ảnh trỏ vào
 *   workspace (`![x](out/a.png)`) đọc qua Engine `fs.read_image` (jail) và hiện tại chỗ;
 * - link http(s) đi qua `openExternal` (main kiểm lại); link tới file trong workspace mở như
 *   chip đường dẫn; link khác chỉ hiện chữ.
 * Copy Message vẫn lấy chuỗi gốc `ai.text`, không lấy từ DOM.
 */
/** Where a clicked http(s) link goes: loopback → Preview pane (unless Ctrl/⌘), everything else → system browser. */
export function linkTarget(href: string, canPreview: boolean, modifier: boolean): "preview" | "external" {
  return canPreview && !modifier && isLocalUrl(href) ? "preview" : "external";
}

export function MarkdownMessage(props: {
  text: string;
  onOpenFile?: (path: string, line?: number) => void;
  /** Đường dẫn workspace: cần để hiện ảnh `![](path)` trong workspace. */
  workspace?: string;
  onOpenImage?: (images: string[], index: number) => void;
  /** Câu trả lời còn đang stream: khối ```svg chưa xong hiện ô chờ thay vì mã. */
  streaming?: boolean;
  /** Nút "Chỉnh sửa" khi hover ảnh (hình SVG, ảnh workspace): mở trình đánh dấu. */
  onEditImage?: (target: EditTarget) => void;
  /** Link localhost/127.0.0.1/[::1] mở vào pane Xem trước; Ctrl+click vẫn ra trình duyệt ngoài. */
  onOpenPreview?: (url: string) => void;
  /** Chat and turn of a finished answer: its commands get a Run button (T-394). Off where nothing may run. */
  commands?: { chat: string; turn: string };
}) {
  const { workspace, streaming } = props;
  const { chat, turn } = props.commands ?? {};
  const t = useT();
  // Parent callbacks are new functions on every render (every streamed token). Keep the latest in a
  // ref and hand stable wrappers to the Markdown tree, so finished messages are not re-parsed
  // (remark + GFM) on each token — only presence of a callback changes what renders.
  const latest = useRef(props);
  latest.current = props;
  const hasOpenFile = Boolean(props.onOpenFile);
  const hasOpenImage = Boolean(props.onOpenImage);
  const hasEditImage = Boolean(props.onEditImage);
  const hasOpenPreview = Boolean(props.onOpenPreview);
  const onOpenPreview = useMemo(
    () => (hasOpenPreview ? (url: string) => latest.current.onOpenPreview?.(url) : undefined),
    [hasOpenPreview],
  );
  const onOpenFile = useMemo(
    () => (hasOpenFile ? (path: string, line?: number) => latest.current.onOpenFile?.(path, line) : undefined),
    [hasOpenFile],
  );
  const onOpenImage = useMemo(
    () => (hasOpenImage ? (images: string[], index: number) => latest.current.onOpenImage?.(images, index) : undefined),
    [hasOpenImage],
  );
  const onEditImage = useMemo(
    () => (hasEditImage ? (target: EditTarget) => latest.current.onEditImage?.(target) : undefined),
    [hasEditImage],
  );
  const components = useMemo<Components>(
    () => ({
      a({ href, children }) {
        const ref = href && !isHttp(href) && onOpenFile ? parsePathRef(href.replace(/^\.\//, "")) : null;
        if (ref && onOpenFile) {
          return (
            <button type="button" className="md-path md-link-file" title={t("md.open", { path: ref.path })} onClick={() => onOpenFile(ref.path, ref.line)}>
              {children}
            </button>
          );
        }
        if (!href || !isHttp(href)) return <span>{children}</span>;
        const preview = onOpenPreview && isLocalUrl(href);
        return (
          <a
            href={href}
            rel="noreferrer noopener"
            title={preview ? t("md.openPreview") : undefined}
            onClick={(e) => {
              e.preventDefault();
              if (onOpenPreview && linkTarget(href, true, e.ctrlKey || e.metaKey) === "preview") onOpenPreview(href);
              else void window.silence?.openExternal(href);
            }}
          >
            {children}
          </a>
        );
      },
      img({ alt, src }) {
        const path = workspace ? workspaceImageSrc(src) : null;
        if (path) return <WorkspaceImage workspace={workspace} path={path} alt={alt} onOpen={onOpenImage} onEdit={onEditImage} />;
        return <span className="md-img-blocked">{alt ? t("md.imgAlt", { alt }) : t("md.imgBlocked")}</span>;
      },
      code({ className, children, node }) {
        const text = textOf(children);
        const inline = !className && !text.includes("\n");
        if (!inline) {
          const lang = /language-([\w+#.-]+)/.exec(className ?? "")?.[1];
          if (lang?.toLowerCase() === "svg") return (
              <VisualBlock text={text} streaming={streaming} onOpenImage={onOpenImage} onEdit={onEditImage} />
            );
          const files = looksLikeDiff(lang, text) ? parseUnifiedDiffs(text) : [];
          if (files.length > 0) {
            return (
              <>
                {files.map((file, i) => {
                  const ref = file.path ? parsePathRef(file.path) : null;
                  return (
                    <DiffBlock
                      key={i}
                      text={file.text}
                      parsed={file}
                      fenceLang={lang}
                      openPath={ref?.path ?? null}
                      openLine={ref?.line}
                      onOpenFile={onOpenFile}
                    />
                  );
                })}
              </>
            );
          }
          const command = commandOf(lang, text);
          if (command) return <CommandCard command={command} id={chat && turn ? { chat, block: `${turn}:${node?.position?.start.offset ?? 0}` } : undefined} />;
          return <CodeBlock lang={lang} text={text} />;
        }
        const ref = onOpenFile ? parsePathRef(text) : null;
        if (ref && onOpenFile) {
          return (
            <button
              type="button"
              className="md-path"
              title={t("md.open", { path: ref.path })}
              onClick={() => onOpenFile(ref.path, ref.line)}
            >
              {text}
            </button>
          );
        }
        return <code className="md-inline">{children}</code>;
      },
      pre({ children }) {
        // Khối code đã tự bọc trong card (`CodeBlock`/`DiffBlock`), không lồng thêm <pre>.
        return <>{children}</>;
      },
      table({ children }) {
        return (
          <div className="md-table-wrap">
            <table>{children}</table>
          </div>
        );
      },
    }),
    // `t` changes with the UI language (new function each render): key the memo on its output.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onOpenFile, onOpenPreview, workspace, onOpenImage, streaming, onEditImage, chat, turn, t("md.imgBlocked")],
  );

  // Same element object → React skips the subtree; only the message whose text changed re-parses.
  const md = useMemo(
    () => (
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {props.text}
      </ReactMarkdown>
    ),
    [props.text, components],
  );

  return <div className="msg-ai msg-md">{md}</div>;
}
