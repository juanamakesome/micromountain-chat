"use client";

import {
  Bold,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Palette,
  Pencil,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Table,
  Trash2,
  Undo2,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { computeLineDiff } from "@/lib/csv";
import { exportDesignPdf, exportDesignPng, parseDesignScene } from "@/lib/design";
import type {
  DocKind,
  DocumentRecord,
  DocumentSummary,
  DocumentVersion,
  ExportFormat,
} from "@/lib/types";
import { DesignEditor, DesignPreview } from "./DesignEditor";
import { Markdown } from "./Markdown";
import { SpreadsheetEditor } from "./SpreadsheetEditor";
import { useTheme } from "./ThemeProvider";

const DOC_QUICK_ACTIONS = [
  {
    label: "Polish",
    prompt: "Polish this document to improve clarity, flow, and tone while keeping all key details.",
  },
  {
    label: "Fix grammar",
    prompt: "Proofread and fix all grammar, spelling, and punctuation issues without changing my voice.",
  },
  {
    label: "Shorten",
    prompt: "Tighten and shorten this document so it is clearer and more concise.",
  },
  {
    label: "More formal",
    prompt: "Rewrite this document in a polished, professional business tone.",
  },
  {
    label: "Friendlier",
    prompt: "Make the tone warmer, friendlier, and easier to read.",
  },
];

const SHEET_QUICK_ACTIONS = [
  {
    label: "Clean & format",
    prompt: "Clean up this spreadsheet: standardize formatting, fix obvious typos, and keep all columns tidy.",
  },
  {
    label: "Add totals",
    prompt: "Add a summary/Totals row at the bottom for any numeric columns in this spreadsheet.",
  },
  {
    label: "Sort A-Z",
    prompt: "Sort the data rows alphabetically by the first column while keeping the header row at the top.",
  },
  {
    label: "Summarize",
    prompt: "Summarize the key patterns, totals, and takeaways from this spreadsheet (without modifying the sheet).",
  },
];

const DESIGN_QUICK_ACTIONS = [
  {
    label: "Punchier headline",
    prompt: "Make the headline and badge copy catchier and more eye-catching while keeping the same layout.",
  },
  {
    label: "Cozy palette",
    prompt: "Restyle this design with a warm cream, dusty rose, and sage green palette.",
  },
  {
    label: "Dark emerald & gold",
    prompt: "Restyle this design with a sleek dark forest green and gold dispensary aesthetic.",
  },
  {
    label: "Cleaner layout",
    prompt: "Rebalance the spacing, font sizes, and alignment of all layers so it looks crisp and uncluttered.",
  },
];

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return iso.slice(0, 10);
}

