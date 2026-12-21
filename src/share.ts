import { avatarInfo, btn, clock, h, loader, setChildren, toast } from "./dom";
import { icon } from "./icons";
import { store } from "./state";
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
const AREA_BOTTOM = 1520;
const AREA_BOTTOM_NO_SIG = 1720;
const LINE_H = 54;
const PAD_X = 40;
const PAD_TOP = 26;
const PAD_BOTTOM = 20;
const TIME_H = 26;
const MAX_TEXT_W = 700;
const MAX_LINES = 16;
const R_LABEL_SIZE = 28;
const R_LABEL_H = 38;
const R_TEXT_SIZE = 32;
const R_LINE_H = 42;
const R_PAD_X = 24;
const R_PAD_Y = 14;
const R_BAR_W = 6;
const R_BAR_GAP = 14;
const R_GAP = 20;
const R_MAX_LINES = 2;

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
  radii: [number, number, number, number], shadow = 8, line = 6, stroke = INK,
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
  ctx.strokeStyle = stroke;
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

function clampLines(ctx: Ctx, text: string, maxW: number, maxLines: number): string[] {
  const lines = wrap(ctx, text, maxW);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(ctx, (kept[maxLines - 1] ?? "") + "…", maxW);
  return kept;
}

function replyLabel(m: Message, title: string): string {
  const r = m.reply;
  if (!r) return "";
  return m.mine
    ? r.mine ? "Kamu membalas dirimu sendiri" : "Kamu membalas " + title
    : r.mine ? "Membalas kamu" : "Membalas dirinya sendiri";
}

interface ItemReply {
  label: string;
  labelW: number;
  lines: string[];
  boxW: number;
  boxH: number;
  rowW: number;
  areaH: number;
}

interface Item {
  m: Message;
  lines: string[];
  w: number;
  h: number;
  mw: number;
  mh: number;
  reply: ItemReply | null;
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
function measure(messages: Message[], title: string, maxTextW = MAX_TEXT_W, maxLines = MAX_LINES): Item[] {
  const ctx = getMeasureCtx();
  return messages.map((m) => {
    ctx.font = `500 40px ${FONT}`;
    let lines = wrap(ctx, m.body, maxTextW);
    if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), (lines[maxLines - 1] ?? "").replace(/.{0,1}$/, "") + "…"];
    const textW = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));

    let reply: ItemReply | null = null;
    if (m.reply) {
      ctx.font = `700 ${R_LABEL_SIZE}px ${FONT}`;
      const label = ellipsize(ctx, replyLabel(m, title), maxTextW);
      const labelW = ctx.measureText(label).width;
      ctx.font = `600 ${R_TEXT_SIZE}px ${FONT}`;
      const qMaxW = Math.max(120, maxTextW - R_BAR_W - R_BAR_GAP - R_PAD_X * 2 - 6);
      const qLines = clampLines(ctx, m.reply.body, qMaxW, R_MAX_LINES);
      const qTextW = Math.max(0, ...qLines.map((l) => ctx.measureText(l).width));
      const boxW = Math.ceil(Math.min(maxTextW - R_BAR_W - R_BAR_GAP, Math.max(qTextW, 36) + R_PAD_X * 2));
      const boxH = R_PAD_Y * 2 + qLines.length * R_LINE_H;
      const rowW = boxW + R_BAR_GAP + R_BAR_W;
      reply = {
        label,
        labelW,
        lines: qLines,
        boxW,
        boxH,
        rowW,
        areaH: R_LABEL_H + boxH + R_GAP,
      };
    }

    ctx.font = `600 26px ${FONT}`;
    const timeW = ctx.measureText(clock(m.created_at)).width;
    const mw = Math.ceil(Math.max(textW, timeW) + PAD_X * 2);
    const mh = PAD_TOP + lines.length * LINE_H + 6 + TIME_H + PAD_BOTTOM;
    const w = Math.max(mw, reply ? Math.ceil(Math.max(reply.labelW, reply.rowW)) : 0);
    const h = mh + (reply?.areaH ?? 0);
    return { m, lines, w, h, mw, mh, reply };
  });
}

