export type ThemeName = "alpine" | "rosey";

export interface User {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  disabled?: boolean;
  theme?: ThemeName;
  created_at: string;
}

export interface AdminUser extends User {
  conversations_count: number;
  messages_total: number;
  messages_24h: number;
  active_sessions: number;
  active_streams: number;
  last_active_at: string | null;
}

export interface AuthStatus {
  auth_mode: "local" | "none";
  needs_setup: boolean;
  searxng_enabled: boolean;
  app_name: string;
  pending_requests_count?: number;
  max_context_tokens?: number;
  max_history_messages?: number;
  user: User | null;
}

export interface AccessRequestSubmitted {
  id: string;
  username: string;
  display_name: string;
  status: "pending";
  claim_token: string;
  created_at: string;
}

export interface AccessRequestStatus {
  status: "pending" | "approved" | "declined" | "unknown";
  username?: string | null;
  display_name?: string | null;
}

export interface AdminAccessRequest {
  id: string;
  username: string;
  display_name: string;
  contact: string;
  who: string;
  note: string;
  status: "pending" | "approved" | "declined";
  created_at: string;
  reviewed_at: string | null;
}

export interface ProviderLiveStatus {
  online: boolean;
  models: string[];
  active_model: string | null;
  context_length: number | null;
  vision: boolean;
  latency_ms: number | null;
  error: string | null;
}

export interface Provider {
  id: string;
  name: string;
  base_url: string | null;
  fallback_urls: string[];
  api_key_env: string | null;
  has_api_key: boolean;
  default_model: string | null;
  system_prompt: string;
  admin_only: boolean;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  status?: ProviderLiveStatus | null;
}

export interface ProviderTestResult {
  ok: boolean;
  active_url: string | null;
  latency_ms: number;
  models: string[];
  active_model: string | null;
  context_length: number | null;
  vision: boolean;
  error: string | null;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  system_prompt: string;
  default_provider_id: string | null;
  default_model: string | null;
  created_at: string;
  updated_at: string;
}

export interface Memory {
  id: string;
  project_id: string | null;
  content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface Attachment {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  is_image: boolean;
  has_text?: boolean;
  index_status?: "none" | "indexing" | "ready" | "failed" | string;
  chunk_count?: number;
  extracted_chars?: number;
  created_at?: string;
}

export interface SearchSource {
  title: string;
  url: string;
  snippet: string;
  kind?: "web" | "knowledge";
  locator?: string | null;
}

export interface MessageStats {
  ttft_ms?: number | null;
  duration_ms?: number | null;
  thinking_ms?: number | null;
  tokens?: number | null;
  tok_per_sec?: number | null;
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  thinking?: string | null;
  sources?: SearchSource[];
  attachments?: Attachment[];
  stats?: MessageStats | null;
  model?: string | null;
  created_at: string;
}

export interface SlashPrompt {
  id: string;
  slug: string;
  title: string;
  content: string;
  created_at?: string;
  updated_at?: string;
}

export interface ImportResult {
  project_id: string;
  imported_conversations: number;
  imported_messages: number;
  skipped_duplicates: number;
  memories_added: number;
}

export type ConversationColor = "rose" | "mint" | "lavender" | "honey" | "sea" | "peach";

export interface Conversation {
  id: string;
  project_id: string | null;
  title: string;
  provider_id: string | null;
  model: string | null;
  color?: ConversationColor | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
}

export type DocKind = "doc" | "sheet" | "design";
export type ExportFormat = "docx" | "pdf" | "xlsx" | "csv" | "md" | "txt" | "json";

export interface MediaStatus {
  bg_remove_enabled: boolean;
  bg_remove_mode: "sidecar" | "local_rembg" | "basic";
  image_gen_enabled: boolean;
  image_gen_base_url: string | null;
  image_gen_model: string | null;
  has_image_gen_api_key: boolean;
}

export interface ImageEngineTestResult {
  ok: boolean;
  latency_ms: number;
  models: string[];
  error: string | null;
}

export interface DocumentSummary {
  id: string;
  conversation_id: string | null;
  project_id: string | null;
  title: string;
  kind: DocKind;
  source_filename: string | null;
  version: number;
  word_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  conversation_id: string | null;
  project_id: string | null;
  title: string;
  kind: DocKind;
  content: string;
  source_filename: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentVersion {
  id: string;
  document_id: string;
  version: number;
  title: string;
  content: string;
  author: "user" | "assistant" | "import" | "restore";
  summary: string;
  created_at: string;
}
