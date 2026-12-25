import { cfg } from "./api";
import { h } from "./dom";
import { store } from "./state";

const SEEN_PREFIX = "sk_ny_";
const DEFAULT_HOURS = 6;
const AUTO_TEAR_MS = 5000;
const AFTER_TEAR_MS = 5200;
const MAX_TIMEOUT = 2_147_000_000;
const COLORS = ["#ffd23f", "#e83b78", "#2a6ee0", "#2fd6a0"];

let cancelScheduled: (() => void) | null = null;
let introOpen = false;

const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const reduceMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function readShowTime(): { start: number; end: number; year: number } | null {
  const preview = /[?&](ny|newyear)=1\b/.test(window.location.search);
  const d = preview ? new Date() : new Date(String(cfg.NEW_YEAR_AT ?? "").trim());
  const start = d.getTime();
  if (!Number.isFinite(start)) return null;
  const raw = Number(cfg.NEW_YEAR_HOURS);
  const hours = preview ? 1 : raw > 0 ? Math.min(raw, 24 * 60) : DEFAULT_HOURS;
  const year = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
  return { start, end: start + hours * 3_600_000, year };
}

/** Dipanggil halaman Pesan setelah topbar terpasang. */
export function startNewYearShow(bar: HTMLElement, onIntroDone?: () => void): void {
  cancelScheduled?.();
  cancelScheduled = null;
  const sched = readShowTime();
  if (!sched || Date.now() >= sched.end) return;
  const preview = /[?&](ny|newyear)=1\b/.test(window.location.search);

  const arm = (): void => {
    const wait = sched.start - Date.now();
    if (wait > 0) {
      const t = window.setTimeout(() => bar.isConnected && arm(), Math.min(wait, MAX_TIMEOUT));
      cancelScheduled = () => window.clearTimeout(t);
      return;
    }
    if (!bar.isConnected || Date.now() >= sched.end) return;

    const key = SEEN_PREFIX + sched.year;
    if ((!preview && store.get(key) === "1") || introOpen) {
      hangBunting(bar, sched.year, sched.end);
      return;
    }
    introOpen = true;
    openCalendar(sched.year, () => {
      introOpen = false;
      if (!preview) store.set(key, "1");
      hangBunting(bar, sched.year, sched.end);
      onIntroDone?.();
    });
  };
  arm();
}

/** Ledakan potongan kertas dari satu titik. */
function confetti(x: number, y: number, count: number): void {
  if (reduceMotion()) return;
  const box = h("div", { class: "ny-confetti", "aria-hidden": "true" });
  for (let i = 0; i < count; i++) {
    const bit = h("i");
    bit.style.cssText =
      `left:${x}px;top:${y}px;background:${COLORS[i % COLORS.length]};` +
      `--x:${rand(-190, 190).toFixed(0)}px;--up:${rand(-260, -60).toFixed(0)}px;` +
      `--r:${rand(-720, 720).toFixed(0)}deg;animation-delay:${rand(0, 0.12).toFixed(2)}s`;
    box.append(bit);
  }
  document.body.append(box);
  window.setTimeout(() => box.remove(), 1900);
}

function calendarDate(y: number, m: number, d: number): HTMLElement[] {
  const date = new Date(y, m, d);
  return [
    h("span", { class: "ny-month" }, date.toLocaleDateString("id-ID", { month: "long" }) + " " + y),
    h("span", { class: "ny-num" }, String(d)),
    h("span", { class: "ny-day" }, date.toLocaleDateString("id-ID", { weekday: "long" })),
  ];
}

