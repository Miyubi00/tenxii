import { avatarInfo, btn, clock, h, loader, setChildren, toast } from "./dom";
import { icon } from "./icons";
import type { ConvKind, Message } from "./types";

/**
 * Bagikan percakapan sebagai gambar 9:16 (ukuran story Instagram). Digambar langsung di
 * canvas, tanpa library tambahan. Area atas dan bawah dikosongkan karena tertutup tampilan
 * Instagram (profil di atas, kolom balas di bawah).
 */
export interface ShareInput {
  title: string;
  kind: ConvKind;
  messages: Message[];
  className: string;
}

const W = 1080;
const H = 1920;
const INK = "#1c1b33";
const SOFT = "#5d5a80";
const PAPER = "#fff9ec";
const YELLOW = "#ffd23f";
const BLUE = "#2a6ee0";
const FONT = '"SF Pro Rounded", ui-rounded, "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';

const MARGIN = 64;
const HEADER_Y = 230;
const HEADER_H = 160;
const AREA_TOP = 440;
const AREA_BOTTOM = 1520;
const AREA_BOTTOM_NO_SIG = 1720;
const LINE_H = 54;
const PAD_X = 40;
const PAD_TOP = 26;
const PAD_BOTTOM = 20;
const TIME_H = 26;
const GAP = 28;
const MAX_TEXT_W = 700;
const MAX_LINES = 16;

type Ctx = CanvasRenderingContext2D;

function path(ctx: Ctx, x: number, y: number, w: number, hh: number, [tl, tr, br, bl]: [number, number, number, number]): void {
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + hh - br);
  ctx.arcTo(x + w, y + hh, x + w - br, y + hh, br);
  ctx.lineTo(x + bl, y + hh);
  ctx.arcTo(x, y + hh, x, y + hh - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Kotak bergaya AnonTalk: isi warna, garis tebal, bayangan keras. */
function box(
  ctx: Ctx, x: number, y: number, w: number, hh: number, fill: string,
  radii: [number, number, number, number], shadow = 8, line = 6,
): void {
  if (shadow) {
    ctx.save();
    ctx.translate(shadow, shadow);
    path(ctx, x, y, w, hh, radii);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.restore();
  }
  path(ctx, x, y, w, hh, radii);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.lineJoin = "round";
  ctx.strokeStyle = INK;
  ctx.stroke();
}

function ellipsize(ctx: Ctx, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(" ")) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width <= maxW) {
        line = test;
        continue;
      }
      if (line) out.push(line);
      let chunk = "";
      for (const ch of word) {
        if (chunk && ctx.measureText(chunk + ch).width > maxW) {
          out.push(chunk);
          chunk = ch;
        } else chunk += ch;
      }
      line = chunk;
    }
    out.push(line);
  }
  return out;
}

interface Item {
  m: Message;
  lines: string[];
  w: number;
  h: number;
}

let measureCanvas: HTMLCanvasElement | null = null;
let measureCtx: CanvasRenderingContext2D | null = null;

function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    measureCanvas = document.createElement("canvas");
    measureCanvas.width = 1;
    measureCanvas.height = 1;
    measureCtx = measureCanvas.getContext("2d")!;
  }
  return measureCtx;
}

/** Ukur semua pesan (baris, lebar, tinggi gelembung). */
function measure(messages: Message[], maxTextW = MAX_TEXT_W, maxLines = MAX_LINES): Item[] {
  const ctx = getMeasureCtx();
  return messages.map((m) => {
    ctx.font = `500 40px ${FONT}`;
    let lines = wrap(ctx, m.body, maxTextW);
    if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), (lines[maxLines - 1] ?? "").replace(/.{0,1}$/, "") + "…"];
    const textW = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
    ctx.font = `600 26px ${FONT}`;
    const timeW = ctx.measureText(clock(m.created_at)).width;
    const w = Math.ceil(Math.max(textW, timeW) + PAD_X * 2);
    const hh = PAD_TOP + lines.length * LINE_H + 6 + TIME_H + PAD_BOTTOM;
    return { m, lines, w, h: hh };
  });
}

