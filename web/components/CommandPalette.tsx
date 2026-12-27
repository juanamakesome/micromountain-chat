"use client";

import {
  Download,
  FileText,
  Flower2,
  Ghost,
  Heart,
  MessageSquare,
  MoonStar,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Conversation } from "@/lib/types";
import { useTheme } from "./ThemeProvider";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  kind: "action" | "chat";
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  conversations,
  hasActiveConv,
  temporaryMode,
  onSelectConversation,
  onNewChat,
  onToggleTemp,
  onExport,
  onOpenDocs,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  hasActiveConv: boolean;
  temporaryMode: boolean;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onToggleTemp: () => void;
  onExport: () => void;
  onOpenDocs?: () => void;
  onOpenSettings: () => void;
}) {
  const { isRosey } = useTheme();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: "act-new",
        label: "New Chat",
        hint: "Action",
        kind: "action",
        onSelect: () => {
          onNewChat();
          onClose();
        },
      },
      {
        id: "act-temp",
        label: temporaryMode ? "Exit Temporary Chat" : "Start Temporary (Incognito) Chat",
        hint: "Not saved",
        kind: "action",
        onSelect: () => {
          onToggleTemp();
          onClose();
        },
      },
      ...(hasActiveConv
        ? [
            {
              id: "act-export",
              label: "Export Current Chat as Markdown",
              hint: ".md",
              kind: "action" as const,
              onSelect: () => {
                onExport();
                onClose();
              },
            },
          ]
        : []),
      ...(onOpenDocs
        ? [
            {
              id: "act-docs",
              label: "Open Document & Spreadsheet Studio",
              hint: "Docs",
              kind: "action" as const,
              onSelect: () => {
                onOpenDocs();
                onClose();
              },
            },
          ]
        : []),
      {
        id: "act-settings",
        label: "Open Settings",
        hint: "/settings",
        kind: "action",
        onSelect: () => {
          onOpenSettings();
          onClose();
        },
      },
    ];

    const chats: PaletteItem[] = conversations.map((c) => ({
      id: `conv-${c.id}`,
      label: c.title,
      hint: c.model || "Chat",
      kind: "chat",
      onSelect: () => {
        onSelectConversation(c.id);
        onClose();
      },
    }));

    const q = query.trim().toLowerCase();
    const combined = [...actions, ...chats];
    if (!q) return combined.slice(0, 14);
    return combined
      .filter((it) => it.label.toLowerCase().includes(q) || (it.hint || "").toLowerCase().includes(q))
      .slice(0, 14);
  }, [
    query,
    conversations,
    hasActiveConv,
    temporaryMode,
    onNewChat,
    onToggleTemp,
    onExport,
    onOpenDocs,
    onOpenSettings,
    onSelectConversation,
    onClose,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && items[selectedIdx]) {
        e.preventDefault();
        items[selectedIdx].onSelect();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, selectedIdx, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-50 flex items-start justify-center px-4 pt-20 backdrop-blur-sm ${
        isRosey ? "bg-[#3c2831]/35" : "bg-black/70"
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mm-panel w-full max-w-lg overflow-hidden rounded-xl"
      >
        <div className="flex items-center gap-2.5 border-b border-cab-edge bg-lcd px-3.5 py-3">
          <Search className="h-4 w-4 text-alpine" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a chat or run an action..."
            className="w-full bg-transparent font-mono text-xs text-ink placeholder-muted/60 focus:outline-none"
          />
          <kbd className="rounded border border-cab-edge bg-cab px-1.5 py-0.5 font-mono text-[10px] text-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 && (
            <p className="py-6 text-center font-mono text-xs text-muted">No matches</p>
          )}
          {items.map((item, idx) => {
            const active = idx === selectedIdx;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={item.onSelect}
                className={`rosey-row-btn flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition ${
                  active
                    ? "bg-alpine/15 text-ink"
                    : "text-muted hover:bg-cab-hi hover:text-ink"
                }`}
              >
                {item.id === "act-new" ? (
                  isRosey ? (
                    <Flower2 className="h-3.5 w-3.5 text-alpine" />
                  ) : (
                    <Plus className="h-3.5 w-3.5 text-alpine" />
                  )
                ) : item.id === "act-temp" ? (
                  isRosey ? (
                    <MoonStar className="h-3.5 w-3.5 text-[#7d5ba6]" />
                  ) : (
                    <Ghost className="h-3.5 w-3.5 text-cyan" />
                  )
                ) : item.id === "act-export" ? (
                  <Download className="h-3.5 w-3.5 text-cyan" />
                ) : item.id === "act-docs" ? (
                  <FileText className="h-3.5 w-3.5 text-alpine" />
                ) : item.id === "act-settings" ? (
                  <Settings className="h-3.5 w-3.5 text-muted" />
                ) : isRosey ? (
                  <Heart className="h-3.5 w-3.5 shrink-0 text-alpine/75" />
                ) : (
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                )}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.hint && (
                  <span className="shrink-0 font-mono text-[10px] text-muted">{item.hint}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
