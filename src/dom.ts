import { icon, type IconName } from "./icons";

type Child = Node | string | number | null | undefined | false;
type Kids = (Child | Child[])[];
type Attrs = Record<string, unknown>;

/** Pembuat elemen DOM kecil. Teks selalu lewat textContent, jadi aman dari XSS. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...kids: Kids
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = String(v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...compact(kids.flat()));
  return el;
}

/** Buang null/false dan ubah teks jadi Node. */
export function compact(kids: Child[]): Node[] {
  const out: Node[] = [];
  for (const k of kids) {
    if (k == null || k === false) continue;
    out.push(typeof k === "object" ? k : document.createTextNode(String(k)));
  }
  return out;
}

export function mount(...nodes: Kids): void {
  document.getElementById("app")!.replaceChildren(...compact(nodes.flat()));
}

export function setChildren(el: Element, ...nodes: Kids): void {
  el.replaceChildren(...compact(nodes.flat()));
}

export interface SheetHandle {
  sheet: HTMLElement;
  card: HTMLElement;
  close: () => void;
}

export interface SheetOptions {
  label: string;
  cls?: string;
  onClose?: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Bottom sheet bersama: backdrop, Escape, jebakan fokus, dan pemulihan fokus. */
export function openSheet(opts: SheetOptions): SheetHandle {
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;

  const getFocusable = (): HTMLElement[] =>
    Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);

  function close(): void {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKey, true);
    sheet.remove();
    try {
      opts.onClose?.();
    } finally {
      if (prevFocus?.isConnected) prevFocus.focus({ preventScroll: true });
    }
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = getFocusable();
    if (!items.length) {
      e.preventDefault();
      card.focus({ preventScroll: true });
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (!card.contains(active) || active === card) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus({ preventScroll: true });
    } else if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  const sheet = h(
    "div",
    { class: "sheet", onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h("div", {
      class: "card" + (opts.cls ? " " + opts.cls : ""),
      role: "dialog",
      "aria-modal": "true",
      "aria-label": opts.label,
      tabindex: "-1",
    }),
  );
  const card = sheet.firstElementChild as HTMLElement;

  document.body.append(sheet);
  window.addEventListener("keydown", onKey, true);
  queueMicrotask(() => {
    if (closed || !sheet.isConnected) return;
    const active = document.activeElement;
    if (card.contains(active) && active !== card) return;
    (getFocusable()[0] ?? card).focus({ preventScroll: true });
  });

  return { sheet, card, close };
}

/** Header standar bottom sheet: lead opsional, judul + subjudul, dan tombol X kanan atas. */
export function sheetHead(opts: {
  title: string;
  onClose: () => void;
  subtitle?: Node | string;
  lead?: Node;
}): HTMLElement {
  const sub =
    typeof opts.subtitle === "string"
      ? h("p", { class: "muted sheet-sub" }, opts.subtitle)
      : opts.subtitle ?? null;
  return h(
    "div",
    { class: "sheet-head" },
    opts.lead ?? null,
    h("div", { class: "sheet-head-t" }, h("h3", null, opts.title), sub),
    h(
      "button",
      { class: "iconbtn sheet-close", type: "button", "aria-label": "Tutup", title: "Tutup", onclick: opts.onClose },
      icon("x"),
    ),
  );
}

/** Tombol dengan ikon + label teks. */
export function btn(
  label: string,
  opts: { cls?: string; icon?: IconName; onclick?: (e: MouseEvent) => void; type?: "button" | "submit"; title?: string } = {},
): HTMLButtonElement {
  return h(
    "button",
    { class: "btn " + (opts.cls ?? ""), type: opts.type ?? "button", onclick: opts.onclick, title: opts.title },
    opts.icon ? icon(opts.icon) : null,
    h("span", null, label),
  );
}

export function loader(): HTMLElement {
  return h("div", { class: "loader", role: "status", "aria-label": "Memuat" });
}

/** Kerangka daftar (avatar + 2 baris teks) selagi data dimuat. Lebih tenang daripada spinner. */
export function skeletonList(n = 5): HTMLElement {
  const rows: HTMLElement[] = [];
  for (let i = 0; i < n; i++) {
    rows.push(
      h(
        "div",
        { class: "skel-row" },
        h("div", { class: "skel skel-av" }),
        h("div", { class: "skel-lines" }, h("div", { class: "skel skel-l1" }), h("div", { class: "skel skel-l2" })),
      ),
    );
  }
  return h("div", { class: "skel-list", role: "status", "aria-label": "Memuat" }, ...rows);
}

/** Kerangka gelembung chat selagi percakapan dimuat. */
export function skeletonBubbles(): HTMLElement {
  const sides = ["t", "m", "t", "m"] as const;
  const widths = [62, 48, 72, 40];
  return h(
    "div",
    { class: "skel-chat", role: "status", "aria-label": "Memuat percakapan" },
    ...sides.map((side, i) => h("div", { class: "skel skel-b " + side, style: `width:${widths[i]}%` })),
  );
}

/** Ikon besar di kotak berwarna untuk tampilan kosong / hasil. */
export function emptyState(ic: IconName, title: string, text: string, action?: HTMLElement): HTMLElement {
  return h("div", { class: "card empty" }, h("div", { class: "ei" }, icon(ic)), h("h3", null, title), h("p", { class: "muted" }, text), action);
}

// Sengaja tanpa #ffd23f (kuning header) dan tanpa kuning muda di sekitarnya,
// supaya avatar tidak pernah menyatu dengan header.
const PALETTE = [
  "#ff8f8f", "#ffa66b", "#7fdb8a", "#5fe0b7", "#5bd6e6",
  "#7db7ff", "#98a7ff", "#b9a2ff", "#e39bff", "#ff8fb3",
];

function nameHash(name: string): number {
  // FNV-1a + finalizer Murmur supaya nama yang mirip tidak menumpuk di warna yang sama.
  let h = 2166136261;
  for (const ch of name) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Avatar inisial berwarna. Warna konsisten untuk nama yang sama. */
export function avatarInfo(name: string): { color: string; initials: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "")).toUpperCase();
  return { color: PALETTE[nameHash(name) % PALETTE.length]!, initials };
}