function openCalendar(year: number, onDone: () => void): void {
  const prevOverflow = document.body.style.overflow;
  const next = h("div", { class: "ny-page ny-next" }, ...calendarDate(year, 0, 1));
  const top = h(
    "button",
    { class: "ny-page ny-top", type: "button", "aria-label": "Sobek kalender" },
    ...calendarDate(year - 1, 11, 31),
    h("span", { class: "ny-pull" }, "Tarik ke bawah"),
  );
  const title = h("h2", { class: "ny-hello", "aria-live": "polite" }, "Satu lembar terakhir");
  const sub = h("p", { class: "ny-sub" }, `Sobek untuk membuka ${year}.`);
  const skip = h("button", { class: "btn small ny-skip", type: "button", onclick: () => close() }, "Lewati");
  const overlay = h(
    "div",
    { class: "ny-overlay", role: "dialog", "aria-modal": "true", "aria-label": `Tahun baru ${year}`, tabindex: "-1" },
    h("div", { class: "ny-cal" }, next, top),
    title,
    sub,
    skip,
  );

  let torn = false;
  let closed = false;
  let startY: number | null = null;
  let timer = window.setTimeout(() => tear(), AUTO_TEAR_MS);

  function tear(): void {
    if (torn || closed) return;
    torn = true;
    window.clearTimeout(timer);
    top.disabled = true;
    top.classList.add("torn");
    title.textContent = `Selamat tahun baru ${year}`;
    sub.textContent = "Lembar baru, masih kosong. Mau diisi pesan apa?";
    skip.textContent = "Buka pesan";
    const r = next.getBoundingClientRect();
    confetti(r.left + r.width / 2, r.top + r.height / 3, 60);
    timer = window.setTimeout(close, AFTER_TEAR_MS);
  }

  function close(): void {
    if (closed) return;
    closed = true;
    window.clearTimeout(timer);
    window.removeEventListener("keydown", onKey);
    overlay.classList.add("out");
    window.setTimeout(() => {
      overlay.remove();
      document.body.style.overflow = prevOverflow;
      onDone();
    }, reduceMotion() ? 0 : 300);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") close();
  }

  top.addEventListener("click", tear);
  top.addEventListener("pointerdown", (e) => {
    startY = e.clientY;
    top.setPointerCapture(e.pointerId);
  });
  top.addEventListener("pointermove", (e) => {
    if (startY === null || torn) return;
    const dy = Math.max(0, e.clientY - startY);
    top.style.transform = `translateY(${dy * 0.3}px) rotate(${dy * 0.04}deg)`;
    if (dy > 80) tear();
  });
  const release = (): void => {
    startY = null;
    if (!torn) top.style.transform = "";
  };
  top.addEventListener("pointerup", release);
  top.addEventListener("pointercancel", release);

  document.body.append(overlay);
  document.body.style.overflow = "hidden";
  window.addEventListener("keydown", onKey);
  overlay.focus({ preventScroll: true });
}

/** Untaian bendera kertas di bawah header. Ketuk untuk menghamburkan konfeti. */
function hangBunting(bar: HTMLElement, year: number, end: number): void {
  if (!bar.isConnected) return;
  bar.parentElement?.querySelector(".ny-bunting")?.remove();
  const chars = ["", "", "", ...String(year), "", "", ""];
  const row = h("button", { class: "ny-bunting", type: "button", "aria-label": `Selamat tahun baru ${year}` });
  chars.forEach((c, i) => {
    const flag = h("span", { class: c ? "ny-flag num" : "ny-flag", "aria-hidden": "true" }, h("b", null, c));
    const mid = (chars.length - 1) / 2;
    // lengkungan tali: makin ke tengah makin turun
    flag.style.marginTop = (10 * (1 - ((i - mid) / mid) ** 2)).toFixed(1) + "px";
    flag.style.setProperty("--c", COLORS[i % COLORS.length]!);
    flag.style.animationDelay = (i * 0.07).toFixed(2) + "s";
    row.append(flag);
  });
  row.addEventListener("click", (e) => {
    const r = row.getBoundingClientRect();
    confetti(e.clientX || r.left + r.width / 2, r.bottom, 30);
    row.classList.remove("swing");
    void row.offsetWidth; // ulangi animasi ayun
    row.classList.add("swing");
  });
  row.classList.add("swing");
  bar.before(row);
  window.setTimeout(() => row.remove(), Math.min(end - Date.now(), MAX_TIMEOUT));
}
