import { changeMarked, isMarked, watchMarks } from "../marks";
import { call, cfg, errMsg } from "../api";
import { avatar, btn, clock, confirmDialog, h, mount, openSheet, poll, setChildren, sheetHead, skeletonBubbles, stopPoll, toast, type Poller } from "../dom";
import { clearDraft, loadDraft, loadOutbox, saveDraft, saveOutbox } from "../draft";
import { icon } from "../icons";
import { musicMuted, playMusic, setMusicMuted, stopMusic } from "../music";
import { maybeAskPush } from "../push";
import { setRealtimeHandler } from "../realtime";
import { openShareSheet } from "../share";
import { state, store, views } from "../state";
import { TOUR_KEYS, isTourOpen, tourOnce, type TourStep } from "../tour";
import type { ConvKind, Message, ReactKind, ReactionRow, ReplyRef, Thread } from "../types";

/** Tur singkat saat pertama kali membuka chat; isi kolom balas menyesuaikan jenis percakapan. */
function chatTour(kind: ConvKind): TourStep[] {
  return [
    { icon: "back", target: ".chat .backbtn", title: "Kembali", body: "Balik ke daftar pesan." },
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
      title: "Favorit",
      body: "Tekan bintang ini buat menandai obrolan sebagai favorit. Nanti gampang dicari lewat filter Favorit di tab Pesan.",
    },
    {
      icon: "share",
      target: '[data-tour="chat-share"]',
      title: "Pamerin ke story",
      body: "Tekan ikon ini buat bikin gambar story dari obrolan kalian. Kamu pilih pesannya, lalu langsung buat gambar atau Tandai buat digabung dengan obrolan lain.",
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

/** Tur cara membalas pesan tertentu: geser di HP, klik panah di desktop, lalu cek kutipannya. */
const REPLY_TOUR: TourStep[] = [
  {
    icon: "reply",
    target: '[data-tour="chat-bubble"]',
    title: "Balas pesan tertentu",
    body: "Di HP, geser gelembung lawan ke kanan atau gelembungmu ke kiri sampai bergetar, lalu lepas. Di desktop, klik gelembung lalu tekan tombol panah balas. Bisa juga lewat tombol panah di menu gelembung.",
  },
  {
    icon: "chat",
    target: '[data-tour="chat-compose"]',
    title: "Cek pratinjau balasan",
    body: "Pesan yang dibalas muncul sebagai pratinjau di atas kolom ketik. Tekan ✕ atau Esc buat batal, lalu tulis dan kirim balasan seperti biasa.",
  },
  {
    icon: "reply",
    target: '[data-tour="chat-bubble"]',
    title: "Ketuk kutipan buat lompat",
    body: "Balasan tampil dengan label dan bubble kutipan terpisah di atas bubble utama. Ketuk kutipan buat lompat ke pesan aslinya. Kutipan ini juga ikut tergambar saat obrolan dibagikan ke story.",
  },
];

/** Tur cara membuat gambar story; muncul saat pertama kali masuk mode pilih pesan. */
const SELECT_TOUR: TourStep[] = [
  { icon: "chat", target: ".selecting .bubble", title: "Ketuk pesan buat milih", body: "Ketuk lagi buat batal. Kutipan balasan ikut terbawa ke gambar. Ikon penanda kuning artinya pesan itu sudah ditandai." },
  { icon: "bookmark", target: '[data-tour="sel-mark"]', title: "Tandai", body: "Simpan pesan ke koleksi buat digabung dengan obrolan lain. Kalau semua yang dipilih sudah ditandai, tombolnya jadi Hapus tanda." },
  { icon: "share", target: '[data-tour="sel-make"]', title: "Buat gambar", body: "Langsung jadikan pesan dari obrolan ini satu gambar. Di pratinjau kamu bisa pilih tema, Tanpa nama, atau Tanpa kelas." },
  { icon: "x", target: ".sel-x", title: "Batal", body: "Keluar dari mode pilih." },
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
  reply: ReplyRef | null; // pesan yang dibalas
  baseId: number; // id pesan terakhir saat dibuat, untuk mengecek apakah ternyata sudah masuk
  tried: boolean;
  failed: boolean;
}

interface Rx {
  mine: ReactKind | null;
  theirs: ReactKind | null;
}

const SWIPE_AT = 46; // jarak geser (px) yang dianggap "jadi membalas"
const SWIPE_MAX = 60;
const snip = (s: string): string => (s.length > 140 ? s.slice(0, 140) : s);
const buzz = (ms: number): void => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* tidak didukung (mis. iOS): indikator visual tetap jalan */
  }
};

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
  let placePicker: (() => void) | null = null;
  let viewportChangedAt = 0;
  // balas pesan
  let replyTo: ReplyRef | null = null;
  let swipedAt = 0;
  // arsip sepihak oleh admin
  let archived = false;
  let archivePending = false;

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
  // Musik latar: admin memilih tautannya, siswa mendengarnya pelan saat membuka chat.
  // Siswa cukup punya satu tombol ikon putar/jeda di bilah atas (tanpa teks).
  let musicOn: string | null = null;
  let musicPlaying = false;
  const musicPlayBtn = h(
    "button",
    {
      class: "iconbtn musicplay hidden", type: "button", "aria-pressed": "false",
      "aria-label": "Putar musik latar", title: "Putar musik latar",
      onclick: () => void toggleMusic(),
    },
    icon("play"),
  );

  const isAdminChat = Boolean(state.me?.is_admin && state.me?.can_anon_chat);
  const canSetMusic = isAdminChat;
  const musicBtn = canSetMusic
    ? h(
        "button",
        { class: "iconbtn musicbtn", type: "button", "aria-label": "Atur musik latar", title: "Musik latar", onclick: () => openMusicSheet() },
        icon("music"),
      )
    : null;
  const archiveBtn = isAdminChat
    ? h(
        "button",
        {
          class: "iconbtn archivebtn", type: "button", "aria-label": "Arsipkan percakapan", title: "Arsipkan percakapan",
          onclick: () => void setArchived(true),
        },
        icon("archive"),
      )
    : null;
  const top = h("div", { class: "topbar" }, back, h("div", { class: "who" }, whoAv, h("div", { class: "who-t" }, whoName, whoSub)), musicPlayBtn, musicBtn, archiveBtn, favBtn, shareBtn);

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
    if (e.key === "Escape" && replyTo) {
      e.preventDefault();
      return clearReply();
    }
    if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(hover:hover)").matches) {
      e.preventDefault();
      if (!e.repeat) composer.requestSubmit(); // tahan Enter tidak boleh mengirim berulang
    }
  });

  const rbLabel = h("b", null);
  const rbText = h("span", null);
  const replybar = h(
    "div",
    { class: "replybar hidden", role: "region", "aria-label": "Membalas pesan" },
    h("div", { class: "rb-in" }, rbLabel, rbText),
    h(
      "button",
      { class: "iconbtn rb-x", type: "button", "aria-label": "Batalkan balasan", title: "Batalkan balasan", onclick: () => clearReply() },
      icon("x"),
    ),
  );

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
  const markBtn = btn("Tandai", {
    cls: "ghost small",
    icon: "bookmark",
    title: "Simpan ke menu Ditandai, untuk digabung dengan obrolan lain",
    onclick: () => void markPicked(),
  });
  markBtn.dataset.tour = "sel-mark";
  makeBtn.dataset.tour = "sel-make";
  async function markPicked(): Promise<void> {
    if (!picked.size) return;
    markBtn.disabled = true;
    try {
      const ids = [...picked];
      if (ids.every(isMarked)) {
        await call("app_unmark", { p_ids: ids });
        changeMarked([], ids);
        toast("Tanda dihapus", "good");
        return exitSelect();
      }
      const r = await call<{ added: number; total: number }>("app_mark", { p_conv: convId, p_ids: [...picked] });
      changeMarked([...picked]);
      toast(r.added ? `${r.added} pesan ditandai (total ${r.total})` : "Pesan itu sudah ditandai", "good");
      exitSelect();
    } catch (e) {
      toast(errMsg(e), "bad");
      updateBar();
    }
  }
  const selbar = h(
    "div",
    { class: "selbar hidden", role: "region", "aria-label": "Pilih pesan untuk story" },
    h(
      "div",
      { class: "sel-head" },
      selInfo,
      h(
        "button",
        { class: "iconbtn sel-x", type: "button", "aria-label": "Batal memilih pesan", title: "Batal memilih pesan", onclick: () => exitSelect() },
        icon("x"),
      ),
    ),
    h("div", { class: "sel-acts" }, markBtn, makeBtn),
  );
  const newLabel = h("span", null, "Pesan baru");
  const newBtn = h(
    "button",
    { class: "newbtn hidden", type: "button", "aria-live": "polite", onclick: () => toBottom(true) },
    icon("arrowDown"),
    newLabel,
  );
  const archivedEl = h("div", { class: "archived-state hidden", role: "status", "aria-live": "polite" });
  const msgwrap = h("div", { class: "msgwrap" }, archivedEl, msgs, newBtn);
  watchMarks(msgs, () => {
    for (const [id, el] of bubbles) paintFlag(el, id);
  });
  const chatEl = h("div", { class: "chat" }, top, msgwrap, replybar, composer, selbar);
  mount(chatEl);

  // Ikuti visual viewport: saat keyboard HP naik, chat menyusut ke area yang terlihat
  // (header tetap di atas, kolom ketik tepat di atas keyboard) tanpa menggeser halaman.
  const wideMQ = window.matchMedia("(min-width: 640px)");
  const vv = window.visualViewport;
  function stopViewport(): void {
    vv?.removeEventListener("resize", syncViewport);
    vv?.removeEventListener("scroll", syncViewport);
    window.removeEventListener("resize", syncViewport);
    wideMQ.removeEventListener?.("change", syncViewport);
  }
  function syncViewport(): void {
    if (!chatEl.isConnected) {
      stopViewport();
      return;
    }
    const pad = wideMQ.matches ? 10 : 0;
    const h = vv?.height ?? window.innerHeight;
    const top = (vv?.offsetTop ?? 0) + pad + "px";
    const height = Math.max(0, h - pad * 2) + "px";
    if (chatEl.style.top === top && chatEl.style.height === height) {
      placePicker?.();
      return;
    }
    chatEl.style.top = top;
    chatEl.style.height = height;
    viewportChangedAt = Date.now();
    placePicker?.();
  }
  syncViewport();
  vv?.addEventListener("resize", syncViewport);
  vv?.addEventListener("scroll", syncViewport);
  window.addEventListener("resize", syncViewport);
  wideMQ.addEventListener?.("change", syncViewport);

  // draf ketikan yang tersimpan dari kunjungan sebelumnya
  ta.value = loadDraft(convId);
  if (ta.value) autosize();
  syncSend();

  msgs.addEventListener(
    "scroll",
    () => {
      // Perubahan tinggi chat (mis. keyboard turun) bisa membuat scrollTop mentok ulang;
      // itu bukan gulir pengguna, jadi picker reaksi jangan ikut ditutup.
      if (Date.now() - viewportChangedAt > 300) closePicker();
      if (unseen > 0 && nearBottom()) {
        unseen = 0;
        syncUnseen();
      }
    },
    { passive: true },
  );
  msgs.addEventListener("touchmove", () => closePicker(), { passive: true });
  msgs.addEventListener("wheel", () => closePicker(), { passive: true });

  // Di HP, ketukan pada gelembung/picker jangan sampai memindahkan fokus dari kolom ketik
  // (kalau fokus pindah, keyboard turun dan picker ikut goyah). Klik tetap jalan.
  let touchTap = false;
  chatEl.addEventListener("pointerdown", (e) => { touchTap = e.pointerType !== "mouse"; }, true);
  chatEl.addEventListener("mousedown", (e) => {
    if (!touchTap) return;
    if ((e.target as HTMLElement).closest(".bubble, .rxpick")) e.preventDefault();
  });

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
    send.disabled = archived || sending || ta.value.trim().length === 0;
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
    if (archived) return;
    const text = ta.value.trim();
    if (!text || text.length > 1000) return;
    // Anti-spam: satu pesan dalam perjalanan pada satu waktu (penting saat koneksi lag).
    if (sending || Date.now() - lastSendAt < 400) return;
    const p = addPending(text, Date.now(), replyTo);
    clearReply();
    ta.value = "";
    clearDraft(convId);
    autosize();
    syncSend();
    ta.focus();
    void deliver(p);
  }

  function addPending(text: string, at = Date.now(), reply: ReplyRef | null = null): Pending {
    const st = h("span", { class: "pst" }, "Mengirim…");
    const el = h(
      "div",
      { class: "bubble mine pending" + (reply ? " hasreply" : "") },
      ...bubbleInner(text, h("div", { class: "time" }, clock(new Date(at).toISOString()), st), reply, true),
    );
    const again = h(
      "button",
      { class: "pact hidden", type: "button", "aria-label": "Kirim ulang pesan", title: "Kirim ulang" },
      icon("refresh"),
    );
    const failTx = h("span", { class: "pfail-tx" }, "Gagal terkirim");
    const failDel = h("button", { class: "pfail-del", type: "button" }, "Hapus");
    const fail = h("div", { class: "pfail hidden", role: "alert" }, failTx, failDel);
    const wrap = h("div", { class: "pwrap" }, again, el, fail);
    const p: Pending = { text, el, wrap, st, fail, failTx, again, at, reply, baseId: lastId, tried: false, failed: false };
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
    saveOutbox(convId, [...pendings].map((p) => (p.reply ? { t: p.text, at: p.at, r: p.reply.id } : { t: p.text, at: p.at })));
  }

  /** Pulihkan pesan yang belum sempat terkirim sebelum halaman dimuat ulang. */
  function restoreOutbox(): void {
    for (const o of loadOutbox(convId)) {
      // sudah ternyata masuk ke server? jangan ditampilkan lagi
      if (all.some((m) => m.mine && m.body === o.t && Date.parse(m.created_at) >= o.at - 5000)) continue;
      const rm = o.r ? all.find((m) => m.id === o.r) : undefined;
      const p = addPending(o.t, o.at, rm ? { id: rm.id, body: snip(rm.body), mine: rm.mine } : null);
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
      await withTimeout(call("app_post", { p_conv: convId, p_body: p.text, p_reply_to: p.reply?.id ?? null }), 20000);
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
      if (p.reply && !replyTo) setReply(p.reply, false);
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

  function clearMessages(): void {
    closePicker();
    for (const el of bubbles.values()) el.remove();
    bubbles.clear();
    for (const p of pendings) p.wrap.remove();
    pendings.clear();
    syncOutbox();
    all.length = 0;
    rx.clear();
    picked.clear();
    unseen = 0;
    syncUnseen();
    receipt.classList.add("hidden");
    olderBtn.classList.add("hidden");
    lastId = 0;
    firstId = 0;
    hasMore = false;
    peerRead = 0;
  }

  /** Sesuaikan layar dengan status arsip: siswa melihat pemberitahuan, admin bisa buka lagi. */
  function paintArchived(): void {
    if (!archived) {
      archivedEl.classList.add("hidden");
      msgs.classList.remove("hidden");
      archiveBtn?.classList.remove("hidden");
      if (!selecting) {
        composer.classList.remove("hidden");
        shareBtn.classList.remove("hidden");
      }
      return;
    }
    closePicker();
    clearReply();
    if (selecting) exitSelect();
    archivedEl.classList.remove("hidden");
    archiveBtn?.classList.add("hidden");
    composer.classList.add("hidden");
    replybar.classList.add("hidden");
    selbar.classList.add("hidden");
    shareBtn.classList.add("hidden");
    if (!isAdminChat) {
      stopMusic();
      musicPlaying = false;
      musicPlayBtn.classList.add("hidden");
      msgs.classList.add("hidden");
      setChildren(
        archivedEl,
        h("div", { class: "arch-ic", "aria-hidden": "true" }, icon("archive")),
        h("h3", null, "Chat diarsipkan"),
        h("p", { class: "muted" }, "Percakapan ini sudah diarsipkan admin. Semua pesan disembunyikan dan kamu tidak bisa mengirim pesan lagi."),
      );
      archivedEl.className = "archived-state";
    } else {
      msgs.classList.remove("hidden");
      setChildren(
        archivedEl,
        h("span", { class: "arch-ic", "aria-hidden": "true" }, icon("archive")),
        h("div", { class: "arch-tx" }, h("b", null, "Percakapan diarsipkan"), h("small", null, "Siswa tidak bisa melihat pesan atau mengirim balasan.")),
        btn("Buka arsip", { cls: "ghost small", icon: "refresh", onclick: () => void setArchived(false) }),
      );
      archivedEl.className = "archived-state admin";
    }
  }

  async function setArchived(next: boolean): Promise<void> {
    if (!isAdminChat || archivePending) return;
    if (next) {
      const yes = await confirmDialog(
        "Percakapan ini akan diarsipkan. Siswa penerima tidak bisa melihat pesan atau mengirim balasan lagi.",
        { title: "Arsipkan percakapan?", ok: "Arsipkan", danger: true },
      );
      if (!yes) return;
    }
    archivePending = true;
    archiveBtn?.classList.add("hidden");
    try {
      await call<{ archived: boolean }>("admin_archive_chat", { p_conv: convId, p_archived: next });
      toast(next ? "Percakapan diarsipkan" : "Arsip dibuka", "good");
      await load().catch(() => undefined);
    } catch (e) {
      toast(errMsg(e), "bad");
      if (state.view === "chat" && state.convId === convId) paintArchived();
    } finally {
      archivePending = false;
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
    stopViewport();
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
    if ((e.type === "message" || e.type === "read" || e.type === "react" || e.type === "archive") && e.conv === convId) scheduleLoad();
  });

  function paintFlag(el: HTMLElement, id: number): void {
    const old = el.querySelector(":scope > .flag");
    if (!isMarked(id)) return void old?.remove();
    if (!old) el.append(h("span", { class: "flag", role: "img", "aria-label": "Sudah ditandai", title: "Sudah ditandai" }, icon("bookmark")));
  }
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
    selInfo.textContent = picked.size ? `${picked.size} pesan dipilih` : "Ketuk pesan yang mau dipakai";
    makeBtn.disabled = picked.size === 0;
    markBtn.disabled = picked.size === 0;
    const undo = picked.size > 0 && [...picked].every(isMarked);
    markBtn.querySelector("span")!.textContent = undo ? "Hapus tanda" : "Tandai";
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
    if (Date.now() - swipedAt < 350) return; // lepas jari setelah geser bukan ketukan
    const q = (e.target as HTMLElement).closest<HTMLElement>(".rquote");
    if (q?.dataset.reply && !selecting) return jumpTo(Number(q.dataset.reply));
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
    const q = (e.target as HTMLElement).closest<HTMLElement>(".rquote");
    if (q?.dataset.reply && !selecting) {
      e.preventDefault();
      return jumpTo(Number(q.dataset.reply));
    }
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble");
    if (!el?.dataset.id) return;
    e.preventDefault();
    const id = Number(el.dataset.id);
    if (selecting) toggle(id);
    else if (picker && pickerFor === id) closePicker();
    else openPicker(el, id);
  });

  // ---------- balas pesan ----------
  /** Isi gelembung: kalau ini balasan, ada label + kutipan kecil di atas gelembung (seperti DM Instagram). */
  function bubbleInner(text: string, time: HTMLElement, r: ReplyRef | null | undefined, mineMsg: boolean): (HTMLElement | string)[] {
    const core = h("div", { class: "bcore" }, text, time);
    if (!r) return [core];
    const who = meta?.title ?? "pesan";
    const label = mineMsg
      ? r.mine ? "Kamu membalas dirimu sendiri" : "Kamu membalas " + who
      : r.mine ? "Membalas kamu" : "Membalas dirinya sendiri";
    return [
      h("div", { class: "rlabel" }, label),
      h(
        "div",
        {
          class: "rquote " + (r.mine ? "qm" : "qt"),
          role: "button",
          tabindex: "0",
          "data-reply": String(r.id),
          "aria-label": "Lihat pesan yang dibalas",
        },
        h("div", { class: "rq-b" }, h("div", { class: "rq-tx" }, r.body)),
        h("i", { class: "rq-bar", "aria-hidden": "true" }),
      ),
      core,
    ];
  }

  function setReply(r: ReplyRef, focus = true): void {
    const wasNear = nearBottom();
    replyTo = r;
    rbLabel.textContent = r.mine ? "Membalas dirimu" : "Membalas " + (meta?.title ?? "pesan");
    rbText.textContent = r.body;
    replybar.classList.toggle("mine", r.mine);
    replybar.classList.remove("hidden");
    if (focus) ta.focus();
    if (wasNear) toBottom(false);
  }

  function clearReply(): void {
    if (!replyTo) return;
    const wasNear = nearBottom();
    replyTo = null;
    replybar.classList.add("hidden");
    if (wasNear) toBottom(false);
  }

  function replyToId(id: number): void {
    const m = all.find((x) => x.id === id);
    if (m) setReply({ id: m.id, body: snip(m.body), mine: m.mine });
  }

  function jumpTo(id: number): void {
    const el = bubbles.get(id);
    if (!el) return void toast("Pesan asli belum dimuat");
    closePicker();
    el.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" });
    el.classList.remove("flash");
    void el.offsetWidth; // mulai ulang animasi
    el.classList.add("flash");
    window.setTimeout(() => el.classList.remove("flash"), 1300);
  }

  // Geser gelembung ke kanan buat membalas (hanya sentuhan; mouse memakai tombol "Balas").
  interface Drag {
    el: HTMLElement;
    id: number;
    pid: number;
    x0: number;
    y0: number;
    on: boolean;
    armed: boolean;
    ic: HTMLElement | null;
    dir: 1 | -1; // 1 = geser ke kanan (pesan lawan), -1 = ke kiri (pesan sendiri)
  }
  let drag: Drag | null = null;

  const rubber = (dx: number): number =>
    dx <= SWIPE_AT ? dx : Math.min(SWIPE_MAX, SWIPE_AT + (dx - SWIPE_AT) * 0.25);

  function dragEnd(commit: boolean): void {
    const d = drag;
    drag = null;
    if (!d) return;
    if (!d.on) return;
    swipedAt = Date.now();
    const { el, ic } = d;
    if (commit && d.armed) replyToId(d.id);
    el.style.transition = reduceMotion() ? "none" : "transform .22s cubic-bezier(.2,.9,.3,1.15)";
    el.style.transform = "";
    if (ic) {
      ic.style.transition = "opacity .15s";
      ic.style.opacity = "0";
    }
    window.setTimeout(() => {
      el.style.transition = "";
      el.style.willChange = "";
      el.classList.remove("dragging");
      ic?.remove();
    }, 240);
  }

  msgs.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !e.isPrimary || selecting) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".bubble[data-id]");
    if (!el) return;
    dragEnd(false);
    drag = { el, id: Number(el.dataset.id), pid: e.pointerId, x0: e.clientX, y0: e.clientY, on: false, armed: false, ic: null, dir: el.classList.contains("mine") ? -1 : 1 };
  });
  msgs.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || e.pointerId !== d.pid) return;
    const dx = (e.clientX - d.x0) * d.dir; // positif = searah geser yang benar
    const dy = e.clientY - d.y0;
    if (!d.on) {
      if (Math.abs(dy) > 10 || dx < -10) {
        drag = null; // menggulir ke atas/bawah atau ke kiri: bukan balasan
        return;
      }
      if (dx > 10 && dx > Math.abs(dy) * 1.2) {
        d.on = true;
        closePicker();
        d.el.classList.add("dragging");
        d.el.style.willChange = "transform";
        d.ic = h("span", { class: "swipe-ic " + (d.dir === 1 ? "sl" : "sr"), "aria-hidden": "true" }, icon("reply"));
        d.el.append(d.ic);
        try {
          msgs.setPointerCapture(e.pointerId);
        } catch {
          /* abaikan */
        }
      } else return;
    }
    const tx = rubber(Math.max(0, dx));
    d.el.style.transform = `translateX(${tx * d.dir}px)`;
    if (d.ic) {
      const pr = Math.min(1, tx / SWIPE_AT);
      d.ic.style.opacity = String(Math.min(1, pr * 1.4));
      d.ic.style.transform = `translateX(${(-d.dir * (tx + 32)) / 2}px) scale(${0.5 + 0.5 * pr})`;
    }
    if (!d.armed && dx >= SWIPE_AT) {
      d.armed = true;
      d.ic?.classList.add("armed");
      buzz(14);
    } else if (d.armed && dx < SWIPE_AT - 8) {
      d.armed = false; // digeser balik: batal
      d.ic?.classList.remove("armed");
      buzz(6);
    }
  });
  msgs.addEventListener("pointerup", (e) => {
    if (drag && e.pointerId === drag.pid) dragEnd(true);
  });
  msgs.addEventListener("pointercancel", (e) => {
    if (drag && e.pointerId === drag.pid) dragEnd(false);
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
    const host = el.classList.contains("hasreply") ? el.querySelector<HTMLElement>(".bcore") ?? el : el;
    host.append(h("div", { class: "rx", role: "img", "aria-label": "Reaksi, " + said.join("; ") }, ...parts));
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
    placePicker = null;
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
      h(
        "button",
        {
          class: "rxbtn rxreply",
          type: "button",
          role: "menuitem",
          "aria-label": "Balas pesan",
          title: "Balas",
          onclick: (e: Event) => {
            e.stopPropagation();
            closePicker();
            replyToId(id);
          },
        },
        icon("reply"),
      ),
    );
    chatEl.append(pk);
    picker = pk;
    pickerFor = id;

    placePicker = (): void => {
      if (!el.isConnected) return void closePicker();
      const anchor = el.classList.contains("hasreply") ? el.querySelector<HTMLElement>(".bcore") ?? el : el;
      const r = anchor.getBoundingClientRect();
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
    };
    placePicker();

    document.addEventListener("pointerdown", onPickerDown, true);
    document.addEventListener("keydown", onPickerKey, true);
  }

  function bubble(m: Message): HTMLElement {
    const el = h(
      "div",
      { class: "bubble " + (m.mine ? "mine" : "theirs") + (m.reply ? " hasreply" : ""), "data-id": String(m.id) },
      ...bubbleInner(m.body, h("div", { class: "time" }, clock(m.created_at)), m.reply ?? null, m.mine),
    );
    bubbles.set(m.id, el);
      paintFlag(el, m.id);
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

  function maybeTour(): void {
    const kind = (meta as { kind: ConvKind } | null)?.kind;
    if (!kind || archived || state.view !== "chat" || state.convId !== convId) return;
    if (
      store.get(TOUR_KEYS.chat) === "1" &&
      store.get(TOUR_KEYS.react) === "1" &&
      store.get(TOUR_KEYS.reply) === "1"
    )
      return;
    if (isTourOpen()) return;
    const lastBubble = [...msgs.querySelectorAll<HTMLElement>(".bubble[data-id]")].pop();
    if (lastBubble) {
      for (const old of msgs.querySelectorAll('[data-tour="chat-bubble"]')) old.removeAttribute("data-tour");
      lastBubble.setAttribute("data-tour", "chat-bubble");
    }
    if (store.get(TOUR_KEYS.chat) !== "1") {
      // pengguna baru: satu tur lengkap, sudah termasuk reaksi
      if (lastBubble) {
        store.set(TOUR_KEYS.react, "1");
        store.set(TOUR_KEYS.reply, "1");
      }
      tourOnce(TOUR_KEYS.chat, lastBubble ? [...chatTour(kind), ...REACT_TOUR, ...REPLY_TOUR] : chatTour(kind));
    } else if (lastBubble) {
      if (store.get(TOUR_KEYS.react) !== "1") {
        store.set(TOUR_KEYS.reply, "1");
        tourOnce(TOUR_KEYS.react, [...REACT_TOUR, ...REPLY_TOUR]);
      } else tourOnce(TOUR_KEYS.reply, REPLY_TOUR);
    }
  }

  /** true bila ada pesan baru atau status baca berubah. */
  function paintMusic(): void {
    if (!musicOn) {
      musicPlayBtn.classList.add("hidden");
      return;
    }
    const label = musicPlaying ? "Jedakan musik latar" : "Putar musik latar";
    musicPlayBtn.classList.remove("hidden");
    musicPlayBtn.replaceChildren(icon(musicPlaying ? "pause" : "play"));
    musicPlayBtn.setAttribute("aria-pressed", String(musicPlaying));
    musicPlayBtn.setAttribute("aria-label", label);
    musicPlayBtn.title = label;
  }

  async function toggleMusic(): Promise<void> {
    if (!musicOn) return;
    if (musicPlaying) {
      stopMusic();
      musicPlaying = false;
      setMusicMuted(true);
    } else {
      setMusicMuted(false);
      musicPlaying = await playMusic(musicOn);
      if (!musicPlaying) toast("Suara diblokir browser. Tekan Putar sekali lagi.", "bad");
    }
    paintMusic();
  }

  /** Musik hanya didengar siswa (penerima). Admin cukup mengatur tautannya. */
  function syncMusic(kind: ConvKind, url: string | null): void {
    if (url !== musicOn) {
      stopMusic();
      musicPlaying = false;
      musicOn = url;
    }
    if (kind !== "in" || !musicOn) {
      musicPlayBtn.classList.add("hidden");
      return;
    }
    paintMusic();
    if (musicPlaying || musicMuted()) return;
    void playMusic(musicOn).then((ok) => {
      musicPlaying = ok;
      paintMusic();
    });
  }

  async function saveMusic(close: () => void, raw: string): Promise<void> {
    const v = raw.trim();
    if (v && !/^https:\/\/\S+$/i.test(v)) return void toast("Tautan harus diawali https:// tanpa spasi", "bad");
    try {
      const d = await call<{ music: string | null }>("app_set_music", { p_conv: convId, p_url: v });
      musicOn = d.music ?? null;
      close();
      toast(d.music ? "Musik disimpan. Siswa mendengarnya saat membuka chat ini." : "Musik dihapus.", "good");
    } catch (e) {
      toast(errMsg(e), "bad");
    }
  }

  function openMusicSheet(): void {
    const input = h("input", {
      id: "music-url",
      class: "input",
      type: "url",
      inputmode: "url",
      maxlength: 500,
      placeholder: "https://contoh.com/lagu.mp3",
      value: musicOn ?? "",
      "aria-label": "Tautan file audio",
    });
    const { card, close } = openSheet({ label: "Musik latar percakapan" });
    card.append(
      sheetHead({
        title: "Musik latar",
        onClose: close,
        subtitle: "Siswa mendengar musik ini pelan saat membuka chat. Isi tautan langsung ke file audio, bukan halaman YouTube atau Spotify.",
      }),
      h("label", { class: "field" }, h("span", { class: "fine" }, "Tautan file audio"), input),
      h("p", { class: "muted fine" }, "Contoh: https://…/lagu.mp3. Volume selalu kecil dan siswa tetap bisa mematikannya."),
      btn("Simpan musik", { cls: "pink block", onclick: () => void saveMusic(close, input.value) }),
      btn("Hapus musik", { cls: "ghost block", onclick: () => void saveMusic(close, "") }),
    );
    window.setTimeout(() => input.focus({ preventScroll: true }), 60);
  }

  async function doLoad(): Promise<boolean> {
    const favSeqAtStart = favSeq;
    const d = await call<Thread>("app_thread", { p_conv: convId, p_after: lastId });
    if (state.view !== "chat" || state.convId !== convId) return false;

    let changed = false;
    const nextArchived = Boolean(d.conv.archived);
    if (nextArchived !== archived) {
      archived = nextArchived;
      if (archived && !isAdminChat) clearMessages();
      paintArchived();
      changed = true;
    }

    meta = { title: d.conv.title, kind: d.conv.kind };
    setChildren(whoAv, avatar(d.conv.title, true));
    whoName.textContent = d.conv.title;
    whoSub.textContent = archived
      ? "Diarsipkan"
      : d.conv.kind === "in"
        ? "Pengirim anonim"
        : "Kamu mengirim anonim";
    syncMusic(d.conv.kind, d.conv.music ?? null);
    if (!favPending && favSeqAtStart === favSeq) {
      favorite = Boolean(d.conv.favorite);
      paintFav();
    }

    let stick = false;
    const nearBottomAtStart = nearBottom();
    const initial = first;
    // reaksi dipasang sebelum gelembung baru dibuat supaya langsung tampil bersama pesannya
    const rxIds = d.reactions ? applyReactions(d.reactions) : [];
    if (first) {
      first = false;
      skel.remove();
      msgs.append(olderBtn);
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
    if (!initial) maybeTour();
    return changed;
  }

  try {
    await load();
    if (state.view === "chat" && state.convId === convId) {
      restoreOutbox();
      maybeTour();
    }
  } catch (e) {
    toast(errMsg(e), "bad");
  }
  // Jaring pengaman: saat Realtime aktif, poller melambat sendiri sampai jeda
  // maksimum; saat koneksi putus, status handler meng-kick-nya kembali cepat.
  poller = poll(load, { base: 4000, max: 20000 });
  ta.addEventListener("focus", () => poller?.kick());
}
