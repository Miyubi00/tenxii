import { call, errMsg } from "../api";
import { avatar, clock, confirmDialog, h, mount, poll, setChildren, stopPoll, toast } from "../dom";
import { icon } from "../icons";
import { state, views } from "../state";
import type { Message, Thread } from "../types";

/**
 * Layar chat. Hemat data: setelah muat awal, server hanya mengirim pesan BARU
 * (p_after = id pesan terakhir) dan jeda polling melebar bila sepi.
 */
export async function viewChat(convId: string): Promise<void> {
  stopPoll();
  state.view = "chat";
  state.convId = convId;
  document.title = "Surat Kaleng";

  let lastId = 0;
  let peerRead = 0;
  let first = true;
  const receipts = new Map<number, HTMLElement>(); // pesan saya -> label "Dibaca"

  const msgs = h("div", { class: "msgs" });
  const whoName = h("b", null, "…");
  const whoSub = h("small", null, "");
  const whoAv = h("div", { class: "who-av" });

  const back = h(
    "button",
    { class: "iconbtn backbtn", type: "button", "aria-label": "Kembali ke daftar pesan", title: "Kembali", onclick: () => views.home() },
    icon("chevronLeft"),
  );
  const top = h("div", { class: "topbar" }, back, h("div", { class: "who" }, whoAv, h("div", { class: "who-t" }, whoName, whoSub)));

  const ta = h("textarea", { rows: 1, maxlength: 1000, placeholder: "Tulis balasan…", "aria-label": "Tulis pesan" });
  const send = h("button", { class: "btn pink send", type: "submit", "aria-label": "Kirim pesan" }, icon("send"));
  const composer = h(
    "form",
    {
      class: "composer",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const text = ta.value.trim();
        if (!text) return;
        send.disabled = true;
        try {
          await call("app_post", { p_conv: convId, p_body: text });
          ta.value = "";
          ta.style.height = "";
          await load();
        } catch (ex) {
          toast(errMsg(ex), "bad");
        }
        send.disabled = false;
        ta.focus();
      },
    },
    ta,
    send,
  );
  ta.addEventListener("input", () => {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
  });
  // Di desktop: Enter kirim, Shift+Enter baris baru. Di HP Enter tetap baris baru.
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(hover:hover)").matches) {
      e.preventDefault();
      composer.requestSubmit();
    }
  });

  mount(h("div", { class: "chat" }, top, msgs, composer));

  async function report(id: number): Promise<void> {
    const yes = await confirmDialog("Pesan ini akan dikirim ke admin untuk ditinjau.", {
      title: "Laporkan pesan?",
      ok: "Laporkan",
      danger: true,
    });
    if (!yes) return;
    try {
      await call("app_report", { p_message: id, p_reason: null });
      toast("Laporan terkirim", "good");
    } catch (e) {
      toast(errMsg(e), "bad");
    }
  }

  function bubble(m: Message): HTMLElement {
    const status = h("span", null, "");
    if (m.mine) receipts.set(m.id, status);
    return h(
      "div",
      { class: "bubble " + (m.mine ? "mine" : "theirs") },
      m.body,
      h(
        "div",
        { class: "time" },
        clock(m.created_at),
        m.mine ? status : null,
        !m.mine ? h("button", { class: "rep", type: "button", onclick: () => void report(m.id) }, "Laporkan") : null,
      ),
    );
  }

  function paintReceipts(): void {
    for (const [id, el] of receipts) el.textContent = id <= peerRead ? " · Dibaca" : "";
  }

  // Pemuatan diserialkan: polling dan kirim pesan tidak boleh berjalan bersamaan
  // (kalau bersamaan, pesan baru bisa tampil dobel).
  let chain: Promise<unknown> = Promise.resolve();
  function load(): Promise<boolean> {
    const p = chain.then(doLoad, doLoad);
    chain = p.catch(() => undefined);
    return p;
  }

  /** true bila ada pesan baru atau status baca berubah. */
  async function doLoad(): Promise<boolean> {
    const d = await call<Thread>("app_thread", { p_conv: convId, p_after: lastId });
    if (state.view !== "chat" || state.convId !== convId) return false;

    setChildren(whoAv, avatar(d.conv.title, true));
    whoName.textContent = d.conv.title;
    whoSub.textContent = d.conv.kind === "in" ? "Pengirim anonim" : "Kamu mengirim anonim";

    let changed = false;
    if (first) {
      first = false;
      msgs.append(
        h(
          "div",
          { class: "hint" },
          icon("eyeOff"),
          h("span", null, d.conv.kind === "in"
            ? "Balasanmu tidak anonim. Pengirim tahu itu kamu."
            : "Kamu tetap anonim."),
        ),
      );
    }

    if (d.messages.length) {
      const nearBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 140;
      const hadAny = lastId > 0;
      const mineNew = d.messages.some((m) => m.mine);
      msgs.append(...d.messages.map(bubble));
      lastId = d.messages[d.messages.length - 1]!.id;
      if (!hadAny || nearBottom || mineNew) msgs.scrollTop = msgs.scrollHeight;
      changed = true;
    }
    if (d.peer_read > peerRead) {
      peerRead = d.peer_read;
      changed = true;
    }
    paintReceipts();
    return changed;
  }

  try {
    await load();
  } catch (e) {
    toast(errMsg(e), "bad");
  }
  const poller = poll(load, { base: 4000, max: 20000 });
  ta.addEventListener("focus", () => poller.kick());
}
