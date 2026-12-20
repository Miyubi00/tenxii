import { call, cfg, errMsg } from "../api";
import { avatar, btn, clock, h, mount, poll, setChildren, stopPoll, toast, type Poller } from "../dom";
import { icon } from "../icons";
import { setRealtimeHandler } from "../realtime";
import { openShareSheet } from "../share";
import { state, views } from "../state";
import { TOUR_KEYS, startTour, tourOnce, type TourStep } from "../tour";
import type { ConvKind, Message, Thread } from "../types";

/** Tur singkat saat pertama kali membuka chat; isi kolom balas menyesuaikan jenis percakapan. */
function chatTour(kind: ConvKind): TourStep[] {
  return [
    {
      icon: "send",
      target: '[data-tour="chat-compose"]',
      title: "Balas di sini",
      body:
        kind === "in"
          ? "Tulis balasanmu di kolom ini. Ingat, balasanmu tidak anonim, jadi pengirimnya tahu itu kamu."
          : "Lanjutkan obrolan di kolom ini. Kamu tetap anonim di mata penerima.",
    },
    {
      icon: "star",
      target: '[data-tour="chat-fav"]',
      title: "Tandai favorit",
      body: "Tekan bintang ini buat menandai obrolan sebagai favorit. Nanti gampang dicari lewat filter Favorit di tab Pesan.",
    },
    {
      icon: "share",
      target: '[data-tour="chat-share"]',
      title: "Pamerin ke story",
      body: "Tekan ikon ini buat bikin gambar story dari obrolan kalian. Kamu sendiri yang pilih pesan mana yang ditampilkan.",
    },
  ];
}

/** Tur cara membuat gambar story; muncul saat pertama kali masuk mode pilih pesan. */
const SELECT_TOUR: TourStep[] = [
  {
    icon: "chat",
    target: ".selecting .bubble.sel",
    title: "Sentuh pesan buat milih",
    body: "Pesan yang kelihatan di layar sudah terpilih otomatis. Sentuh gelembung chat buat nambah atau ngelepas. Scroll dulu kalau bagian yang kamu mau belum kelihatan.",
  },
  {
    icon: "share",
    target: ".selbar",
    title: "Terus buat gambar",
    body: "Tekan Buat gambar. Semua pesan yang kamu pilih jadi satu gambar; kalau banyak, ukurannya otomatis dikecilkan. Mau tetap rahasia? Centang Sembunyikan nama di pratinjau.",
  },
  {
    icon: "send",
    title: "Upload ke Instagram",
    body: "Di HP, tekan Bagikan lalu pilih Instagram. Kalau nggak muncul, tekan Simpan dulu, lalu pilih gambarnya dari galeri waktu bikin story.",
  },
];

/**
 * Layar chat. Hemat data: setelah muat awal, server hanya mengirim pesan BARU
 * (p_after = id pesan terakhir) dan jeda polling melebar bila sepi.
 */
const MAX_MSGS = 150;

