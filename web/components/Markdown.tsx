"use client";

import { Check, Code2, Copy, Download, ExternalLink, Eye, Palette, Wand2 } from "lucide-react";
import { isValidElement, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { buildSandboxedPreviewDoc, isSafeImageUrl, isSafeLinkUrl } from "@/lib/urlSafety";
import { useTheme } from "./ThemeProvider";

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

function CodeBlock({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"code">) {
  const { isRosey } = useTheme();
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const match = /language-([\w-]+)/.exec(className || "");
  const lang = (match?.[1] || "").toLowerCase();
  const codeText = extractText(children).replace(/\n$/, "");
  const isBlock = Boolean(match) || codeText.includes("\n");

  if (!isBlock) {
    return (
      <code
        className="rounded border border-cab-edge/80 bg-cab px-1.5 py-0.5 font-mono text-[0.84em] text-alpine"
        {...props}
      >
        {children}
      </code>
    );
  }

  const canPreview = lang === "html" || lang === "svg";
  const svgBg = isRosey ? "#f9f3e5" : "#080c10";
  const svgFg = isRosey ? "#3c2831" : "#e6edf5";
  const previewDoc = buildSandboxedPreviewDoc(lang, codeText, svgBg, svgFg);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-lg border border-cab-edge bg-lcd shadow-inner">
      <div className="flex items-center justify-between border-b border-cab-edge bg-cab px-3 py-1.5 font-mono text-[11px] text-muted">
        <span className="uppercase tracking-wider">{lang || "code"}</span>
        <div className="flex items-center gap-1.5">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 transition ${
                showPreview
                  ? "bg-alpine/15 text-alpine"
                  : "text-muted hover:bg-cab-hi hover:text-ink"
              }`}
            >
              {showPreview ? (
                <>
                  <Code2 className="h-3.5 w-3.5" />
                  <span>CODE</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>PREVIEW</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted transition hover:bg-cab-hi hover:text-ink"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-alpine" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copied ? "COPIED" : "COPY"}</span>
          </button>
        </div>
      </div>

      {showPreview && canPreview ? (
        <div className="bg-white">
          <iframe
            title={`${lang} preview`}
            sandbox="allow-scripts"
            srcDoc={previewDoc}
            className="h-80 w-full border-0"
          />
        </div>
      ) : (
        <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed">
          <code className={`${className || ""} font-mono`} {...props}>
            {children}
          </code>
        </pre>
      )}
    </div>
  );
}

export function Markdown({
  content,
  streaming = false,
  onOpenImageInDesign,
  onTweakImage,
}: {
  content: string;
  streaming?: boolean;
  onOpenImageInDesign?: (imageId: string, caption?: string) => void;
  onTweakImage?: (imageId: string, caption?: string) => void;
}) {
  return (
    <div className="prose-chat text-[15px] text-ink">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={streaming ? [] : [[rehypeHighlight, { ignoreMissing: true }]]}
        components={{
          code: CodeBlock,
          pre: ({ children }) => <>{children}</>,
          a: ({ href, children, ...props }) => {
            if (!isSafeLinkUrl(href)) {
              return <span className="text-muted">{children}</span>;
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
                {children}
              </a>
            );
          },
          img: ({ src, alt, ...props }) => {
            const url = typeof src === "string" ? src.trim() : "";
            if (!url) return null;
            const caption = typeof alt === "string" ? alt : undefined;
            if (!isSafeImageUrl(url)) {
              if (isSafeLinkUrl(url)) {
                return (
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="my-1 inline-flex items-center gap-1.5 rounded-md border border-cab-edge bg-cab px-2 py-0.5 font-mono text-xs text-cyan hover:border-cyan/60"
                    title="External image blocked from auto-loading for privacy"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="max-w-[320px] truncate">{caption || url}</span>
                  </a>
                );
              }
              return null;
            }
            const fileMatch = /^\/api\/files\/([a-zA-Z0-9-]+)$/.exec(url);
            const fileId = fileMatch?.[1] || null;
            return (
              <span className="group/img relative my-3 inline-block max-w-full overflow-hidden rounded-xl border border-cab-edge bg-lcd shadow-md">
                <a href={url} target="_blank" rel="noopener noreferrer" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={caption || "Generated image"}
                    className="block max-h-[480px] max-w-full object-contain"
                    {...props}
                  />
                </a>
                <span className="absolute right-2 top-2 flex items-center gap-1.5 opacity-90 transition md:opacity-0 md:group-hover/img:opacity-100">
                  {fileId && onTweakImage && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onTweakImage(fileId, caption);
                      }}
                      title="Edit this exact image with AI (isolated from chat history)"
                      className="inline-flex items-center gap-1 rounded-md border border-cyan/60 bg-cab/95 px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan backdrop-blur-sm transition hover:bg-cyan hover:text-room"
                    >
                      <Wand2 className="h-3 w-3" />
                      Edit with AI
                    </button>
                  )}
                  {fileId && onOpenImageInDesign && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenImageInDesign(fileId, caption);
                      }}
                      title="Open this image in the visual Design Canvas"
                      className="inline-flex items-center gap-1 rounded-md border border-alpine/60 bg-cab/95 px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-alpine backdrop-blur-sm transition hover:bg-alpine hover:text-room"
                    >
                      <Palette className="h-3 w-3" />
                      Edit in Design
                    </button>
                  )}
                  <a
                    href={url}
                    download
                    title="Download image"
                    className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-cab/90 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-ink backdrop-blur-sm transition hover:border-alpine/70 hover:text-alpine"
                  >
                    <Download className="h-3 w-3" />
                    Save
                  </a>
                </span>
              </span>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
