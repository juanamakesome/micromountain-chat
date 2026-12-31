"use client";

import {
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GitFork,
  Globe,
  Palette,
  Pencil,
  RotateCcw,
  Scissors,
  Shell,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { Message } from "@/lib/types";
import { Markdown } from "./Markdown";
import { useTheme } from "./ThemeProvider";

export function extractThinking(
  content: string,
  explicitThinking?: string | null
): { thinking: string; body: string } {
  const thinkParts: string[] = [];
  if (explicitThinking?.trim()) {
    thinkParts.push(explicitThinking.trim());
  }

  let body = content;
  const regex = /<think>([\s\S]*?)(?:<\/think>|$)/gi;
  body = body.replace(regex, (_, inner: string) => {
    if (inner.trim()) thinkParts.push(inner.trim());
    return "";
  });

  return {
    thinking: thinkParts.join("\n\n"),
    body: body.trim(),
  };
}

function formatMs(ms?: number | null): string | null {
  if (ms === null || ms === undefined) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export const MessageItem = memo(function MessageItem({
  message,
  assistantName,
  streaming = false,
  isLastAssistant = false,
  canBranch = false,
  canInspectThinking = false,
  thinkingActive = false,
  toolStatusLabel = "",
  disabled = false,
  onEditResend,
  onRegenerate,
  onFork,
  onOpenAttachmentInCanvas,
  onOpenMessageInCanvas,
  onOpenImageInDesign,
  onTweakImage,
  onRemoveImageBg,
}: {
  message: Message;
  assistantName?: string;
  streaming?: boolean;
  isLastAssistant?: boolean;
  canBranch?: boolean;
  canInspectThinking?: boolean;
  thinkingActive?: boolean;
  toolStatusLabel?: string;
  disabled?: boolean;
  onEditResend?: (messageId: string, newContent: string) => void;
  onRegenerate?: (messageId: string) => void;
  onFork?: (messageId: string) => void;
  onOpenAttachmentInCanvas?: (attachmentId: string) => void;
  onOpenMessageInCanvas?: (content: string) => void;
  onOpenImageInDesign?: (imageId: string, title?: string) => void;
  onTweakImage?: (imageId: string, title?: string) => void;
  onRemoveImageBg?: (attachmentId: string) => void;
}) {
  const { isRosey } = useTheme();
  const [showThinking, setShowThinking] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [lightbox, setLightbox] = useState<{
    id: string;
    url: string;
    filename: string;
  } | null>(null);
  const [liveThinkSec, setLiveThinkSec] = useState<number>(0);

  const isUser = message.role === "user";
  const { thinking, body } = isUser
    ? { thinking: "", body: message.content }
    : extractThinking(message.content, message.thinking);

  const isThinkingLive =
    streaming && !body && (Boolean(thinking) || Boolean(thinkingActive));

  useEffect(() => {
    if (!isThinkingLive) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      setLiveThinkSec((Date.now() - started) / 1000);
    }, 100);
    return () => window.clearInterval(timer);
  }, [isThinkingLive]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(body || message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const submitEdit = () => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditing(false);
    onEditResend?.(message.id, trimmed);
  };

  if (isUser) {
    return (
      <div className="group flex flex-col items-end gap-1">
        <div
          className={`max-w-[85%] space-y-2 px-4 py-3 text-[15px] text-ink ${
            isRosey
              ? "rounded-2xl rounded-tr-sm border border-[#e6c7cf] bg-gradient-to-br from-[#fae8ec] to-[#f4dce2] shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_16px_rgba(184,86,107,0.09)]"
              : "rounded-xl rounded-tr-sm border border-cab-edge bg-cab-hi shadow-md"
          }`}
        >
          {message.attachments && message.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {message.attachments.map((att) =>
                att.is_image ? (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() =>
                      setLightbox({
                        id: att.id,
                        url: `/api/files/${att.id}`,
                        filename: att.filename,
                      })
                    }
                    className="rosey-card-btn block overflow-hidden rounded-xl border border-cab-edge transition hover:border-alpine/70"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/files/${att.id}`}
                      alt={att.filename}
                      className="max-h-44 max-w-xs object-cover"
                    />
                  </button>
                ) : (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-xs text-ink/90"
                  >
                    <a
                      href={`/api/files/${att.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 hover:text-alpine"
                    >
                      <FileText className="h-3.5 w-3.5 text-alpine" />
                      <span className="max-w-[180px] truncate">{att.filename}</span>
                    </a>
                    {onOpenAttachmentInCanvas && !disabled && (
                      <button
                        type="button"
                        onClick={() => onOpenAttachmentInCanvas(att.id)}
                        title="Open in Document Canvas to edit"
                        className="ml-1 inline-flex items-center gap-0.5 rounded border border-alpine/40 bg-alpine/10 px-1.5 py-0.5 text-[10px] font-semibold text-alpine hover:bg-alpine/20"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                        Edit
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          )}

          {editing ? (
            <div className="min-w-[280px] space-y-2 sm:min-w-[420px]">
              <textarea
                autoFocus
                rows={3}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submitEdit();
                  if (e.key === "Escape") setEditing(false);
                }}
                className="mm-lcd w-full rounded-lg p-2.5 text-sm text-ink focus:border-alpine/70 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-md border border-cab-edge bg-lcd px-2.5 py-1 font-mono text-[11px] uppercase text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  className="rounded-md bg-alpine px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-room hover:brightness-110"
                >
                  Save &amp; Send
                </button>
              </div>
            </div>
          ) : (
            <div className="whitespace-pre-wrap leading-relaxed">{message.content}</div>
          )}
        </div>

        {!editing && !disabled && (
          <div className="flex items-center gap-1 opacity-80 transition md:opacity-0 md:group-hover:opacity-100">
            {onEditResend && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.content);
                  setEditing(true);
                }}
                title="Edit & resend"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-ink"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
            )}
            {canBranch && onFork && (
              <button
                type="button"
                onClick={() => onFork(message.id)}
                title="Fork conversation from here"
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-cyan"
              >
                <GitFork className="h-3 w-3" />
                Fork
              </button>
            )}
          </div>
        )}

        {/* Fullscreen Image Lightbox */}
        {lightbox && (
          <div
            onClick={() => setLightbox(null)}
            className={`fixed inset-0 z-50 flex flex-col items-center justify-center p-4 backdrop-blur-sm ${
              isRosey ? "bg-[#3c2831]/60" : "bg-black/85"
            }`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="mm-panel relative flex max-h-[90vh] max-w-[92vw] flex-col overflow-hidden rounded-xl"
            >
              <div className="flex items-center justify-between border-b border-cab-edge bg-cab px-3.5 py-2 font-mono text-xs text-muted">
                <span className="truncate">{lightbox.filename}</span>
                <div className="ml-4 flex items-center gap-2">
                  {onOpenImageInDesign && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenImageInDesign(lightbox.id, lightbox.filename);
                        setLightbox(null);
                      }}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-gold hover:bg-cab-hi"
                    >
                      <Palette className="h-3.5 w-3.5" />
                      Edit in Design
                    </button>
                  )}
                  {onRemoveImageBg && (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveImageBg(lightbox.id);
                        setLightbox(null);
                      }}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-alpine hover:bg-cab-hi"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      Remove BG
                    </button>
                  )}
                  <a
                    href={lightbox.url}
                    download={lightbox.filename}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-muted hover:bg-cab-hi hover:text-alpine"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Save
                  </a>
                  <button
                    type="button"
                    onClick={() => setLightbox(null)}
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-center overflow-auto bg-lcd p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={lightbox.url}
                  alt={lightbox.filename}
                  className="max-h-[80vh] max-w-[88vw] object-contain"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const thinkLabel = isThinkingLive
    ? `${isRosey ? "Thinking" : "Reasoning"}... ${liveThinkSec.toFixed(1)}s`
    : message.stats?.thinking_ms
      ? `Thought for ${formatMs(message.stats.thinking_ms)}`
      : isRosey
        ? "Thoughts"
        : "Reasoning trace";

  const statsParts: string[] = [];
  if (message.stats?.tok_per_sec) statsParts.push(`${message.stats.tok_per_sec} tok/s`);
  const ttft = formatMs(message.stats?.ttft_ms);
  if (ttft) statsParts.push(`${ttft} TTFT`);
  if (message.stats?.tokens) statsParts.push(`${message.stats.tokens} tok`);

  return (
    <div className="group flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted">
        <span
          className={
            isRosey ? "mm-led" : "inline-block h-1.5 w-1.5 rounded-full bg-alpine/80"
          }
        />
        <span className="font-semibold text-ink/90">{assistantName || "Assistant"}</span>
        {message.model && (
          <span className="rounded border border-cab-edge bg-cab px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-muted">
            {message.model}
          </span>
        )}
        {!streaming && statsParts.length > 0 && (
          <span className="ml-auto text-[10px] normal-case tracking-normal text-muted/80">
            {statsParts.join(" · ")}
          </span>
        )}
      </div>

      {message.sources && message.sources.length > 0 && (() => {
        const knowledgeCount = message.sources.filter((s) => s.kind === "knowledge").length;
        const webCount = message.sources.length - knowledgeCount;
        const headerLabel =
          knowledgeCount > 0 && webCount > 0
            ? isRosey
              ? `Sources (${knowledgeCount} docs · ${webCount} web)`
              : `SOURCES (${knowledgeCount} DOCS · ${webCount} WEB)`
            : knowledgeCount > 0
              ? isRosey
                ? `Knowledge Sources (${knowledgeCount})`
                : `KNOWLEDGE SOURCES (${knowledgeCount})`
              : isRosey
                ? `Web Sources (${webCount})`
                : `WEB SOURCES (${webCount})`;
        const HeaderIcon =
          knowledgeCount > 0 && webCount === 0
            ? BookOpen
            : isRosey
              ? Shell
              : Globe;
        return (
          <div
            className={
              isRosey
                ? "overflow-hidden rounded-2xl border border-[#cde9de] bg-[#effaf5]/75"
                : "rounded-lg border border-cab-edge bg-cab/70"
            }
          >
            <button
              type="button"
              onClick={() => setShowSources((v) => !v)}
              className="rosey-row-btn flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-xs text-cyan hover:brightness-110"
            >
              <HeaderIcon className="h-3.5 w-3.5" />
              <span>{headerLabel}</span>
              {showSources ? (
                <ChevronDown className="ml-auto h-3.5 w-3.5 text-muted" />
              ) : (
                <ChevronRight className="ml-auto h-3.5 w-3.5 text-muted" />
              )}
            </button>
            {showSources && (
              <div className="space-y-1.5 border-t border-cab-edge px-3 py-2.5">
                {message.sources.map((src, i) => {
                  const isKnowledge = src.kind === "knowledge";
                  return (
                    <a
                      key={`${src.url}-${src.locator || ""}-${i}`}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-xl border border-cab-edge/80 bg-lcd p-2.5 text-xs transition hover:border-cyan/60"
                    >
                      <div className="flex items-center gap-1.5 font-medium text-cyan">
                        {isKnowledge ? (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-alpine" />
                        ) : null}
                        <span className="truncate">{src.title}</span>
                        {src.locator && (
                          <span className="shrink-0 rounded border border-cab-edge bg-cab px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            {src.locator}
                          </span>
                        )}
                        <ExternalLink className="ml-auto h-3 w-3 shrink-0" />
                      </div>
                      {src.snippet && (
                        <p className="mt-1 line-clamp-2 text-muted">{src.snippet}</p>
                      )}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {canInspectThinking && thinking ? (
        <div
          className={
            isRosey
              ? "overflow-hidden rounded-2xl border border-[#dfd3ee] bg-[#f6f1fc]/80"
              : "rounded-lg border border-cab-edge bg-cab/50"
          }
        >
          <button
            type="button"
            onClick={() => setShowThinking((v) => !v)}
            className="rosey-row-btn flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-xs text-muted hover:text-ink"
          >
            {isRosey ? (
              <WandSparkles
                className={`h-3.5 w-3.5 text-[#8562b0] ${isThinkingLive ? "animate-pulse" : ""}`}
              />
            ) : (
              <Brain className={`h-3.5 w-3.5 text-cyan ${isThinkingLive ? "animate-pulse" : ""}`} />
            )}
            <span className="uppercase tracking-wider">{thinkLabel}</span>
            {showThinking ? (
              <ChevronDown className="ml-auto h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="ml-auto h-3.5 w-3.5" />
            )}
          </button>
          {showThinking && (
            <div className="whitespace-pre-wrap border-t border-cab-edge bg-lcd/70 px-3 py-2.5 font-mono text-xs leading-relaxed text-muted">
              {thinking}
            </div>
          )}
        </div>
      ) : !canInspectThinking && isThinkingLive ? (
        <div
          className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs ${
            isRosey
              ? "border-[#dfd3ee] bg-[#f6f1fc]/85 text-[#7c5ba6]"
              : "border-cab-edge bg-cab/60 text-muted"
          }`}
        >
          {isRosey ? (
            <WandSparkles className="h-3.5 w-3.5 animate-pulse text-[#8562b0]" />
          ) : (
            <Brain className="h-3.5 w-3.5 animate-pulse text-cyan" />
          )}
          <span className="uppercase tracking-wider">{thinkLabel}</span>
        </div>
      ) : null}

      {streaming && toolStatusLabel && (
        <div
          className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-xs ${
            isRosey
              ? "border-[#cde9de] bg-[#effaf5] text-[#227a5f]"
              : "border-cyan/40 bg-cyan/10 text-cyan"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 animate-pulse" />
          <span>{toolStatusLabel}</span>
        </div>
      )}

      <div className={`min-h-[1.25rem] ${streaming ? "mm-streaming" : ""}`}>
        {body ? (
          <Markdown
            content={body}
            streaming={streaming}
            onOpenImageInDesign={!disabled ? onOpenImageInDesign : undefined}
            onTweakImage={!disabled ? onTweakImage : undefined}
          />
        ) : streaming ? (
          isRosey ? (
            <span
              className="mm-led"
              style={{ animation: "rosey-plumbob-pulse 1.05s ease-in-out infinite" }}
            />
          ) : (
            <span
              className="inline-block h-4 w-2 rounded-[1px] bg-alpine shadow-[0_0_8px_rgba(108,232,43,0.75)]"
              style={{ animation: "mm-cursor-blink 0.9s infinite" }}
            />
          )
        ) : null}
      </div>

      {!streaming && (body || thinking) && (
        <div className="flex flex-wrap items-center gap-1 opacity-80 transition md:opacity-0 md:group-hover:opacity-100">
          <button
            type="button"
            onClick={copyMessage}
            className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-ink"
          >
            {copied ? (
              <Check className="h-3 w-3 text-alpine" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>

          {(() => {
            if (!body || disabled || (!onOpenImageInDesign && !onTweakImage)) return null;
            const m = /!\[([^\]]*)\]\(\/api\/files\/([a-zA-Z0-9-]+)\)/.exec(body);
            if (!m) return null;
            const [, altText, imgId] = m;
            return (
              <>
                {onTweakImage && (
                  <button
                    type="button"
                    onClick={() => onTweakImage(imgId, altText || undefined)}
                    title="Edit this exact image with AI (isolated from chat history)"
                    className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan hover:bg-cab"
                  >
                    <WandSparkles className="h-3 w-3" />
                    <span>Edit with AI</span>
                  </button>
                )}
                {onOpenImageInDesign && (
                  <button
                    type="button"
                    onClick={() => onOpenImageInDesign(imgId, altText || undefined)}
                    title="Open generated image in the visual Design Canvas"
                    className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-alpine hover:bg-cab"
                  >
                    <Palette className="h-3 w-3" />
                    <span>Edit in Design</span>
                  </button>
                )}
              </>
            );
          })()}

          {body && !disabled && onOpenMessageInCanvas && (
            <button
              type="button"
              onClick={() => onOpenMessageInCanvas(body)}
              title="Open this reply in the Document Canvas to edit & export"
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-alpine"
            >
              <FileText className="h-3 w-3" />
              <span>Edit as Doc</span>
            </button>
          )}

          {isLastAssistant && !disabled && onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(message.id)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-alpine"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Regenerate</span>
            </button>
          )}

          {canBranch && !disabled && onFork && (
            <button
              type="button"
              onClick={() => onFork(message.id)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:bg-cab hover:text-cyan"
            >
              <GitFork className="h-3 w-3" />
              <span>Fork</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
