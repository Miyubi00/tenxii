export interface AppConfig {
  SUPABASE_URL: string;
  SUPABASE_KEY: string;
  CLASS_NAME?: string;
}

declare global {
  interface Window {
    APP_CONFIG?: AppConfig;
  }
}

export interface Me {
  id: string;
  name: string;
  is_admin: boolean;
  must_change: boolean;
}

export type ConvKind = "in" | "out";

export interface InboxItem {
  id: string;
  kind: ConvKind;
  title: string;
  last_message_at: string;
  preview: string | null;
  last_mine: boolean | null;
  unread: number;
}

export interface Student {
  id: string;
  name: string;
  conv_id: string | null;
}

export interface Message {
  id: number;
  body: string;
  created_at: string;
  mine: boolean;
}

export interface Thread {
  conv: { id: string; kind: ConvKind; title: string };
  messages: Message[];
  peer_read: number;
}

export interface LoginResult {
  ok: boolean;
  error?: string;
  token?: string;
  me?: Me;
}

export interface Cred {
  name: string;
  username: string;
  password: string;
}

export interface AdminStudent {
  id: string;
  name: string;
  username: string;
  pending: boolean;
}

export interface AdminReport {
  id: number;
  created_at: string;
  reason: string | null;
  message_id: number;
  body: string;
  author: string;
  to_name: string;
  reporter: string;
}

export interface Overview {
  stats: { students: number; conversations: number; messages: number; reports: number };
  students: AdminStudent[];
  reports: AdminReport[];
}

export interface ResetStart {
  token: string;
  expires_in: number;
  name: string;
}

export interface ResetPeek {
  name: string;
  claim: string;
  seconds: number;
}

export type ResetState = "waiting" | "scanned" | "done" | "expired";
