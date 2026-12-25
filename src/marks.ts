import { call, errMsg } from "./api";
import { btn, clock, confirmDialog, h, loader, openSheet, setChildren, sheetHead, toast } from "./dom";
import { icon } from "./icons";
import { openShareSheet, type ShareMessage, type ShareRoom } from "./share";
import type { ConvKind, Message } from "./types";

/** Satu baris dari app_marks (server sudah mengurutkannya per percakapan). */
type Mark = Message & { conv_id: string; kind: ConvKind; title: string };

/** Menu "Ditandai": pilih pesan dari berbagai percakapan lalu jadikan satu gambar story. */
export function openMarks(className: string): void {
  let marks: Mark[] = [];
  const off = new Set<number>(); // id yang tidak ikut digambar

  const list = h("div", { class: "marks-list" }, loader());
  const sub = h("p", { class: "muted sheet-sub" }, "Memuat…");
  const make = btn("Buat gambar", { cls: "pink grow", icon: "share", onclick: () => share() });
  const clear = btn("Hapus semua", { cls: "ghost", icon: "trash", onclick: () => void removeAll() });
  make.disabled = true;
  clear.disabled = true;

  const m = openSheet({ label: "Pesan ditandai" });
  m.card.append(
    sheetHead({ title: "Ditandai", subtitle: sub, onClose: () => m.close() }),
    list,
    h("div", { class: "actions" }, clear, make),
  );

  function update(): void {
    const n = marks.filter((x) => !off.has(x.id)).length;
    sub.textContent = marks.length ? `${n} dari ${marks.length} pesan dipilih` : "Belum ada pesan";
    make.disabled = n === 0;
    clear.disabled = marks.length === 0;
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
    marks.forEach((x, i) => {
      if (marks[i - 1]?.conv_id !== x.conv_id) {
        nodes.push(h("h4", { class: "marks-room" }, `${x.kind === "in" ? "Dari" : "Buat"} ${x.title}`));
      }
      nodes.push(row(x));
    });
    if (!nodes.length) {
      nodes.push(h("p", { class: "muted" }, "Buka sebuah chat, tekan ikon share, pilih pesan, lalu tekan Tandai."));
    }
    setChildren(list, ...nodes);
    update();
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
