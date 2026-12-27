"use client";

import {
  ArrowLeft,
  BookHeart,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  Heart,
  KeyRound,
  Lock,
  Palette,
  Pencil,
  Plus,
  Server,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Users,
  WandSparkles,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { useTheme } from "@/components/ThemeProvider";
import { api, ApiError } from "@/lib/api";
import type {
  AdminAccessRequest,
  AdminUser,
  AuthStatus,
  ImageEngineTestResult,
  MediaStatus,
  Memory,
  Project,
  Provider,
  ProviderTestResult,
  SlashPrompt,
  ThemeName,
} from "@/lib/types";

type Tab = "providers" | "projects" | "memories" | "prompts" | "account";

const LOCAL_PRESETS = [
  { label: "llama.cpp / ninfer", name: "Local Engine", base_url: "http://localhost:8080/v1" },
  { label: "Ollama", name: "Ollama", base_url: "http://localhost:11434/v1" },
  { label: "vLLM", name: "vLLM", base_url: "http://localhost:8000/v1" },
];

function parseUrlLines(raw: string): string[] {
  return raw
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatCtx(ctx?: number | null): string | null {
  if (!ctx) return null;
  if (ctx >= 1024) return `${Math.round(ctx / 1024)}k ctx`;
  return `${ctx} ctx`;
}

export default function SettingsPage() {
  const router = useRouter();
  const { isRosey, previewTheme, setUserTheme, setPreviewTheme } = useTheme();
  const [tab, setTab] = useState<Tab>("providers");
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [providers, setProviders] = useState<Provider[]>([]);
  const [personaDrafts, setPersonaDrafts] = useState<Record<string, string>>({});
  const [savingPersonaId, setSavingPersonaId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [projects, setProjects] = useState<Project[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [prompts, setPrompts] = useState<SlashPrompt[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [accessRequests, setAccessRequests] = useState<AdminAccessRequest[]>([]);
  const [reqThemeDrafts, setReqThemeDrafts] = useState<Record<string, ThemeName>>({});
  const [resetPwUserId, setResetPwUserId] = useState<string | null>(null);
  const [resetPwDraft, setResetPwDraft] = useState("");

  // Image & Media studio config (admin)
  const [mediaStatus, setMediaStatus] = useState<MediaStatus | null>(null);
  const [imgBaseUrl, setImgBaseUrl] = useState("");
  const [imgModel, setImgModel] = useState("");
  const [imgApiKey, setImgApiKey] = useState("");
  const [imgTestResult, setImgTestResult] = useState<ImageEngineTestResult | null>(null);
  const [savingImgEngine, setSavingImgEngine] = useState(false);

  // New provider form
  const [pName, setPName] = useState("");
  const [pUrl, setPUrl] = useState("");
  const [pFallbacks, setPFallbacks] = useState("");
  const [pAdminOnly, setPAdminOnly] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pDefaultModel, setPDefaultModel] = useState("");
  const [pSystemPrompt, setPSystemPrompt] = useState("");
  const [pKey, setPKey] = useState("");
  const [pKeyEnv, setPKeyEnv] = useState("");

  // Inline edit state for existing provider
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eName, setEName] = useState("");
  const [eUrl, setEUrl] = useState("");
  const [eFallbacks, setEFallbacks] = useState("");
  const [eDefaultModel, setEDefaultModel] = useState("");
  const [eSystemPrompt, setESystemPrompt] = useState("");
  const [eAdminOnly, setEAdminOnly] = useState(false);
  const [eEnabled, setEEnabled] = useState(true);

  // Project form
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [projPrompt, setProjPrompt] = useState("");
  const [projProviderId, setProjProviderId] = useState("");
  const [projModel, setProjModel] = useState("");

  // Memory form
  const [memContent, setMemContent] = useState("");
  const [memProjectId, setMemProjectId] = useState("");
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editMemDraft, setEditMemDraft] = useState("");

  // ChatGPT import
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importDistill, setImportDistill] = useState(true);
  const [importing, setImporting] = useState(false);

  // Slash prompt form
  const [spSlug, setSpSlug] = useState("");
  const [spTitle, setSpTitle] = useState("");
  const [spContent, setSpContent] = useState("");

  // Account forms
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newDisplay, setNewDisplay] = useState("");
  const [newUserPw, setNewUserPw] = useState("");
  const [newUserTheme, setNewUserTheme] = useState<ThemeName>("alpine");

  const flash = (kind: "ok" | "err", text: string) => {
    setMessage({ kind, text });
    setTimeout(() => setMessage((cur) => (cur?.text === text ? null : cur)), 4000);
  };

  const loadAll = async () => {
    const status = await api.authStatus();
    if (status.needs_setup || (!status.user && status.auth_mode !== "none")) {
      router.replace("/login");
      return;
    }
    setAuth(status);
    setUserTheme(status.user?.theme);
    if (!status.user?.is_admin) {
      setTab("projects");
    }
    const [provs, projs, mems, spList] = await Promise.all([
      api.listProviders(true),
      api.listProjects(),
      api.listMemories(),
      api.listPrompts().catch(() => []),
    ]);
    setProviders(provs);
    setPersonaDrafts(Object.fromEntries(provs.map((p) => [p.id, p.system_prompt || ""])));
    setShowAddForm(provs.length === 0);
    setProjects(projs);
    setMemories(mems);
    setPrompts(spList);
    if (status.user?.is_admin) {
      const [userList, reqList, mStatus] = await Promise.all([
        api.listUsers(),
        api.listAccessRequests().catch(() => []),
        api.mediaStatus().catch(() => null),
      ]);
      setUsers(userList);
      setAccessRequests(reqList);
      if (mStatus) {
        setMediaStatus(mStatus);
        setImgBaseUrl(mStatus.image_gen_base_url || "");
        setImgModel(mStatus.image_gen_model || "");
      }
    }
  };

  useEffect(() => {
    loadAll()
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.replace("/login");
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createProvider({
        name: pName.trim(),
        base_url: pUrl.trim(),
        fallback_urls: parseUrlLines(pFallbacks),
        admin_only: pAdminOnly,
        default_model: pDefaultModel.trim() || undefined,
        system_prompt: pSystemPrompt.trim(),
        api_key: pKey.trim() || undefined,
        api_key_env: pKeyEnv.trim() || undefined,
      });
      const res = await api.testProvider(created.id);
      setTestResults((prev) => ({ ...prev, [created.id]: res }));
      const nextProvs = await api.listProviders(true);
      setProviders(nextProvs);
      setPersonaDrafts(Object.fromEntries(nextProvs.map((p) => [p.id, p.system_prompt || ""])));
      setShowAddForm(false);
      setPName("");
      setPUrl("");
      setPFallbacks("");
      setPAdminOnly(false);
      setPDefaultModel("");
      setPSystemPrompt("");
      setPKey("");
      setPKeyEnv("");
      flash("ok", `Added engine "${created.name}".`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Failed to add engine");
    }
  };

  const startEdit = (p: Provider) => {
    setEditingId(p.id);
    setEName(p.name);
    setEUrl(p.base_url || "");
    setEFallbacks((p.fallback_urls || []).join("\n"));
    setEDefaultModel(p.default_model || "");
    setESystemPrompt(p.system_prompt || "");
    setEAdminOnly(p.admin_only);
    setEEnabled(p.enabled);
  };

  const savePersona = async (p: Provider) => {
    setSavingPersonaId(p.id);
    try {
      const updated = await api.updateProvider(p.id, {
        system_prompt: (personaDrafts[p.id] ?? "").trim(),
      });
      setProviders((prev) =>
        prev.map((item) =>
          item.id === p.id ? { ...item, system_prompt: updated.system_prompt } : item
        )
      );
      setPersonaDrafts((prev) => ({ ...prev, [p.id]: updated.system_prompt || "" }));
      flash("ok", `Saved ${p.name}'s persona.`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not save persona");
    } finally {
      setSavingPersonaId(null);
    }
  };

  const saveEdit = async (id: string) => {
    try {
      await api.updateProvider(id, {
        name: eName.trim(),
        base_url: eUrl.trim(),
        fallback_urls: parseUrlLines(eFallbacks),
        default_model: eDefaultModel.trim(),
        system_prompt: (personaDrafts[id] ?? eSystemPrompt).trim(),
        admin_only: eAdminOnly,
        enabled: eEnabled,
      });
      setEditingId(null);
      const nextProvs = await api.listProviders(true);
      setProviders(nextProvs);
      setPersonaDrafts(Object.fromEntries(nextProvs.map((p) => [p.id, p.system_prompt || ""])));
      flash("ok", "Connection settings updated.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Update failed");
    }
  };

  const pinModel = async (id: string, model: string) => {
    await api.updateProvider(id, { default_model: model });
    setProviders(await api.listProviders(true));
    flash("ok", `Pinned default model "${model}".`);
  };

  const runProviderTest = async (id: string) => {
    const res = await api.testProvider(id);
    setTestResults((prev) => ({ ...prev, [id]: res }));
    setProviders(await api.listProviders(true));
  };

  const removeProvider = async (id: string) => {
    await api.deleteProvider(id);
    setProviders((prev) => prev.filter((p) => p.id !== id));
    flash("ok", "Engine removed.");
  };

  const addProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createProject({
        name: projName.trim(),
        description: projDesc.trim(),
        system_prompt: projPrompt,
        default_provider_id: projProviderId || null,
        default_model: projModel.trim() || null,
      });
      setProjects((prev) => [...prev, created]);
      setProjName("");
      setProjDesc("");
      setProjPrompt("");
      setProjProviderId("");
      setProjModel("");
      flash("ok", `Created project "${created.name}".`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Failed to create project");
    }
  };

  const removeProject = async (id: string) => {
    await api.deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
    flash("ok", "Project removed.");
  };

  const addMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createMemory({
        content: memContent.trim(),
        project_id: memProjectId || null,
      });
      setMemories((prev) => [created, ...prev]);
      setMemContent("");
      flash("ok", "Memory saved.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Failed to save memory");
    }
  };

  const toggleMemory = async (mem: Memory) => {
    const updated = await api.updateMemory(mem.id, { enabled: !mem.enabled });
    setMemories((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  };

  const saveEditMemory = async (id: string) => {
    const trimmed = editMemDraft.trim();
    if (!trimmed) return;
    const updated = await api.updateMemory(id, { content: trimmed });
    setMemories((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    setEditingMemId(null);
    flash("ok", "Memory updated.");
  };

  const removeMemory = async (id: string) => {
    await api.deleteMemory(id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  const handleImportChatGpt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    setImporting(true);
    try {
      const res = await api.importChatGpt(importFile, importDistill);
      setImportFile(null);
      setProjects(await api.listProjects());
      setMemories(await api.listMemories());
      flash(
        "ok",
        `Imported ${res.imported_conversations} chats (${res.imported_messages} messages` +
          (res.skipped_duplicates ? `, ${res.skipped_duplicates} skipped` : "") +
          (res.memories_added ? `, ${res.memories_added} memories distilled` : "") +
          `).`
      );
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const addPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createPrompt({
        slug: spSlug.trim(),
        title: spTitle.trim(),
        content: spContent,
      });
      setPrompts((prev) => [...prev, created].sort((a, b) => a.slug.localeCompare(b.slug)));
      setSpSlug("");
      setSpTitle("");
      setSpContent("");
      flash("ok", `Added slash prompt "/${created.slug}".`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not add prompt");
    }
  };

  const removePrompt = async (id: string) => {
    await api.deletePrompt(id);
    setPrompts((prev) => prev.filter((p) => p.id !== id));
    flash("ok", "Slash prompt removed.");
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.changePassword({ current_password: curPw, new_password: newPw });
      setCurPw("");
      setNewPw("");
      flash("ok", "Password updated.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not change password");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createUser({
        username: newUsername.trim(),
        display_name: newDisplay.trim() || newUsername.trim(),
        password: newUserPw,
        theme: newUserTheme,
      });
      setUsers(await api.listUsers());
      setNewUsername("");
      setNewDisplay("");
      setNewUserPw("");
      setNewUserTheme("alpine");
      flash("ok", `Added user "${created.username}".`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not create user");
    }
  };

  const handleTogglePauseUser = async (u: AdminUser) => {
    try {
      await api.updateUser(u.id, { disabled: !u.disabled });
      setUsers(await api.listUsers());
      flash("ok", u.disabled ? `Re-enabled @${u.username}.` : `Paused @${u.username}.`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not update user");
    }
  };

  const handleSetUserTheme = async (u: AdminUser, nextTheme: ThemeName) => {
    try {
      await api.updateUser(u.id, { theme: nextTheme });
      setUsers(await api.listUsers());
      if (u.id === auth?.user?.id) {
        setUserTheme(nextTheme);
      }
      flash(
        "ok",
        `Set @${u.username}'s theme to ${nextTheme === "rosey" ? "Rosie" : "Alpine Console"}.`
      );
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not update theme");
    }
  };

  const handleResetUserPassword = async (u: AdminUser) => {
    if (resetPwDraft.length < 8) {
      flash("err", "Password must be at least 8 characters.");
      return;
    }
    try {
      await api.updateUser(u.id, { reset_password: resetPwDraft });
      setResetPwUserId(null);
      setResetPwDraft("");
      setUsers(await api.listUsers());
      flash("ok", `Reset password & revoked sessions for @${u.username}.`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not reset password");
    }
  };

  const handleRevokeUserSessions = async (u: AdminUser) => {
    try {
      await api.revokeUserSessions(u.id);
      setUsers(await api.listUsers());
      flash("ok", `Signed out @${u.username} everywhere.`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not revoke sessions");
    }
  };

  const handleDeleteUser = async (id: string) => {
    try {
      await api.deleteUser(id);
      setUsers((prev) => prev.filter((u) => u.id !== id));
      flash("ok", "User deleted.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not delete user");
    }
  };

  const handleApproveRequest = async (req: AdminAccessRequest) => {
    const theme = reqThemeDrafts[req.id] || "alpine";
    try {
      await api.approveAccessRequest(req.id, theme);
      setAccessRequests((prev) => prev.filter((r) => r.id !== req.id));
      setUsers(await api.listUsers());
      flash("ok", `Approved @${req.username} — they're in!`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not approve request");
    }
  };

  const handleDeclineRequest = async (req: AdminAccessRequest) => {
    try {
      await api.declineAccessRequest(req.id);
      setAccessRequests((prev) => prev.filter((r) => r.id !== req.id));
      flash("ok", `Declined @${req.username}.`);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not decline request");
    }
  };

  const handleSaveImageEngine = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingImgEngine(true);
    setImgTestResult(null);
    try {
      const updated = await api.updateImageEngine({
        base_url: imgBaseUrl.trim(),
        model: imgModel.trim(),
        ...(imgApiKey.trim() ? { api_key: imgApiKey.trim() } : {}),
      });
      setMediaStatus(updated);
      setImgApiKey("");
      flash(
        "ok",
        updated.image_gen_enabled
          ? "Image Generation engine saved."
          : "Image Generation engine cleared."
      );
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Could not save image engine");
    } finally {
      setSavingImgEngine(false);
    }
  };

  const handleTestImageEngine = async () => {
    setImgTestResult(null);
    try {
      const res = await api.testImageEngine();
      setImgTestResult(res);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Image engine test failed");
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center font-mono text-xs uppercase tracking-widest text-muted">
        Loading settings...
      </div>
    );
  }

  const isAdmin = Boolean(auth?.user?.is_admin);
  const visibleTabs = (
    [
      ...(isAdmin ? ([["providers", "Engines", Server]] as const) : []),
      ["projects", "Projects", isRosey ? BookHeart : Folder],
      ["memories", "Memories", Sparkles],
      ["prompts", "Prompts", isRosey ? WandSparkles : Terminal],
      ["account", "Account", isRosey ? Heart : Users],
    ] as const
  );

  return (
    <div className="min-h-screen text-ink">
      <div className="mx-auto max-w-4xl px-4 py-6">
        <div className="mm-marquee mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5">
          <BrandMark subtitle="SYSTEM SETTINGS" />
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-cab-edge bg-cab px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-ink hover:border-alpine/60 hover:text-alpine"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isRosey ? "Back to Chat" : "Console"}
          </Link>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex flex-wrap gap-1.5 border-b border-cab-edge pb-3">
          {visibleTabs.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-wider transition ${
                tab === id
                  ? "bg-alpine text-room shadow-[0_0_16px_rgba(108,232,43,0.2)]"
                  : "text-muted hover:bg-cab hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {id === "account" && isAdmin && accessRequests.length > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    tab === id ? "bg-room/20 text-room" : "bg-gold text-room"
                  }`}
                >
                  {accessRequests.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {message && (
          <div
            className={`mb-5 rounded-lg border px-3.5 py-2.5 font-mono text-xs ${
              message.kind === "ok"
                ? "border-alpine/40 bg-alpine/10 text-alpine"
                : "border-danger/40 bg-danger/10 text-red-300"
            }`}
          >
            {message.text}
          </div>
        )}

        {/* ENGINES / PROVIDERS TAB (Admin only) */}
        {tab === "providers" && isAdmin && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ink">
                  Connected Engines
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Configured once for everyone. Non-admin users only see the name — never your IPs
                  or ports.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cab-edge bg-cab px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-ink hover:border-alpine/60 hover:text-alpine"
              >
                {showAddForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {showAddForm ? "Close" : "Add Engine"}
              </button>
            </div>

            {/* Active engine cards FIRST — directly editable persona right on the card */}
            <div className="space-y-4">
              {providers.map((p) => {
                const res = testResults[p.id];
                const live = p.status;
                const ctx = formatCtx(live?.context_length);
                const isEditing = editingId === p.id;
                const draft = personaDrafts[p.id] ?? p.system_prompt ?? "";
                const personaDirty = draft.trim() !== (p.system_prompt || "").trim();

                return (
                  <div key={p.id} className="mm-panel space-y-4 rounded-xl p-5">
                    {/* Top row: identity + live status + clear actions */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={
                              !p.enabled
                                ? "inline-block h-2.5 w-2.5 rounded-full bg-muted/50"
                                : live?.online
                                  ? "mm-led"
                                  : "inline-block h-2.5 w-2.5 rounded-full bg-danger"
                            }
                          />
                          <span className="text-base font-semibold text-ink">{p.name}</span>
                          <span
                            className={`font-mono text-[11px] uppercase tracking-wider ${
                              !p.enabled
                                ? "text-muted"
                                : live?.online
                                  ? "text-alpine"
                                  : "text-red-400"
                            }`}
                          >
                            {!p.enabled
                              ? "Disabled"
                              : live?.online
                                ? `Online${live.latency_ms ? ` · ${live.latency_ms}ms` : ""}`
                                : "Offline"}
                          </span>
                          {live?.active_model && (
                            <span className="rounded border border-cyan/30 bg-cyan/10 px-1.5 py-0.5 font-mono text-[11px] text-cyan">
                              {live.active_model}
                            </span>
                          )}
                          {ctx && (
                            <span className="rounded border border-cab-edge bg-lcd px-1.5 py-0.5 font-mono text-[10px] text-muted">
                              {ctx}
                            </span>
                          )}
                          {live?.vision && (
                            <span className="inline-flex items-center gap-1 rounded border border-alpine/30 bg-alpine/10 px-1.5 py-0.5 font-mono text-[10px] text-alpine">
                              <Eye className="h-3 w-3" />
                              Vision
                            </span>
                          )}
                        </div>

                        <p className="font-mono text-xs text-muted">
                          {p.base_url}
                          {p.fallback_urls.length > 0 && (
                            <span className="text-muted/70">
                              {" "}
                              → {p.fallback_urls.join(" → ")}
                            </span>
                          )}
                          <span className="mx-2 text-cab-edge">·</span>
                          {p.admin_only ? (
                            <span className="inline-flex items-center gap-1 text-gold">
                              <Lock className="h-3 w-3" />
                              Admin only
                            </span>
                          ) : (
                            <span>Shared with everyone</span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => runProviderTest(p.id)}
                          className="rounded-lg border border-cab-edge bg-lcd px-2.5 py-1.5 font-mono text-xs uppercase tracking-wider text-ink hover:border-alpine/60 hover:text-alpine"
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          onClick={() => (isEditing ? setEditingId(null) : startEdit(p))}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs uppercase tracking-wider transition ${
                            isEditing
                              ? "border-alpine/60 bg-alpine/10 text-alpine"
                              : "border-cab-edge bg-lcd text-muted hover:text-ink"
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                          Connection
                        </button>
                        <button
                          type="button"
                          onClick={() => removeProvider(p.id)}
                          title="Remove engine"
                          className="rounded-lg p-1.5 text-muted hover:bg-cab-hi hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Direct Persona editor — always visible, 1-click save */}
                    <div className="space-y-2 border-t border-cab-edge/80 pt-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                          Persona / Base System Prompt
                        </label>
                        <button
                          type="button"
                          disabled={!personaDirty || savingPersonaId === p.id}
                          onClick={() => savePersona(p)}
                          className="rounded-md bg-alpine px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-room transition hover:brightness-110 disabled:opacity-35"
                        >
                          {savingPersonaId === p.id ? "Saving..." : "Save Persona"}
                        </button>
                      </div>
                      <textarea
                        value={draft}
                        onChange={(e) =>
                          setPersonaDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        rows={4}
                        placeholder={`Tell ${p.name} who they are and how to talk (applied to every chat on this engine)...`}
                        className="mm-lcd w-full rounded-lg p-3 font-mono text-xs leading-relaxed text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                      />
                    </div>

                    {/* Expandable connection details */}
                    {isEditing && (
                      <div className="space-y-3 rounded-lg border border-cab-edge bg-lcd/60 p-3.5">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                              Friendly Name
                            </label>
                            <input
                              value={eName}
                              onChange={(e) => setEName(e.target.value)}
                              className="mm-lcd w-full rounded-lg px-3 py-2 text-xs text-ink focus:border-alpine/60 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                              Primary URL
                            </label>
                            <input
                              value={eUrl}
                              onChange={(e) => setEUrl(e.target.value)}
                              className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                            Fallback Seat URLs (optional, one per line)
                          </label>
                          <textarea
                            value={eFallbacks}
                            onChange={(e) => setEFallbacks(e.target.value)}
                            rows={2}
                            className="mm-lcd w-full rounded-lg p-2.5 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                              Pinned Model ID (leave blank for auto-detect)
                            </label>
                            <input
                              value={eDefaultModel}
                              onChange={(e) => setEDefaultModel(e.target.value)}
                              className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                            />
                          </div>
                          <div className="flex items-end gap-5 pb-2 font-mono text-xs text-muted">
                            <label className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={eEnabled}
                                onChange={(e) => setEEnabled(e.target.checked)}
                                className="accent-alpine"
                              />
                              Enabled
                            </label>
                            <label className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={eAdminOnly}
                                onChange={(e) => setEAdminOnly(e.target.checked)}
                                className="accent-alpine"
                              />
                              Admin-only
                            </label>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => saveEdit(p.id)}
                            className="rounded-lg bg-alpine px-3.5 py-1.5 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
                          >
                            Save Connection
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-cab-edge bg-cab px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-muted hover:text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Test output */}
                    {res && (
                      <div className="space-y-2 border-t border-cab-edge/80 pt-3 font-mono text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          {res.ok ? (
                            <>
                              <CheckCircle2 className="h-4 w-4 text-alpine" />
                              <span className="text-alpine">
                                Responding at {res.active_url} ({res.latency_ms}ms)
                              </span>
                            </>
                          ) : (
                            <>
                              <XCircle className="h-4 w-4 text-danger" />
                              <span className="text-red-300">
                                {res.error || "Connection failed"}
                              </span>
                            </>
                          )}
                        </div>
                        {res.ok && res.models.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] uppercase tracking-wider text-muted">
                              Pin model:
                            </span>
                            {res.models.map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => pinModel(p.id, m)}
                                className={`rounded border px-2 py-0.5 text-[11px] transition ${
                                  p.default_model === m
                                    ? "border-alpine bg-alpine/15 text-alpine"
                                    : "border-cab-edge bg-lcd text-cyan hover:border-alpine/60"
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Collapsible Add Engine form */}
            {showAddForm && (
              <form onSubmit={addProvider} className="mm-panel space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-alpine">
                    Add Inference Engine
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {LOCAL_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          if (!pName) setPName(preset.name);
                          setPUrl(preset.base_url);
                        }}
                        className="rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-muted hover:border-alpine/60 hover:text-alpine"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                      Friendly Name
                    </label>
                    <input
                      required
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      placeholder="e.g. Local AI"
                      className="mm-lcd w-full rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                      Endpoint URL (/v1)
                    </label>
                    <input
                      required
                      value={pUrl}
                      onChange={(e) => setPUrl(e.target.value)}
                      placeholder="http://localhost:8080/v1"
                      className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 font-mono text-xs text-muted">
                    <input
                      type="checkbox"
                      checked={pAdminOnly}
                      onChange={(e) => setPAdminOnly(e.target.checked)}
                      className="accent-alpine"
                    />
                    Admin-only
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-muted hover:text-ink"
                  >
                    {showAdvanced ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    Fallback URLs / API Key
                  </button>
                </div>

                {showAdvanced && (
                  <div className="space-y-3 border-t border-cab-edge pt-3">
                    <textarea
                      value={pFallbacks}
                      onChange={(e) => setPFallbacks(e.target.value)}
                      rows={2}
                      placeholder="Fallback seat URLs (optional, one per line)"
                      className="mm-lcd w-full rounded-lg p-2.5 font-mono text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                    />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <input
                        value={pDefaultModel}
                        onChange={(e) => setPDefaultModel(e.target.value)}
                        placeholder="Pin Model ID (optional)"
                        className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                      />
                      <input
                        type="password"
                        value={pKey}
                        onChange={(e) => setPKey(e.target.value)}
                        placeholder="API Key (optional)"
                        className="mm-lcd rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                      />
                      <input
                        value={pKeyEnv}
                        onChange={(e) => setPKeyEnv(e.target.value)}
                        placeholder="Or Env Var Name"
                        className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add &amp; Test Engine
                </button>
              </form>
            )}

            {/* Image Generation & Background Removal Studio */}
            <div className="mm-panel space-y-4 rounded-xl p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ink">
                    <Palette className="h-4 w-4 text-gold" />
                    Image Generation &amp; Media Studio
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Connect an OpenAI-compatible{" "}
                    <code className="font-mono text-ink">/v1/images/generations</code> server
                    (stable-diffusion.cpp, Forge, ComfyUI) so users and the assistant can generate
                    backdrops and artwork inside the Design Canvas.
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
                    mediaStatus?.bg_remove_mode === "sidecar"
                      ? "border-alpine/50 bg-alpine/12 text-alpine"
                      : "border-cab-edge bg-lcd text-muted"
                  }`}
                >
                  BG Cutout:{" "}
                  {mediaStatus?.bg_remove_mode === "sidecar"
                    ? "rembg sidecar"
                    : mediaStatus?.bg_remove_mode === "local_rembg"
                      ? "local rembg"
                      : "built-in"}
                </span>
              </div>

              <form onSubmit={handleSaveImageEngine} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                      Image Engine URL (/v1)
                    </label>
                    <input
                      value={imgBaseUrl}
                      onChange={(e) => setImgBaseUrl(e.target.value)}
                      placeholder="http://192.168.1.22:8030/v1 (leave blank to disable)"
                      className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted">
                      Model (optional)
                    </label>
                    <input
                      value={imgModel}
                      onChange={(e) => setImgModel(e.target.value)}
                      placeholder="sdxl-lightning / flux"
                      className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={imgApiKey}
                    onChange={(e) => setImgApiKey(e.target.value)}
                    placeholder={
                      mediaStatus?.has_image_gen_api_key
                        ? "API key saved (enter new to replace)"
                        : "API key (optional)"
                    }
                    className="mm-lcd min-w-[200px] flex-1 rounded-lg px-3 py-1.5 text-xs text-ink placeholder-muted/50 focus:border-alpine/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingImgEngine}
                    className="rounded-lg bg-alpine px-3.5 py-1.5 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110 disabled:opacity-40"
                  >
                    {savingImgEngine ? "Saving..." : "Save"}
                  </button>
                  {mediaStatus?.image_gen_enabled && (
                    <button
                      type="button"
                      onClick={handleTestImageEngine}
                      className="rounded-lg border border-cab-edge bg-lcd px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-ink hover:border-alpine/60"
                    >
                      Test
                    </button>
                  )}
                </div>

                {imgTestResult && (
                  <div
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 font-mono text-xs ${
                      imgTestResult.ok
                        ? "border-alpine/40 bg-alpine/10 text-alpine"
                        : "border-danger/40 bg-danger/10 text-red-300"
                    }`}
                  >
                    {imgTestResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {imgTestResult.ok
                        ? `Connected (${imgTestResult.latency_ms}ms)${imgTestResult.models.length ? ` · ${imgTestResult.models.join(", ")}` : ""}`
                        : imgTestResult.error || "Connection failed"}
                    </span>
                  </div>
                )}
              </form>
            </div>
          </div>
        )}

        {/* PROJECTS TAB */}
        {tab === "projects" && (
          <div className="space-y-6">
            <form onSubmit={addProject} className="mm-panel space-y-3 rounded-xl p-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                Create Project
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Project Name (e.g. Homelab Ops)"
                  className="mm-lcd rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                />
                <input
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Short description (optional)"
                  className="mm-lcd rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                />
                <select
                  value={projProviderId}
                  onChange={(e) => setProjProviderId(e.target.value)}
                  className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                >
                  <option value="" className="bg-cab">
                    Default Engine (optional)
                  </option>
                  {providers
                    .filter((p) => p.enabled)
                    .map((p) => (
                      <option key={p.id} value={p.id} className="bg-cab">
                        {p.name}
                      </option>
                    ))}
                </select>
                <input
                  value={projModel}
                  onChange={(e) => setProjModel(e.target.value)}
                  placeholder="Default Model ID (optional)"
                  className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                />
              </div>
              <textarea
                value={projPrompt}
                onChange={(e) => setProjPrompt(e.target.value)}
                rows={4}
                placeholder="System prompt applied to all conversations in this project..."
                className="mm-lcd w-full rounded-lg p-3 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Project
              </button>
            </form>

            <div className="space-y-3">
              {projects.length === 0 && (
                <p className="font-mono text-xs text-muted">No projects yet.</p>
              )}
              {projects.map((proj) => (
                <div
                  key={proj.id}
                  className="mm-panel flex items-start justify-between gap-3 rounded-xl p-4"
                >
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-ink">{proj.name}</h3>
                    {proj.description && (
                      <p className="mt-0.5 text-xs text-muted">{proj.description}</p>
                    )}
                    {proj.system_prompt && (
                      <p className="mt-2 line-clamp-2 font-mono text-[11px] text-cyan/80">
                        {proj.system_prompt}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeProject(proj.id)}
                    className="rounded-lg p-1.5 text-muted hover:bg-cab-hi hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MEMORIES TAB */}
        {tab === "memories" && (
          <div className="space-y-6">
            <form onSubmit={addMemory} className="mm-panel space-y-3 rounded-xl p-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                Add Memory
              </h2>
              <textarea
                required
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
                rows={2}
                placeholder="Fact to inject into model context..."
                className="mm-lcd w-full rounded-lg p-3 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={memProjectId}
                  onChange={(e) => setMemProjectId(e.target.value)}
                  className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                >
                  <option value="" className="bg-cab">
                    Global (all projects)
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-cab">
                      Project: {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Memory
                </button>
              </div>
            </form>

            <div className="space-y-2">
              {memories.length === 0 && (
                <p className="font-mono text-xs text-muted">No memories stored yet.</p>
              )}
              {memories.map((mem) => {
                const proj = projects.find((p) => p.id === mem.project_id);
                return (
                  <div
                    key={mem.id}
                    className="mm-panel flex items-start gap-3 rounded-xl p-3.5"
                  >
                    <input
                      type="checkbox"
                      checked={mem.enabled}
                      onChange={() => toggleMemory(mem)}
                      className="mt-0.5 accent-alpine"
                    />
                    <div className="min-w-0 flex-1">
                      {editingMemId === mem.id ? (
                        <div className="space-y-2">
                          <textarea
                            autoFocus
                            rows={3}
                            value={editMemDraft}
                            onChange={(e) => setEditMemDraft(e.target.value)}
                            className="mm-lcd w-full rounded-lg p-2.5 text-xs text-ink focus:border-alpine/60 focus:outline-none"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => saveEditMemory(mem.id)}
                              className="rounded-md bg-alpine px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-room"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemId(null)}
                              className="rounded-md border border-cab-edge px-2.5 py-1 font-mono text-[11px] uppercase text-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p
                            className={`text-xs leading-relaxed ${
                              mem.enabled ? "text-ink" : "text-muted line-through"
                            }`}
                          >
                            {mem.content}
                          </p>
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="inline-block rounded border border-cab-edge bg-lcd px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                              {proj ? proj.name : "Global"}
                            </span>
                            <span className="font-mono text-[10px] text-muted/60">
                              {mem.updated_at.slice(0, 10)}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                    {editingMemId !== mem.id && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMemId(mem.id);
                            setEditMemDraft(mem.content);
                          }}
                          title="Edit memory"
                          className="rounded-lg p-1.5 text-muted hover:bg-cab-hi hover:text-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeMemory(mem.id)}
                          title="Delete memory"
                          className="rounded-lg p-1.5 text-muted hover:bg-cab-hi hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* SLASH PROMPTS TAB */}
        {tab === "prompts" && (
          <div className="space-y-6">
            <form onSubmit={addPrompt} className="mm-panel space-y-3 rounded-xl p-4">
              <div>
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                  Add Slash Prompt
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Type <code className="text-alpine">/slug</code> in the chat composer to insert
                  your prompt instantly. Built-ins: /summarize, /explain, /fix, /shorter, /bullets.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  required
                  value={spSlug}
                  onChange={(e) => setSpSlug(e.target.value)}
                  placeholder="Slug (e.g. review)"
                  className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                />
                <input
                  required
                  value={spTitle}
                  onChange={(e) => setSpTitle(e.target.value)}
                  placeholder="Title (e.g. Code review)"
                  className="mm-lcd rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                />
              </div>
              <textarea
                required
                value={spContent}
                onChange={(e) => setSpContent(e.target.value)}
                rows={3}
                placeholder="Prompt template inserted into the composer..."
                className="mm-lcd w-full rounded-lg p-3 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Prompt
              </button>
            </form>

            <div className="space-y-2">
              {prompts.length === 0 && (
                <p className="font-mono text-xs text-muted">
                  No custom slash prompts yet — built-in shortcuts are ready in chat.
                </p>
              )}
              {prompts.map((sp) => (
                <div
                  key={sp.id}
                  className="mm-panel flex items-start justify-between gap-3 rounded-xl p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-alpine">
                        /{sp.slug}
                      </span>
                      <span className="text-xs font-medium text-ink">{sp.title}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 font-mono text-[11px] text-muted">
                      {sp.content}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removePrompt(sp.id)}
                    className="rounded-lg p-1.5 text-muted hover:bg-cab-hi hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ACCOUNT TAB */}
        {tab === "account" && (
          <div className="space-y-6">
            {/* Self-serve ChatGPT Importer (strictly scoped to the logged-in user) */}
            <form onSubmit={handleImportChatGpt} className="mm-panel space-y-3 rounded-xl p-4">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-alpine" />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                  Import ChatGPT History
                </h2>
              </div>
              <p className="text-xs text-muted">
                Upload your OpenAI data export (<code className="text-ink">.zip</code> or{" "}
                <code className="text-ink">conversations.json</code>). Imported chats go into your
                private <strong className="text-ink">ChatGPT Archive</strong> project — nobody else
                can see them.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="mm-lcd max-w-full rounded-lg px-3 py-1.5 font-mono text-xs text-ink file:mr-3 file:rounded file:border-0 file:bg-cab-hi file:px-2.5 file:py-1 file:font-mono file:text-[11px] file:text-alpine"
                />
                <label className="flex items-center gap-2 font-mono text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={importDistill}
                    onChange={(e) => setImportDistill(e.target.checked)}
                    className="accent-alpine"
                  />
                  Also distill personal memories
                </label>
              </div>
              <button
                type="submit"
                disabled={!importFile || importing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110 disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {importing ? "Importing..." : "Import Export"}
              </button>
            </form>

            {auth?.auth_mode === "none" ? (
              <div className="mm-panel rounded-xl p-4 font-mono text-xs text-muted">
                Running in <code className="text-alpine">AUTH_MODE=none</code> (single local user).
                Set <code className="text-alpine">AUTH_MODE=local</code> in{" "}
                <code className="text-ink">.env</code> to enable built-in login and household
                accounts.
              </div>
            ) : (
              <>
                <form onSubmit={handleChangePassword} className="mm-panel space-y-3 rounded-xl p-4">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-alpine" />
                    <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                      Change Password
                    </h2>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      type="password"
                      required
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      placeholder="Current password"
                      className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      placeholder="New password (min 8 chars)"
                      className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
                  >
                    Update Password
                  </button>
                </form>

                {isAdmin && accessRequests.length > 0 && (
                  <div className="mm-panel space-y-3 rounded-xl border-gold/40 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-gold">
                          Pending Access Requests ({accessRequests.length})
                        </h2>
                        <p className="mt-0.5 text-xs text-muted">
                          Approving creates their account and signs them in automatically if they
                          are still waiting on the login screen.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {accessRequests.map((req) => (
                        <div
                          key={req.id}
                          className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-cab-edge bg-lcd/80 px-3.5 py-3 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">{req.display_name}</span>
                              <span className="font-mono text-muted">@{req.username}</span>
                              <span className="font-mono text-[10px] text-muted/70">
                                {req.created_at.slice(0, 16).replace("T", " ")} UTC
                              </span>
                            </div>
                            {req.who && (
                              <p className="text-ink/90">
                                <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                                  Who:{" "}
                                </span>
                                {req.who}
                              </p>
                            )}
                            {req.contact && (
                              <p className="text-muted">
                                <span className="font-mono text-[10px] uppercase tracking-wider">
                                  Contact:{" "}
                                </span>
                                {req.contact}
                              </p>
                            )}
                            {req.note && (
                              <p className="italic text-muted">&ldquo;{req.note}&rdquo;</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              value={reqThemeDrafts[req.id] || "alpine"}
                              onChange={(e) =>
                                setReqThemeDrafts((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value as ThemeName,
                                }))
                              }
                              aria-label={`Theme for ${req.username}`}
                              className="rounded border border-cab-edge bg-cab px-2 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted hover:text-ink focus:outline-none"
                            >
                              <option value="alpine" className="bg-cab">
                                Alpine
                              </option>
                              <option value="rosey" className="bg-cab">
                                Rosie
                              </option>
                            </select>
                            <button
                              type="button"
                              onClick={() => handleApproveRequest(req)}
                              className="rounded-lg bg-alpine px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-room hover:brightness-110"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeclineRequest(req)}
                              className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-red-300 hover:bg-danger/20"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {isAdmin && (
                  <div className="mm-panel space-y-4 rounded-xl p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-ink">
                          Household &amp; Friend Accounts
                        </h2>
                        <p className="mt-0.5 text-xs text-muted">
                          Non-admin accounts automatically use shared engines with gentle concurrency,
                          rate, and context limits so your local GPUs stay responsive.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTheme(previewTheme === "rosey" ? null : "rosey")
                        }
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition ${
                          previewTheme === "rosey"
                            ? "border-alpine/60 bg-alpine/15 text-alpine"
                            : "border-cab-edge bg-lcd text-muted hover:border-alpine/50 hover:text-ink"
                        }`}
                      >
                        <Palette className="h-3.5 w-3.5" />
                        {previewTheme === "rosey" ? "Exit Rosie Preview" : "Preview Rosie"}
                      </button>
                    </div>
                    <form onSubmit={handleCreateUser} className="grid gap-3 sm:grid-cols-4">
                      <input
                        required
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        placeholder="Username"
                        className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                      />
                      <input
                        value={newDisplay}
                        onChange={(e) => setNewDisplay(e.target.value)}
                        placeholder="Display name"
                        className="mm-lcd rounded-lg px-3 py-2 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                      />
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newUserPw}
                        onChange={(e) => setNewUserPw(e.target.value)}
                        placeholder="Password (min 8 chars)"
                        className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
                      />
                      <select
                        value={newUserTheme}
                        onChange={(e) => setNewUserTheme(e.target.value as ThemeName)}
                        aria-label="Account theme"
                        className="mm-lcd rounded-lg px-3 py-2 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                      >
                        <option value="alpine" className="bg-cab">
                          Theme: Alpine
                        </option>
                        <option value="rosey" className="bg-cab">
                          Theme: Rosie
                        </option>
                      </select>
                      <button
                        type="submit"
                        className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-alpine px-3.5 py-2 font-mono text-xs font-bold uppercase tracking-wider text-room hover:brightness-110"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Account
                      </button>
                    </form>

                    <div className="space-y-2.5 border-t border-cab-edge pt-3">
                      {users.map((u) => (
                        <div
                          key={u.id}
                          className="space-y-2 rounded-lg border border-cab-edge bg-lcd/80 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                {u.active_streams > 0 && <span className="mm-led" title="Streaming now" />}
                                <span
                                  className={`font-medium ${
                                    u.disabled ? "text-muted line-through" : "text-ink"
                                  }`}
                                >
                                  {u.display_name}
                                </span>
                                <span className="font-mono text-muted">@{u.username}</span>
                                {u.is_admin && (
                                  <span className="rounded border border-alpine/40 bg-alpine/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-alpine">
                                    admin
                                  </span>
                                )}
                                {u.theme === "rosey" && (
                                  <span className="rounded border border-[#d8899a]/50 bg-[#d8899a]/15 px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-[#d8899a]">
                                    Rosie
                                  </span>
                                )}
                                {u.disabled && (
                                  <span className="rounded border border-danger/40 bg-danger/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-red-300">
                                    paused
                                  </span>
                                )}
                              </div>
                              <p className="font-mono text-[11px] text-muted">
                                {u.conversations_count} chats · {u.messages_24h} msgs (24h) /{" "}
                                {u.messages_total} total · {u.active_sessions} sessions
                                {u.last_active_at && ` · last ${u.last_active_at.slice(0, 10)}`}
                              </p>
                            </div>

                            {u.id !== auth?.user?.id && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  value={u.theme === "rosey" ? "rosey" : "alpine"}
                                  onChange={(e) =>
                                    handleSetUserTheme(u, e.target.value as ThemeName)
                                  }
                                  aria-label={`Theme for ${u.username}`}
                                  className="rounded border border-cab-edge bg-cab px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:border-alpine/50 hover:text-ink focus:outline-none"
                                >
                                  <option value="alpine" className="bg-cab">
                                    Alpine
                                  </option>
                                  <option value="rosey" className="bg-cab">
                                    Rosie
                                  </option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePauseUser(u)}
                                  className="rounded border border-cab-edge bg-cab px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:border-gold/50 hover:text-gold"
                                >
                                  {u.disabled ? "Resume" : "Pause"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetPwUserId(resetPwUserId === u.id ? null : u.id);
                                    setResetPwDraft("");
                                  }}
                                  className="rounded border border-cab-edge bg-cab px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:border-alpine/50 hover:text-ink"
                                >
                                  Reset PW
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRevokeUserSessions(u)}
                                  className="rounded border border-cab-edge bg-cab px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted hover:text-ink"
                                >
                                  Sign Out
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u.id)}
                                  title="Delete account"
                                  className="rounded p-1 text-muted hover:bg-cab-hi hover:text-danger"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {resetPwUserId === u.id && (
                            <div className="flex flex-wrap items-center gap-2 border-t border-cab-edge/70 pt-2">
                              <input
                                type="password"
                                autoFocus
                                minLength={8}
                                value={resetPwDraft}
                                onChange={(e) => setResetPwDraft(e.target.value)}
                                placeholder="New password (min 8 chars)"
                                className="mm-lcd flex-1 rounded px-2.5 py-1.5 font-mono text-xs text-ink focus:border-alpine/60 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleResetUserPassword(u)}
                                className="rounded bg-alpine px-2.5 py-1.5 font-mono text-[10px] font-bold uppercase text-room"
                              >
                                Set Password
                              </button>
                              <button
                                type="button"
                                onClick={() => setResetPwUserId(null)}
                                className="rounded border border-cab-edge px-2 py-1.5 font-mono text-[10px] uppercase text-muted"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
