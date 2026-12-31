import type {
  AccessRequestStatus,
  AccessRequestSubmitted,
  AdminAccessRequest,
  AdminUser,
  Attachment,
  AuthStatus,
  Conversation,
  ConversationColor,
  ConversationDetail,
  DocKind,
  DocumentRecord,
  DocumentSummary,
  DocumentVersion,
  ExportFormat,
  ImageEngineTestResult,
  ImportResult,
  MediaStatus,
  Memory,
  MessageStats,
  Project,
  Provider,
  ProviderTestResult,
  SearchSource,
  SlashPrompt,
  ThemeName,
  User,
} from "./types";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const payload = await resp.json();
      if (typeof payload?.detail === "string") {
        message = payload.detail;
      } else if (Array.isArray(payload?.detail) && payload.detail[0]?.msg) {
        message = payload.detail[0].msg;
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(resp.status, message);
  }

  if (resp.status === 204) {
    return undefined as T;
  }
  return (await resp.json()) as T;
}

// --- Auth ---
export const api = {
  authStatus: () => request<AuthStatus>("/api/auth/status"),
  setupAdmin: (data: { username: string; display_name: string; password: string }) =>
    request<User>("/api/auth/setup", { method: "POST", body: JSON.stringify(data) }),
  login: (data: { username: string; password: string }) =>
    request<User>("/api/auth/login", { method: "POST", body: JSON.stringify(data) }),
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  changePassword: (data: { current_password: string; new_password: string }) =>
    request<void>("/api/auth/password", { method: "POST", body: JSON.stringify(data) }),
  listUsers: () => request<AdminUser[]>("/api/auth/users"),
  createUser: (data: {
    username: string;
    display_name: string;
    password: string;
    is_admin?: boolean;
    theme?: ThemeName;
  }) => request<User>("/api/auth/users", { method: "POST", body: JSON.stringify(data) }),
  updateUser: (
    id: string,
    data: { disabled?: boolean; reset_password?: string; display_name?: string; theme?: ThemeName }
  ) => request<User>(`/api/auth/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  revokeUserSessions: (id: string) =>
    request<void>(`/api/auth/users/${id}/revoke-sessions`, { method: "POST" }),
  deleteUser: (id: string) => request<void>(`/api/auth/users/${id}`, { method: "DELETE" }),

  // --- Access Requests ---
  submitAccessRequest: (data: {
    username: string;
    display_name: string;
    password: string;
    contact?: string;
    who?: string;
    note?: string;
    website?: string;
  }) =>
    request<AccessRequestSubmitted>("/api/auth/access-requests", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  accessRequestStatus: (token: string) =>
    request<AccessRequestStatus>(
      `/api/auth/access-requests/status?token=${encodeURIComponent(token)}`
    ),
  claimAccessRequest: (token: string) =>
    request<User>("/api/auth/access-requests/claim", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  listAccessRequests: () => request<AdminAccessRequest[]>("/api/auth/access-requests"),
  approveAccessRequest: (id: string, theme: ThemeName = "alpine") =>
    request<User>(`/api/auth/access-requests/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ theme }),
    }),
  declineAccessRequest: (id: string) =>
    request<void>(`/api/auth/access-requests/${id}/decline`, { method: "POST" }),

  // --- Providers ---
  listProviders: (probe = true) =>
    request<Provider[]>(`/api/providers?probe=${probe ? "true" : "false"}`),
  createProvider: (data: {
    name: string;
    base_url: string;
    fallback_urls?: string[];
    api_key?: string;
    api_key_env?: string;
    default_model?: string;
    system_prompt?: string;
    admin_only?: boolean;
    enabled?: boolean;
  }) => request<Provider>("/api/providers", { method: "POST", body: JSON.stringify(data) }),
  updateProvider: (
    id: string,
    data: {
      name?: string;
      base_url?: string;
      fallback_urls?: string[];
      api_key?: string;
      clear_api_key?: boolean;
      api_key_env?: string;
      default_model?: string;
      system_prompt?: string;
      admin_only?: boolean;
      enabled?: boolean;
    }
  ) => request<Provider>(`/api/providers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteProvider: (id: string) => request<void>(`/api/providers/${id}`, { method: "DELETE" }),
  testProvider: (id: string) =>
    request<ProviderTestResult>(`/api/providers/${id}/test`, { method: "POST" }),
  listProviderModels: (id: string) => request<string[]>(`/api/providers/${id}/models`),

  // --- Projects ---
  listProjects: () => request<Project[]>("/api/projects"),
  createProject: (data: {
    name: string;
    description?: string;
    system_prompt?: string;
    default_provider_id?: string | null;
    default_model?: string | null;
  }) => request<Project>("/api/projects", { method: "POST", body: JSON.stringify(data) }),
  updateProject: (
    id: string,
    data: {
      name?: string;
      description?: string;
      system_prompt?: string;
      default_provider_id?: string | null;
      clear_default_provider?: boolean;
      default_model?: string | null;
    }
  ) => request<Project>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteProject: (id: string) => request<void>(`/api/projects/${id}`, { method: "DELETE" }),
  listProjectFiles: (projectId: string) =>
    request<Attachment[]>(`/api/projects/${projectId}/files`),
  uploadProjectFile: (projectId: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Attachment>(`/api/projects/${projectId}/files`, {
      method: "POST",
      body: fd,
    });
  },
  linkProjectFile: (projectId: string, attachmentId: string) =>
    request<Attachment>(`/api/projects/${projectId}/files/link`, {
      method: "POST",
      body: JSON.stringify({ attachment_id: attachmentId }),
    }),
  removeProjectFile: (projectId: string, fileId: string) =>
    request<void>(`/api/projects/${projectId}/files/${fileId}`, { method: "DELETE" }),

  // --- Memories ---
  listMemories: (projectId?: string | null) => {
    const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
    return request<Memory[]>(`/api/memories${qs}`);
  },
  createMemory: (data: { content: string; project_id?: string | null; enabled?: boolean }) =>
    request<Memory>("/api/memories", { method: "POST", body: JSON.stringify(data) }),
  updateMemory: (
    id: string,
    data: { content?: string; project_id?: string | null; clear_project?: boolean; enabled?: boolean }
  ) => request<Memory>(`/api/memories/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteMemory: (id: string) => request<void>(`/api/memories/${id}`, { method: "DELETE" }),

  // --- Files ---
  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Attachment>("/api/files", { method: "POST", body: fd });
  },
  deleteFile: (id: string) => request<void>(`/api/files/${id}`, { method: "DELETE" }),
  listGlobalKnowledgeFiles: () => request<Attachment[]>("/api/files/knowledge/global"),
  uploadGlobalKnowledgeFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Attachment>("/api/files/knowledge/global", {
      method: "POST",
      body: fd,
    });
  },
  removeGlobalKnowledgeFile: (fileId: string) =>
    request<void>(`/api/files/knowledge/global/${fileId}`, { method: "DELETE" }),

  // --- Media (Background Removal & Image Generation) ---
  mediaStatus: () => request<MediaStatus>("/api/media/status"),
  updateImageEngine: (data: {
    base_url: string;
    model?: string;
    api_key?: string;
    clear_api_key?: boolean;
  }) =>
    request<MediaStatus>("/api/media/image-engine", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  testImageEngine: () =>
    request<ImageEngineTestResult>("/api/media/image-engine/test", { method: "POST" }),
  removeBackground: (fileId: string) =>
    request<Attachment>(`/api/media/remove-bg/${encodeURIComponent(fileId)}`, {
      method: "POST",
    }),
  generateImage: (data: { prompt: string; size?: string }) =>
    request<Attachment>("/api/media/generate-image", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  editImage: (data: { image_id: string; prompt: string; size?: string }) =>
    request<Attachment>("/api/media/edit-image", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // --- Documents ---
  listDocuments: (opts?: { conversationId?: string | null; projectId?: string | null; q?: string }) => {
    const params = new URLSearchParams();
    if (opts?.conversationId) params.set("conversation_id", opts.conversationId);
    if (opts?.projectId) params.set("project_id", opts.projectId);
    if (opts?.q?.trim()) params.set("q", opts.q.trim());
    const qs = params.toString() ? `?${params.toString()}` : "";
    return request<DocumentSummary[]>(`/api/documents${qs}`);
  },
  createDocument: (data: {
    title?: string;
    kind?: DocKind;
    content?: string;
    conversation_id?: string | null;
    project_id?: string | null;
    source_filename?: string | null;
  }) => request<DocumentRecord>("/api/documents", { method: "POST", body: JSON.stringify(data) }),
  importDocument: (
    file: File,
    opts?: { conversationId?: string | null; projectId?: string | null }
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    if (opts?.conversationId) fd.append("conversation_id", opts.conversationId);
    if (opts?.projectId) fd.append("project_id", opts.projectId);
    return request<DocumentRecord>("/api/documents/import", { method: "POST", body: fd });
  },
  createDocumentFromAttachment: (
    fileId: string,
    opts?: { conversationId?: string | null; projectId?: string | null }
  ) => {
    const params = new URLSearchParams();
    if (opts?.conversationId) params.set("conversation_id", opts.conversationId);
    if (opts?.projectId) params.set("project_id", opts.projectId);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return request<DocumentRecord>(`/api/documents/from-attachment/${fileId}${qs}`, {
      method: "POST",
    });
  },
  getDocument: (id: string) => request<DocumentRecord>(`/api/documents/${id}`),
  updateDocument: (
    id: string,
    data: {
      title?: string;
      content?: string;
      conversation_id?: string | null;
      project_id?: string | null;
      save_version?: boolean;
      summary?: string;
    }
  ) =>
    request<DocumentRecord>(`/api/documents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  deleteDocument: (id: string) => request<void>(`/api/documents/${id}`, { method: "DELETE" }),
  listDocumentVersions: (id: string) =>
    request<DocumentVersion[]>(`/api/documents/${id}/versions`),
  restoreDocumentVersion: (docId: string, versionId: string) =>
    request<DocumentRecord>(`/api/documents/${docId}/versions/${versionId}/restore`, {
      method: "POST",
    }),
  exportDocumentUrl: (docId: string, format: ExportFormat) =>
    `/api/documents/${encodeURIComponent(docId)}/export?format=${encodeURIComponent(format)}`,

  // --- Conversations ---
  listConversations: (opts?: { projectId?: string | null; q?: string }) => {
    const params = new URLSearchParams();
    if (opts?.projectId) params.set("project_id", opts.projectId);
    if (opts?.q?.trim()) params.set("q", opts.q.trim());
    const qs = params.toString() ? `?${params.toString()}` : "";
    return request<Conversation[]>(`/api/conversations${qs}`);
  },
  createConversation: (data: {
    project_id?: string | null;
    title?: string;
    provider_id?: string | null;
    model?: string | null;
  }) => request<Conversation>("/api/conversations", { method: "POST", body: JSON.stringify(data) }),
  getConversation: (id: string) => request<ConversationDetail>(`/api/conversations/${id}`),
  updateConversation: (
    id: string,
    data: {
      title?: string;
      project_id?: string | null;
      clear_project?: boolean;
      provider_id?: string | null;
      model?: string | null;
      color?: ConversationColor | null;
      clear_color?: boolean;
    }
  ) =>
    request<Conversation>(`/api/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  deleteConversation: (id: string) =>
    request<void>(`/api/conversations/${id}`, { method: "DELETE" }),
  forkConversation: (id: string, upToMessageId: string) =>
    request<ConversationDetail>(`/api/conversations/${id}/fork`, {
      method: "POST",
      body: JSON.stringify({ up_to_message_id: upToMessageId }),
    }),
  truncateConversation: (id: string, fromMessageId: string, includeTarget = true) =>
    request<ConversationDetail>(`/api/conversations/${id}/truncate`, {
      method: "POST",
      body: JSON.stringify({ from_message_id: fromMessageId, include_target: includeTarget }),
    }),

  // --- Slash Prompts ---
  listPrompts: () => request<SlashPrompt[]>("/api/prompts"),
  createPrompt: (data: { slug: string; title: string; content: string }) =>
    request<SlashPrompt>("/api/prompts", { method: "POST", body: JSON.stringify(data) }),
  deletePrompt: (id: string) => request<void>(`/api/prompts/${id}`, { method: "DELETE" }),

  // --- Imports ---
  importChatGpt: (file: File, distillMemories = false) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("distill_memories", distillMemories ? "true" : "false");
    return request<ImportResult>("/api/import/chatgpt", { method: "POST", body: fd });
  },
};

export interface StreamChatParams {
  conversation_id?: string | null;
  project_id?: string | null;
  content: string;
  provider_id?: string | null;
  model?: string | null;
  attachment_ids?: string[];
  web_search?: boolean;
  temperature?: number | null;
  thinking?: boolean | null;
  temporary?: boolean;
  history?: { role: "user" | "assistant"; content: string }[];
  document_id?: string | null;
  document_selection?: string | null;
  document_isolated?: boolean;
}

export interface StreamCallbacks {
  onMeta?: (meta: {
    conversation_id: string | null;
    user_message_id: string;
    provider_id: string;
    model: string;
    title: string;
    temporary?: boolean;
    context_used_tokens?: number;
    context_limit_tokens?: number;
    trimmed_messages?: number;
    included_messages?: number;
    max_history_messages?: number;
  }) => void;
  onSources?: (sources: SearchSource[]) => void;
  onThinking?: (text: string) => void;
  onThinkingStatus?: (active: boolean) => void;
  onToolStatus?: (status: { tool: string; label: string }) => void;
  onToken?: (text: string) => void;
  onDocStart?: (doc: { document_id: string | null; title: string }) => void;
  onDocDelta?: (delta: { document_id: string; text: string }) => void;
  onDocDone?: (doc: {
    document_id: string;
    title: string;
    kind?: DocKind;
    version: number;
    content: string;
    updated_at: string;
    created?: boolean;
  }) => void;
  onDone?: (done: {
    conversation_id: string | null;
    message_id: string | null;
    title: string;
    model: string;
    stats?: MessageStats | null;
  }) => void;
  onError?: (message: string) => void;
}

export function parseSseBlock(block: string): { event: string; data: Record<string, unknown> } | null {
  if (!block.trim()) return null;
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (rawLine.startsWith("event:")) {
      event = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return null;
  }
}

export async function streamChat(
  params: StreamChatParams,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch("/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
    signal,
  });

  if (!resp.ok) {
    let message = `Chat request failed (${resp.status})`;
    try {
      const payload = await resp.json();
      if (typeof payload?.detail === "string") message = payload.detail;
    } catch {
      // ignore
    }
    throw new ApiError(resp.status, message);
  }

  if (!resp.body) {
    throw new Error("Empty response stream");
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (block: string) => {
    const parsed = parseSseBlock(block);
    if (!parsed) return;
    const { event, data } = parsed;
    if (event === "meta") {
      callbacks.onMeta?.(data as Parameters<NonNullable<StreamCallbacks["onMeta"]>>[0]);
    } else if (event === "sources") {
      callbacks.onSources?.((data.sources as SearchSource[]) || []);
    } else if (event === "thinking") {
      callbacks.onThinking?.(String(data.text || ""));
    } else if (event === "thinking_status") {
      callbacks.onThinkingStatus?.(Boolean(data.active));
    } else if (event === "tool_status") {
      callbacks.onToolStatus?.({
        tool: String(data.tool || ""),
        label: String(data.label || ""),
      });
    } else if (event === "token") {
      callbacks.onToken?.(String(data.text || ""));
    } else if (event === "doc_start") {
      callbacks.onDocStart?.(data as Parameters<NonNullable<StreamCallbacks["onDocStart"]>>[0]);
    } else if (event === "doc_delta") {
      callbacks.onDocDelta?.(data as Parameters<NonNullable<StreamCallbacks["onDocDelta"]>>[0]);
    } else if (event === "doc_done") {
      callbacks.onDocDone?.(data as Parameters<NonNullable<StreamCallbacks["onDocDone"]>>[0]);
    } else if (event === "done") {
      callbacks.onDone?.(data as Parameters<NonNullable<StreamCallbacks["onDone"]>>[0]);
    } else if (event === "error") {
      callbacks.onError?.(String(data.message || "Streaming error"));
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";
    for (const part of parts) {
      dispatch(part);
    }
  }
  if (buffer.trim()) {
    dispatch(buffer);
  }
}