export async function viewChat(convId: string): Promise<void> {
  stopPoll();
  state.view = "chat";
  state.convId = convId;
  document.title = "AnonTalk";

  let lastId = 0;
  let firstId = 0;
  let hasMore = false;
  let loadingOlder = false;
  let peerRead = 0;
  let first = true;
  const receipt = h("div", { class: "receipt hidden", "aria-live": "polite" }, "Terlihat");
  const olderBtn = h(
    "button",
    { class: "btn ghost small older-btn hidden", type: "button", onclick: () => void loadOlder() },
    "Muat pesan lebih lama",
  );
  const all: Message[] = []; // simpanan pesan (dibatasi agar hemat RAM di HP 2 GB)
  let meta: { title: string; kind: ConvKind } | null = null;
  // mode pilih pesan untuk dibagikan sebagai story
  const bubbles = new Map<number, HTMLElement>();
  const picked = new Set<number>();
  let selecting = false;
  let poller: Poller | null = null;
  let reloadTimer: number | undefined;
  let favorite = false;
  let favPending = false;
  let favSeq = 0;

  const msgs = h("div", { class: "msgs" });
  const whoName = h("b", null, "…");
  const whoSub = h("small", null, "");
  const whoAv = h("div", { class: "who-av" });

  const back = h(
    "button",
    { class: "iconbtn backbtn", type: "button", "aria-label": "Kembali ke daftar pesan", title: "Kembali", onclick: () => views.home() },
    icon("chevronLeft"),
  );
  const favBtn = h(
    "button",
    {
      class: "iconbtn favbtn", type: "button", "aria-pressed": "false",
      "aria-label": "Tambah ke favorit", title: "Tambah ke favorit", "data-tour": "chat-fav",
      onclick: () => void toggleFav(),
    },
    icon("star"),
  );
  const shareBtn = h(
    "button",
    {
      class: "iconbtn", type: "button", "aria-label": "Bagikan ke story", title: "Bagikan ke story", "data-tour": "chat-share",
      onclick: () => (selecting ? exitSelect() : enterSelect()),
    },
    icon("share"),
  );
  const top = h("div", { class: "topbar" }, back, h("div", { class: "who" }, whoAv, h("div", { class: "who-t" }, whoName, whoSub)), favBtn, shareBtn);

  const ta = h("textarea", { rows: 1, maxlength: 1000, placeholder: "Tulis balasan…", "aria-label": "Tulis pesan" });
  const send = h("button", { class: "btn pink send", type: "submit", "aria-label": "Kirim pesan" }, icon("send"));
  const composer = h(
    "form",
    {
      class: "composer",
      "data-tour": "chat-compose",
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

  const selInfo = h("b", { class: "sel-info", "aria-live": "polite" }, "Pilih pesan");
  const makeBtn = btn("Buat gambar", {
    cls: "pink small",
    icon: "share",
    onclick: () => {
      const chosen = all.filter((m) => picked.has(m.id));
      if (!chosen.length || !meta) return;
      openShareSheet({ title: meta.title, kind: meta.kind, messages: chosen, className: cfg.CLASS_NAME ?? "Kelas" });
    },
  });
  const selbar = h(
    "div",
    { class: "selbar hidden", role: "region", "aria-label": "Pilih pesan untuk story" },
    h(
      "div",
      { class: "sel-text" },
      selInfo,
      h("button", { class: "linkbtn", type: "button", onclick: () => startTour(SELECT_TOUR) }, "Panduan"),
    ),
    btn("Batal", { cls: "ghost small", onclick: () => exitSelect() }),
    makeBtn,
  );
  const chatEl = h("div", { class: "chat" }, top, msgs, composer, selbar);
  mount(chatEl);

  function paintFav(): void {
    const label = favorite ? "Hapus dari favorit" : "Tambah ke favorit";
    favBtn.classList.toggle("on", favorite);
    favBtn.setAttribute("aria-pressed", String(favorite));
    favBtn.setAttribute("aria-label", label);
    favBtn.title = label;
  }

  async function toggleFav(): Promise<void> {
    if (favPending) return;
    const next = !favorite;
    favPending = true;
    favSeq++;
    favorite = next;
    paintFav();
    try {
      await call("app_favorite", { p_conv: convId, p_on: next });
    } catch (e) {
      if (state.view === "chat" && state.convId === convId) {
        favorite = !next;
        toast(errMsg(e), "bad");
      }
    } finally {
      favPending = false;
      if (state.view === "chat" && state.convId === convId) paintFav();
    }
  }

  function scheduleLoad(): void {
    window.clearTimeout(reloadTimer);
    reloadTimer = window.setTimeout(() => {
      reloadTimer = undefined;
      if (state.view !== "chat" || state.convId !== convId) return;
      void load().catch(() => undefined);
    }, 50);
  }
  const onLeave = (): void => {
    window.clearTimeout(reloadTimer);
    reloadTimer = undefined;
    window.removeEventListener("hashchange", onLeave);
    window.removeEventListener("popstate", onLeave);
  };
  window.addEventListener("hashchange", onLeave);
  window.addEventListener("popstate", onLeave);
  back.addEventListener("click", onLeave);
  setRealtimeHandler((e) => {
    if (e.type === "status") {
      if (e.connected) scheduleLoad();
      else poller?.kick();
      return;
    }
    if (e.type === "resume") return scheduleLoad();
    if ((e.type === "message" || e.type === "read") && e.conv === convId) scheduleLoad();
  });

  function mark(el: HTMLElement, id: number): void {
    const on = picked.has(id);
    el.tabIndex = 0;
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(on));
    el.classList.toggle("sel", on);
  }
  function unmark(el: HTMLElement): void {
    el.removeAttribute("tabindex");
    el.removeAttribute("role");
    el.removeAttribute("aria-checked");
    el.classList.remove("sel");
  }
  function updateBar(): void {
    selInfo.textContent = picked.size ? `${picked.size} dipilih` : "Pilih pesan";
    makeBtn.disabled = picked.size === 0;
  }
  function toggle(id: number): void {
    if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    const el = bubbles.get(id);
    if (el) mark(el, id);
    updateBar();
  }
  function enterSelect(): void {
    if (!meta || !all.length) return void toast("Belum ada pesan untuk dibagikan", "bad");
    selecting = true;
    picked.clear();
    chatEl.classList.add("selecting");
    composer.classList.add("hidden");
    selbar.classList.remove("hidden");
    shareBtn.setAttribute("aria-pressed", "true");
    // pesan yang sedang terlihat di layar langsung terpilih; sisanya bisa ditambah/dikurangi
    const mr = msgs.getBoundingClientRect();
    for (const m of all) {
      const el = bubbles.get(m.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const overlap = Math.min(r.bottom, mr.bottom) - Math.max(r.top, mr.top);
      if (overlap >= r.height * 0.5) picked.add(m.id);
    }
    for (const [id, el] of bubbles) mark(el, id);
    updateBar();
    tourOnce(TOUR_KEYS.select, SELECT_TOUR);
  }
  function exitSelect(): void {
    selecting = false;
    picked.clear();
    chatEl.classList.remove("selecting");
    composer.classList.remove("hidden");
    selbar.classList.add("hidden");
    shareBtn.setAttribute("aria-pressed", "false");
    for (const el of bubbles.values()) unmark(el);
  }
  msgs.addEventListener("click", (e) => {
    if (!selecting) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble");
    if (el?.dataset.id) toggle(Number(el.dataset.id));
  });
  msgs.addEventListener("keydown", (e) => {
    if (!selecting || (e.key !== "Enter" && e.key !== " ")) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble");
    if (!el?.dataset.id) return;
    e.preventDefault();
    toggle(Number(el.dataset.id));
  });

  function bubble(m: Message): HTMLElement {
    const el = h(
      "div",
      { class: "bubble " + (m.mine ? "mine" : "theirs"), "data-id": String(m.id) },
      m.body,
      h("div", { class: "time" }, clock(m.created_at)),
    );
    bubbles.set(m.id, el);
    if (selecting) mark(el, m.id);
    return el;
  }

  function paintReceipts(): boolean {
    const last = all[all.length - 1];
    const seen = last !== undefined && last.mine && last.id <= peerRead;
    const changed = receipt.classList.contains("hidden") === seen;
    receipt.classList.toggle("hidden", !seen);
    if (seen && msgs.lastElementChild !== receipt) msgs.append(receipt);
    return changed;
  }

  function syncOlderBtn(): void {
    olderBtn.classList.toggle("hidden", !hasMore);
    olderBtn.disabled = loadingOlder;
    olderBtn.textContent = loadingOlder ? "Memuat…" : "Muat pesan lebih lama";
  }

  function trimOld(): void {
    if (selecting || all.length <= MAX_MSGS) return;
    const removed = all.splice(0, all.length - MAX_MSGS);
    for (const m of removed) {
      const el = bubbles.get(m.id);
      if (el) {
        el.remove();
        bubbles.delete(m.id);
      }
      picked.delete(m.id);
    }
    firstId = all[0]?.id ?? 0;
    hasMore = true;
    syncOlderBtn();
  }

  // Pemuatan diserialkan: polling, kirim pesan, dan muat lebih lama tidak boleh bersamaan.
  let chain: Promise<unknown> = Promise.resolve();
  function load(): Promise<boolean> {
    const p = chain.then(doLoad, doLoad);
    chain = p.catch(() => undefined);
    return p;
  }

  function loadOlder(): Promise<void> {
    if (loadingOlder || !hasMore || firstId <= 0) return Promise.resolve();
    const p = chain.then(doLoadOlder, doLoadOlder);
    chain = p.catch(() => undefined);
    return p;
  }

  async function doLoadOlder(): Promise<void> {
    if (loadingOlder || !hasMore || firstId <= 0) return;
    if (state.view !== "chat" || state.convId !== convId) return;
    loadingOlder = true;
    syncOlderBtn();
    try {
      const d = await call<Thread>("app_thread", { p_conv: convId, p_before: firstId });
      if (state.view !== "chat" || state.convId !== convId) return;
      const fresh = d.messages.filter((m) => !bubbles.has(m.id));
      if (fresh.length) {
        const prevH = msgs.scrollHeight;
        const prevTop = msgs.scrollTop;
        all.unshift(...fresh);
        const frag = document.createDocumentFragment();
        frag.append(...fresh.map(bubble));
        olderBtn.after(frag);
        firstId = all[0]!.id;
        msgs.scrollTop = prevTop + (msgs.scrollHeight - prevH);
      }
      hasMore = Boolean(d.has_more);
    } catch (e) {
      toast(errMsg(e), "bad");
    } finally {
      loadingOlder = false;
      syncOlderBtn();
    }
  }

  /** true bila ada pesan baru atau status baca berubah. */
  async function doLoad(): Promise<boolean> {
    const favSeqAtStart = favSeq;
    const d = await call<Thread>("app_thread", { p_conv: convId, p_after: lastId });
    if (state.view !== "chat" || state.convId !== convId) return false;

    meta = { title: d.conv.title, kind: d.conv.kind };
    setChildren(whoAv, avatar(d.conv.title, true));
    whoName.textContent = d.conv.title;
    whoSub.textContent = d.conv.kind === "in" ? "Pengirim anonim" : "Kamu mengirim anonim";
    if (!favPending && favSeqAtStart === favSeq) {
      favorite = Boolean(d.conv.favorite);
      paintFav();
    }

    let changed = false;
    let stick = false;
    const nearBottomAtStart = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 140;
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
        olderBtn,
      );
    }
    if (typeof d.has_more === "boolean") {
      hasMore = d.has_more;
      syncOlderBtn();
    }

    if (d.messages.length) {
      const hadAny = lastId > 0;
      const mineNew = d.messages.some((m) => m.mine);
      const fresh = d.messages.filter((m) => !bubbles.has(m.id));
      if (fresh.length) {
        all.push(...fresh);
        msgs.append(...fresh.map(bubble));
        firstId = all[0]!.id;
        lastId = all[all.length - 1]!.id;
        stick = !hadAny || nearBottomAtStart || mineNew;
        if (stick) trimOld();
        changed = true;
      }
    }
    if (d.peer_read > peerRead) {
      peerRead = d.peer_read;
      changed = true;
    }
    const receiptChanged = paintReceipts();
    if (stick || (receiptChanged && nearBottomAtStart)) msgs.scrollTop = msgs.scrollHeight;
    return changed;
  }

  try {
    await load();
    const kind = (meta as { kind: ConvKind } | null)?.kind;
    if (kind && state.view === "chat" && state.convId === convId) tourOnce(TOUR_KEYS.chat, chatTour(kind));
  } catch (e) {
    toast(errMsg(e), "bad");
  }
  // Jaring pengaman: saat Realtime aktif, poller melambat sendiri sampai jeda
  // maksimum; saat koneksi putus, status handler meng-kick-nya kembali cepat.
  poller = poll(load, { base: 4000, max: 20000 });
  ta.addEventListener("focus", () => poller?.kick());
}
