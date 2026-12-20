export type UserBrief = { id: number; name: string; avatar_url: string };
export type Me = UserBrief & { email: string; display_name: string; status_text: string; login_alerts: boolean };

export type SignInMethod = "code" | "link" | "passkey" | "device" | "demo" | "";
export type Session = {
  id: number; device: string; label: string; method: SignInMethod; ip: string | null;
  created_at: string; last_used_at: string; current: boolean;
};
export type Passkey = { id: number; name: string; synced: boolean; created_at: string; last_used_at: string | null };
export type LinkInfo = { id: string; code: string; status: string; label: string; ip: string | null; created_at: string };

export type Role = "owner" | "admin" | "member" | "guest";
export type Workspace = {
  id: number; name: string; slug: string; plan: string; auto_join_domain: string; ai_enabled: boolean; role: Role;
};

export type LastMessage = {
  id: number; author_id: number | null; author_name: string | null; kind: "user" | "system"; body: string;
  deleted: boolean; has_attachment: boolean; created_at: string;
};

export type Conversation = {
  id: number; kind: "channel" | "dm"; name: string; topic: string; is_private: boolean;
  is_default: boolean; is_archived: boolean; posting_restricted: boolean;
  last_message_at: string | null; unread: number; mention_count: number;
  my_role?: "admin" | "member"; notify?: string; is_starred?: boolean; last_read_message_id?: number;
  dm_users?: (UserBrief & { last_seen_at: string | null })[];
  read_states?: Record<string, number>;
  last_message: LastMessage | null;
};

export type Attachment = { id: number; name: string; size: number; content_type: string; is_image: boolean };
export type Reaction = { emoji: string; count: number; user_ids: number[] };

export type Message = {
  id: number; conversation_id: number; author: UserBrief | null; kind: "user" | "system"; body: string;
  parent_id: number | null; also_in_channel: boolean; reply_count: number; last_reply_at: string | null;
  mentions_everyone: boolean; is_pinned: boolean; client_id: string | null; created_at: string;
  edited_at: string | null; deleted: boolean; reactions: Reaction[]; attachments: Attachment[];
  quote: Quote | null;
  pending?: boolean; failed?: boolean;
};

export type Quote = {
  id: number; author: UserBrief | null; parent_id: number | null; body: string; deleted: boolean; has_attachment: boolean;
};

export type Citation = { id: number; conversation_id: number; parent_id: number | null; conversation_name: string; author: string | null };
export type Memo = { kind: "catch-up" | "thread" | "ask"; title: string; text: string; citations: Citation[]; meta: string };

export type Member = {
  user_id: number; email: string; name: string; avatar_url: string; status_text: string; last_seen_at: string | null;
  role: Role; title: string; is_active: boolean;
};

export type ConvRef = { id: number; name: string; kind: "channel" | "dm" };

export type AIProvider = "gemini" | "openai" | "anthropic";
export type AIConfig = {
  source: "platform" | "own" | "";
  provider: string; model: string;
  own_key: null | { provider: AIProvider; model: string; key_hint: string; daily_call_limit: number; base_url: string; validated_at: string | null; updated_at: string };
  platform_available: boolean;
  limits: { platform_daily_calls: number; platform_daily_embeds: number };
  usage_today: { platform: { calls: number; embeds: number }; own: { calls: number; embeds: number } };
  semantic: { available: boolean; indexed: { done: number; total: number } | null; postgres: boolean };
  self_hosted: boolean;
};
