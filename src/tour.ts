import { h } from "./dom";
import { icon, type IconName } from "./icons";
import { store } from "./state";

export interface TourStep {
  icon: IconName;
  title: string;
  body: string;
  target?: string;
}

export const TOUR_KEYS = {
  login: "sk_tour_login_v1",
  home: "sk_tour_home_v2",
  search: "sk_tour_search_v1",
  push: "sk_tour_push_v1",
  pushHint: "sk_hint_push_v1",
  admin: "sk_tour_admin_v1",
  chat: "sk_tour_chat_v3",
  select: "sk_tour_select_v4",
  collect: "sk_tour_collect_v1",
  react: "sk_tour_react_v1",
  reply: "sk_tour_reply_v2",
  pushAsk: "sk_pushask_v1",
} as const;

/** Hapus semua penanda "sudah dilihat" supaya panduan muncul lagi dari awal. */
export function resetTours(): void {
  endTour();
  for (const k of Object.values(TOUR_KEYS)) store.del(k);
}

let endActive: (() => void) | null = null;

export function endTour(): void {
  endActive?.();
}

export function isTourOpen(): boolean {
  return endActive !== null;
}

export function tourOnce(key: string, steps: TourStep[]): void {
  if (!steps.length || store.get(key) === "1") return;
  store.set(key, "1");
  startTour(steps);
}