export function avatar(name: string, small = false): HTMLElement {
  const { color, initials } = avatarInfo(name);
  return h("div", { class: "avatar" + (small ? " sm" : ""), style: `background:${color}`, "aria-hidden": "true" }, initials);
}

let toastTimer: number | undefined;
export function toast(msg: string, kind: "good" | "bad" | "" = ""): void {
  const el = document.getElementById("toast")!;
  el.textContent = msg;
  el.className = "show " + kind;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.className = ""), 3000);
}

let confirmSeq = 0;

/** Dialog konfirmasi sendiri (tanpa confirm bawaan browser), muncul dari atas. */
export function confirmDialog(
  message: string,
  opts: { title?: string; ok?: string; cancel?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    const n = ++confirmSeq;
    const titleId = "confirm-title-" + n;
    const msgId = "confirm-msg-" + n;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let done = false;
    const cancelBtn = h("button", { class: "btn ghost", type: "button" }, opts.cancel ?? "Batal");
    const okBtn = h("button", { class: "btn " + (opts.danger ? "red" : "pink"), type: "button" }, opts.ok ?? "Lanjut");
    const card = h(
      "div",
      {
        class: "card confirm-card",
        role: "alertdialog",
        "aria-modal": "true",
        "aria-labelledby": titleId,
        "aria-describedby": msgId,
      },
      h(
        "div",
        { class: "confirm-head" },
        h("div", { class: "step-ic" + (opts.danger ? " bad" : "") }, icon("alert")),
        h("h3", { id: titleId }, opts.title ?? "Yakin?"),
      ),
      h("p", { class: "muted confirm-msg", id: msgId }, message),
      h("div", { class: "actions confirm-actions" }, cancelBtn, okBtn),
    );
    const overlay = h("div", { class: "confirm" }, card);

    function onKey(e: KeyboardEvent): void {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
        return;
      }
      if (e.key !== "Tab") return;
      const active = document.activeElement;
      if (e.shiftKey && active === cancelBtn) {
        e.preventDefault();
        okBtn.focus();
      } else if (!e.shiftKey && active === okBtn) {
        e.preventDefault();
        cancelBtn.focus();
      } else if (active !== cancelBtn && active !== okBtn) {
        e.preventDefault();
        cancelBtn.focus();
      }
    }

    function close(yes: boolean): void {
      if (done) return;
      done = true;
      overlay.classList.remove("show");
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      window.setTimeout(() => {
        overlay.remove();
        prevFocus?.focus();
      }, reduceMotion ? 0 : 220);
      resolve(yes);
    }

    cancelBtn.addEventListener("click", () => close(false));
    okBtn.addEventListener("click", () => close(true));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(false);
    });

    document.body.style.overflow = "hidden";
    document.body.append(overlay);
    window.requestAnimationFrame(() => overlay.classList.add("show"));
    window.addEventListener("keydown", onKey, true);
    cancelBtn.focus();
  });
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "baru saja";
  if (s < 3600) return Math.floor(s / 60) + " mnt";
  if (s < 86400) return Math.floor(s / 3600) + " jam";
  return Math.floor(s / 86400) + " hr";
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

/* ---------- polling adaptif ----------
 * Hemat beban server: jeda memanjang saat tidak ada perubahan, kembali cepat saat ada
 * perubahan, berhenti total saat tab disembunyikan, dan diberi jitter acak supaya
 * 40 perangkat tidak menembak server di detik yang sama. */
export interface Poller {
  stop(): void;
  kick(): void;
}
let active: Poller | null = null;

export function stopPoll(): void {
  active?.stop();
  active = null;
}

/** Percepat polling yang sedang berjalan (mis. saat koneksi kembali). */
export function kickPoll(): void {
  active?.kick();
}

/** fn mengembalikan true jika ada perubahan. */
export function poll(fn: () => Promise<boolean>, opt: { base: number; max: number }): Poller {
  stopPoll();
  let delay = opt.base;
  let timer: number | undefined;
  let dead = false;
  let running = false;

  const schedule = (): void => {
    if (dead) return;
    timer = window.setTimeout(() => void tick(), delay * (0.85 + Math.random() * 0.3));
  };
  const tick = async (): Promise<void> => {
    if (dead) return;
    if (document.hidden) return schedule(); // tab tersembunyi: tidak ada request
    running = true;
    try {
      const changed = await fn();
      delay = changed ? opt.base : Math.min(opt.max, Math.round(delay * 1.4));
    } catch {
      delay = Math.min(opt.max, delay * 2);
    }
    running = false;
    schedule();
  };
  const p: Poller = {
    stop() { dead = true; window.clearTimeout(timer); },
    kick() {
      if (dead || running) return;
      window.clearTimeout(timer);
      delay = opt.base;
      void tick();
    },
  };
  active = p;
  schedule();
  return p;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) active?.kick();
});