interface Fit {
  items: Item[];
  scale: number;
  dropped: number;
}

const MIN_SCALE = 0.28;

/**
 * Muat SEMUA pesan terpilih ke satu gambar. Bila terlalu panjang, seluruh blok pesan dikecilkan
 * (skala terbesar yang masih muat). Saat dikecilkan, teks dibungkus lebih lebar supaya gelembung
 * tidak terlalu tinggi dan tulisan tetap sebesar mungkin.
 */
function fit(messages: Message[], hide: boolean, hideClass: boolean): Fit {
  const bottom = hideClass ? AREA_BOTTOM_NO_SIG : AREA_BOTTOM;
  const area = bottom - (hide ? HEADER_Y : AREA_TOP); // tanpa header/tanda tangan, ruangnya lebih luas
  const heightOf = (items: Item[]): number => items.reduce((a, it, i) => a + it.h + (i ? GAP : 0), 0);
  const attempt = (msgs: Message[], sc: number): Item[] | null => {
    const items = measure(msgs, MAX_TEXT_W / sc, Math.round(MAX_LINES / sc));
    return heightOf(items) * sc <= area ? items : null;
  };

  const full = attempt(messages, 1);
  if (full) return { items: full, scale: 1, dropped: 0 };

  let best = attempt(messages, MIN_SCALE);
  if (!best) {
    // sangat banyak: tetap tidak muat di skala terkecil, buang pesan paling atas sampai muat
    let start = 0;
    while (!best && start < messages.length - 1) {
      start++;
      best = attempt(messages.slice(start), MIN_SCALE);
    }
    return { items: best ?? measure(messages.slice(-1), MAX_TEXT_W / MIN_SCALE), scale: MIN_SCALE, dropped: start };
  }
  let lo = MIN_SCALE;
  let hi = 1;
  let items = best;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const r = attempt(messages, mid);
    if (r) {
      lo = mid;
      items = r;
    } else hi = mid;
  }
  return { items, scale: lo, dropped: 0 };
}

function drawImage(inp: ShareInput, hide: boolean, hideClass: boolean, f: Fit): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;

  // latar kertas bertitik lewat pola 44x44 (hemat ratusan panggilan arc per render)
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  const tile = document.createElement("canvas");
  tile.width = 44;
  tile.height = 44;
  const tctx = tile.getContext("2d")!;
  tctx.fillStyle = "rgba(28,27,51,.08)";
  tctx.beginPath();
  tctx.arc(22, 22, 3, 0, Math.PI * 2);
  tctx.fill();
  const pat = ctx.createPattern(tile, "repeat");
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, W, H);
  }
  tile.width = 0;
  tile.height = 0;

  // kepala: siapa lawan bicara (dihapus total bila nama disembunyikan)
  if (!hide) {
  const title = inp.title;
  const sub = inp.kind === "in" ? "Pengirim anonim" : "Kamu mengirim anonim";
  box(ctx, MARGIN, HEADER_Y, W - MARGIN * 2, HEADER_H, YELLOW, [44, 44, 44, 44], 10, 6);
  const av = avatarInfo(title);
  const avSize = 104;
  const avX = MARGIN + 32;
  const avY = HEADER_Y + (HEADER_H - avSize) / 2;
  box(ctx, avX, avY, avSize, avSize, av.color, [32, 32, 32, 32], 4, 5);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 44px ${FONT}`;
  ctx.fillText(av.initials, avX + avSize / 2, avY + avSize / 2 + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const textX = avX + avSize + 28;
  const textW = W - MARGIN - 32 - textX;
  ctx.font = `800 54px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(ellipsize(ctx, title, textW), textX, HEADER_Y + 80);
  ctx.font = `600 30px ${FONT}`;
  ctx.fillStyle = "rgba(28,27,51,.72)";
  ctx.fillText(sub, textX, HEADER_Y + 124);
  }

  // pesan: satu blok yang dikecilkan sesuai kebutuhan, diletakkan di tengah area
  const top = hide ? HEADER_Y : AREA_TOP;
  const area = (hideClass ? AREA_BOTTOM_NO_SIG : AREA_BOTTOM) - top;
  const sc = f.scale;
  const blockH = f.items.reduce((a, it, i) => a + it.h + (i ? GAP : 0), 0) * sc;
  const vw = (W - MARGIN * 2) / sc; // lebar blok dalam satuan sebelum dikecilkan
  ctx.save();
  ctx.translate(MARGIN, top + Math.max(0, (area - blockH) / 2));
  ctx.scale(sc, sc);
  let y = 0;
  for (const it of f.items) {
    const mine = it.m.mine;
    const bx = mine ? vw - it.w : 0;
    box(ctx, bx, y, it.w, it.h, mine ? BLUE : "#fff", mine ? [42, 42, 12, 42] : [42, 42, 42, 12], mine ? 6 : 0, 5);
    ctx.font = `500 40px ${FONT}`;
    ctx.fillStyle = mine ? "#fff" : INK;
    it.lines.forEach((line, i) => ctx.fillText(line, bx + PAD_X, y + PAD_TOP + i * LINE_H + 40));
    ctx.font = `600 26px ${FONT}`;
    ctx.fillStyle = mine ? "rgba(255,255,255,.82)" : SOFT;
    ctx.textAlign = "right";
    ctx.fillText(clock(it.m.created_at), bx + it.w - PAD_X, y + it.h - PAD_BOTTOM - 2);
    ctx.textAlign = "left";
    y += it.h + GAP;
  }
  ctx.restore();

  // tanda tangan: nama kelas (aplikasi ini khusus satu kelas)
  if (!hideClass) {
    ctx.textAlign = "center";
    ctx.font = `800 72px ${FONT}`;
    const sig = ellipsize(ctx, inp.className, W - MARGIN * 2);
    ctx.fillStyle = YELLOW;
    ctx.fillText(sig, W / 2 + 4, 1604);
    ctx.fillStyle = INK;
    ctx.fillText(sig, W / 2, 1600);
    ctx.font = `600 30px ${FONT}`;
    ctx.fillStyle = SOFT;
    ctx.fillText("pesan anonim", W / 2, 1652);
    ctx.textAlign = "left";
  }
  return cv;
}