export function startTour(input: TourStep[]): void {
  if (!input.length) return;
  // Langkah yang menunjuk elemen yang belum tampil di layar dilewati, supaya
  // kartu penjelasan tidak muncul sendiri tanpa sorotan (mis. kolom cari yang
  // baru ada setelah ada percakapan).
  const steps = input.filter((s) => !s.target || document.querySelector(s.target));
  if (!steps.length) return;
  endTour();

  const prevOverflow = document.body.style.overflow;
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let index = 0;
  let closed = false;

  const dots = h("div", { class: "tour-dots", role: "img" });
  for (let i = 0; i < steps.length; i++) dots.append(h("i", { class: "tour-dot" }));
  const dotEls = Array.from(dots.children) as HTMLElement[];

  const skip = h("button", { class: "tour-skip", type: "button" }, "Lewati");
  const icBox = h("div", { class: "tour-ic", "aria-hidden": "true" });
  const title = h("h3", { id: "tour-title" });
  const body = h("p", { class: "tour-body", id: "tour-body" });
  const back = h("button", { class: "btn ghost small tour-back", type: "button" }, "Kembali");
  const next = h("button", { class: "btn pink small tour-next", type: "button" });
  const actions = h("div", { class: "tour-actions" }, back, next);
  const card = h(
    "div",
    { class: "tour-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title", "aria-describedby": "tour-body" },
    h("div", { class: "tour-top" }, dots, skip),
    h("div", { class: "tour-head" }, icBox, h("div", { class: "tour-text" }, title, body)),
    actions,
  );
  const spot = h("div", { class: "tour-spot", "aria-hidden": "true" });
  const link = h("div", { class: "tour-link", "aria-hidden": "true" });
  const spacer = h("div", { class: "tour-spacer", "aria-hidden": "true" });
  const root = h("div", { class: "tour" }, spot, link, card);

  function finish(): void {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("hashchange", finish);
    window.removeEventListener("popstate", finish);
    resizeWatch?.disconnect();
    changeWatch?.disconnect();
    if (placeTimer) window.clearTimeout(placeTimer);
    placeTimer = 0;
    root.remove();
    spacer.remove();
    document.body.style.overflow = prevOverflow;
    if (endActive === finish) endActive = null;
    if (prevFocus?.isConnected) prevFocus.focus({ preventScroll: true });
  }

  function stickyTop(target: HTMLElement): number {
    let inset = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(".topbar"))) {
      if (el === target || el.contains(target) || target.contains(el)) continue;
      const pos = getComputedStyle(el).position;
      if (pos !== "sticky" && pos !== "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top <= 1 && r.bottom > inset) inset = r.bottom;
    }
    return inset;
  }

  // Saat isi halaman berubah setelah panduan terbuka (mis. banner pengumuman
  // muncul di atas), posisi sorotan ikut disesuaikan, bukan tertinggal di tempat lama.
  let placeTimer = 0;
  let resizeWatch: ResizeObserver | null = null;
  let changeWatch: MutationObserver | null = null;
  let watchedTarget: Element | null = null;

  function schedulePlace(): void {
    if (closed || placeTimer) return;
    // Timer, bukan requestAnimationFrame: tetap jalan walau tab tidak menggambar frame.
    placeTimer = window.setTimeout(() => {
      placeTimer = 0;
      if (!closed) place(false);
    }, 40);
  }

  function watchTarget(): void {
    const selector = steps[index]?.target;
    const el = selector ? document.querySelector(selector) : null;
    if (el === watchedTarget) return;
    if (watchedTarget) resizeWatch?.unobserve(watchedTarget);
    watchedTarget = el;
    if (el) resizeWatch?.observe(el);
  }

  function watchLayout(): void {
    if (typeof ResizeObserver === "function") {
      resizeWatch = new ResizeObserver(() => schedulePlace());
      resizeWatch.observe(document.documentElement);
      resizeWatch.observe(document.body);
    }
    if (typeof MutationObserver === "function") {
      changeWatch = new MutationObserver(() => schedulePlace());
      changeWatch.observe(document.body, { childList: true, subtree: true });
    }
  }

  function place(scroll: boolean): void {
    const step = steps[index]!;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const pad = 6;
    const gap = 24;
    const target = step.target ? document.querySelector<HTMLElement>(step.target) : null;

    if (scroll && target) {
      const before = target.getBoundingClientRect();
      const pos = getComputedStyle(target).position;
      // Sudah terlihat penuh dan ada ruang untuk kartu (di bawah atau di atas)? Jangan digeser.
      const need = Math.min(card.offsetHeight || 140, vh - margin * 2); // tinggi kartu yang sebenarnya
      const fits =
        before.top >= stickyTop(target) + 2 &&
        before.bottom <= vh + 1 &&
        (vh - margin - (before.bottom + pad + gap) >= need || before.top - pad - gap - margin >= need);
      if (!fits && before.width > 0 && before.height > 0 && pos !== "sticky" && pos !== "fixed") {
        document.body.style.overflow = prevOverflow;
        const header = stickyTop(target);
        // Posisi target paling atas supaya sorotan tidak masuk ke bawah header sticky
        // dan kartu penjelasan selalu punya ruang di bawahnya.
        const belowTop = header + pad * 2 + 4;
        const y = window.scrollY + before.top - belowTop;
        if (Math.abs(y - window.scrollY) > 1) window.scrollTo(0, Math.max(0, y));
        document.body.style.overflow = "hidden";
      }
    }

    const rect = target?.getBoundingClientRect();
    if (target && rect && rect.width > 0 && rect.height > 0) {
      root.classList.remove("center");
      spot.style.display = "block";
      const x = Math.max(0, rect.left - pad);
      const y = Math.max(0, rect.top - pad);
      const w = Math.min(vw, rect.width + (rect.left - x) + pad);
      const hgt = Math.min(vh, rect.height + (rect.top - y) + pad);
      spot.style.left = x + "px";
      spot.style.top = y + "px";
      spot.style.width = w + "px";
      spot.style.height = hgt + "px";

      card.style.left = "";
      card.style.top = "";
      card.style.maxHeight = "";
      const cw = card.offsetWidth;
      const ch = card.offsetHeight;
      const below = y + hgt + gap;
      const avail = vh - margin - below;
      const minCard = Math.min(140, vh - margin * 2);
      const availAbove = y - gap - margin;
      link.classList.remove("down");
      // Utamakan posisi yang memuat seluruh kartu; kartu boleh di-scroll hanya bila terpaksa.
      const mode: "below" | "above" | "center" =
        avail >= ch ? "below" : availAbove >= ch ? "above" : avail >= minCard ? "below" : availAbove >= minCard ? "above" : "center";
      if (mode === "below") {
        // Kartu selalu di bawah sorotan. Kalau ruang sempit, kartu bisa di-scroll.
        const left = Math.max(margin, Math.min(vw - cw - margin, x + w / 2 - cw / 2));
        card.style.left = Math.round(left) + "px";
        card.style.top = Math.round(below) + "px";
        if (ch > avail) card.style.maxHeight = Math.round(avail) + "px";

        // Panah kecil di tepi atas kartu yang menunjuk ke elemen yang disorot.
        const cardCx = left + cw / 2;
        let lx = Math.max(x + 14, Math.min(x + w - 14, cardCx));
        lx = Math.max(left + 26, Math.min(left + cw - 26, lx));
        link.style.display = "block";
        link.style.left = Math.round(lx - 9) + "px";
        link.style.top = Math.round(below - 12) + "px";
      } else if (mode === "above") {
        // Target di dasar layar (mis. kolom balas): kartu di atas sorotan, panah menunjuk ke bawah.
        const left = Math.max(margin, Math.min(vw - cw - margin, x + w / 2 - cw / 2));
        const shownH = Math.min(ch, availAbove);
        card.style.left = Math.round(left) + "px";
        card.style.top = Math.round(y - gap - shownH) + "px";
        if (ch > availAbove) card.style.maxHeight = Math.round(availAbove) + "px";
        const cardCx = left + cw / 2;
        let lx = Math.max(x + 14, Math.min(x + w - 14, cardCx));
        lx = Math.max(left + 26, Math.min(left + cw - 26, lx));
        link.classList.add("down");
        link.style.display = "block";
        link.style.left = Math.round(lx - 9) + "px";
        link.style.top = Math.round(y - gap - 6) + "px";
      } else {
        // Target terlalu tinggi untuk layar: tampilkan kartu di tengah tanpa sorotan.
        root.classList.add("center");
        spot.style.display = "none";
        link.style.display = "none";
        card.style.left = "";
        card.style.top = "";
        card.style.maxHeight = "";
      }
    } else {
      root.classList.add("center");
      spot.style.display = "none";
      link.style.display = "none";
      card.style.left = "";
      card.style.top = "";
      card.style.maxHeight = "";
    }
  }

  function render(scroll: boolean): void {
    const step = steps[index]!;
    const last = index === steps.length - 1;
    icBox.replaceChildren(icon(step.icon));
    title.textContent = step.title;
    body.textContent = step.body;
    dotEls.forEach((el, i) => {
      el.classList.toggle("on", i === index);
      el.classList.toggle("done", i < index);
    });
    dots.setAttribute("aria-label", `Langkah ${index + 1} dari ${steps.length}`);
    back.classList.toggle("hidden", index === 0);
    skip.classList.toggle("hidden", last);
    next.textContent = index === 0 ? "Mulai" : last ? "Selesai" : "Lanjut";
    watchTarget();
    place(scroll);
    next.focus({ preventScroll: true });
  }

  function go(delta: number): void {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= steps.length) return;
    index = nextIndex;
    render(true);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Tab" || e.key.startsWith("Arrow")) root.classList.add("kbd"); // bingkai fokus hanya untuk pemakai keyboard
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish();
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      go(1);
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(-1);
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = Array.from(card.querySelectorAll<HTMLButtonElement>("button:not(.hidden)"));
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !card.contains(active)) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || !card.contains(active)) {
      e.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function onResize(): void {
    place(false);
  }

  back.addEventListener("click", () => go(-1));
  next.addEventListener("click", () => {
    if (index >= steps.length - 1) finish();
    else go(1);
  });
  skip.addEventListener("click", finish);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("hashchange", finish);
  window.addEventListener("popstate", finish);

  endActive = finish;
  watchLayout();
  document.body.append(spacer, root);
  document.body.style.overflow = "hidden";
  render(true);
}
