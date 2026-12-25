export interface AppConfig {
  SUPABASE_URL: string;
  SUPABASE_KEY: string;
  CLASS_NAME?: string;
  VAPID_PUBLIC_KEY?: string;
  DATA_EPOCH?: string;
  NEW_YEAR_AT?: string;
  NEW_YEAR_HOURS?: number;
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
  can_anon_chat?: boolean;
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
  favorite: boolean;
  unread: number;
  archived?: boolean;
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
  reply?: ReplyRef | null;
}

/** Cuplikan pesan yang dibalas (id, isi singkat, apakah milik saya). */
export interface ReplyRef {
  id: number;
  body: string;
  mine: boolean;
}

export type ReactKind = "heart" | "laugh" | "wow" | "like";

/** Satu reaksi: m = id pesan, k = jenis, mine = true bila reaksi saya (tanpa identitas siapa pun). */
export interface ReactionRow {
  m: number;
  k: ReactKind;
  mine: boolean;
}

export interface Thread {
  conv: { id: string; kind: ConvKind; title: string; favorite: boolean; music?: string | null; archived?: boolean };
  messages: Message[];
  peer_read: number;
  has_more?: boolean | null;
  reactions?: ReactionRow[];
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
  disabled: boolean;
}

export interface Overview {
  stats: { students: number; conversations: number; messages: number };
  students: AdminStudent[];
  announcement: Announcement;
}

export type NoticeMode = "daily" | "always";

/** Data pengumuman yang dikirim app_announcement ke siswa. */
export type AppNotice =
  | {
      active: true;
      body: string;
      mode: NoticeMode;
      ends_at: string | null;
      updated_at: string;
    }
  | { active: false };

/** Pengumuman global yang ditampilkan di halaman Pesan. */
export interface Notice {
  body: string;
  mode: NoticeMode;
  ends_at: string | null;
  updated_at: string;
}

/** Konfigurasi pengumuman untuk admin (admin_overview). */
export interface Announcement extends Notice {
  enabled: boolean;
  active: boolean;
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