function toBlob(cv: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    cv.toBlob(
      (b) => {
        // Lepas backing-store bitmap 1080x1920 (~8 MB) segera setelah diekspor ke PNG.
        cv.width = 0;
        cv.height = 0;
        if (b) resolve(b);
        else reject(new Error("Gagal membuat gambar."));
      },
      "image/png",
    ),
  );
}

function canShareFiles(): boolean {
  try {
    const f = new File([""], "a.png", { type: "image/png" });
    return typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [f] });
  } catch {
    return false;
  }
}

export function openShareSheet(inp: ShareInput): void {
  let f = fit(inp.messages, false, false);
  const many = false;
  let blobs: Blob[] = [];
  let urls: string[] = [];
  let seq = 0;
  let hide = false;
  let hideClass = false;

  const preview = h("div", { class: "share-box" }, loader());
  const makeChip = (label: string, ariaLabel: string, onToggle: (on: boolean) => void): HTMLButtonElement => {
    let on = false;
    const chip = h(
      "button",
      {
        class: "filter share-chip",
        type: "button",
        "aria-pressed": "false",
        "aria-label": ariaLabel,
        onclick: () => {
          on = !on;
          chip.classList.toggle("on", on);
          chip.setAttribute("aria-pressed", String(on));
          chip.replaceChildren(icon(on ? "check" : "eyeOff"), h("span", null, label));
          onToggle(on);
        },
      },
      icon("eyeOff"),
      h("span", null, label),
    );
    return chip;
  };
  const toggle = makeChip("Tanpa nama", "Sembunyikan nama", (on) => {
    hide = on;
    void paint();
  });
  const toggleClass = makeChip("Tanpa kelas", "Sembunyikan nama kelas", (on) => {
    hideClass = on;
    void paint();
  });
  const base =
    (inp.className.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pesan") +
    "-" + new Date().toISOString().slice(0, 10);
  const nameOf = (i: number): string => `${base}${many ? "-" + (i + 1) : ""}.png`;

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  const close = (): void => {
    seq++;
    window.removeEventListener("keydown", onKey, true);
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    blobs = [];
    sheet.remove();
  };

  const canShare = canShareFiles();
  // di HP: tombol utama "Bagikan" + tombol ikon "Simpan"; di desktop: satu tombol penuh "Simpan gambar"
  const save = canShare
    ? h(
        "button",
        {
          class: "btn ghost share-save-ic",
          type: "button",
          "aria-label": many ? "Simpan semua gambar" : "Simpan gambar",
          title: many ? "Simpan semua" : "Simpan",
        },
        icon("download"),
      )
    : btn(many ? "Simpan semua" : "Simpan gambar", { cls: "pink block", icon: "download" });
  const share = btn("Bagikan ke Story", { cls: "pink grow", icon: "send" });
  save.disabled = true;
  share.disabled = true;

  save.addEventListener("click", async () => {
    for (let i = 0; i < urls.length; i++) {
      const a = h("a", { href: urls[i]!, download: nameOf(i) });
      document.body.append(a);
      a.click();
      a.remove();
      if (i < urls.length - 1) await new Promise((r) => setTimeout(r, 300));
    }
    toast("Gambar disimpan", "good");
  });
  share.addEventListener("click", async () => {
    if (!blobs.length) return;
    try {
      await navigator.share({ files: blobs.map((b, i) => new File([b], nameOf(i), { type: "image/png" })) });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) toast("Tidak bisa membagikan. Coba Simpan dulu.", "bad");
    }
  });

  async function paint(): Promise<void> {
    const my = ++seq;
    save.disabled = true;
    share.disabled = true;
    setChildren(preview, loader());
    try {
      f = fit(inp.messages, hide, hideClass);
      leadEl.textContent = leadText();
      leadEl.classList.toggle("warn", f.dropped > 0);
      const made = [await toBlob(drawImage(inp, hide, hideClass, f))];
      if (my !== seq) return;
      urls.forEach((u) => URL.revokeObjectURL(u));
      blobs = made;
      urls = made.map((b) => URL.createObjectURL(b));
      setChildren(
        preview,
        h(
          "div",
          { class: "share-strip" + (many ? "" : " one") },
          ...urls.map((u, i) =>
            h(
              "figure",
              null,
              h("img", { class: "share-preview", src: u, alt: `Pratinjau gambar ${i + 1} dari ${urls.length}` }),
              many ? h("figcaption", null, `${i + 1} / ${urls.length}`) : null,
            ),
          ),
        ),
      );
      save.disabled = false;
      share.disabled = false;
    } catch {
      if (my === seq) setChildren(preview, h("p", { class: "muted" }, "Gagal membuat gambar."));
    }
  }

  const n = inp.messages.length;
  const leadText = (): string =>
    f.dropped > 0
      ? `${n} pesan dipilih, ${f.dropped} paling atas tidak muat`
      : f.scale < 0.5
        ? `${n} pesan · teks jadi kecil`
        : f.scale < 1
          ? `${n} pesan · otomatis dikecilkan`
          : `${n} pesan`;
  const leadEl = h("p", { class: "muted share-sub" }, leadText());
  const closeBtn = h(
    "button",
    { class: "iconbtn share-close", type: "button", "aria-label": "Tutup", title: "Tutup", onclick: close },
    icon("x"),
  );
  const actions = canShare ? h("div", { class: "actions share-actions" }, share, save) : h("div", { class: "actions share-actions" }, save);
  const sheet = h(
    "div",
    { class: "sheet", onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h(
      "div",
      { class: "card scroll share-card", role: "dialog", "aria-modal": "true", "aria-label": "Bagikan percakapan ke story" },
      h("div", { class: "share-head" }, h("div", { class: "share-head-t" }, h("h3", null, "Bagikan ke story"), leadEl), closeBtn),
      preview,
      h("div", { class: "share-toggles", role: "group", "aria-label": "Opsi tampilan gambar" }, toggle, toggleClass),
      actions,
    ),
  );
  document.body.append(sheet);
  window.addEventListener("keydown", onKey, true);
  void paint();
}