export function DocumentCanvas({
  open,
  onClose,
  documents,
  activeDoc,
  aiEditing = false,
  streaming = false,
  imageGenEnabled = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSelectDoc,
  onCreateDoc,
  onImportFile,
  onDocChange,
  onSaveSnapshot,
  onDeleteDoc,
  onRestoreDoc,
  onRunAiPrompt,
  onSelectExcerpt,
  onOpenImageInDesign,
}: {
  open: boolean;
  onClose: () => void;
  documents: DocumentSummary[];
  activeDoc: DocumentRecord | null;
  aiEditing?: boolean;
  streaming?: boolean;
  imageGenEnabled?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onSelectDoc: (docId: string | null) => Promise<void> | void;
  onCreateDoc: (kind: DocKind) => Promise<void>;
  onImportFile: (file: File) => Promise<void>;
  onDocChange: (patch: { title?: string; content?: string }) => void;
  onSaveSnapshot: () => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onRestoreDoc: (doc: DocumentRecord) => void;
  onRunAiPrompt: (instruction: string, selection?: string) => void;
  onSelectExcerpt: (excerpt: string) => void;
  onOpenImageInDesign?: (imageId: string, title?: string) => Promise<void> | void;
}) {
  const { isRosey } = useTheme();
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [sheetView, setSheetView] = useState<"grid" | "csv">("grid");
  const [exportOpen, setExportOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<DocumentVersion | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savingSnap, setSavingSnap] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [selectionText, setSelectionText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const docImageInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectionText("");
    setHistoryOpen(false);
    setSelectedVersion(null);
    setExportOpen(false);
    setLocalError(null);
  }, [activeDoc?.id]);

  // Global Ctrl/Cmd+Z & Ctrl/Cmd+Shift+Z undo/redo when Canvas is open (outside raw text inputs)
  useEffect(() => {
    if (!open || !activeDoc) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey && canUndo) {
        e.preventDefault();
        onUndo?.();
      } else if (((key === "z" && e.shiftKey) || key === "y") && canRedo) {
        e.preventDefault();
        onRedo?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, activeDoc, canUndo, canRedo, onUndo, onRedo]);

  // Close export popover when clicking outside
  useEffect(() => {
    if (!exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [exportOpen]);

  const loadVersions = useCallback(async () => {
    if (!activeDoc) return;
    setLoadingVersions(true);
    try {
      const list = await api.listDocumentVersions(activeDoc.id);
      setVersions(list);
      setSelectedVersion(list[1] || list[0] || null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Could not load version history");
    } finally {
      setLoadingVersions(false);
    }
  }, [activeDoc]);

  const toggleHistory = async () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    setExportOpen(false);
    await loadVersions();
  };

  const handleRestore = async (ver: DocumentVersion) => {
    if (!activeDoc || restoring) return;
    setRestoring(true);
    try {
      const restored = await api.restoreDocumentVersion(activeDoc.id, ver.id);
      onRestoreDoc(restored);
      setHistoryOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Could not restore version");
    } finally {
      setRestoring(false);
    }
  };

  const handleImportFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    setLocalError(null);
    try {
      await onImportFile(files[0]);
      setLibraryOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Could not import file");
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const handleCopy = async () => {
    if (!activeDoc) return;
    try {
      await navigator.clipboard.writeText(activeDoc.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleExport = (fmt: ExportFormat) => {
    if (!activeDoc) return;
    setExportOpen(false);
    const url = api.exportDocumentUrl(activeDoc.id, fmt);
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleInsertDocImage = async (file: File) => {
    if (!activeDoc || activeDoc.kind !== "doc") return;
    setLocalError(null);
    try {
      const att = await api.uploadFile(file);
      const caption = file.name.replace(/\.[^.]+$/, "") || "Image";
      const snippet = `\n![${caption}](/api/files/${att.id})\n`;
      if (editorRef.current) {
        const el = editorRef.current;
        const pos = el.selectionStart ?? activeDoc.content.length;
        const next = activeDoc.content.slice(0, pos) + snippet + activeDoc.content.slice(pos);
        onDocChange({ content: next });
      } else {
        onDocChange({ content: activeDoc.content + snippet });
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Could not insert image");
    }
  };

  const handleSaveClick = async () => {
    setSavingSnap(true);
    try {
      await onSaveSnapshot();
    } finally {
      setSavingSnap(false);
    }
  };

  const applyFormat = (before: string, after = "", placeholder = "text") => {
    if (!activeDoc || !editorRef.current) return;
    const el = editorRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = activeDoc.content.slice(start, end) || placeholder;
    const next =
      activeDoc.content.slice(0, start) + before + selected + after + activeDoc.content.slice(end);
    onDocChange({ content: next });
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    }, 0);
  };

  const handleTextareaSelect = () => {
    const el = editorRef.current;
    if (!el || !activeDoc) return;
    const sel = activeDoc.content.slice(el.selectionStart, el.selectionEnd).trim();
    setSelectionText(sel.length >= 3 ? sel : "");
  };

  const wordCount = useMemo(() => {
    if (!activeDoc) return 0;
    const t = activeDoc.content.trim();
    return t ? t.split(/\s+/).length : 0;
  }, [activeDoc]);

  const diffLines = useMemo(() => {
    if (!activeDoc || !selectedVersion) return [];
    return computeLineDiff(selectedVersion.content, activeDoc.content);
  }, [activeDoc, selectedVersion]);

  if (!open) return null;

  const quickActions =
    activeDoc?.kind === "sheet"
      ? SHEET_QUICK_ACTIONS
      : activeDoc?.kind === "design"
        ? DESIGN_QUICK_ACTIONS
        : DOC_QUICK_ACTIONS;

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        handleImportFiles(e.dataTransfer.files);
      }}
      className={`fixed inset-0 z-40 flex flex-col border-l border-cab-edge bg-room lg:static lg:z-auto lg:w-[48%] lg:min-w-[440px] lg:max-w-[760px] ${
        dragActive ? "ring-2 ring-inset ring-alpine" : ""
      }`}
    >
      <input
        ref={importInputRef}
        type="file"
        accept=".docx,.xlsx,.csv,.tsv,.pdf,.md,.markdown,.txt"
        className="hidden"
        onChange={(e) => handleImportFiles(e.target.files)}
      />
      <input
        ref={docImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleInsertDocImage(f);
          e.target.value = "";
        }}
      />

      {/* Top Canvas Header */}
      <div className="flex items-center gap-2 border-b border-cab-edge bg-cab px-3 py-2.5">
        <button
          type="button"
          onClick={() => setLibraryOpen((v) => !v)}
          title="Switch or manage documents"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
            isRosey
              ? libraryOpen
                ? "border-[#d98c9e] bg-[#fae1e7] text-[#a5455a]"
                : "border-[#eed1d8] bg-[#fdf0f3] text-[#b8566b] hover:bg-[#fae3e9]"
              : libraryOpen
                ? "border-alpine/60 bg-alpine/15 text-alpine"
                : "border-cab-edge bg-lcd text-ink hover:border-alpine/50"
          }`}
        >
          {activeDoc?.kind === "sheet" ? (
            <FileSpreadsheet className="h-3.5 w-3.5" />
          ) : activeDoc?.kind === "design" ? (
            <Palette className="h-3.5 w-3.5" />
          ) : (
            <FileText className="h-3.5 w-3.5" />
          )}
          <span className="font-semibold">Docs</span>
          <span className="rounded-full bg-alpine/15 px-1.5 py-0.2 text-[10px] text-alpine">
            {documents.length}
          </span>
          <ChevronDown className="h-3 w-3 opacity-70" />
        </button>

        {activeDoc ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="text"
              value={activeDoc.title}
              onChange={(e) => onDocChange({ title: e.target.value })}
              placeholder="Document title..."
              className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold text-ink hover:border-cab-edge focus:border-alpine/60 focus:bg-lcd focus:outline-none"
            />
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                aiEditing
                  ? "animate-pulse border-alpine/60 bg-alpine/15 text-alpine"
                  : "border-cab-edge bg-lcd text-muted"
              }`}
            >
              {aiEditing ? "AI editing..." : `v${activeDoc.version}`}
            </span>
          </div>
        ) : (
          <div className="min-w-0 flex-1 font-display text-xs tracking-wider text-muted">
            {isRosey ? "Document Studio" : "DOCUMENT CANVAS"}
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {activeDoc && (
            <>
              <button
                type="button"
                disabled={!canUndo || aiEditing}
                onClick={() => onUndo?.()}
                title="Undo (Ctrl+Z)"
                className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink disabled:opacity-30"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo || aiEditing}
                onClick={() => onRedo?.()}
                title="Redo (Ctrl+Shift+Z)"
                className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink disabled:opacity-30"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={savingSnap || aiEditing}
                onClick={handleSaveClick}
                title="Save version snapshot (Ctrl+S)"
                className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={toggleHistory}
                title="Version history & rollback"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                  historyOpen
                    ? "border-alpine/60 bg-alpine/15 text-alpine"
                    : "border-cab-edge bg-lcd text-muted hover:text-ink"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">History</span>
              </button>

              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setExportOpen((v) => !v)}
                  title="Download / Export document"
                  className={
                    isRosey
                      ? "inline-flex items-center gap-1 rounded-full bg-alpine px-2.5 py-1.5 text-xs font-semibold text-room transition hover:brightness-105"
                      : "inline-flex items-center gap-1 rounded-lg bg-alpine px-2.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-room transition hover:brightness-110"
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Export</span>
                </button>
                {exportOpen && (
                  <div className="mm-panel absolute right-0 top-full z-30 mt-1.5 w-48 overflow-hidden rounded-xl p-1.5 shadow-xl">
                    <div className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-muted">
                      Download as
                    </div>
                    {activeDoc.kind === "design" ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            setExportOpen(false);
                            await exportDesignPng(
                              parseDesignScene(activeDoc.content),
                              activeDoc.title
                            );
                          }}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <Palette className="h-3.5 w-3.5 text-alpine" />
                          <span>PNG Image (.png)</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setExportOpen(false);
                            await exportDesignPdf(
                              parseDesignScene(activeDoc.content),
                              activeDoc.title
                            );
                          }}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-danger" />
                          <span>Print PDF (.pdf)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("json")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-muted" />
                          <span>Scene JSON (.json)</span>
                        </button>
                      </>
                    ) : activeDoc.kind === "doc" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleExport("docx")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-alpine" />
                          <span>Word (.docx)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("pdf")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-danger" />
                          <span>PDF (.pdf)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("md")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-cyan" />
                          <span>Markdown (.md)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("txt")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-muted" />
                          <span>Plain text (.txt)</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleExport("xlsx")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-alpine" />
                          <span>Excel (.xlsx)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("csv")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <Table className="h-3.5 w-3.5 text-cyan" />
                          <span>CSV (.csv)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("pdf")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-danger" />
                          <span>PDF (.pdf)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport("docx")}
                          className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                        >
                          <FileText className="h-3.5 w-3.5 text-muted" />
                          <span>Word table (.docx)</span>
                        </button>
                      </>
                    )}
                    <div className="my-1 border-t border-cab-edge/70" />
                    <button
                      type="button"
                      onClick={() => {
                        handleCopy();
                        setExportOpen(false);
                      }}
                      className="rosey-row-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted hover:bg-cab-hi hover:text-ink"
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-alpine" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copied ? "Copied!" : "Copy contents"}</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            title="Close document panel"
            className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Document Library Popover Drawer */}
      {libraryOpen && (
        <div className="border-b border-cab-edge bg-cab/95 p-3 shadow-lg">
          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                await onCreateDoc("doc");
                setLibraryOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-alpine/50 bg-alpine/12 px-2.5 py-1.5 font-mono text-xs font-medium text-alpine hover:bg-alpine/20"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              New Doc
            </button>
            <button
              type="button"
              onClick={async () => {
                await onCreateDoc("sheet");
                setLibraryOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan/50 bg-cyan/12 px-2.5 py-1.5 font-mono text-xs font-medium text-cyan hover:bg-cyan/20"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              New Sheet
            </button>
            <button
              type="button"
              onClick={async () => {
                await onCreateDoc("design");
                setLibraryOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gold/50 bg-gold/12 px-2.5 py-1.5 font-mono text-xs font-medium text-gold hover:bg-gold/20"
            >
              <Palette className="h-3.5 w-3.5" />
              New Design
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cab-edge bg-lcd px-2.5 py-1.5 font-mono text-xs text-ink hover:border-alpine/60 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {importing ? "Importing..." : "Import File"}
            </button>
          </div>

          <div className="max-h-52 space-y-1 overflow-y-auto">
            {documents.length === 0 ? (
              <p className="py-3 text-center font-mono text-xs text-muted">
                No documents yet. Create one or import a Word, Excel, CSV, or PDF file.
              </p>
            ) : (
              documents.map((doc) => {
                const selected = activeDoc?.id === doc.id;
                return (
                  <div
                    key={doc.id}
                    className={`group flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                      selected
                        ? "border-alpine/60 bg-alpine/12 text-ink"
                        : "border-transparent bg-lcd/60 text-muted hover:border-cab-edge hover:text-ink"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await onSelectDoc(doc.id);
                        setLibraryOpen(false);
                      }}
                      className="rosey-row-btn flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {doc.kind === "sheet" ? (
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-cyan" />
                      ) : doc.kind === "design" ? (
                        <Palette className="h-3.5 w-3.5 shrink-0 text-gold" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-alpine" />
                      )}
                      <span className="truncate font-medium text-ink">{doc.title}</span>
                      <span className="ml-auto shrink-0 font-mono text-[10px] text-muted">
                        v{doc.version} · {formatRelativeTime(doc.updated_at)}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Delete document"
                      onClick={() => onDeleteDoc(doc.id)}
                      className="rounded p-1 text-muted/70 opacity-80 hover:text-danger md:opacity-0 md:group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {localError && (
        <div className="flex items-center justify-between border-b border-danger/40 bg-danger/10 px-3 py-1.5 font-mono text-xs text-red-300">
          <span>{localError}</span>
          <button type="button" onClick={() => setLocalError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Empty Launcher State */}
      {!activeDoc ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-6 text-center">
          <div className="mm-panel w-full max-w-md space-y-4 rounded-2xl p-6">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-alpine/30 bg-alpine/12 text-alpine">
              {isRosey ? <WandSparkles className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-ink">
                {isRosey ? "Docs, Sheets & Design Studio" : "DOCUMENT & DESIGN CANVAS"}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Edit Word docs, Excel sheets, PDFs, or promo graphics side-by-side with the
                assistant — remove backgrounds, style layouts, and export to{" "}
                <span className="font-mono text-ink">.docx</span>,{" "}
                <span className="font-mono text-ink">.xlsx</span>,{" "}
                <span className="font-mono text-ink">.pdf</span>, or{" "}
                <span className="font-mono text-ink">.png</span>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => onCreateDoc("doc")}
                className="rosey-card-btn flex flex-col items-center gap-1.5 rounded-xl border border-cab-edge bg-lcd p-3 text-xs font-medium text-ink transition hover:border-alpine/60 hover:bg-cab-hi"
              >
                <FilePlus2 className="h-5 w-5 text-alpine" />
                <span>New Doc</span>
              </button>
              <button
                type="button"
                onClick={() => onCreateDoc("sheet")}
                className="rosey-card-btn flex flex-col items-center gap-1.5 rounded-xl border border-cab-edge bg-lcd p-3 text-xs font-medium text-ink transition hover:border-cyan/60 hover:bg-cab-hi"
              >
                <FileSpreadsheet className="h-5 w-5 text-cyan" />
                <span>New Sheet</span>
              </button>
              <button
                type="button"
                onClick={() => onCreateDoc("design")}
                className="rosey-card-btn flex flex-col items-center gap-1.5 rounded-xl border border-cab-edge bg-lcd p-3 text-xs font-medium text-ink transition hover:border-gold/60 hover:bg-cab-hi"
              >
                <Palette className="h-5 w-5 text-gold" />
                <span>New Design</span>
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                className="rosey-card-btn flex flex-col items-center gap-1.5 rounded-xl border border-cab-edge bg-lcd p-3 text-xs font-medium text-ink transition hover:border-alpine/60 hover:bg-cab-hi disabled:opacity-50"
              >
                <Upload className="h-5 w-5 text-muted" />
                <span>{importing ? "Opening..." : "Upload File"}</span>
              </button>
            </div>

            <p className="font-mono text-[10px] text-muted">
              Supports .docx · .xlsx · .csv · .pdf · .md · .txt (or drag &amp; drop here)
            </p>

            {documents.length > 0 && (
              <div className="border-t border-cab-edge/70 pt-3 text-left">
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-muted">
                  Recent Documents
                </div>
                <div className="max-h-44 space-y-1 overflow-y-auto">
                  {documents.slice(0, 8).map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => onSelectDoc(doc.id)}
                      className="rosey-row-btn flex w-full items-center gap-2 rounded-lg border border-cab-edge/60 bg-lcd/80 px-2.5 py-2 text-left text-xs text-ink transition hover:border-alpine/60"
                    >
                      {doc.kind === "sheet" ? (
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-cyan" />
                      ) : doc.kind === "design" ? (
                        <Palette className="h-3.5 w-3.5 shrink-0 text-gold" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-alpine" />
                      )}
                      <span className="truncate font-medium">{doc.title}</span>
                      <span className="ml-auto shrink-0 font-mono text-[10px] text-muted">
                        v{doc.version} · {formatRelativeTime(doc.updated_at)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : historyOpen ? (
        /* Version History & Diff View */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-cab-edge bg-cab/60 px-3 py-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-alpine">
              Version History ({versions.length})
            </span>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="rounded-md border border-cab-edge bg-lcd px-2.5 py-1 font-mono text-[11px] text-muted hover:text-ink"
            >
              Back to Editor
            </button>
          </div>
          {loadingVersions ? (
            <div className="p-6 text-center font-mono text-xs text-muted">Loading versions...</div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-cab-edge sm:grid-cols-[200px_1fr] sm:divide-x sm:divide-y-0">
              <div className="space-y-1 overflow-y-auto p-2">
                {versions.map((ver) => {
                  const picked = selectedVersion?.id === ver.id;
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => setSelectedVersion(ver)}
                      className={`rosey-row-btn block w-full rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                        picked
                          ? "border-alpine/60 bg-alpine/12 text-ink"
                          : "border-transparent bg-lcd/50 text-muted hover:border-cab-edge hover:text-ink"
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="font-semibold text-ink">v{ver.version}</span>
                        <span className="rounded bg-cab px-1.5 py-0.5 text-[9px] uppercase text-muted">
                          {ver.author}
                        </span>
                      </div>
                      {ver.summary && (
                        <p className="mt-1 truncate text-[11px] text-muted">{ver.summary}</p>
                      )}
                      <p className="mt-0.5 font-mono text-[10px] text-muted/70">
                        {formatRelativeTime(ver.created_at)}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="flex min-h-0 flex-col overflow-hidden">
                {selectedVersion ? (
                  <>
                    <div className="flex items-center justify-between border-b border-cab-edge bg-cab/40 px-3 py-2">
                      <div className="font-mono text-[11px] text-muted">
                        Comparing <span className="text-ink">v{selectedVersion.version}</span> →{" "}
                        <span className="text-alpine">current (v{activeDoc.version})</span>
                      </div>
                      {selectedVersion.version !== activeDoc.version && (
                        <button
                          type="button"
                          disabled={restoring}
                          onClick={() => handleRestore(selectedVersion)}
                          className="inline-flex items-center gap-1 rounded-md bg-alpine px-2.5 py-1 font-mono text-[11px] font-bold text-room hover:brightness-110 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {restoring ? "Restoring..." : `Restore v${selectedVersion.version}`}
                        </button>
                      )}
                    </div>
                    {activeDoc.kind === "design" ? (
                      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-room/80 p-4">
                        <DesignPreview value={selectedVersion.content} />
                      </div>
                    ) : (
                      <div className="flex-1 overflow-auto bg-lcd/60 p-3 font-mono text-xs leading-relaxed">
                        {diffLines.map((line, i) => (
                          <div
                            key={i}
                            className={`whitespace-pre-wrap px-2 py-0.5 ${
                              line.type === "add"
                                ? "bg-alpine/15 text-ink"
                                : line.type === "remove"
                                  ? "bg-danger/15 text-muted line-through"
                                  : "text-muted/85"
                            }`}
                          >
                            <span className="mr-2 inline-block w-3 select-none opacity-70">
                              {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "}
                            </span>
                            {line.text || " "}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-6 text-center font-mono text-xs text-muted">
                    Select a version to inspect changes.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Main Editor & Preview Area */
        <>
          {/* Mode + Formatting + Quick AI Actions Toolbar */}
          <div className="space-y-2 border-b border-cab-edge bg-cab/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeDoc.kind === "doc" ? (
                <>
                  <div className="inline-flex rounded-lg border border-cab-edge bg-lcd p-0.5">
                    <button
                      type="button"
                      onClick={() => setViewMode("edit")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] transition ${
                        viewMode === "edit"
                          ? "bg-alpine/18 font-semibold text-alpine"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Pencil className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("preview")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] transition ${
                        viewMode === "preview"
                          ? "bg-alpine/18 font-semibold text-alpine"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      Preview
                    </button>
                  </div>

                  {(() => {
                    if (!onOpenImageInDesign) return null;
                    const m = /!\[([^\]]*)\]\(\/api\/files\/([a-zA-Z0-9-]+)\)/.exec(
                      activeDoc.content
                    );
                    if (!m) return null;
                    const [, altText, imgId] = m;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenImageInDesign(imgId, altText || activeDoc.title)
                        }
                        title="Open this image in the visual Design Canvas"
                        className="inline-flex items-center gap-1 rounded-md border border-gold/50 bg-gold/12 px-2 py-1 font-mono text-[11px] font-semibold text-gold hover:bg-gold/20"
                      >
                        <Palette className="h-3 w-3" />
                        Open in Design
                      </button>
                    );
                  })()}

                  {viewMode === "edit" && !aiEditing && (
                    <div className="flex flex-wrap items-center gap-0.5 border-l border-cab-edge/80 pl-2">
                      <button
                        type="button"
                        title="Heading 1"
                        onClick={() => applyFormat("# ", "", "Heading")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Heading1 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Heading 2"
                        onClick={() => applyFormat("## ", "", "Subheading")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Heading2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Bold"
                        onClick={() => applyFormat("**", "**", "bold text")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Bold className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Italic"
                        onClick={() => applyFormat("*", "*", "italic text")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Italic className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Bullet list"
                        onClick={() => applyFormat("- ", "", "List item")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <List className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Numbered list"
                        onClick={() => applyFormat("1. ", "", "First item")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <ListOrdered className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Quote"
                        onClick={() => applyFormat("> ", "", "Quote")}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Quote className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Insert table"
                        onClick={() =>
                          applyFormat(
                            "\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value 1 | Value 2 | Value 3 |\n",
                            "",
                            ""
                          )
                        }
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                      >
                        <Table className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Insert image into document"
                        onClick={() => docImageInputRef.current?.click()}
                        className="rounded p-1.5 text-muted hover:bg-cab-hi hover:text-alpine"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </>
              ) : activeDoc.kind === "sheet" ? (
                <div className="inline-flex rounded-lg border border-cab-edge bg-lcd p-0.5">
                  <button
                    type="button"
                    onClick={() => setSheetView("grid")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[11px] transition ${
                      sheetView === "grid"
                        ? "bg-alpine/18 font-semibold text-alpine"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Table className="h-3 w-3" />
                    Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetView("csv")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[11px] transition ${
                      sheetView === "csv"
                        ? "bg-alpine/18 font-semibold text-alpine"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <FileText className="h-3 w-3" />
                    Raw CSV
                  </button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-gold">
                  <Palette className="h-3.5 w-3.5" />
                  Design Studio
                </span>
              )}

              {selectionText && !streaming && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectExcerpt(selectionText);
                    setSelectionText("");
                  }}
                  className="ml-auto inline-flex items-center gap-1 rounded-full border border-alpine/60 bg-alpine/15 px-2.5 py-1 text-[11px] font-semibold text-alpine hover:bg-alpine/25"
                >
                  <Sparkles className="h-3 w-3" />
                  Ask AI about selection
                </button>
              )}
            </div>

            {/* 1-Click AI Quick Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted">
                {isRosey ? (
                  <WandSparkles className="h-3 w-3 text-[#8562b0]" />
                ) : (
                  <Sparkles className="h-3 w-3 text-alpine" />
                )}
                AI:
              </span>
              {quickActions.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  disabled={streaming}
                  onClick={() => onRunAiPrompt(act.prompt, selectionText || undefined)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] transition disabled:opacity-40 ${
                    isRosey
                      ? "border-[#dfd3ee] bg-[#f6f1fc] text-[#6d4b99] hover:border-[#b194d6] hover:bg-[#ebe0f9]"
                      : "border-cab-edge bg-lcd text-muted hover:border-alpine/60 hover:text-alpine"
                  }`}
                >
                  {act.label}
                </button>
              ))}
            </div>
          </div>

          {/* Editor Surface */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {activeDoc.kind === "design" ? (
              <DesignEditor
                title={activeDoc.title}
                value={activeDoc.content}
                readOnly={aiEditing}
                imageGenEnabled={imageGenEnabled}
                onChange={(nextJson) => onDocChange({ content: nextJson })}
              />
            ) : activeDoc.kind === "sheet" ? (
              sheetView === "grid" ? (
                <SpreadsheetEditor
                  value={activeDoc.content}
                  readOnly={aiEditing}
                  onChange={(nextCsv) => onDocChange({ content: nextCsv })}
                />
              ) : (
                <textarea
                  value={activeDoc.content}
                  readOnly={aiEditing}
                  onChange={(e) => onDocChange({ content: e.target.value })}
                  spellCheck={false}
                  placeholder="Column A,Column B,Column C&#10;Value 1,Value 2,Value 3"
                  className="h-full w-full resize-none bg-lcd/60 p-4 font-mono text-xs leading-relaxed text-ink placeholder-muted/60 focus:outline-none"
                />
              )
            ) : viewMode === "edit" ? (
              <textarea
                ref={editorRef}
                value={activeDoc.content}
                readOnly={aiEditing}
                onSelect={handleTextareaSelect}
                onKeyUp={handleTextareaSelect}
                onPaste={(e) => {
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  for (const item of Array.from(items)) {
                    if (item.kind === "file" && item.type.startsWith("image/")) {
                      const imgFile = item.getAsFile();
                      if (imgFile) {
                        e.preventDefault();
                        handleInsertDocImage(imgFile);
                        return;
                      }
                    }
                  }
                }}
                onChange={(e) => onDocChange({ content: e.target.value })}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault();
                    handleSaveClick();
                  }
                }}
                placeholder={
                  isRosey
                    ? "Start writing here, or ask the assistant on the left to draft or revise for you..."
                    : "Write or paste your document here (Markdown supported)..."
                }
                className="h-full w-full resize-none bg-lcd/50 p-5 text-[15px] leading-relaxed text-ink placeholder-muted/60 focus:outline-none"
              />
            ) : (
              <div className="h-full overflow-y-auto bg-room/60 p-5">
                <article
                  className={`mx-auto max-w-2xl rounded-2xl border p-6 shadow-sm ${
                    isRosey
                      ? "border-[#e6d5cd] bg-[#fffdf9]"
                      : "border-cab-edge bg-cab/90"
                  }`}
                >
                  {activeDoc.content.trim() ? (
                    <Markdown content={activeDoc.content} streaming={aiEditing} />
                  ) : (
                    <p className="font-mono text-xs text-muted">
                      Nothing written yet — switch to Edit or ask the AI to draft something.
                    </p>
                  )}
                </article>
              </div>
            )}
          </div>

          {/* Canvas Footer Status Bar */}
          <div className="flex items-center justify-between border-t border-cab-edge bg-cab/70 px-3 py-1.5 font-mono text-[10px] text-muted">
            <span>
              {activeDoc.kind === "design"
                ? `Design Canvas · ${parseDesignScene(activeDoc.content).layers.length} layers`
                : activeDoc.kind === "sheet"
                  ? `Spreadsheet · ${activeDoc.content.trim() ? activeDoc.content.trim().split("\n").length : 0} rows`
                  : `${wordCount.toLocaleString()} ${wordCount === 1 ? "word" : "words"} · ${activeDoc.content.length.toLocaleString()} chars`}
            </span>
            <span className="truncate pl-3">
              {aiEditing
                ? "Assistant is updating this document live..."
                : "Linked to chat · ask AI to edit anytime"}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
