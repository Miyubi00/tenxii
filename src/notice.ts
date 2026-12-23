import { btn, h, openSheet } from "./dom";
import { icon } from "./icons";
import { store } from "./state";
import type { AppNotice, Notice } from "./types";

export function localDateInput(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isoToInputDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : localDateInput(d);
}

/** Tanggal input (YYYY-MM-DD) jadi akhir hari di zona waktu perangkat, atau null. */
export function inputDateToIso(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(y, mo - 1, day, 23, 59, 59, 999);
  if (Number.isNaN(d.getTime()) || d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
  return d.toISOString();
}

export function formatNoticeDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

export function noticeUntil(n: Pick<Notice, "ends_at">): string {
  const date = n.ends_at ? formatNoticeDate(n.ends_at) : "";
  return date ? `Berlaku sampai ${date}` : "";
}

export function activeNotice(res: AppNotice | null | undefined): Notice | null {
  if (!res || res.active !== true || !res.body.trim()) return null;
  return {
    body: res.body,
    mode: res.mode === "always" ? "always" : "daily",
    ends_at: res.ends_at ?? null,
    updated_at: res.updated_at ?? "",
  };
}

/** Banner inline pengumuman (dipakai di home dan pratinjau admin). */
export function noticeBanner(n: Notice): HTMLElement {
  const until = noticeUntil(n);
  return h(
    "aside",
    { class: "notice-banner", role: "note", "aria-label": "Pengumuman" },
    h("span", { class: "notice-ic", "aria-hidden": "true" }, icon("megaphone")),
    h(
      "div",
      { class: "notice-tx" },
      h("span", { class: "notice-body" }, n.body),
      until ? h("span", { class: "notice-until" }, until) : null,
    ),
  );
}

/** Popup pengumuman (bottom sheet) dengan tombol tutup yang jelas. */
export function openNoticePopup(n: Notice, onClose: () => void): void {
  const until = noticeUntil(n);
  const m = openSheet({ label: "Pengumuman", cls: "notice-sheet", onClose });
  const x = h(
    "button",
    { class: "iconbtn notice-pop-x", type: "button", "aria-label": "Tutup pengumuman", title: "Tutup", onclick: () => m.close() },
    icon("x"),
  );
  const content: (HTMLElement | SVGElement | Text)[] = [
    x,
    h("div", { class: "notice-pop-ic", "aria-hidden": "true" }, icon("megaphone")),
    h("h3", { class: "notice-pop-title" }, "Info Penting"),
    h("p", { class: "notice-pop-body" }, n.body),
  ];
  if (until) content.push(h("p", { class: "notice-pop-until" }, until));
  content.push(btn("Mengerti", { cls: "pink block notice-pop-ok", icon: "check", onclick: () => m.close() }));
  m.card.append(...content);
}

function noticeSeenKey(studentId: string, n: Notice): string {
  return `sk_notice_${studentId}_${n.updated_at || n.mode + "_" + n.body.length}`;
}

export function noticeSeenToday(studentId: string, n: Notice): boolean {
  return store.get(noticeSeenKey(studentId, n)) === localDateInput();
}

export function markNoticeSeen(studentId: string, n: Notice): void {
  store.set(noticeSeenKey(studentId, n), localDateInput());
}