export type ShareTheme = "sticker" | "catatan" | "komik";
export const SHARE_THEMES: { id: ShareTheme; label: string }[] = [
  { id: "sticker", label: "Sticker" },
  { id: "catatan", label: "Catatan" },
  { id: "komik", label: "Komik" },
];

const PINK = "#ff4f8b";
const PINK_D = "#c2185b";
const GAP_BY: Record<ShareTheme, number> = { sticker: 28, catatan: 38, komik: 44 };
const TOP_BY: Record<ShareTheme, number> = { sticker: 380, catatan: 440, komik: 390 };
const RESERVE_BY: Record<ShareTheme, number> = { sticker: 205, catatan: 0, komik: 40 };
const INSET_BY: Record<ShareTheme, number> = { sticker: 20, catatan: 0, komik: 0 };
const CARD_HEAD = 155;

interface Look {
  theme: ShareTheme;
  hide: boolean;
  hideClass: boolean;
  name: string;
  cls: string;
  kind: ConvKind;
}

interface Fit {
  items: Item[];
  scale: number;
  dropped: number;
}

const MIN_SCALE = 0.28;

function heightOf(items: Item[], gap: number): number {
  return items.reduce((a, it, i) => a + it.h + (i ? gap : 0), 0);
}

/**
 * Muat SEMUA pesan terpilih ke satu gambar. Bila terlalu panjang, seluruh blok pesan dikecilkan
 * (skala terbesar yang masih muat). Saat dikecilkan, teks dibungkus lebih lebar supaya gelembung
 * tidak terlalu tinggi dan tulisan tetap sebesar mungkin.
 */
function fit(messages: Message[], look: Pick<Look, "theme" | "hide" | "hideClass" | "name">): Fit {
  const th = look.theme;
  const gap = GAP_BY[th];
  const top = look.hide ? HEADER_Y : TOP_BY[th];
  const bottom = look.hideClass ? AREA_BOTTOM_NO_SIG : AREA_BOTTOM;
  const area = bottom - top - RESERVE_BY[th];
  const attempt = (msgs: Message[], sc: number): Item[] | null => {
    const items = measure(msgs, look.name, MAX_TEXT_W / sc, Math.round(MAX_LINES / sc));
    return heightOf(items, gap) * sc <= area ? items : null;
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
    return { items: best ?? measure(messages.slice(-1), look.name, MAX_TEXT_W / MIN_SCALE), scale: MIN_SCALE, dropped: start };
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

function rotAbout(ctx: Ctx, cx: number, cy: number, a: number): void {
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.translate(-cx, -cy);
}

/** Pilih ukuran font terbesar (<= size) agar teks muat di maxW; font tetap terpasang di ctx. */
function fitFont(ctx: Ctx, text: string, weight: number, size: number, maxW: number, min = 26): number {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 2;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  return s;
}

function drawBg(ctx: Ctx, theme: ShareTheme): void {
  ctx.fillStyle = theme === "sticker" ? PINK : theme === "komik" ? BLUE : PAPER;
  ctx.fillRect(0, 0, W, H);
  // pola titik lewat tile kecil (hemat ratusan panggilan arc per render)
  const size = theme === "komik" ? 40 : 44;
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const t = tile.getContext("2d")!;
  t.fillStyle = theme === "sticker" ? "rgba(255,255,255,.3)" : theme === "komik" ? "rgba(255,255,255,.17)" : "rgba(28,27,51,.09)";
  const dots: [number, number][] = theme === "komik" ? [[10, 10], [30, 30]] : [[size / 2, size / 2]];
  for (const [x, y] of dots) {
    t.beginPath();
    t.arc(x, y, theme === "komik" ? 6 : 3, 0, Math.PI * 2);
    t.fill();
  }
  const pat = ctx.createPattern(tile, "repeat");
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, W, H);
  }
  tile.width = 0;
  tile.height = 0;
}

