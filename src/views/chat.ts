import { call, cfg, errMsg } from "../api";
import { avatar, btn, clock, h, mount, poll, setChildren, skeletonBubbles, stopPoll, toast, type Poller } from "../dom";
import { clearDraft, loadDraft, loadOutbox, saveDraft, saveOutbox } from "../draft";
import { icon } from "../icons";
import { maybeAskPush } from "../push";
import { setRealtimeHandler } from "../realtime";
import { openShareSheet } from "../share";
import { state, store, views } from "../state";
import { TOUR_KEYS, startTour, tourOnce, type TourStep } from "../tour";
import type { ConvKind, Message, ReactKind, ReactionRow, Thread } from "../types";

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

/** Tur cara memberi reaksi; muncul sekali, setelah ada minimal satu pesan. */
const REACT_TOUR: TourStep[] = [
  {
    icon: "heart",
    target: '[data-tour="chat-bubble"]',
    title: "Beri reaksi ke pesan",
    body: "Sentuh gelembung chat, lalu pilih ❤️ 😂 😮 atau 👍. Sentuh reaksi yang sama sekali lagi buat membatalkan. Lawan bicaramu cuma lihat emojinya, tetap anonim.",
  },
];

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

const EMOJI: Record<ReactKind, string> = { heart: "❤️", laugh: "😂", wow: "😮", like: "👍" };
const KIND_LABEL: Record<ReactKind, string> = { heart: "Suka", laugh: "Lucu", wow: "Kaget", like: "Jempol" };
const KINDS: ReactKind[] = ["heart", "laugh", "wow", "like"];

/** Pesan yang sedang / gagal dikirim (tampil langsung sebelum server menjawab). */
interface Pending {
  text: string;
  el: HTMLElement; // gelembung pesan
  wrap: HTMLElement; // pembungkus: gelembung + tombol ulang + baris gagal
  st: HTMLElement;
  fail: HTMLElement; // baris merah di bawah gelembung
  failTx: HTMLElement;
  again: HTMLElement; // tombol ulang di samping gelembung
  at: number; // waktu dibuat (ms), dipakai outbox
  baseId: number; // id pesan terakhir saat dibuat, untuk mengecek apakah ternyata sudah masuk
  tried: boolean;
  failed: boolean;
}

interface Rx {
  mine: ReactKind | null;
  theirs: ReactKind | null;
}

const reduceMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function withTimeout<T>(pr: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error("TIMEOUT")), ms);
    pr.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      },
    );
  });
}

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
  // kirim pesan
  let sending = false;
  let lastSendAt = 0;
  let askedPush = false;
  const pendings = new Set<Pending>();
  // tombol "pesan baru"
  let unseen = 0;
  // reaksi emoji
  const rx = new Map<number, Rx>();
  const rxBusy = new Set<number>();
  let picker: HTMLElement | null = null;
  let pickerFor = 0;

  const msgs = h("div", { class: "msgs" });
  const skel = skeletonBubbles();
  msgs.append(skel);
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
  const counter = h("span", { class: "cc hidden", "aria-hidden": "true" });
  const send = h("button", { class: "btn pink send", type: "submit", "aria-label": "Kirim pesan", disabled: true }, icon("send"));
  const composer = h(
    "form",
    {
      class: "composer",
      "data-tour": "chat-compose",
      onsubmit: (e: Event) => {
        e.preventDefault();
        submitMessage();
      },
    },
    h("div", { class: "compose-field" }, ta, counter),
    send,
  );
  ta.addEventListener("input", () => {
    autosize();
    saveDraft(convId, ta.value);
    syncSend();
  });
  // Di desktop: Enter kirim, Shift+Enter baris baru. Di HP Enter tetap baris baru.
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(hover:hover)").matches) {
      e.preventDefault();
      if (!e.repeat) composer.requestSubmit(); // tahan Enter tidak boleh mengirim berulang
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
  const newLabel = h("span", null, "Pesan baru");
  const newBtn = h(
    "button",
    { class: "newbtn hidden", type: "button", "aria-live": "polite", onclick: () => toBottom(true) },
    icon("arrowDown"),
    newLabel,
  );
  const msgwrap = h("div", { class: "msgwrap" }, msgs, newBtn);
  const chatEl = h("div", { class: "chat" }, top, msgwrap, composer, selbar);
  mount(chatEl);

  // draf ketikan yang tersimpan dari kunjungan sebelumnya
  ta.value = loadDraft(convId);
  if (ta.value) autosize();
  syncSend();

  msgs.addEventListener(
    "scroll",
    () => {
      closePicker();
      if (unseen > 0 && nearBottom()) {
        unseen = 0;
        syncUnseen();
      }
    },
    { passive: true },
  );

  // ---------- kirim pesan ----------
  function autosize(): void {
    ta.style.height = "auto";
    // box-sizing border-box: tambahkan tebal border, kalau tidak isi selalu "kelebihan" 2px dan muncul scrollbar
    const border = ta.offsetHeight - ta.clientHeight;
    ta.style.height = Math.min(ta.scrollHeight + border, 120) + "px";
  }

  function syncSend(): void {
    const len = ta.value.length;
    const wasBusy = send.classList.contains("busy");
    send.disabled = sending || ta.value.trim().length === 0;
    send.classList.toggle("busy", sending);
    send.setAttribute("aria-busy", String(sending));
    if (wasBusy !== sending) {
      send.replaceChildren(sending ? h("span", { class: "btn-spin", "aria-hidden": "true" }) : icon("send"));
    }
    const showCount = len >= 800;
    counter.classList.toggle("hidden", !showCount);
    counter.classList.toggle("warn", len >= 950);
    counter.textContent = len + "/1000";
    ta.classList.toggle("has-count", showCount);
  }

  function submitMessage(): void {
    const text = ta.value.trim();
    if (!text || text.length > 1000) return;
    // Anti-spam: satu pesan dalam perjalanan pada satu waktu (penting saat koneksi lag).
    if (sending || Date.now() - lastSendAt < 400) return;
    const p = addPending(text);
    ta.value = "";
    clearDraft(convId);
    autosize();
    syncSend();
    ta.focus();
    void deliver(p);
  }

  function addPending(text: string, at = Date.now()): Pending {
    const st = h("span", { class: "pst" }, "Mengirim…");
    const el = h("div", { class: "bubble mine pending" }, text, h("div", { class: "time" }, clock(new Date(at).toISOString()), st));
    const again = h(
      "button",
      { class: "pact hidden", type: "button", "aria-label": "Kirim ulang pesan", title: "Kirim ulang" },
      icon("refresh"),
    );
    const failTx = h("span", { class: "pfail-tx" }, "Gagal terkirim");
    const failDel = h("button", { class: "pfail-del", type: "button" }, "Hapus");
    const fail = h("div", { class: "pfail hidden", role: "alert" }, failTx, failDel);
    const wrap = h("div", { class: "pwrap" }, again, el, fail);
    const p: Pending = { text, el, wrap, st, fail, failTx, again, at, baseId: lastId, tried: false, failed: false };
    again.addEventListener("click", () => retry(p));
    failDel.addEventListener("click", () => discard(p));
    pendings.add(p);
    syncOutbox();
    msgs.append(wrap);
    paintReceipts();
    toBottom(true);
    return p;
  }

  function setPendingState(p: Pending, mode: "sending" | "failed", err = ""): void {
    p.failed = mode === "failed";
    p.el.classList.toggle("pending", mode === "sending");
    if (mode === "sending") {
      p.st.textContent = "Mengirim…";
      p.fail.classList.add("hidden");
      p.again.classList.add("hidden");
      return;
    }
    p.st.textContent = "Belum terkirim";
    p.failTx.title = err || "Gagal mengirim."; // alasan lengkap saat kursor diarahkan
    p.fail.classList.remove("hidden");
    p.again.classList.remove("hidden");
  }

  /** Apakah pesan ini ternyata sudah masuk ke server (mis. balasan hilang saat sinyal jelek)? */
  function landed(p: Pending): boolean {
    return all.some((m) => m.mine && m.id > p.baseId && m.body === p.text);
  }

  /** Simpan semua pesan yang belum pasti terkirim, supaya selamat dari muat ulang halaman. */
  function syncOutbox(): void {
    saveOutbox(convId, [...pendings].map((p) => ({ t: p.text, at: p.at })));
  }

  /** Pulihkan pesan yang belum sempat terkirim sebelum halaman dimuat ulang. */
  function restoreOutbox(): void {
    for (const o of loadOutbox(convId)) {
      // sudah ternyata masuk ke server? jangan ditampilkan lagi
      if (all.some((m) => m.mine && m.body === o.t && Date.parse(m.created_at) >= o.at - 5000)) continue;
      const p = addPending(o.t, o.at);
      p.tried = true; // percobaan berikutnya mengecek dulu supaya tidak dobel
      setPendingState(p, "failed", "Belum terkirim sebelum halaman dimuat ulang.");
    }
    syncOutbox();
  }

  function settle(p: Pending): void {
    p.wrap.remove();
    pendings.delete(p);
    syncOutbox();
    paintReceipts();
    if (nearBottom()) toBottom(false);
  }

  async function deliver(p: Pending): Promise<void> {
    sending = true;
    setPendingState(p, "sending");
    syncSend();
    try {
      if (p.tried) {
        // Percobaan sebelumnya mungkin sebenarnya berhasil; cek dulu supaya tidak dobel.
        await load().catch(() => undefined);
        if (landed(p)) return settle(p);
      }
      p.tried = true;
      await withTimeout(call("app_post", { p_conv: convId, p_body: p.text }), 20000);
      await load().catch(() => undefined);
      settle(p);
      if (!askedPush) {
        askedPush = true;
        window.setTimeout(() => void maybeAskPush(), 1500);
      }
    } catch (ex) {
      const slow = ex instanceof Error && ex.message === "TIMEOUT";
      setPendingState(p, "failed", slow ? "Koneksi lambat, belum ada konfirmasi dari server." : errMsg(ex));
    } finally {
      sending = false;
      lastSendAt = Date.now(); // jeda singkat dihitung sejak selesai, bukan sejak mulai
      syncSend();
    }
  }

  function retry(p: Pending): void {
    if (sending) return void toast("Tunggu pesan sebelumnya selesai dulu");
    void deliver(p);
  }

  function discard(p: Pending): void {
    p.wrap.remove();
    pendings.delete(p);
    syncOutbox();
    if (!ta.value.trim()) {
      ta.value = p.text; // kembalikan ke kolom ketik supaya bisa diedit
      saveDraft(convId, ta.value);
      autosize();
    }
    syncSend();
    paintReceipts();
  }

  // ---------- scroll & tombol pesan baru ----------
  function nearBottom(): boolean {
    return msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 140;
  }

  function syncUnseen(): void {
    newLabel.textContent = unseen === 1 ? "1 pesan baru" : unseen + " pesan baru";
    newBtn.classList.toggle("hidden", unseen === 0);
  }

  function toBottom(smooth = false): void {
    const top = msgs.scrollHeight;
    if (smooth && !reduceMotion()) msgs.scrollTo({ top, behavior: "smooth" });
    else msgs.scrollTop = top;
    if (unseen) {
      unseen = 0;
      syncUnseen();
    }
  }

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
    closePicker();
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
    if ((e.type === "message" || e.type === "read" || e.type === "react") && e.conv === convId) scheduleLoad();
  });

  function mark(el: HTMLElement, id: number): void {
    const on = picked.has(id);
    el.tabIndex = 0;
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(on));
    el.removeAttribute("aria-haspopup");
    el.removeAttribute("title");
    el.classList.toggle("sel", on);
  }
  /** Keadaan normal gelembung: bisa disentuh untuk memberi reaksi. */
  function unmark(el: HTMLElement): void {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.setAttribute("aria-haspopup", "true");
    el.removeAttribute("aria-checked");
    el.title = "Ketuk untuk beri reaksi";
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
    closePicker();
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
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble");
    if (!el?.dataset.id) return; // gelembung "mengirim" belum punya id
    const id = Number(el.dataset.id);
    if (selecting) return toggle(id);
    if (String(window.getSelection() ?? "").length > 0) return; // sedang menyeleksi teks buat disalin
    if (picker && pickerFor === id) return closePicker();
    openPicker(el, id);
  });
  msgs.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble");
    if (!el?.dataset.id) return;
    e.preventDefault();
    const id = Number(el.dataset.id);
    if (selecting) toggle(id);
    else if (picker && pickerFor === id) closePicker();
    else openPicker(el, id);
  });

  // ---------- reaksi emoji ----------
  function paintRx(id: number): void {
    const el = bubbles.get(id);
    if (!el) return;
    el.querySelector(".rx")?.remove();
    const r = rx.get(id);
    const mine = r?.mine ?? null;
    const theirs = r?.theirs ?? null;
    el.classList.toggle("hasrx", Boolean(mine || theirs));
    if (!mine && !theirs) return;
    const parts: HTMLElement[] = [];
    const said: string[] = [];
    if (mine && theirs && mine === theirs) {
      parts.push(h("span", { class: "rxi me" }, EMOJI[mine], h("i", null, "2")));
      said.push("kamu dan lawan bicara: " + KIND_LABEL[mine]);
    } else {
      if (theirs) {
        parts.push(h("span", { class: "rxi" }, EMOJI[theirs]));
        said.push("lawan bicara: " + KIND_LABEL[theirs]);
      }
      if (mine) {
        parts.push(h("span", { class: "rxi me" }, EMOJI[mine]));
        said.push("kamu: " + KIND_LABEL[mine]);
      }
    }
    el.append(h("div", { class: "rx", role: "img", "aria-label": "Reaksi, " + said.join("; ") }, ...parts));
  }

  function setMine(id: number, k: ReactKind | null): void {
    const e = rx.get(id) ?? { mine: null, theirs: null };
    e.mine = k;
    if (!e.mine && !e.theirs) rx.delete(id);
    else rx.set(id, e);
  }

  /** Samakan reaksi lokal dengan server. Mengembalikan id pesan yang berubah. */
  function applyReactions(rows: ReactionRow[]): number[] {
    const next = new Map<number, Rx>();
    for (const r of rows) {
      const e = next.get(r.m) ?? { mine: null, theirs: null };
      if (r.mine) e.mine = r.k;
      else e.theirs = r.k;
      next.set(r.m, e);
    }
    const changed: number[] = [];
    for (const id of new Set([...rx.keys(), ...next.keys()])) {
      if (rxBusy.has(id)) continue; // sedang diubah dari sini: jangan ditimpa data lama
      const a = rx.get(id);
      const b = next.get(id);
      if ((a?.mine ?? null) !== (b?.mine ?? null) || (a?.theirs ?? null) !== (b?.theirs ?? null)) {
        changed.push(id);
        if (b) rx.set(id, b);
        else rx.delete(id);
      }
    }
    return changed;
  }

  async function react(id: number, kind: ReactKind): Promise<void> {
    if (rxBusy.has(id)) return;
    const prev = rx.get(id)?.mine ?? null;
    const next = prev === kind ? null : kind; // menyentuh reaksi yang sama = batal
    rxBusy.add(id);
    setMine(id, next);
    paintRx(id);
    try {
      await call("app_react", { p_conv: convId, p_msg: id, p_kind: next ?? "" });
    } catch (ex) {
      setMine(id, prev);
      paintRx(id);
      toast(errMsg(ex), "bad");
    } finally {
      rxBusy.delete(id);
      scheduleLoad();
    }
  }

  function onPickerDown(e: Event): void {
    const t = e.target as Node;
    const host = pickerFor ? bubbles.get(pickerFor) : null;
    if (picker?.contains(t) || host?.contains(t)) return; // sentuh gelembung yang sama ditangani click
    closePicker();
  }
  function onPickerKey(e: KeyboardEvent): void {
    if (e.key === "Escape") closePicker();
  }
  function closePicker(): void {
    if (!picker) return;
    picker.remove();
    picker = null;
    pickerFor = 0;
    document.removeEventListener("pointerdown", onPickerDown, true);
    document.removeEventListener("keydown", onPickerKey, true);
  }

  function openPicker(el: HTMLElement, id: number): void {
    closePicker();
    const cur = rx.get(id)?.mine ?? null;
    const pk = h(
      "div",
      { class: "rxpick", role: "menu", "aria-label": "Pilih reaksi" },
      ...KINDS.map((k) =>
        h(
          "button",
          {
            class: "rxbtn" + (cur === k ? " on" : ""),
            type: "button",
            role: "menuitem",
            "aria-label": KIND_LABEL[k],
            onclick: (e: Event) => {
              e.stopPropagation();
              closePicker();
              void react(id, k);
            },
          },
          EMOJI[k],
        ),
      ),
    );
    chatEl.append(pk);
    picker = pk;
    pickerFor = id;

    const r = el.getBoundingClientRect();
    const mr = msgs.getBoundingClientRect();
    const pw = pk.offsetWidth;
    const ph = pk.offsetHeight;
    let left = el.classList.contains("mine") ? r.right - pw : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
    let topPos = r.top - ph - 8;
    if (topPos < mr.top + 4) topPos = r.bottom + 8;
    topPos = Math.max(mr.top + 4, Math.min(topPos, mr.bottom - ph - 4));
    pk.style.left = left + "px";
    pk.style.top = topPos + "px";

    document.addEventListener("pointerdown", onPickerDown, true);
    document.addEventListener("keydown", onPickerKey, true);
  }

  function bubble(m: Message): HTMLElement {
    const el = h(
      "div",
      { class: "bubble " + (m.mine ? "mine" : "theirs"), "data-id": String(m.id) },
      m.body,
      h("div", { class: "time" }, clock(m.created_at)),
    );
    bubbles.set(m.id, el);
    if (selecting) mark(el, m.id);
    else unmark(el);
    paintRx(m.id);
    return el;
  }

  function paintReceipts(): boolean {
    const last = all[all.length - 1];
    const seen = pendings.size === 0 && last !== undefined && last.mine && last.id <= peerRead;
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
    const nearBottomAtStart = nearBottom();
    const initial = first;
    // reaksi dipasang sebelum gelembung baru dibuat supaya langsung tampil bersama pesannya
    const rxIds = d.reactions ? applyReactions(d.reactions) : [];
    if (first) {
      first = false;
      skel.remove();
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
        else {
          unseen += fresh.filter((m) => !m.mine).length;
          if (unseen > 0) syncUnseen();
        }
        changed = true;
      }
    }
    if (rxIds.length) {
      for (const id of rxIds) paintRx(id);
      changed = true;
    }
    // pesan yang kita kirim ternyata sudah masuk lewat polling/realtime: tidak perlu ditampilkan dobel
    for (const p of [...pendings]) if (landed(p)) settle(p);
    if (d.peer_read > peerRead) {
      peerRead = d.peer_read;
      changed = true;
    }
    const receiptChanged = paintReceipts();
    if (stick || ((receiptChanged || rxIds.length > 0) && nearBottomAtStart)) toBottom(!initial);
    return changed;
  }

  try {
    await load();
    const kind = (meta as { kind: ConvKind } | null)?.kind;
    if (state.view === "chat" && state.convId === convId) {
      restoreOutbox();
      if (kind) {
        const lastBubble = [...msgs.querySelectorAll<HTMLElement>(".bubble[data-id]")].pop();
        lastBubble?.setAttribute("data-tour", "chat-bubble");
        if (store.get(TOUR_KEYS.chat) !== "1") {
          // pengguna baru: satu tur lengkap, sudah termasuk reaksi
          if (lastBubble) store.set(TOUR_KEYS.react, "1");
          tourOnce(TOUR_KEYS.chat, lastBubble ? [...chatTour(kind), ...REACT_TOUR] : chatTour(kind));
        } else if (lastBubble) {
          tourOnce(TOUR_KEYS.react, REACT_TOUR);
        }
      }
    }
  } catch (e) {
    toast(errMsg(e), "bad");
  }
  // Jaring pengaman: saat Realtime aktif, poller melambat sendiri sampai jeda
  // maksimum; saat koneksi putus, status handler meng-kick-nya kembali cepat.
  poller = poll(load, { base: 4000, max: 20000 });
  ta.addEventListener("focus", () => poller?.kick());
}
