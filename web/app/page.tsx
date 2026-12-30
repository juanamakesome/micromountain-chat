"use client";

import {
  ArrowDown,
  ArrowUp,
  Ban,
  BookHeart,
  BookOpen,
  Brain,
  Download,
  Eye,
  FileText,
  Flower2,
  Folder,
  Ghost,
  Globe,
  Heart,
  LogOut,
  Menu,
  MessageSquare,
  MoonStar,
  MoreHorizontal,
  Palette,
  Paperclip,
  Pencil,
  Plus,
  Scissors,
  Search,
  Send,
  Settings,
  Shell,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { CommandPalette } from "@/components/CommandPalette";
import { ContextDrawer } from "@/components/ContextDrawer";
import { DocumentCanvas } from "@/components/DocumentCanvas";
import { MessageItem } from "@/components/MessageItem";
import { RoseyHeroDoodles } from "@/components/RoseyDoodles";
import { useTheme } from "@/components/ThemeProvider";
import { api, ApiError, streamChat } from "@/lib/api";
import { createDefaultDesignScene } from "@/lib/design";
import { resolveSessionColor, SESSION_COLORS } from "@/lib/sessionColors";
import type {
  Attachment,
  AuthStatus,
  Conversation,
  ConversationColor,
  DocKind,
  DocumentRecord,
  DocumentSummary,
  MediaStatus,
  Memory,
  Message,
  Project,
  Provider,
  SlashPrompt,
} from "@/lib/types";

const BUILTIN_PROMPTS: SlashPrompt[] = [
  {
    id: "builtin-summarize",
    slug: "summarize",
    title: "Summarize concisely",
    content: "Summarize the following clearly in bullet points:\n\n",
  },
  {
    id: "builtin-explain",
    slug: "explain",
    title: "Explain simply",
    content: "Explain this clearly in plain English with a concrete example:\n\n",
  },
  {
    id: "builtin-fix",
    slug: "fix",
    title: "Debug & fix",
    content: "Find the bug in the following and give me the minimal fix:\n\n",
  },
  {
    id: "builtin-shorter",
    slug: "shorter",
    title: "Tighten & shorten",
    content: "Rewrite this to be tighter, clearer, and half as long:\n\n",
  },
  {
    id: "builtin-bullets",
    slug: "bullets",
    title: "Actionable steps",
    content: "Turn this into a short numbered checklist of concrete next steps:\n\n",
  },
];

const ROSEY_GREETINGS = [
  "I love you <3",
  "Hey Rosie",
  "Kettle's on, Rosie",
  "Edna says hi",
  "What's the next chapter, Rosie?",
  "Hi pretty",
  "May your drops be Divine, Rosie",
  "Part of your world, Rosie",
  "Curl up with a cup, Rosie",
  "Mirror-tier day, Rosie",
  "French vanilla time, Rosie",
  "What's on your mind, Rosie?",
  "Sul sul, Rosie",
];

function formatCtx(ctx?: number | null): string | null {
  if (!ctx) return null;
  if (ctx >= 1024) return `${Math.round(ctx / 1024)}k ctx`;
  return `${ctx} ctx`;
}

type ThinkingSetting = "auto" | "on" | "off";

export default function ChatPage() {
  const router = useRouter();
  const { isRosey, previewTheme, setUserTheme, setPreviewTheme, resetToAlpine } = useTheme();
  const [greetingIdx, setGreetingIdx] = useState(0);

  useEffect(() => {
    setGreetingIdx(Math.floor(Math.random() * ROSEY_GREETINGS.length));
  }, []);

  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [booting, setBooting] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [contextOpen, setContextOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);

  const [providers, setProviders] = useState<Provider[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [customPrompts, setCustomPrompts] = useState<SlashPrompt[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [aiEditingDoc, setAiEditingDoc] = useState(false);
  const [selectedExcerpt, setSelectedExcerpt] = useState<string | null>(null);
  const [docIsolated, setDocIsolated] = useState(false);
  const [docUndoStack, setDocUndoStack] = useState<{ title: string; content: string }[]>([]);
  const [docRedoStack, setDocRedoStack] = useState<{ title: string; content: string }[]>([]);
  const [mediaStatus, setMediaStatus] = useState<MediaStatus | null>(null);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [temporaryMode, setTemporaryMode] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [selectedModel, setSelectedModel] = useState<string>("");

  const [temperature, setTemperature] = useState<number | null>(null);
  const [thinkingMode, setThinkingMode] = useState<ThinkingSetting>("auto");

  const [searchQuery, setSearchQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [coloringId, setColoringId] = useState<string | null>(null);
  const [expandedMenuId, setExpandedMenuId] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [liveThinkingActive, setLiveThinkingActive] = useState(false);
  const [toolStatusLabel, setToolStatusLabel] = useState("");
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [trimmedNotice, setTrimmedNotice] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [tweakImage, setTweakImage] = useState<{
    imageId: string;
    caption?: string;
    steps: { id: string; prompt: string }[];
  } | null>(null);
  const [tweakPrompt, setTweakPrompt] = useState("");
  const [tweakBusy, setTweakBusy] = useState(false);
  const [tweakError, setTweakError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const docSaveTimerRef = useRef<number | null>(null);
  const pendingDocSaveRef = useRef<{ id: string; title: string; content: string } | null>(null);
  const lastUndoPushRef = useRef<number>(0);

  // Close sidebar by default on small viewports
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  }, []);

  const closeSidebarOnMobile = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSidebarOpen(false);
      setExpandedMenuId(null);
      setColoringId(null);
    }
  };

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled),
    [providers]
  );

  const selectedProvider = useMemo(
    () => enabledProviders.find((p) => p.id === selectedProviderId) || null,
    [enabledProviders, selectedProviderId]
  );

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const activeAssistantName = useMemo(() => {
    const prov =
      (activeConv?.provider_id && providers.find((p) => p.id === activeConv.provider_id)) ||
      selectedProvider;
    return prov?.name || "Assistant";
  }, [activeConv, providers, selectedProvider]);

  const allSlashPrompts = useMemo(() => {
    const customSlugs = new Set(customPrompts.map((p) => p.slug));
    return [...customPrompts, ...BUILTIN_PROMPTS.filter((b) => !customSlugs.has(b.slug))];
  }, [customPrompts]);

  const slashMatches = useMemo(() => {
    if (!prompt.startsWith("/") || prompt.includes("\n") || prompt.includes(" ")) {
      return [];
    }
    const q = prompt.slice(1).toLowerCase();
    return allSlashPrompts
      .filter((p) => p.slug.toLowerCase().includes(q) || p.title.toLowerCase().includes(q))
      .slice(0, 6);
  }, [prompt, allSlashPrompts]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashMatches.length, prompt]);

  const refreshConversations = useCallback(
    async (projectId: string | null = activeProjectId, q: string = searchQuery) => {
      const list = await api.listConversations({ projectId, q });
      setConversations(list);
    },
    [activeProjectId, searchQuery]
  );

  const refreshMemories = useCallback(
    async (projectId: string | null = activeProjectId) => {
      const list = await api.listMemories(projectId);
      setMemories(list);
    },
    [activeProjectId]
  );

  const refreshDocuments = useCallback(async () => {
    const list = await api.listDocuments();
    setDocuments(list);
  }, []);

  const flushPendingDocSave = useCallback(async () => {
    if (docSaveTimerRef.current !== null) {
      window.clearTimeout(docSaveTimerRef.current);
      docSaveTimerRef.current = null;
    }
    const pending = pendingDocSaveRef.current;
    if (!pending) return;
    pendingDocSaveRef.current = null;
    try {
      const updated = await api.updateDocument(pending.id, {
        title: pending.title,
        content: pending.content,
        save_version: false,
      });
      setDocuments((prev) =>
        prev.map((d) =>
          d.id === updated.id
            ? { ...d, title: updated.title, version: updated.version, updated_at: updated.updated_at }
            : d
        )
      );
    } catch {
      // ignore background auto-save failure
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const status = await api.authStatus();
        if (status.needs_setup || (!status.user && status.auth_mode !== "none")) {
          resetToAlpine();
          router.replace("/login");
          return;
        }
        setAuth(status);
        setUserTheme(status.user?.theme);

        const [provList, projList, convList, memList, promptList, docList, mStatus] =
          await Promise.all([
            api.listProviders(true),
            api.listProjects(),
            api.listConversations(),
            api.listMemories(),
            api.listPrompts().catch(() => []),
            api.listDocuments().catch(() => []),
            api.mediaStatus().catch(() => null),
          ]);
        setProviders(provList);
        setProjects(projList);
        setConversations(convList);
        setMemories(memList);
        setCustomPrompts(promptList);
        setDocuments(docList);
        setMediaStatus(mStatus);

        const preferred =
          provList.find((p) => p.enabled && p.status?.online) ||
          provList.find((p) => p.enabled);
        if (preferred) {
          setSelectedProviderId(preferred.id);
          setSelectedModel(preferred.status?.active_model || preferred.default_model || "");
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        setError("Failed to connect to the backend.");
      } finally {
        setBooting(false);
      }
    })();
  }, [router, setUserTheme, resetToAlpine]);

  useEffect(() => {
    if (booting || !auth) return;
    refreshConversations(activeProjectId, searchQuery).catch(() => {});
  }, [activeProjectId, searchQuery, booting, auth, refreshConversations]);

  useEffect(() => {
    if (booting || !auth) return;
    refreshMemories(activeProjectId).catch(() => {});
  }, [activeProjectId, booting, auth, refreshMemories]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 96;
    stickToBottomRef.current = near;
    setShowScrollBottom(!near && messages.length > 0);
  }, [messages.length]);

  useEffect(() => {
    if (stickToBottomRef.current) {
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  // Global keyboard shortcuts: Ctrl/Cmd+K palette, Esc stop/close, "/" focus composer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        if (streaming) {
          abortRef.current?.abort();
        } else if (controlsOpen) {
          setControlsOpen(false);
        } else if (contextOpen) {
          setContextOpen(false);
        }
        return;
      }
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        e.preventDefault();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [streaming, controlsOpen, contextOpen]);

  const selectConversation = async (convId: string) => {
    setError(null);
    setTemporaryMode(false);
    setExpandedMenuId(null);
    setColoringId(null);
    closeSidebarOnMobile();
    try {
      const detail = await api.getConversation(convId);
      stickToBottomRef.current = true;
      setShowScrollBottom(false);
      setActiveConvId(detail.id);
      setMessages(detail.messages);
      setTrimmedNotice(0);
      const matchedProv =
        enabledProviders.find((p) => p.id === detail.provider_id) || selectedProvider;
      if (matchedProv) {
        setSelectedProviderId(matchedProv.id);
        const liveModels = matchedProv.status?.models || [];
        if (detail.model && liveModels.includes(detail.model)) {
          setSelectedModel(detail.model);
        } else {
          setSelectedModel(matchedProv.status?.active_model || matchedProv.default_model || "");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load conversation");
    }
  };

  const startNewChat = (asTemp = false) => {
    abortRef.current?.abort();
    setStreaming(false);
    setTemporaryMode(asTemp);
    setActiveConvId(null);
    setMessages([]);
    setTrimmedNotice(0);
    setPendingAttachments([]);
    setError(null);
    setGreetingIdx((prev) => {
      if (ROSEY_GREETINGS.length <= 1) return 0;
      let next = Math.floor(Math.random() * ROSEY_GREETINGS.length);
      if (next === prev) next = (prev + 1) % ROSEY_GREETINGS.length;
      return next;
    });
    closeSidebarOnMobile();
    if (!asTemp && activeProject?.default_provider_id) {
      const projProv = enabledProviders.find((p) => p.id === activeProject.default_provider_id);
      if (projProv) {
        setSelectedProviderId(projProv.id);
        setSelectedModel(
          activeProject.default_model ||
            projProv.status?.active_model ||
            projProv.default_model ||
            ""
        );
      }
    }
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleProjectSelect = (projectId: string | null) => {
    setActiveProjectId(projectId);
    setTemporaryMode(false);
    setActiveConvId(null);
    setMessages([]);
    const proj = projects.find((p) => p.id === projectId);
    if (proj?.default_provider_id) {
      const projProv = enabledProviders.find((p) => p.id === proj.default_provider_id);
      if (projProv) {
        setSelectedProviderId(projProv.id);
        setSelectedModel(
          proj.default_model || projProv.status?.active_model || projProv.default_model || ""
        );
      }
    }
  };

  const handleDeleteConversation = async (id: string) => {
    setExpandedMenuId((cur) => (cur === id ? null : cur));
    setColoringId((cur) => (cur === id ? null : cur));
    await api.deleteConversation(id);
    if (activeConvId === id) {
      setActiveConvId(null);
      setMessages([]);
    }
    await refreshConversations();
  };

  const submitRename = async (id: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    await api.updateConversation(id, { title: trimmed });
    await refreshConversations();
  };

  const handleSetConversationColor = async (id: string, color: ConversationColor | null) => {
    setColoringId(null);
    setExpandedMenuId(null);
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, color } : c)));
    try {
      await api.updateConversation(
        id,
        color === null ? { clear_color: true } : { color }
      );
    } catch {
      await refreshConversations();
    }
  };

  const handleFileFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(fileList)) {
        const uploaded = await api.uploadFile(file);
        setPendingAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "File upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      handleFileFiles(files);
    }
  };

  const handleSelectDoc = async (docId: string | null) => {
    await flushPendingDocSave();
    setDocUndoStack([]);
    setDocRedoStack([]);
    if (!docId) {
      setActiveDoc(null);
      setDocIsolated(false);
      return;
    }
    try {
      const doc = await api.getDocument(docId);
      setActiveDoc(doc);
      setDocsOpen(true);
      // Isolate context if opening a doc created in a different conversation
      setDocIsolated(Boolean(messages.length > 0 && doc.conversation_id !== activeConvId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open document");
    }
  };

  const handleCreateDoc = async (kind: DocKind) => {
    await flushPendingDocSave();
    setDocUndoStack([]);
    setDocRedoStack([]);
    try {
      const defaultTitle =
        kind === "sheet"
          ? "Untitled Spreadsheet"
          : kind === "design"
            ? "Untitled Design"
            : "Untitled Document";
      const defaultContent =
        kind === "sheet"
          ? "Column A,Column B,Column C\n,,\n,,"
          : kind === "design"
            ? JSON.stringify(createDefaultDesignScene("new-drop"), null, 2)
            : "";
      const created = await api.createDocument({
        title: defaultTitle,
        kind,
        content: defaultContent,
        conversation_id: temporaryMode ? null : activeConvId,
        project_id: temporaryMode ? null : activeProjectId,
      });
      setActiveDoc(created);
      setDocsOpen(true);
      // Auto-isolate brand-new canvases created mid-conversation so earlier designs don't bleed in
      if (messages.length > 0) setDocIsolated(true);
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create document");
    }
  };

  const handleRemoveImageBg = async (attachmentId: string, replacePending = false) => {
    setError(null);
    setUploading(true);
    try {
      const cutout = await api.removeBackground(attachmentId);
      if (replacePending) {
        setPendingAttachments((prev) =>
          prev.map((a) => (a.id === attachmentId ? cutout : a))
        );
      } else {
        setPendingAttachments((prev) => [...prev, cutout]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Background removal failed");
    } finally {
      setUploading(false);
    }
  };

  const handleImportDocFile = async (file: File) => {
    await flushPendingDocSave();
    const created = await api.importDocument(file, {
      conversationId: temporaryMode ? null : activeConvId,
      projectId: temporaryMode ? null : activeProjectId,
    });
    setActiveDoc(created);
    setDocsOpen(true);
    await refreshDocuments();
  };

  const handleOpenAttachmentInCanvas = async (attachmentId: string) => {
    await flushPendingDocSave();
    setError(null);
    try {
      const created = await api.createDocumentFromAttachment(attachmentId, {
        conversationId: temporaryMode ? null : activeConvId,
        projectId: temporaryMode ? null : activeProjectId,
      });
      setActiveDoc(created);
      setDocsOpen(true);
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open file in Document Canvas");
    }
  };

  const handleOpenImageInDesign = async (imageId: string, caption?: string) => {
    await flushPendingDocSave();
    setError(null);
    const title = (caption || "Image Design").trim().slice(0, 80) || "Image Design";
    const scene = {
      preset: "ig-square",
      width: 1080,
      height: 1080,
      background: {
        color: "#10211a",
        gradient_to: null,
        gradient_angle: 135,
        image_id: null,
        overlay_opacity: 0,
      },
      layers: [
        {
          id: "img-main",
          type: "image",
          x: 0,
          y: 0,
          w: 100,
          h: 100,
          image_id: imageId,
          fit: "cover",
          radius: 0,
          shadow: false,
          opacity: 1,
        },
      ],
    };
    try {
      const created = await api.createDocument({
        title,
        kind: "design",
        content: JSON.stringify(scene, null, 2),
        conversation_id: temporaryMode ? null : activeConvId,
        project_id: temporaryMode ? null : activeProjectId,
      });
      setActiveDoc(created);
      setDocsOpen(true);
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open image in Design Canvas");
    }
  };

  const handleOpenMessageInCanvas = async (content: string) => {
    await flushPendingDocSave();
    setError(null);
    const firstLine = content
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find(Boolean);
    const title = (firstLine || "Draft Document").slice(0, 80);
    try {
      const created = await api.createDocument({
        title,
        kind: "doc",
        content,
        conversation_id: temporaryMode ? null : activeConvId,
        project_id: temporaryMode ? null : activeProjectId,
      });
      setActiveDoc(created);
      setDocsOpen(true);
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open message as document");
    }
  };

  const handleDocChange = (patch: { title?: string; content?: string }) => {
    if (!activeDoc) return;
    const now = Date.now();
    if (now - lastUndoPushRef.current > 650) {
      lastUndoPushRef.current = now;
      const snap = { title: activeDoc.title, content: activeDoc.content };
      setDocUndoStack((u) => [...u.slice(-39), snap]);
      setDocRedoStack([]);
    }
    setActiveDoc((prev) => {
      if (!prev) return prev;
      const next = {
        ...prev,
        title: patch.title !== undefined ? patch.title : prev.title,
        content: patch.content !== undefined ? patch.content : prev.content,
      };
      pendingDocSaveRef.current = { id: next.id, title: next.title, content: next.content };
      if (docSaveTimerRef.current !== null) {
        window.clearTimeout(docSaveTimerRef.current);
      }
      docSaveTimerRef.current = window.setTimeout(() => {
        flushPendingDocSave().catch(() => {});
      }, 900);
      return next;
    });
  };

  const handleDocUndo = () => {
    if (!activeDoc || docUndoStack.length === 0) return;
    const prevSnap = docUndoStack[docUndoStack.length - 1];
    const curSnap = { title: activeDoc.title, content: activeDoc.content };
    setDocUndoStack((u) => u.slice(0, -1));
    setDocRedoStack((r) => [...r.slice(-39), curSnap]);
    lastUndoPushRef.current = 0;
    const next = { ...activeDoc, title: prevSnap.title, content: prevSnap.content };
    setActiveDoc(next);
    pendingDocSaveRef.current = { id: next.id, title: next.title, content: next.content };
    if (docSaveTimerRef.current !== null) window.clearTimeout(docSaveTimerRef.current);
    docSaveTimerRef.current = window.setTimeout(() => {
      flushPendingDocSave().catch(() => {});
    }, 500);
  };

  const handleDocRedo = () => {
    if (!activeDoc || docRedoStack.length === 0) return;
    const nextSnap = docRedoStack[docRedoStack.length - 1];
    const curSnap = { title: activeDoc.title, content: activeDoc.content };
    setDocRedoStack((r) => r.slice(0, -1));
    setDocUndoStack((u) => [...u.slice(-39), curSnap]);
    lastUndoPushRef.current = 0;
    const next = { ...activeDoc, title: nextSnap.title, content: nextSnap.content };
    setActiveDoc(next);
    pendingDocSaveRef.current = { id: next.id, title: next.title, content: next.content };
    if (docSaveTimerRef.current !== null) window.clearTimeout(docSaveTimerRef.current);
    docSaveTimerRef.current = window.setTimeout(() => {
      flushPendingDocSave().catch(() => {});
    }, 500);
  };

  const handleSaveDocSnapshot = async () => {
    if (!activeDoc) return;
    if (docSaveTimerRef.current !== null) {
      window.clearTimeout(docSaveTimerRef.current);
      docSaveTimerRef.current = null;
    }
    pendingDocSaveRef.current = null;
    try {
      const updated = await api.updateDocument(activeDoc.id, {
        title: activeDoc.title.trim() || "Untitled Document",
        content: activeDoc.content,
        save_version: true,
        summary: "Saved snapshot",
      });
      setActiveDoc(updated);
      await refreshDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save document");
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (pendingDocSaveRef.current?.id === docId) {
      pendingDocSaveRef.current = null;
      if (docSaveTimerRef.current !== null) {
        window.clearTimeout(docSaveTimerRef.current);
        docSaveTimerRef.current = null;
      }
    }
    await api.deleteDocument(docId);
    if (activeDoc?.id === docId) {
      setActiveDoc(null);
    }
    await refreshDocuments();
  };

  const sendMessage = async (
    text: string,
    opts?: {
      attachments?: Attachment[];
      overrideHistory?: Message[];
      convIdOverride?: string | null;
      documentSelectionOverride?: string | null;
    }
  ) => {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;
    if (!selectedProviderId) {
      setError(
        auth?.user?.is_admin
          ? "Add a local inference engine in Settings -> Engines first."
          : "No AI engine is configured yet."
      );
      return;
    }

    await flushPendingDocSave();
    setError(null);
    const attachmentsToSend = opts?.attachments ?? [];
    const baseMessages = opts?.overrideHistory ?? messages;
    const targetConvId =
      opts?.convIdOverride !== undefined ? opts.convIdOverride : activeConvId;
    const activeDocId = docsOpen && activeDoc ? activeDoc.id : null;
    const preAiDocSnap =
      docsOpen && activeDoc
        ? { id: activeDoc.id, title: activeDoc.title, content: activeDoc.content }
        : null;
    const docSelectionToSend =
      opts?.documentSelectionOverride !== undefined
        ? opts.documentSelectionOverride
        : selectedExcerpt;
    if (selectedExcerpt) setSelectedExcerpt(null);

    const tempUserId = `user-${Date.now()}`;
    const tempAsstId = `asst-${Date.now()}`;
    const nowIso = new Date().toISOString();

    const nextMessages: Message[] = [
      ...baseMessages,
      {
        id: tempUserId,
        role: "user",
        content: trimmed,
        attachments: attachmentsToSend,
        created_at: nowIso,
      },
      {
        id: tempAsstId,
        role: "assistant",
        content: "",
        thinking: "",
        sources: [],
        model: selectedModel || selectedProvider?.status?.active_model || undefined,
        created_at: nowIso,
      },
    ];
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    setMessages(nextMessages);

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setLiveThinkingActive(false);
    setToolStatusLabel("");
    // One-shot Web Search toggle: capture for this turn and auto-reset immediately
    const forceWebSearch = webSearch;
    if (webSearch) setWebSearch(false);

    const thinkingParam =
      thinkingMode === "on" ? true : thinkingMode === "off" ? false : null;

    // Coalesce bursty SSE tokens into ~20fps flushes (keeps browser silky & zero re-parse lag)
    let bufferedContent = "";
    let bufferedThinking = "";
    let bufferedDocContent = "";
    let docStreamStarted = false;
    let docDeltaReceived = false;
    let flushTimer: number | null = null;

    const flushBuffers = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (!bufferedContent && !bufferedThinking && !bufferedDocContent) return;
      const contentDelta = bufferedContent;
      const thinkingDelta = bufferedThinking;
      const docDelta = bufferedDocContent;
      bufferedContent = "";
      bufferedThinking = "";
      bufferedDocContent = "";
      if (contentDelta || thinkingDelta) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAsstId
              ? {
                  ...m,
                  content: contentDelta ? m.content + contentDelta : m.content,
                  thinking: thinkingDelta ? (m.thinking || "") + thinkingDelta : m.thinking,
                }
              : m
          )
        );
      }
      if (docDelta) {
        const firstChunk = !docDeltaReceived;
        docDeltaReceived = true;
        setActiveDoc((prev) =>
          prev ? { ...prev, content: firstChunk ? docDelta : prev.content + docDelta } : prev
        );
      }
    };

    const scheduleFlush = () => {
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        flushBuffers();
      }, 50);
    };

    try {
      await streamChat(
        {
          conversation_id: temporaryMode ? null : targetConvId,
          project_id: temporaryMode ? null : activeProjectId,
          content: trimmed,
          provider_id: selectedProviderId,
          model: selectedModel || undefined,
          attachment_ids: attachmentsToSend.map((a) => a.id),
          web_search: forceWebSearch,
          temperature,
          thinking: thinkingParam,
          temporary: temporaryMode,
          document_id: activeDocId,
          document_selection: activeDocId ? docSelectionToSend : null,
          document_isolated: Boolean(activeDocId && docIsolated),
          history: temporaryMode
            ? baseMessages
                .filter((m) => m.role === "user" || m.role === "assistant")
                .map((m) => ({
                  role: m.role as "user" | "assistant",
                  content: m.content,
                }))
            : undefined,
        },
        {
          onMeta: (meta) => {
            if (meta.conversation_id) setActiveConvId(meta.conversation_id);
            if (meta.trimmed_messages && meta.trimmed_messages > 0) {
              setTrimmedNotice(meta.trimmed_messages);
            } else {
              setTrimmedNotice(0);
            }
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === tempUserId) return { ...m, id: meta.user_message_id };
                if (m.id === tempAsstId) return { ...m, model: meta.model };
                return m;
              })
            );
          },
          onSources: (sources) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAsstId ? { ...m, sources } : m))
            );
          },
          onThinking: (chunk) => {
            bufferedThinking += chunk;
            scheduleFlush();
          },
          onThinkingStatus: (active) => {
            setLiveThinkingActive(active);
          },
          onToolStatus: (st) => {
            setToolStatusLabel(st.label || "");
          },
          onToken: (chunk) => {
            bufferedContent += chunk;
            scheduleFlush();
          },
          onDocStart: (docEv) => {
            docStreamStarted = true;
            docDeltaReceived = false;
            bufferedDocContent = "";
            setAiEditingDoc(true);
            setDocsOpen(true);
            if (docEv.document_id) {
              setActiveDoc((prev) =>
                prev && prev.id === docEv.document_id
                  ? { ...prev, title: docEv.title || prev.title }
                  : prev
              );
            }
          },
          onDocDelta: (delta) => {
            if (!docStreamStarted) return;
            bufferedDocContent += delta.text;
            scheduleFlush();
          },
          onDocDone: (docEv) => {
            bufferedDocContent = "";
            docStreamStarted = false;
            docDeltaReceived = false;
            setAiEditingDoc(false);
            setDocsOpen(true);
            if (preAiDocSnap && preAiDocSnap.id === docEv.document_id) {
              setDocUndoStack((u) => [
                ...u.slice(-39),
                { title: preAiDocSnap.title, content: preAiDocSnap.content },
              ]);
              setDocRedoStack([]);
            } else {
              setDocUndoStack([]);
              setDocRedoStack([]);
            }
            setActiveDoc((prev) => {
              if (prev && prev.id === docEv.document_id) {
                return {
                  ...prev,
                  title: docEv.title,
                  kind: docEv.kind || prev.kind,
                  content: docEv.content,
                  version: docEv.version,
                  updated_at: docEv.updated_at,
                };
              }
              return {
                id: docEv.document_id,
                conversation_id: targetConvId,
                project_id: activeProjectId,
                title: docEv.title,
                kind: docEv.kind || "doc",
                content: docEv.content,
                source_filename: null,
                version: docEv.version,
                created_at: docEv.updated_at,
                updated_at: docEv.updated_at,
              };
            });
            refreshDocuments().catch(() => {});
          },
          onDone: (done) => {
            flushBuffers();
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId
                  ? {
                      ...m,
                      id: done.message_id || m.id,
                      stats: done.stats || m.stats,
                    }
                  : m
              )
            );
            if (!temporaryMode) {
              refreshConversations().catch(() => {});
            }
          },
          onError: (msg) => {
            flushBuffers();
            setError(msg);
          },
        },
        controller.signal
      );
    } catch (err) {
      flushBuffers();
      if ((err as Error).name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Failed to stream response");
      }
    } finally {
      flushBuffers();
      setStreaming(false);
      setLiveThinkingActive(false);
      setToolStatusLabel("");
      setAiEditingDoc(false);
      abortRef.current = null;
    }
  };

  const handleSend = () => {
    const trimmed = prompt.trim();
    if (!trimmed || streaming) return;
    const atts = [...pendingAttachments];
    setPrompt("");
    setPendingAttachments([]);
    sendMessage(trimmed, { attachments: atts });
  };

  const handleEditResend = async (messageId: string, newContent: string) => {
    if (streaming) return;
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    const original = messages[idx];
    const prior = messages.slice(0, idx);

    if (!temporaryMode && activeConvId) {
      try {
        await api.truncateConversation(activeConvId, messageId, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not edit message");
        return;
      }
    }
    await sendMessage(newContent, {
      attachments: original.attachments || [],
      overrideHistory: prior,
    });
  };

  const handleRegenerate = async (assistantMessageId: string) => {
    if (streaming) return;
    const idx = messages.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const prevUser = messages[idx - 1];
    if (prevUser.role !== "user") return;
    const prior = messages.slice(0, idx - 1);

    if (!temporaryMode && activeConvId) {
      try {
        await api.truncateConversation(activeConvId, prevUser.id, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not regenerate reply");
        return;
      }
    }
    await sendMessage(prevUser.content, {
      attachments: prevUser.attachments || [],
      overrideHistory: prior,
    });
  };

  const handleFork = async (messageId: string) => {
    if (!activeConvId || temporaryMode || streaming) return;
    try {
      const forked = await api.forkConversation(activeConvId, messageId);
      setActiveConvId(forked.id);
      setMessages(forked.messages);
      await refreshConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not fork conversation");
    }
  };

  const handleExport = () => {
    if (!activeConvId || temporaryMode) return;
    window.open(`/api/conversations/${activeConvId}/export`, "_blank", "noopener,noreferrer");
  };

  const applySlashPrompt = (item: SlashPrompt) => {
    setPrompt(item.content);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleLogout = async () => {
    await api.logout();
    resetToAlpine();
    router.replace("/login");
  };

  const estContextTokens = useMemo(() => {
    let chars = (activeProject?.system_prompt || "").length + prompt.length;
    if (!temporaryMode) {
      for (const m of memories) {
        if (m.enabled) chars += m.content.length + 4;
      }
    }
    for (const msg of messages) {
      chars += msg.content.length + 16;
    }
    return Math.ceil(chars / 4);
  }, [activeProject, prompt, temporaryMode, memories, messages]);

  const handleOpenTweakImage = useCallback((imageId: string, caption?: string) => {
    setTweakImage({ imageId, caption, steps: [{ id: imageId, prompt: "Original" }] });
    setTweakPrompt("");
    setTweakError(null);
  }, []);

  const handleRunTweakImage = useCallback(async () => {
    if (!tweakImage || !tweakPrompt.trim() || tweakBusy) return;
    const instruction = tweakPrompt.trim();
    setTweakBusy(true);
    setTweakError(null);
    try {
      const edited = await api.editImage({
        image_id: tweakImage.imageId,
        prompt: instruction,
      });
      setTweakImage((prev) =>
        prev
          ? {
              ...prev,
              imageId: edited.id,
              steps: [...prev.steps, { id: edited.id, prompt: instruction }],
            }
          : null
      );
      setTweakPrompt("");
    } catch (err) {
      setTweakError(err instanceof Error ? err.message : "Image edit failed");
    } finally {
      setTweakBusy(false);
    }
  }, [tweakImage, tweakPrompt, tweakBusy]);

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center font-alpine-display text-xs uppercase tracking-widest text-muted">
        {isRosey ? "Reticulating splines..." : "Initializing console..."}
      </div>
    );
  }

  const isAdmin = Boolean(auth?.user?.is_admin);
  const liveStatus = selectedProvider?.status;
  const currentModels = liveStatus?.models || [];
  const ctxBadge = formatCtx(liveStatus?.context_length);
  const singleCleanEngine = enabledProviders.length === 1 && currentModels.length <= 1;
  const activeMemoryCount = memories.filter((m) => m.enabled).length;

  const rawModelContext = liveStatus?.context_length || 32768;
  const userMaxContext = auth?.max_context_tokens || (isAdmin ? 128000 : 24000);
  const contextLimit = Math.max(2048, Math.min(Math.floor(rawModelContext * 0.85), userMaxContext));
  const maxHistoryMessages = auth?.max_history_messages || (isAdmin ? 120 : 80);
  const activeMsgCount = Math.min(messages.length, maxHistoryMessages);
  const effectiveTrimmed = Math.max(trimmedNotice, Math.max(0, messages.length - maxHistoryMessages));
  const contextRatio = Math.min(1, Math.max(estContextTokens / contextLimit, messages.length / maxHistoryMessages));
  const formatTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);

  const lastAsstIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  })();

  return (
    <div className="relative flex h-screen overflow-hidden text-ink">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => {
            setSidebarOpen(false);
            setExpandedMenuId(null);
            setColoringId(null);
          }}
          className={`fixed inset-0 z-30 md:hidden ${
            isRosey ? "bg-[#3c2831]/35 backdrop-blur-[2px]" : "bg-black/70"
          }`}
        />
      )}

      {/* Gunmetal Sidebar (fixed overlay on mobile, inline rail on md+) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-cab-edge bg-cab/98 transition-all duration-200 md:static ${
          sidebarOpen ? "w-72 translate-x-0" : "w-72 -translate-x-full md:w-0 md:translate-x-0"
        }`}
      >
        <div className="p-2.5">
          <div className="mm-marquee flex items-center justify-between gap-2 rounded-xl px-3 py-2.5">
            <BrandMark compact subtitle="CHAT v2" />
            <button
              type="button"
              onClick={() => startNewChat(false)}
              title="New chat"
              className={
                isRosey
                  ? "inline-flex shrink-0 items-center gap-1 rounded-full bg-alpine px-3 py-1.5 text-xs font-semibold text-room transition hover:brightness-105"
                  : "inline-flex shrink-0 items-center gap-1 rounded-md border border-alpine/50 bg-alpine/10 px-2 py-1 font-display text-[10px] uppercase tracking-wider text-alpine transition hover:bg-alpine hover:text-room"
              }
            >
              {isRosey ? <Flower2 className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              New
            </button>
          </div>
        </div>

        {/* Project filter, Search & Quick Jump */}
        <div className="space-y-2 border-b border-cab-edge px-2.5 pb-2.5">
          <div className="mm-lcd flex items-center gap-1.5 rounded-lg px-2.5 py-1.5">
            {isRosey ? (
              <BookHeart className="h-3.5 w-3.5 shrink-0 text-[#c97284]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-alpine/80" />
            )}
            <select
              value={activeProjectId || ""}
              onChange={(e) => handleProjectSelect(e.target.value || null)}
              className="w-full bg-transparent font-mono text-xs text-ink focus:outline-none"
            >
              <option value="" className="bg-cab">
                All Chats
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id} className="bg-cab">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search
                className={`pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 ${
                  isRosey ? "text-[#b87f2d]" : "text-muted"
                }`}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter chats..."
                className="mm-lcd w-full rounded-lg py-1.5 pl-8 pr-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              title="Command palette (Ctrl+K)"
              className="mm-lcd shrink-0 rounded-lg px-2.5 py-1.5 font-mono text-[10px] text-muted hover:border-alpine/60 hover:text-ink"
            >
              ⌘K
            </button>
          </div>
        </div>

        {/* Conversation list */}
        <div className={`flex-1 overflow-y-auto p-2 ${isRosey ? "space-y-1.5" : "space-y-0.5"}`}>
          {conversations.length === 0 && (
            <p className="px-2 py-6 text-center font-mono text-[11px] uppercase tracking-wider text-muted">
              {isRosey ? "No chats yet" : "No sessions yet"}
            </p>
          )}
          {conversations.map((conv) => {
            const isActive = !temporaryMode && conv.id === activeConvId;
            const tone = resolveSessionColor(conv);
            const showPicker = coloringId === conv.id;
            const showMobileMenu = expandedMenuId === conv.id;
            return (
              <div
                key={conv.id}
                className={
                  isRosey
                    ? `group rounded-2xl border px-2.5 py-2 text-xs transition ${
                        isActive ? tone.roseyActive : tone.roseyIdle
                      }`
                    : `group rounded-lg border-l-2 px-2.5 py-2 text-xs transition ${
                        isActive
                          ? "border-alpine bg-alpine/10 text-ink"
                          : "border-transparent text-muted hover:bg-cab-hi/80 hover:text-ink"
                      }`
                }
              >
                <div className="flex items-center gap-1.5">
                  {renamingId === conv.id ? (
                    <input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => submitRename(conv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") submitRename(conv.id);
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      className="w-full rounded-lg border border-alpine/50 bg-lcd px-2 py-0.5 font-mono text-xs text-ink focus:outline-none"
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => selectConversation(conv.id)}
                        className="rosey-row-btn flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {isRosey ? (
                          <Heart
                            className={`h-3.5 w-3.5 shrink-0 transition ${tone.roseyIcon}`}
                            fill={isActive ? "currentColor" : "none"}
                          />
                        ) : conv.color ? (
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: tone.alpineDot }}
                          />
                        ) : (
                          <MessageSquare
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive ? "text-alpine" : "opacity-60"
                            }`}
                          />
                        )}
                        <span className="truncate font-medium">{conv.title}</span>
                      </button>

                      {/* Mobile: single compact overflow toggle */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (showMobileMenu) {
                            setExpandedMenuId(null);
                            if (showPicker) setColoringId(null);
                          } else {
                            setExpandedMenuId(conv.id);
                            setColoringId(null);
                          }
                        }}
                        aria-label="Chat options"
                        aria-expanded={showMobileMenu}
                        className={`flex shrink-0 items-center justify-center rounded-full p-1.5 transition md:hidden ${
                          showMobileMenu
                            ? "bg-lcd/90 text-alpine"
                            : "text-muted/75 hover:bg-lcd/70 hover:text-ink"
                        }`}
                      >
                        {showMobileMenu ? (
                          <X className="h-3.5 w-3.5" />
                        ) : (
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {/* Desktop: hover-reveal inline actions */}
                      <div
                        className={`hidden shrink-0 items-center gap-0.5 transition md:flex ${
                          showPicker
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setColoringId(showPicker ? null : conv.id)}
                          title="Color tag"
                          className={`rounded-full p-1 transition hover:bg-lcd/80 hover:text-ink ${
                            showPicker ? "bg-lcd/80 text-alpine" : "text-muted"
                          }`}
                        >
                          <Palette className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(conv.id);
                            setRenameDraft(conv.title);
                            setColoringId(null);
                          }}
                          title="Rename"
                          className="rounded-full p-1 text-muted hover:bg-lcd/80 hover:text-ink"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteConversation(conv.id)}
                          title="Delete"
                          className="rounded-full p-1 text-muted hover:bg-lcd/80 hover:text-danger"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Mobile expandable inline action strip */}
                {showMobileMenu && renamingId !== conv.id && (
                  <div className="mt-2 flex items-center gap-1.5 border-t border-cab-edge/50 pt-2 md:hidden">
                    <button
                      type="button"
                      onClick={() => setColoringId(showPicker ? null : conv.id)}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 font-mono text-[11px] transition ${
                        showPicker
                          ? "border-alpine/50 bg-alpine/12 text-alpine"
                          : "border-cab-edge/70 bg-lcd/70 text-muted hover:text-ink"
                      }`}
                    >
                      <Palette className="h-3 w-3" />
                      <span>Color</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(conv.id);
                        setRenameDraft(conv.title);
                        setColoringId(null);
                        setExpandedMenuId(null);
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-cab-edge/70 bg-lcd/70 px-2 py-1.5 font-mono text-[11px] text-muted transition hover:text-ink"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConversation(conv.id)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-cab-edge/70 bg-lcd/70 px-2 py-1.5 font-mono text-[11px] text-muted transition hover:border-danger/50 hover:text-danger"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                )}

                {showPicker && (
                  <div className="mt-2 flex items-center gap-2 border-t border-cab-edge/50 pt-2 md:gap-1.5">
                    <button
                      type="button"
                      title={isRosey ? "Auto color (reset)" : "No color (default)"}
                      aria-label={isRosey ? "Auto color" : "Remove color"}
                      onClick={() => handleSetConversationColor(conv.id, null)}
                      className={`flex h-5 w-5 items-center justify-center rounded-full border border-cab-edge bg-lcd text-muted transition hover:scale-110 hover:text-ink md:h-4 md:w-4 ${
                        !conv.color ? "ring-2 ring-ink/50 ring-offset-1 ring-offset-lcd" : ""
                      }`}
                    >
                      <Ban className="h-3 w-3 md:h-2.5 md:w-2.5" />
                    </button>
                    {SESSION_COLORS.map((swatch) => {
                      const picked = conv.color === swatch.id;
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          title={picked ? `${swatch.label} (click to remove)` : swatch.label}
                          onClick={() =>
                            handleSetConversationColor(conv.id, picked ? null : swatch.id)
                          }
                          style={{ backgroundColor: swatch.dot }}
                          className={`h-5 w-5 rounded-full transition hover:scale-115 md:h-4 md:w-4 ${
                            picked ? "ring-2 ring-ink/50 ring-offset-1 ring-offset-lcd" : ""
                          }`}
                        />
                      );
                    })}
                    {conv.color && (
                      <button
                        type="button"
                        onClick={() => handleSetConversationColor(conv.id, null)}
                        className="ml-auto font-mono text-[10px] text-muted hover:text-ink"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-cab-edge bg-lcd/60 px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-ink">
              {auth?.user?.display_name || "Local User"}
            </p>
            <p className="truncate font-mono text-[10px] text-muted">
              @{auth?.user?.username || "local"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Link
              href="/settings"
              title={
                isAdmin && (auth?.pending_requests_count || 0) > 0
                  ? `Settings (${auth?.pending_requests_count} pending access request${auth?.pending_requests_count === 1 ? "" : "s"})`
                  : "Settings"
              }
              className="relative rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-alpine"
            >
              <Settings className="h-4 w-4" />
              {isAdmin && (auth?.pending_requests_count || 0) > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 font-mono text-[9px] font-bold text-room shadow">
                  {auth?.pending_requests_count}
                </span>
              )}
            </Link>
            {auth?.auth_mode === "local" && (
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-danger"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main console viewport */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex items-center gap-2 border-b border-cab-edge bg-cab px-3 py-2.5">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="rounded-lg border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink"
          >
            <Menu className="h-4 w-4" />
          </button>

          {selectedProvider ? (
            singleCleanEngine ? (
              <div className="mm-lcd flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 font-mono text-xs">
                <span
                  className={
                    liveStatus?.online
                      ? "mm-led"
                      : "inline-block h-2 w-2 rounded-full bg-danger/80"
                  }
                />
                <span className="font-semibold text-ink">{selectedProvider.name}</span>
                {(selectedModel || liveStatus?.active_model) && (
                  <span className="hidden text-cyan sm:inline">
                    {selectedModel || liveStatus?.active_model}
                  </span>
                )}
                {ctxBadge && (
                  <span className="hidden rounded border border-cab-edge bg-cab px-1.5 py-0.5 text-[10px] text-muted md:inline">
                    {ctxBadge}
                  </span>
                )}
                {liveStatus?.vision && (
                  <span className="hidden items-center gap-1 rounded border border-cab-edge bg-cab px-1.5 py-0.5 text-[10px] text-alpine md:inline-flex">
                    <Eye className="h-3 w-3" />
                    VISION
                  </span>
                )}
                {liveStatus && !liveStatus.online && (
                  <span className="text-[10px] uppercase tracking-wider text-red-400">
                    OFFLINE
                  </span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <div className="mm-lcd flex items-center gap-2 rounded-lg px-2.5 py-1.5">
                  <span
                    className={
                      liveStatus?.online
                        ? "mm-led"
                        : "inline-block h-2 w-2 rounded-full bg-muted"
                    }
                  />
                  <select
                    value={selectedProviderId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedProviderId(id);
                      const prov = enabledProviders.find((p) => p.id === id);
                      setSelectedModel(prov?.status?.active_model || prov?.default_model || "");
                    }}
                    className="bg-transparent font-mono text-xs text-ink focus:outline-none"
                  >
                    {enabledProviders.map((p) => (
                      <option key={p.id} value={p.id} className="bg-cab">
                        {p.name}
                        {p.status && !p.status.online ? " (offline)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                {currentModels.length > 1 && (
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="mm-lcd max-w-[220px] rounded-lg px-2.5 py-1.5 font-mono text-xs text-cyan focus:border-cyan/60 focus:outline-none"
                  >
                    {selectedModel && !currentModels.includes(selectedModel) && (
                      <option value={selectedModel} className="bg-cab">
                        {selectedModel}
                      </option>
                    )}
                    {currentModels.map((m) => (
                      <option key={m} value={m} className="bg-cab">
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )
          ) : isAdmin ? (
            <Link
              href="/settings"
              className="rounded-lg border border-gold/40 bg-gold/10 px-2.5 py-1 font-mono text-xs text-gold hover:bg-gold/20"
            >
              + Connect local engine
            </Link>
          ) : (
            <span className="rounded-lg border border-cab-edge bg-lcd px-2.5 py-1 font-mono text-xs text-muted">
              No AI engine online
            </span>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            {isAdmin && previewTheme === "rosey" && (
              <button
                type="button"
                onClick={() => setPreviewTheme(null)}
                className="inline-flex items-center gap-1.5 rounded-full border border-alpine/40 bg-alpine/12 px-2.5 py-1 text-[11px] font-semibold text-alpine transition hover:bg-alpine/20"
              >
                <span>Previewing Rosie</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedProvider && (
              <span
                title={`Active chat window: ~${estContextTokens.toLocaleString()} / ${contextLimit.toLocaleString()} tokens · ${activeMsgCount} / ${maxHistoryMessages} messages (model max: ${Math.round(rawModelContext / 1024)}k)`}
                className={`hidden rounded-lg border px-2 py-1.5 font-mono text-[10px] lg:inline ${
                  contextRatio >= 0.85
                    ? "border-danger/50 bg-danger/10 text-red-300"
                    : contextRatio >= 0.65
                      ? "border-gold/40 bg-gold/10 text-gold"
                      : "border-cab-edge bg-lcd text-muted"
                }`}
              >
                {formatTok(estContextTokens)} / {Math.round(contextLimit / 1000)}k · {activeMsgCount}/{maxHistoryMessages}m
              </span>
            )}

            <button
              type="button"
              onClick={() => startNewChat(!temporaryMode)}
              title="Temporary chat (not saved to history or memories)"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                isRosey
                  ? temporaryMode
                    ? "border-[#b194d6] bg-[#ebe0f9] text-[#6d4b99]"
                    : "border-[#dfd3ee] bg-[#f6f1fc] text-[#7c5ba6] hover:bg-[#ece2f9]"
                  : temporaryMode
                    ? "border-cyan/60 bg-cyan/15 text-cyan"
                    : "border-cab-edge bg-lcd text-muted hover:text-ink"
              }`}
            >
              {isRosey ? <MoonStar className="h-3.5 w-3.5" /> : <Ghost className="h-3.5 w-3.5" />}
              <span className="hidden uppercase tracking-wider sm:inline">
                {isRosey ? "Private" : "Temp"}
              </span>
            </button>

            {activeConvId && !temporaryMode && (
              <button
                type="button"
                onClick={handleExport}
                title="Export chat as Markdown"
                className={
                  isRosey
                    ? "inline-flex items-center gap-1 rounded-full border border-[#cde9de] bg-[#effaf5] p-1.5 text-xs text-[#2a8a6e] transition hover:bg-[#dff4eb] sm:px-3"
                    : "inline-flex items-center gap-1 rounded-lg border border-cab-edge bg-lcd p-1.5 font-mono text-xs text-muted hover:text-ink sm:px-2.5"
                }
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden uppercase tracking-wider lg:inline">.md</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDocsOpen((v) => !v)}
              title="Open side-by-side Document & Spreadsheet Canvas"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                isRosey
                  ? docsOpen
                    ? "border-[#78c9aa] bg-[#dff5ec] text-[#227a5f]"
                    : "border-[#cde9de] bg-[#effaf5] text-[#2a8a6e] hover:bg-[#dff4eb]"
                  : docsOpen
                    ? "border-alpine/60 bg-alpine/15 text-alpine"
                    : "border-cab-edge bg-lcd text-muted hover:text-ink"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden uppercase tracking-wider sm:inline">Docs</span>
              {documents.length > 0 && (
                <span className="rounded-full bg-alpine/20 px-1.5 py-0.5 text-[10px] text-alpine">
                  {documents.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setContextOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                isRosey
                  ? contextOpen
                    ? "border-[#d98c9e] bg-[#fae1e7] text-[#a5455a]"
                    : "border-[#eed1d8] bg-[#fdf0f3] text-[#b8566b] hover:bg-[#fae3e9]"
                  : contextOpen
                    ? "border-alpine/60 bg-alpine/10 text-alpine"
                    : "border-cab-edge bg-lcd text-muted hover:text-ink"
              }`}
            >
              {isRosey ? <Sparkles className="h-3.5 w-3.5" /> : <BookOpen className="h-3.5 w-3.5" />}
              <span className="hidden uppercase tracking-wider sm:inline">
                {isRosey ? "Memories" : "Context"}
              </span>
              {activeMemoryCount > 0 && (
                <span className="rounded-full bg-alpine/20 px-1.5 py-0.5 text-[10px] text-alpine">
                  {activeMemoryCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Temporary chat banner */}
        {temporaryMode && (
          <div
            className={`flex items-center justify-center gap-2 border-b px-3 py-1.5 font-mono text-[11px] ${
              isRosey
                ? "border-[#dfd3ee] bg-[#f4effc] text-[#7c5ba6]"
                : "border-cyan/30 bg-cyan/10 text-cyan"
            }`}
          >
            {isRosey ? <MoonStar className="h-3.5 w-3.5" /> : <Ghost className="h-3.5 w-3.5" />}
            <span>
              {isRosey
                ? "Private chat — not saved to history and memories are paused"
                : "TEMPORARY CHAT — not saved to history and memories are paused"}
            </span>
          </div>
        )}

        {/* Context trim notice */}
        {effectiveTrimmed > 0 && (
          <div className="flex items-center justify-center gap-2 border-b border-gold/30 bg-gold/10 px-3 py-1 text-center font-mono text-[11px] text-gold">
            <span>
              {effectiveTrimmed} older {effectiveTrimmed === 1 ? "message isn't" : "messages aren't"} in
              active context (window: {maxHistoryMessages} msgs / {Math.round(contextLimit / 1000)}k
              tokens). Full history is saved — pin key details in Project instructions or a Doc so
              they stay in view.
            </span>
          </div>
        )}

        {/* Messages viewport */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollContainerRef}
            onScroll={handleMessagesScroll}
            className="h-full overflow-y-auto px-4 py-6"
          >
            <div className="mx-auto max-w-3xl space-y-6 pb-8">
              {messages.length === 0 ? (
                isRosey ? (
                  <div className="relative mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-8 text-center sm:py-12">
                    <RoseyHeroDoodles />
                    <div className="relative z-10 mb-3 flex h-56 w-56 items-center justify-center sm:h-64 sm:w-64">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/edna-rosey.webp?v=3"
                        alt="Edna curled up with French vanilla tea and a glowing Plumbob"
                        className="rosey-edna-vignette h-full w-full select-none object-contain"
                      />
                    </div>
                    <h1 className="relative z-10 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                      {temporaryMode
                        ? "Just between us, Rosie"
                        : activeProject
                          ? activeProject.name
                          : ROSEY_GREETINGS[greetingIdx]}
                    </h1>
                    <p className="relative z-10 mt-2 max-w-md text-sm leading-relaxed text-muted">
                      {!selectedProvider
                        ? "Waiting for the assistant to wake up..."
                        : temporaryMode
                          ? "Like a whispered secret — nothing here is saved once you close it."
                          : activeProject?.description ||
                            "Drop a photo, type / for shortcuts, or just pour a cup and start chatting."}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <div className="mm-marquee mb-5 flex h-16 w-16 items-center justify-center rounded-2xl p-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/LOGO.svg"
                        alt="MicroMountain"
                        className="h-full w-full object-contain drop-shadow-[0_0_10px_rgba(108,232,43,0.4)]"
                      />
                    </div>
                    <h1 className="font-display text-lg tracking-wider text-ink">
                      {temporaryMode
                        ? "TEMPORARY SESSION"
                        : activeProject
                          ? activeProject.name.toUpperCase()
                          : selectedProvider
                            ? `TALK TO ${selectedProvider.name.toUpperCase()}`
                            : "READY FOR INPUT"}
                    </h1>
                    <p className="mt-2.5 max-w-md text-sm text-muted">
                      {!selectedProvider
                        ? isAdmin
                          ? "Point MicroMountain Chat at your local inference server in Settings to bring it online."
                          : "Waiting for the admin to bring the local AI engine online."
                        : temporaryMode
                          ? "Nothing here hits disk. Close or switch chats and it's gone."
                          : activeProject?.description ||
                            "Paste screenshots (Ctrl+V), type / for prompt shortcuts, or press Ctrl+K to jump anywhere."}
                    </p>
                    {!selectedProvider && isAdmin && (
                      <Link
                        href="/settings"
                        className="mt-5 rounded-lg bg-alpine px-4 py-2 font-display text-xs uppercase tracking-wider text-room shadow-[0_0_20px_rgba(108,232,43,0.2)] hover:brightness-110"
                      >
                        Configure Engine
                      </Link>
                    )}
                  </div>
                )
              ) : (
                messages.map((msg, idx) => (
                  <MessageItem
                    key={msg.id}
                    message={msg}
                    assistantName={activeAssistantName}
                    streaming={streaming && idx === messages.length - 1 && msg.role === "assistant"}
                    isLastAssistant={idx === lastAsstIdx}
                    canBranch={!temporaryMode && Boolean(activeConvId)}
                    canInspectThinking={isAdmin}
                    thinkingActive={
                      liveThinkingActive &&
                      streaming &&
                      idx === messages.length - 1 &&
                      msg.role === "assistant"
                    }
                    toolStatusLabel={
                      streaming && idx === messages.length - 1 && msg.role === "assistant"
                        ? toolStatusLabel
                        : ""
                    }
                    disabled={streaming}
                    onEditResend={handleEditResend}
                    onRegenerate={handleRegenerate}
                    onFork={handleFork}
                    onOpenAttachmentInCanvas={handleOpenAttachmentInCanvas}
                    onOpenMessageInCanvas={handleOpenMessageInCanvas}
                    onOpenImageInDesign={handleOpenImageInDesign}
                    onTweakImage={
                      mediaStatus?.image_gen_enabled ? handleOpenTweakImage : undefined
                    }
                    onRemoveImageBg={(id) => handleRemoveImageBg(id, false)}
                  />
                ))
              )}
            </div>
          </div>

          {showScrollBottom && (
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="mm-panel absolute bottom-4 right-5 z-10 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[11px] font-medium uppercase tracking-wider text-alpine hover:border-alpine/70"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Latest
            </button>
          )}
        </div>

        {/* Error banner */}
        {error && (
          <div className="mx-auto mb-2 flex w-full max-w-3xl items-center justify-between rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 font-mono text-xs text-red-300">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="ml-2 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Composer Dock */}
        <div className="border-t border-cab-edge/80 bg-room px-4 py-3">
          <div className="relative mx-auto max-w-3xl">
            {/* Slash prompt autocomplete menu */}
            {slashMatches.length > 0 && (
              <div className="mm-panel absolute bottom-full left-0 right-0 z-20 mb-2 overflow-hidden rounded-xl p-1.5">
                <div className="px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                  Slash Prompts (↑↓ Enter)
                </div>
                {slashMatches.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => applySlashPrompt(item)}
                    className={`rosey-row-btn flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      idx === slashIndex
                        ? "bg-alpine/15 text-ink"
                        : "text-muted hover:bg-cab-hi hover:text-ink"
                    }`}
                  >
                    <span className="font-mono font-semibold text-alpine">/{item.slug}</span>
                    <span className="truncate text-ink/90">{item.title}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Chat Controls Popover (Temperature + Thinking) */}
            {controlsOpen && (
              <div className="mm-panel absolute bottom-full right-0 z-20 mb-2 w-72 space-y-4 rounded-xl p-4">
                <div className="flex items-center justify-between">
                  <span className="font-display text-[11px] uppercase tracking-wider text-alpine">
                    Generation Controls
                  </span>
                  <button
                    type="button"
                    onClick={() => setControlsOpen(false)}
                    className="text-muted hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-muted">Temperature</span>
                    <span className="text-cyan">
                      {temperature === null ? "Server default" : temperature.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={temperature ?? 0.7}
                    onChange={(e) => setTemperature(parseFloat(e.target.value))}
                    className="w-full accent-alpine"
                  />
                  {temperature !== null && (
                    <button
                      type="button"
                      onClick={() => setTemperature(null)}
                      className="font-mono text-[10px] text-muted underline hover:text-ink"
                    >
                      Reset to server default
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="block font-mono text-[11px] text-muted">
                    Reasoning / Thinking
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(["auto", "on", "off"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setThinkingMode(mode)}
                        className={`rounded-md border py-1 font-mono text-[11px] uppercase transition ${
                          thinkingMode === mode
                            ? "border-alpine bg-alpine/15 text-alpine"
                            : "border-cab-edge bg-lcd text-muted hover:text-ink"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div
              className="mm-panel rounded-xl p-2.5 transition focus-within:border-alpine/60"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileFiles(e.dataTransfer.files);
              }}
            >
              {docsOpen && activeDoc && (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                      isRosey
                        ? "border-[#78c9aa] bg-[#effaf5] text-[#227a5f]"
                        : "border-alpine/40 bg-alpine/10 text-alpine"
                    }`}
                  >
                    <FileText className="h-3 w-3" />
                    <span className="max-w-[200px] truncate">
                      Co-editing: {activeDoc.title}
                    </span>
                  </span>
                  {messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDocIsolated((v) => !v)}
                      title={
                        docIsolated
                          ? "Only this canvas + your next message are sent (ignores older chat turns). Click to include full chat history."
                          : "Sending full chat history + this canvas. Click to focus strictly on this canvas only."
                      }
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] transition ${
                        docIsolated
                          ? "border-cyan/50 bg-cyan/12 text-cyan hover:bg-cyan/20"
                          : "border-cab-edge bg-lcd text-muted hover:text-ink"
                      }`}
                    >
                      {docIsolated ? "This canvas only" : "Full chat history"}
                    </button>
                  )}
                  {selectedExcerpt && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan/50 bg-cyan/10 px-2.5 py-0.5 font-mono text-[11px] text-cyan">
                      <span className="max-w-[220px] truncate">
                        Selection: &ldquo;{selectedExcerpt}&rdquo;
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedExcerpt(null)}
                        title="Clear selected excerpt"
                        className="hover:text-ink"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
              )}

              {pendingAttachments.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {pendingAttachments.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-xs text-ink"
                    >
                      {att.is_image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/files/${att.id}`}
                          alt={att.filename}
                          className="h-6 w-6 rounded object-cover"
                        />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-alpine" />
                      )}
                      <span className="max-w-[160px] truncate">{att.filename}</span>
                      {att.is_image ? (
                        <button
                          type="button"
                          disabled={uploading}
                          title="Remove background (transparent cutout)"
                          onClick={() => handleRemoveImageBg(att.id, true)}
                          className="inline-flex items-center gap-0.5 rounded border border-alpine/40 bg-alpine/10 px-1 py-0.5 text-[10px] text-alpine hover:bg-alpine/20 disabled:opacity-40"
                        >
                          <Scissors className="h-2.5 w-2.5" />
                          Cutout
                        </button>
                      ) : (
                        <button
                          type="button"
                          title="Open in Document Canvas"
                          onClick={() => {
                            setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id));
                            handleOpenAttachmentInCanvas(att.id);
                          }}
                          className="rounded border border-alpine/40 bg-alpine/10 px-1 py-0.5 text-[10px] text-alpine hover:bg-alpine/20"
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                        }
                        className="text-muted hover:text-ink"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                value={prompt}
                onPaste={handlePaste}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (slashMatches.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSlashIndex((i) => Math.min(slashMatches.length - 1, i + 1));
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSlashIndex((i) => Math.max(0, i - 1));
                      return;
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      applySlashPrompt(slashMatches[slashIndex]);
                      return;
                    }
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                rows={2}
                placeholder={
                  isRosey
                    ? "Write something cozy... (/ for shortcuts, Enter to send)"
                    : "Message... (/ prompts, Ctrl+V screenshots, Enter to send)"
                }
                className="max-h-48 w-full resize-none bg-transparent px-1.5 py-1 text-[15px] text-ink placeholder-muted/60 focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between border-t border-cab-edge/60 pt-2">
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => handleFileFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach files or paste screenshots (Ctrl+V)"
                    className={
                      isRosey
                        ? "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-[#b87f2d] transition hover:bg-[#fbf0dc] disabled:opacity-40"
                        : "inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-mono text-[11px] uppercase tracking-wider text-muted hover:bg-cab-hi hover:text-ink disabled:opacity-40"
                    }
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{uploading ? "Uploading..." : "Attach"}</span>
                  </button>

                  {auth?.searxng_enabled && (
                    <button
                      type="button"
                      onClick={() => setWebSearch((v) => !v)}
                      title="Force web search for this message (resets automatically after sending — assistant can also search on its own)"
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition ${
                        isRosey
                          ? webSearch
                            ? "border border-[#78c9aa] bg-[#dff5ec] text-[#227a5f]"
                            : "text-[#2a8a6e] hover:bg-[#e6f7f0]"
                          : webSearch
                            ? "border border-cyan/50 bg-cyan/15 text-cyan"
                            : "text-muted hover:bg-cab-hi hover:text-ink"
                      }`}
                    >
                      {isRosey ? <Shell className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}
                      <span>Web</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setThinkingMode((m) => (m === "auto" ? "off" : m === "off" ? "on" : "auto"))
                    }
                    title="Cycle reasoning mode: Auto / Off / On"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition ${
                      isRosey
                        ? thinkingMode === "on"
                          ? "border border-[#b194d6] bg-[#ebe0f9] text-[#6d4b99]"
                          : thinkingMode === "off"
                            ? "border border-cab-edge bg-lcd text-muted/70 line-through"
                            : "text-[#7d5ba6] hover:bg-[#f2ebfb]"
                        : thinkingMode === "on"
                          ? "border border-alpine/50 bg-alpine/15 text-alpine"
                          : thinkingMode === "off"
                            ? "border border-cab-edge bg-lcd text-muted/70 line-through"
                            : "text-muted hover:bg-cab-hi hover:text-ink"
                    }`}
                  >
                    {isRosey ? (
                      <WandSparkles className="h-3.5 w-3.5" />
                    ) : (
                      <Brain className="h-3.5 w-3.5" />
                    )}
                    <span className="hidden sm:inline">Think: {thinkingMode}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setControlsOpen((v) => !v)}
                    title="Temperature & generation controls"
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition ${
                      isRosey
                        ? controlsOpen || temperature !== null
                          ? "border border-[#d98c9e] bg-[#fae1e7] text-[#a5455a]"
                          : "text-[#b8566b] hover:bg-[#fae6ea]"
                        : controlsOpen || temperature !== null
                          ? "border border-alpine/50 bg-alpine/15 text-alpine"
                          : "text-muted hover:bg-cab-hi hover:text-ink"
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    {temperature !== null && <span>{temperature.toFixed(1)}</span>}
                  </button>
                </div>

                {streaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-danger/50 bg-danger/15 px-3 py-1.5 font-alpine-display text-xs uppercase tracking-wider text-red-300 hover:bg-danger/25"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!prompt.trim() || !selectedProvider}
                    onClick={handleSend}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-1.5 font-alpine-display text-xs uppercase tracking-wider text-room shadow-[0_0_16px_rgba(108,232,43,0.2)] transition hover:brightness-110 disabled:opacity-35 disabled:shadow-none"
                  >
                    {isRosey ? <Send className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
                    Send
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      <DocumentCanvas
        open={docsOpen}
        onClose={() => {
          flushPendingDocSave().catch(() => {});
          setDocsOpen(false);
        }}
        documents={documents}
        activeDoc={activeDoc}
        aiEditing={aiEditingDoc}
        streaming={streaming}
        imageGenEnabled={Boolean(mediaStatus?.image_gen_enabled)}
        canUndo={docUndoStack.length > 0}
        canRedo={docRedoStack.length > 0}
        onUndo={handleDocUndo}
        onRedo={handleDocRedo}
        onSelectDoc={handleSelectDoc}
        onCreateDoc={handleCreateDoc}
        onImportFile={handleImportDocFile}
        onDocChange={handleDocChange}
        onSaveSnapshot={handleSaveDocSnapshot}
        onDeleteDoc={handleDeleteDoc}
        onRestoreDoc={(restored) => {
          setActiveDoc(restored);
          refreshDocuments().catch(() => {});
        }}
        onRunAiPrompt={(instruction, selection) => {
          sendMessage(instruction, { documentSelectionOverride: selection || null });
        }}
        onSelectExcerpt={(excerpt) => {
          setSelectedExcerpt(excerpt);
          setTimeout(() => textareaRef.current?.focus(), 0);
        }}
        onOpenImageInDesign={handleOpenImageInDesign}
      />

      <ContextDrawer
        open={contextOpen}
        onClose={() => setContextOpen(false)}
        activeProject={activeProject}
        memories={memories}
        onProjectUpdated={(updated) =>
          setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
        }
        onMemoriesChanged={() => refreshMemories(activeProjectId)}
      />

      {tweakImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !tweakBusy && setTweakImage(null)}
        >
          <div
            className="mm-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-cab-edge"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-cab-edge bg-cab px-4 py-2.5">
              <div className="flex items-center gap-2">
                <WandSparkles className="h-4 w-4 text-cyan" />
                <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ink">
                  Edit Image with AI
                </span>
                <span className="hidden rounded bg-cyan/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan sm:inline">
                  Isolated · No chat context rot
                </span>
              </div>
              <button
                type="button"
                disabled={tweakBusy}
                onClick={() => setTweakImage(null)}
                className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink disabled:opacity-40"
                title="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
              <div className="flex items-center justify-center overflow-hidden rounded-lg border border-cab-edge bg-lcd p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/files/${tweakImage.imageId}`}
                  alt={tweakImage.caption || "Image to edit"}
                  className="max-h-[46vh] max-w-full rounded object-contain"
                />
              </div>

              {tweakImage.steps.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                    Versions:
                  </span>
                  {tweakImage.steps.map((s, idx) => (
                    <button
                      key={`${s.id}-${idx}`}
                      type="button"
                      disabled={tweakBusy}
                      onClick={() =>
                        setTweakImage((prev) => (prev ? { ...prev, imageId: s.id } : null))
                      }
                      title={s.prompt}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] transition ${
                        tweakImage.imageId === s.id
                          ? "border-cyan/60 bg-cyan/15 text-cyan"
                          : "border-cab-edge bg-lcd text-muted hover:text-ink"
                      }`}
                    >
                      {idx === 0 ? "Original" : `v${idx + 1}`}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-muted">
                  What should change? (keeps the current image as reference)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tweakPrompt}
                    disabled={tweakBusy}
                    onChange={(e) => setTweakPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleRunTweakImage();
                      }
                    }}
                    placeholder="e.g. Give him a glowing battleaxe and warmer torchlight..."
                    className="flex-1 rounded-lg border border-cab-edge bg-lcd px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-cyan focus:outline-none"
                    autoFocus
                  />
                  <button
                    type="button"
                    disabled={tweakBusy || !tweakPrompt.trim()}
                    onClick={handleRunTweakImage}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan px-3.5 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-room transition hover:brightness-110 disabled:opacity-40"
                  >
                    <Sparkles className={`h-3.5 w-3.5 ${tweakBusy ? "animate-spin" : ""}`} />
                    <span>{tweakBusy ? "Editing..." : "Apply Edit"}</span>
                  </button>
                </div>
                {tweakError && (
                  <p className="font-mono text-xs text-red-400">{tweakError}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cab-edge pt-2.5">
                <button
                  type="button"
                  disabled={tweakBusy}
                  onClick={() => {
                    const id = tweakImage.imageId;
                    const cap = tweakImage.caption;
                    setTweakImage(null);
                    handleOpenImageInDesign(id, cap);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-alpine/60 bg-alpine/10 px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-alpine hover:bg-alpine hover:text-room"
                >
                  <Palette className="h-3.5 w-3.5" />
                  <span>Open in Design</span>
                </button>
                <a
                  href={`/api/files/${tweakImage.imageId}`}
                  download
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cab-edge bg-lcd px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-ink hover:border-alpine/70 hover:text-alpine"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Save PNG</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        conversations={conversations}
        hasActiveConv={Boolean(activeConvId) && !temporaryMode}
        temporaryMode={temporaryMode}
        onSelectConversation={selectConversation}
        onNewChat={() => startNewChat(false)}
        onToggleTemp={() => startNewChat(!temporaryMode)}
        onExport={handleExport}
        onOpenDocs={() => setDocsOpen(true)}
        onOpenSettings={() => router.push("/settings")}
      />
    </div>
  );
}