/** Kepala ringkas satu baris (bukan lagi slab penuh) supaya tidak seperti layar chat. */
function drawHeader(ctx: Ctx, look: Look): void {
  const { theme, name, kind } = look;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  if (theme === "sticker") {
    const sub = kind === "in" ? "pengirim anonim" : "kamu kirim anonim";
    ctx.font = `800 46px ${FONT}`;
    const nm = ellipsize(ctx, name, 380);
    const nw = ctx.measureText(nm).width;
    ctx.font = `600 26px ${FONT}`;
    const sw = ctx.measureText(sub).width;
    const ph = 96;
    const av = 72;
    const pw = 12 + av + 20 + nw + 18 + sw + 32;
    const px = (W - pw) / 2;
    const py = HEADER_Y + 10;
    ctx.save();
    rotAbout(ctx, W / 2, py + ph / 2, -0.035);
    box(ctx, px, py, pw, ph, YELLOW, [48, 48, 48, 48], 8, 6);
    const a = avatarInfo(name);
    box(ctx, px + 12, py + 12, av, av, a.color, [36, 36, 36, 36], 0, 5);
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 34px ${FONT}`;
    ctx.fillText(a.initials, px + 12 + av / 2, py + 12 + av / 2 + 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `800 46px ${FONT}`;
    ctx.fillText(nm, px + 12 + av + 20, py + ph / 2 + 16);
    ctx.font = `600 26px ${FONT}`;
    ctx.fillStyle = "rgba(28,27,51,.72)";
    ctx.fillText(sub, px + 12 + av + 20 + nw + 18, py + ph / 2 + 10);
    ctx.restore();
  } else if (theme === "catatan") {
    const maxW = W - MARGIN * 2 - 16;
    ctx.save();
    rotAbout(ctx, W / 2, HEADER_Y + 100, -0.04);
    ctx.fillStyle = INK;
    ctx.font = `800 30px ${FONT}`;
    ctx.fillText(kind === "in" ? "DARI" : "BUAT", MARGIN + 8, HEADER_Y + 40);
    fitFont(ctx, name, 800, 104, maxW);
    const nm = ellipsize(ctx, name, maxW);
    ctx.fillText(nm, MARGIN + 8, HEADER_Y + 140);
    ctx.fillStyle = PINK;
    ctx.fillRect(MARGIN + 8, HEADER_Y + 158, Math.min(ctx.measureText(nm).width, maxW), 12);
    ctx.restore();
  } else {
    ctx.font = `800 46px ${FONT}`;
    const txt = ellipsize(ctx, (kind === "in" ? "DARI " : "UNTUK ") + name.toUpperCase(), W - MARGIN * 2 - 90);
    const bw = ctx.measureText(txt).width + 56;
    const bh = 90;
    const bx = MARGIN + 4;
    const by = HEADER_Y + 14;
    ctx.save();
    rotAbout(ctx, bx + bw / 2, by + bh / 2, -0.035);
    box(ctx, bx, by, bw, bh, YELLOW, [6, 6, 6, 6], 8, 6);
    ctx.fillStyle = INK;
    ctx.fillText(txt, bx + 28, by + bh / 2 + 16);
    ctx.restore();
  }
}

function drawItem(ctx: Ctx, theme: ShareTheme, it: Item, i: number, bx: number, y: number): void {
  const mine = it.m.mine;
  const cx = bx + it.w / 2;
  const reply = it.reply;
  const mainX = mine ? bx + it.w - it.mw : bx;
  const mainY = y + (reply?.areaH ?? 0);
  let textCol = INK;
  let timeCol = SOFT;
  ctx.save();
  if (theme === "catatan") rotAbout(ctx, cx, y + it.h / 2, mine ? 0.022 : i % 2 ? 0.026 : -0.03);

  // Balasan: label + bubble kutipan terpisah dengan garis di sisi luar, seperti di chat.
  if (reply) {
    // Kartu tema sticker berwarna putih, jadi teks label & garis kutipan harus gelap.
    const onDark = theme === "komik";
    const labelCol = onDark ? "rgba(255,255,255,.88)" : "rgba(28,27,51,.62)";
    const barCol = onDark ? "rgba(255,255,255,.8)" : "rgba(28,27,51,.35)";
    const quotedMine = Boolean(it.m.reply?.mine);
    const qFill = quotedMine
      ? theme === "catatan" ? "#8ff0d0" : theme === "komik" ? YELLOW : BLUE
      : "#fff";
    const qTextCol = quotedMine && theme === "sticker" ? "rgba(255,255,255,.92)" : "rgba(28,27,51,.74)";
    const qStroke = quotedMine && theme === "sticker" ? "rgba(28,27,51,.6)" : "rgba(28,27,51,.42)";
    const qRadius = theme === "catatan" ? 6 : theme === "komik" ? 34 : 28;

    ctx.font = `700 ${R_LABEL_SIZE}px ${FONT}`;
    ctx.fillStyle = labelCol;
    ctx.textAlign = mine ? "right" : "left";
    ctx.fillText(reply.label, mine ? bx + it.w : bx, y + R_LABEL_H - 9);

    const rowTop = y + R_LABEL_H;
    const rowLeft = mine ? bx + it.w - reply.rowW : bx;
    const qx = mine ? rowLeft : rowLeft + R_BAR_W + R_BAR_GAP;
    const barX = mine ? rowLeft + reply.boxW + R_BAR_GAP : rowLeft;
    box(ctx, qx, rowTop, reply.boxW, reply.boxH, qFill, [qRadius, qRadius, qRadius, qRadius], 4, 5, qStroke);

    const barH = Math.min(reply.boxH - 16, R_LINE_H + (reply.lines.length - 1) * 22);
    const barTop = rowTop + (reply.boxH - barH) / 2;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = R_BAR_W;
    ctx.strokeStyle = barCol;
    ctx.beginPath();
    ctx.moveTo(barX + R_BAR_W / 2, barTop);
    ctx.lineTo(barX + R_BAR_W / 2, barTop + barH);
    ctx.stroke();
    ctx.restore();

    ctx.font = `600 ${R_TEXT_SIZE}px ${FONT}`;
    ctx.fillStyle = qTextCol;
    ctx.textAlign = "left";
    reply.lines.forEach((line, k) => {
      ctx.fillText(line, qx + R_PAD_X, rowTop + R_PAD_Y + 30 + k * R_LINE_H);
    });
  }

  if (theme === "sticker") {
    box(ctx, mainX, mainY, it.mw, it.mh, mine ? BLUE : "#fff", mine ? [42, 42, 12, 42] : [42, 42, 42, 12], 6, 5);
    if (mine) {
      textCol = "#fff";
      timeCol = "rgba(255,255,255,.82)";
    }
  } else if (theme === "catatan") {
    const mcx = mainX + it.mw / 2;
    box(ctx, mainX, mainY, it.mw, it.mh, mine ? "#8ff0d0" : i % 2 ? "#ffb3d1" : "#ffe66d", [6, 6, 6, 6], 6, 5);
    ctx.fillStyle = "rgba(255,255,255,.75)"; // selotip
    ctx.fillRect(mcx - 60, mainY - 18, 120, 36);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(28,27,51,.35)";
    ctx.strokeRect(mcx - 60, mainY - 18, 120, 36);
    timeCol = "rgba(28,27,51,.7)";
  } else {
    const fill = mine ? YELLOW : "#fff";
    const r = Math.min(56, it.mh / 2);
    box(ctx, mainX, mainY, it.mw, it.mh, fill, [r, r, r, r], 8, 6);
    const yb = mainY + it.mh;
    const x1 = mine ? mainX + it.mw - 96 : mainX + 40;
    const x2 = mine ? mainX + it.mw - 40 : mainX + 96;
    ctx.beginPath(); // ekor balon
    ctx.moveTo(x1, yb - 6);
    ctx.lineTo(mine ? mainX + it.mw - 28 : mainX + 28, yb + 32);
    ctx.lineTo(x2, yb - 6);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = fill; // tutup garis dasar ekor supaya menyatu dengan balon
    ctx.fillRect(x1 + 3, yb - 5, x2 - x1 - 6, 10);
  }
  ctx.font = `500 40px ${FONT}`;
  ctx.fillStyle = textCol;
  ctx.textAlign = "left";
  it.lines.forEach((line, k) => ctx.fillText(line, mainX + PAD_X, mainY + PAD_TOP + k * LINE_H + 40));
  ctx.font = `600 26px ${FONT}`;
  ctx.fillStyle = timeCol;
  ctx.textAlign = "right";
  ctx.fillText(clock(it.m.created_at), mainX + it.mw - PAD_X, mainY + it.mh - PAD_BOTTOM - 2);
  ctx.textAlign = "left";
  ctx.restore();
}

/** Tanda tangan: nama kelas + "AnonTalk" (aplikasi ini khusus satu kelas). */
function drawSig(ctx: Ctx, look: Look): void {
  const { theme, cls } = look;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.save();
  if (theme === "sticker") {
    fitFont(ctx, cls, 800, 96, W - MARGIN * 2 - 120);
    const c = ellipsize(ctx, cls, W - MARGIN * 2 - 120);
    const bw = Math.max(ctx.measureText(c).width, 240) + 90;
    const bh = 170;
    const by = 1555;
    rotAbout(ctx, W / 2, by + bh / 2, -0.06);
    box(ctx, (W - bw) / 2, by, bw, bh, YELLOW, [40, 40, 40, 40], 10, 6);
    ctx.fillStyle = INK;
    ctx.fillText(c, W / 2, by + 104);
    ctx.font = `800 32px ${FONT}`;
    ctx.fillText("AnonTalk", W / 2, by + 148);
  } else if (theme === "catatan") {
    const cx = W - MARGIN - 130;
    const cy = 1630;
    rotAbout(ctx, cx, cy, -0.2);
    ctx.beginPath();
    ctx.arc(cx, cy, 105, 0, Math.PI * 2);
    ctx.fillStyle = PAPER;
    ctx.fill();
    ctx.setLineDash([16, 12]);
    ctx.lineWidth = 7;
    ctx.strokeStyle = PINK;
    ctx.stroke();
    ctx.setLineDash([]);
    fitFont(ctx, cls, 800, 64, 170);
    ctx.fillStyle = PINK_D;
    ctx.fillText(ellipsize(ctx, cls, 170), cx, cy + 6);
    ctx.font = `800 26px ${FONT}`;
    ctx.fillText("AnonTalk", cx, cy + 48);
  } else {
    const cx = W / 2;
    const cy = 1625;
    rotAbout(ctx, cx, cy, -0.07);
    ctx.beginPath(); // ledakan komik
    for (let k = 0; k < 40; k++) {
      const ang = (k / 40) * Math.PI * 2;
      const rr = k % 2 ? 0.8 : 1;
      const px = cx + Math.cos(ang) * 200 * rr;
      const py = cy + Math.sin(ang) * 105 * rr;
      if (k) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.save();
    ctx.translate(8, 8);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = YELLOW;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.stroke();
    fitFont(ctx, cls, 800, 62, 250);
    ctx.fillStyle = INK;
    ctx.fillText(ellipsize(ctx, cls, 250), cx, cy + 10);
    ctx.font = `800 26px ${FONT}`;
    ctx.fillText("AnonTalk", cx, cy + 46);
  }
  ctx.restore();
  ctx.textAlign = "left";
}

function drawImage(look: Look, f: Fit): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;
  const th = look.theme;
  drawBg(ctx, th);
  if (!look.hide) drawHeader(ctx, look);

  const gap = GAP_BY[th];
  const top = look.hide ? HEADER_Y : TOP_BY[th];
  const bottom = look.hideClass ? AREA_BOTTOM_NO_SIG : AREA_BOTTOM;
  const sc = f.scale;
  const total = heightOf(f.items, gap) * sc + RESERVE_BY[th];
  const startY = top + Math.max(0, (bottom - top - total) / 2);
  const inset = INSET_BY[th];

  ctx.save();
  if (th === "sticker") {
    rotAbout(ctx, W / 2, startY + total / 2, -0.012);
    box(ctx, 44, startY, W - 88, total, "#fff", [56, 56, 56, 56], 12, 7);
    const head = look.kind === "in" ? "Ada yang ngirim pesan buat kamu" : "Kamu ngirim pesan anonim";
    fitFont(ctx, head, 800, 50, W - 88 - 80);
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.fillText(head, W / 2, startY + 92);
    ctx.textAlign = "left";
  }
  ctx.translate(MARGIN + inset, startY + (th === "sticker" ? CARD_HEAD : 0));
  ctx.scale(sc, sc);
  const vw = (W - 2 * (MARGIN + inset)) / sc; // lebar blok dalam satuan sebelum dikecilkan
  let y = 0;
  f.items.forEach((it, i) => {
    drawItem(ctx, th, it, i, it.m.mine ? vw - it.w : 0, y);
    y += it.h + gap;
  });
  ctx.restore();

  if (!look.hideClass) drawSig(ctx, look);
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
  const savedTheme = store.get("sk_share_theme");
  let theme: ShareTheme = SHARE_THEMES.some((t) => t.id === savedTheme) ? (savedTheme as ShareTheme) : "sticker";
  const many = false;
  let blobs: Blob[] = [];
  let urls: string[] = [];
  let seq = 0;
  let hide = false;
  let hideClass = false;
  const look = (): Look => ({
    theme,
    hide,
    hideClass,
    name: inp.title,
    cls: inp.className,
    kind: inp.kind,
  });
  let f = fit(inp.messages, look());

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
  const themeEls = new Map<ShareTheme, HTMLButtonElement>();
  for (const t of SHARE_THEMES) {
    const b = h(
      "button",
      {
        class: "filter share-chip" + (t.id === theme ? " on" : ""),
        type: "button",
        "aria-pressed": String(t.id === theme),
        onclick: () => {
          theme = t.id;
          store.set("sk_share_theme", t.id);
          themeEls.forEach((el, id) => {
            el.classList.toggle("on", id === theme);
            el.setAttribute("aria-pressed", String(id === theme));
          });
          void paint();
        },
      },
      h("span", null, t.label),
    );
    themeEls.set(t.id, b);
  }
  const base = (): string =>
    (look().cls.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pesan") +
    "-" + new Date().toISOString().slice(0, 10);
  const nameOf = (i: number): string => `${base()}${many ? "-" + (i + 1) : ""}.png`;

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
      f = fit(inp.messages, look());
      leadEl.textContent = leadText();
      leadEl.classList.toggle("warn", f.dropped > 0);
      const made = [await toBlob(drawImage(look(), f))];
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
      h("div", { class: "share-toggles share-themes", role: "group", "aria-label": "Gaya gambar" }, ...themeEls.values()),
      h("div", { class: "share-toggles", role: "group", "aria-label": "Opsi tampilan gambar" }, toggle, toggleClass),
      actions,
    ),
  );
  document.body.append(sheet);
  window.addEventListener("keydown", onKey, true);
  void paint();
}
