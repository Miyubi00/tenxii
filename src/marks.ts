import { call, errMsg } from "./api";
import { btn, clock, confirmDialog, h, loader, openSheet, setChildren, sheetHead, toast } from "./dom";
import { icon } from "./icons";
import { state } from "./state";
import { TOUR_KEYS, tourOnce, type TourStep } from "./tour";
import { openShareSheet, type ShareMessage, type ShareRoom } from "./share";
import type { ConvKind, Message } from "./types";

/** Satu baris dari app_marks (server sudah mengurutkannya per percakapan). */
type Mark = Message & { conv_id: string; kind: ConvKind; title: string };

const COLLECT_TOUR: TourStep[] = [
  { icon: "bookmark", target: ".marks-group", title: "Pesan per obrolan", body: "Tiap kotak satu obrolan. Ketuk pesan buat ikut atau tidak di gambar, atau tekan ✕ buat menghapus tandanya." },
  { icon: "share", target: ".sheet .actions", title: "Gabung jadi satu story", body: "Semua pesan yang tercentang masuk ke satu gambar." },
];

const marked = new Set<number>();
let loadedFor: string | null = null;
const watchers = new Set<{ el: HTMLElement; paint: () => void }>();

export const isMarked = (id: number): boolean => marked.has(id);

export function setMarked(ids: number[]): void {
  marked.clear();
  for (const id of ids) marked.add(id);
  loadedFor = state.token;
  for (const w of watchers) w.paint();
}

export function changeMarked(add: number[], remove: number[] = []): void {
  const next = new Set([...marked, ...add]);
  for (const id of remove) next.delete(id);
  setMarked([...next]);
}

/** Panggil paint setiap daftar tandaan berubah, selama el masih terpasang. */
export function watchMarks(el: HTMLElement, paint: () => void): void {
  for (const w of watchers) if (!w.el.isConnected) watchers.delete(w);
  watchers.add({ el, paint });
  if (loadedFor === state.token) return paint();
  marked.clear(); // akun lain: jangan bawa tandaan lama
  void call<Mark[]>("app_marks").then((r) => setMarked(r.map((x) => x.id)), () => undefined);
}

export const markCount = (): number => marked.size;

/** Menu "Ditandai": pilih pesan dari berbagai percakapan lalu jadikan satu gambar story. */
export function openMarks(className: string): void {
  let marks: Mark[] = [];
  const off = new Set<number>(); // id yang tidak ikut digambar

  const list = h("div", { class: "marks-list" }, loader());
  const sub = h("p", { class: "muted sheet-sub" }, "Memuat…");
  const make = btn("Buat gambar", { cls: "pink grow", icon: "share", onclick: () => share() });
  const makeLabel = make.querySelector("span")!;
  const clear = h("button", { class: "linkbtn marks-clear", type: "button", onclick: () => void removeAll() }, "Kosongkan koleksi");
  make.disabled = true;

  const m = openSheet({ label: "Pesan ditandai" });
  m.card.append(
    sheetHead({ title: "Koleksi pesan", subtitle: sub, onClose: () => m.close() }),
    list,
    h("div", { class: "actions" }, make),
  );

  function update(): void {
    const n = marks.filter((x) => !off.has(x.id)).length;
    sub.textContent = marks.length ? "Ketuk pesan untuk ikut atau tidak di gambar" : "Masih kosong";
    makeLabel.textContent = n ? `Buat gambar (${n})` : "Pilih minimal 1 pesan";
    make.disabled = n === 0;
  }

  function row(x: Mark): HTMLElement {
    const pick = h(
      "button",
      {
        class: "mark-pick",
        type: "button",
        "aria-pressed": String(!off.has(x.id)),
        onclick: () => {
          if (off.has(x.id)) off.delete(x.id);
          else off.add(x.id);
          pick.setAttribute("aria-pressed", String(!off.has(x.id)));
          update();
        },
      },
      h("i", { class: "mark-box", "aria-hidden": "true" }, icon("check")),
      h(
        "span",
        { class: "mark-tx" },
        h("span", null, x.body),
        h("small", null, `${x.mine ? "Kamu" : "Dia"}, ${clock(x.created_at)}`),
      ),
    );
    const del = h(
      "button",
      { class: "iconbtn", type: "button", "aria-label": "Hapus tandaan", title: "Hapus tandaan" },
      icon("x"),
    );
    del.addEventListener("click", async () => {
      del.disabled = true;
      try {
        await call("app_unmark", { p_ids: [x.id] });
        marks = marks.filter((y) => y.id !== x.id);
        paint();
      } catch (e) {
        del.disabled = false;
        toast(errMsg(e), "bad");
      }
    });
    return h("div", { class: "mark-row" }, pick, del);
  }

  function paint(): void {
    const nodes: HTMLElement[] = [];
    let box: HTMLElement | null = null;
    marks.forEach((x, i) => {
      if (!box || marks[i - 1]?.conv_id !== x.conv_id) {
        box = h("section", { class: "marks-group" }, h("h4", null, `${x.kind === "in" ? "Dari" : "Buat"} ${x.title}`));
        nodes.push(box);
      }
      box.append(row(x));
    });
    if (nodes.length) nodes.push(clear);
    else {
      nodes.push(
        h(
          "ol",
          { class: "marks-empty" },
          h("li", null, "Buka chat, lalu tekan ikon share."),
          h("li", null, "Ketuk pesan yang mau disimpan, tekan Tandai."),
          h("li", null, "Ulangi di chat lain, lalu buat gambarnya di sini."),
        ),
      );
    }
    make.classList.toggle("hidden", marks.length === 0);
    setChildren(list, ...nodes);
    setMarked(marks.map((y) => y.id));
    update();
    if (marks.length) tourOnce(TOUR_KEYS.collect, COLLECT_TOUR);
  }

  async function removeAll(): Promise<void> {
    const ok = await confirmDialog("Semua tandaan dihapus. Pesan di chat tetap ada.", {
      title: "Hapus semua tandaan?",
      ok: "Hapus",
      danger: true,
    });
    if (!ok) return;
    try {
      await call("app_unmark", { p_ids: null });
      marks = [];
      paint();
    } catch (e) {
      toast(errMsg(e), "bad");
    }
  }

  function share(): void {
    const rooms: ShareRoom[] = [];
    const ids: string[] = [];
    const messages: ShareMessage[] = [];
    for (const x of marks) {
      if (off.has(x.id)) continue;
      let room = ids.indexOf(x.conv_id);
      if (room < 0) {
        room = ids.push(x.conv_id) - 1;
        rooms.push({ title: x.title, kind: x.kind });
      }
      messages.push({ id: x.id, body: x.body, created_at: x.created_at, mine: x.mine, reply: x.reply, room });
    }
    const first = rooms[0];
    if (!first) return;
    m.close();
    const many = rooms.length > 1;
    openShareSheet({
      // satu percakapan saja: tampil seperti share biasa
      title: many ? "Kumpulan" : first.title,
      kind: first.kind,
      messages,
      rooms: many ? rooms : undefined,
      className,
    });
  }

  void call<Mark[]>("app_marks").then(
    (res) => {
      marks = res;
      paint();
    },
    (e) => {
      sub.textContent = "Gagal memuat";
      setChildren(list, h("p", { class: "muted" }, errMsg(e)));
    },
  );
}
