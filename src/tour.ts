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
  home: "sk_tour_home_v1",
  admin: "sk_tour_admin_v1",
} as const;

let endActive: (() => void) | null = null;

export function endTour(): void {
  endActive?.();
}

export function tourOnce(key: string, steps: TourStep[]): void {
  if (!steps.length || store.get(key) === "1") return;
  store.set(key, "1");
  startTour(steps);
}

export function startTour(steps: TourStep[]): void {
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
      if (before.width > 0 && before.height > 0 && pos !== "sticky" && pos !== "fixed") {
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
      if (avail >= minCard) {
        // Kartu selalu di bawah sorotan. Kalau ruang sempit, kartu bisa di-scroll.
        const left = Math.max(margin, Math.min(vw - cw - margin, x + w / 2 - cw / 2));
        card.style.left = Math.round(left) + "px";
        card.style.top = Math.round(below) + "px";
        if (ch > avail) card.style.maxHeight = Math.round(avail) + "px";

        // Garis putus-putus dari tepi bawah sorotan ke kartu.
        const cardCx = left + cw / 2;
        let lx = Math.max(x + 14, Math.min(x + w - 14, cardCx));
        lx = Math.max(left + 16, Math.min(left + cw - 16, lx));
        link.style.display = "block";
        link.style.left = Math.round(lx - 2) + "px";
        link.style.top = Math.round(y + hgt) + "px";
        link.style.height = Math.max(0, Math.round(below - (y + hgt))) + "px";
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
    dotEls.forEach((el, i) => el.classList.toggle("on", i === index));
    dots.setAttribute("aria-label", `Langkah ${index + 1} dari ${steps.length}`);
    back.classList.toggle("hidden", index === 0);
    skip.classList.toggle("hidden", last);
    next.textContent = index === 0 ? "Mulai" : last ? "Selesai" : "Lanjut";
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
  document.body.append(spacer, root);
  document.body.style.overflow = "hidden";
  render(true);
}
