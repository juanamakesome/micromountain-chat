"use client";

import { BookOpen, FileText, Loader2, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Attachment, Memory, Project } from "@/lib/types";

export function ContextDrawer({
  open,
  onClose,
  activeProject,
  memories,
  onProjectUpdated,
  onMemoriesChanged,
}: {
  open: boolean;
  onClose: () => void;
  activeProject: Project | null;
  memories: Memory[];
  onProjectUpdated: (proj: Project) => void;
  onMemoriesChanged: () => Promise<void>;
}) {
  const [promptDraft, setPromptDraft] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [newMemory, setNewMemory] = useState("");
  const [scopeGlobal, setScopeGlobal] = useState(true);
  const [savingMemory, setSavingMemory] = useState(false);
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editMemDraft, setEditMemDraft] = useState("");
  const [projectFiles, setProjectFiles] = useState<Attachment[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setPromptDraft(activeProject?.system_prompt || "");
    setScopeGlobal(!activeProject);
    setFileError(null);
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoadingFiles(true);
    const req = activeProject
      ? api.listProjectFiles(activeProject.id)
      : api.listGlobalKnowledgeFiles();
    req
      .then((files) => {
        if (!cancelled) setProjectFiles(files);
      })
      .catch(() => {
        if (!cancelled) setProjectFiles([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingFiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject, open]);

  if (!open) return null;

  const handleUploadProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingFile(true);
    setFileError(null);
    try {
      const added = activeProject
        ? await api.uploadProjectFile(activeProject.id, file)
        : await api.uploadGlobalKnowledgeFile(file);
      setProjectFiles((prev) => [added, ...prev.filter((f) => f.id !== added.id)]);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : "Failed to index file");
    } finally {
      setUploadingFile(false);
    }
  };

  const removeProjectFile = async (fileId: string) => {
    setFileError(null);
    try {
      if (activeProject) {
        await api.removeProjectFile(activeProject.id, fileId);
      } else {
        await api.removeGlobalKnowledgeFile(fileId);
      }
      setProjectFiles((prev) => prev.filter((f) => f.id !== fileId));
    } catch (err) {
      setFileError(err instanceof Error ? err.message : "Failed to remove file");
    }
  };

  const saveSystemPrompt = async () => {
    if (!activeProject) return;
    setSavingPrompt(true);
    try {
      const updated = await api.updateProject(activeProject.id, {
        system_prompt: promptDraft,
      });
      onProjectUpdated(updated);
    } finally {
      setSavingPrompt(false);
    }
  };

  const addMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemory.trim()) return;
    setSavingMemory(true);
    try {
      await api.createMemory({
        content: newMemory.trim(),
        project_id: scopeGlobal ? null : activeProject?.id || null,
      });
      setNewMemory("");
      await onMemoriesChanged();
    } finally {
      setSavingMemory(false);
    }
  };

  const toggleMemory = async (mem: Memory) => {
    await api.updateMemory(mem.id, { enabled: !mem.enabled });
    await onMemoriesChanged();
  };

  const saveEditMemory = async (id: string) => {
    const trimmed = editMemDraft.trim();
    if (!trimmed) return;
    await api.updateMemory(id, { content: trimmed });
    setEditingMemId(null);
    await onMemoriesChanged();
  };

  const removeMemory = async (id: string) => {
    await api.deleteMemory(id);
    await onMemoriesChanged();
  };

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-cab-edge bg-cab shadow-2xl">
      <div className="flex items-center justify-between border-b border-cab-edge px-4 py-3.5">
        <div>
          <h2 className="font-display text-xs tracking-[0.08em] text-alpine">
            Context &amp; Memories
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-muted">
            {activeProject ? `Project: ${activeProject.name}` : "Global context"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-transparent p-1.5 text-muted hover:border-cab-edge hover:bg-cab-hi hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {activeProject ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                Project System Prompt
              </label>
              <button
                type="button"
                disabled={savingPrompt || promptDraft === activeProject.system_prompt}
                onClick={saveSystemPrompt}
                className="rounded bg-alpine px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-room transition hover:brightness-110 disabled:opacity-40"
              >
                {savingPrompt ? "Saving..." : "Save"}
              </button>
            </div>
            <textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              rows={5}
              placeholder="Instructions injected into every chat in this project..."
              className="mm-lcd w-full rounded-lg p-2.5 font-mono text-xs text-ink placeholder-muted/70 focus:border-alpine/60 focus:outline-none"
            />
          </section>
        ) : (
          <section className="mm-lcd rounded-lg p-3 font-mono text-xs text-muted">
            Select or create a Project in Settings to attach a custom system prompt and knowledge base files.
          </section>
        )}

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-alpine" />
              <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                {activeProject ? "Project Knowledge" : "Knowledge Base"} ({projectFiles.length})
              </h3>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleUploadProjectFile}
              className="hidden"
              accept=".pdf,.docx,.xlsx,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.py,.ts,.tsx,.js,.jsx,.go,.rs,.sql,.html,.xml,.log"
            />
            <button
              type="button"
              disabled={uploadingFile}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded bg-alpine px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-room transition hover:brightness-110 disabled:opacity-40"
            >
              {uploadingFile ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Upload className="h-3 w-3" />
              )}
              {uploadingFile ? "Indexing..." : "Add File"}
            </button>
          </div>
          <p className="font-mono text-[11px] leading-relaxed text-muted">
            {activeProject
              ? "Indexed files are automatically searched across every chat in this project."
              : "Indexed files are automatically searched across all your chats (Global RAG)."}
          </p>
          {fileError && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 font-mono text-[11px] text-danger">
              {fileError}
            </p>
          )}
          {loadingFiles ? (
            <p className="font-mono text-xs text-muted">Loading files...</p>
          ) : projectFiles.length === 0 ? (
            <p className="font-mono text-xs text-muted">No knowledge files attached yet.</p>
          ) : (
            <div className="space-y-1.5">
              {projectFiles.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center gap-2 rounded-lg border border-cab-edge bg-lcd/80 px-2.5 py-2"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-alpine" />
                  <div className="min-w-0 flex-1">
                    <a
                      href={`/api/files/${f.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-xs font-medium text-ink hover:text-alpine"
                    >
                      {f.filename}
                    </a>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-muted">
                      <span>{Math.max(1, Math.round(f.size_bytes / 1024))} KB</span>
                      {f.index_status === "ready" && (
                        <span className="rounded border border-alpine/30 bg-alpine/10 px-1 py-0.2 text-alpine">
                          {f.chunk_count || 0} chunks
                        </span>
                      )}
                      {f.index_status === "failed" && (
                        <span className="rounded border border-danger/30 bg-danger/10 px-1 py-0.2 text-danger">
                          index failed
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeProjectFile(f.id)}
                    title={
                      activeProject
                        ? "Remove from project knowledge"
                        : "Remove from global knowledge base"
                    }
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
              Active Memories ({memories.filter((m) => m.enabled).length}/{memories.length})
            </h3>
          </div>

          <form onSubmit={addMemory} className="space-y-2">
            <textarea
              value={newMemory}
              onChange={(e) => setNewMemory(e.target.value)}
              rows={2}
              placeholder="Remember a fact (e.g. 'Prefer concise shell commands')..."
              className="mm-lcd w-full rounded-lg p-2.5 text-xs text-ink placeholder-muted/70 focus:border-alpine/60 focus:outline-none"
            />
            <div className="flex items-center justify-between">
              {activeProject ? (
                <label className="flex items-center gap-2 font-mono text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={scopeGlobal}
                    onChange={(e) => setScopeGlobal(e.target.checked)}
                    className="accent-alpine"
                  />
                  Global (all projects)
                </label>
              ) : (
                <span className="font-mono text-[11px] text-muted">Saved globally</span>
              )}
              <button
                type="submit"
                disabled={savingMemory || !newMemory.trim()}
                className="inline-flex items-center gap-1 rounded-md bg-alpine px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-room hover:brightness-110 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {memories.length === 0 && (
              <p className="font-mono text-xs text-muted">No memories yet.</p>
            )}
            {memories.map((mem) => (
              <div
                key={mem.id}
                className="flex items-start gap-2.5 rounded-lg border border-cab-edge bg-lcd/80 p-2.5"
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
                        className="mm-lcd w-full rounded p-2 text-xs text-ink focus:border-alpine/60 focus:outline-none"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => saveEditMemory(mem.id)}
                          className="rounded bg-alpine px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-room"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingMemId(null)}
                          className="rounded border border-cab-edge px-2 py-0.5 font-mono text-[10px] uppercase text-muted"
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
                      <div className="mt-1 flex items-center gap-2">
                        <span className="inline-block rounded border border-cab-edge bg-cab px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                          {mem.project_id ? "Project" : "Global"}
                        </span>
                        <span className="font-mono text-[10px] text-muted/60">
                          {mem.updated_at.slice(0, 10)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
                {editingMemId !== mem.id && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMemId(mem.id);
                        setEditMemDraft(mem.content);
                      }}
                      title="Edit memory"
                      className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeMemory(mem.id)}
                      title="Delete memory"
                      className="rounded p-1 text-muted hover:bg-cab-hi hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
