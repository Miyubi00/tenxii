import { markCount, openMarks, watchMarks } from "../marks";
import { cfg, call, errMsg } from "../api";
import { avatar, btn, emptyState, h, mount, openSheet, poll, setChildren, sheetHead, skeletonList, stopPoll, timeAgo, toast, type Poller } from "../dom";
import { clearDraft, loadDraft, saveDraft } from "../draft";
import { icon } from "../icons";
import { activeNotice, markNoticeSeen, noticeBanner, noticeSeenToday, openNoticePopup } from "../notice";
import { startNewYearShow } from "../newyear";
import { setRealtimeHandler } from "../realtime";
import { getPushState, maybeAskPush, openPushSheet, type PushState } from "../push";
import { canUseAdminChat, state, store, views } from "../state";
import { TOUR_KEYS, tourOnce, type TourStep } from "../tour";
import type { AppNotice, InboxItem, Notice, Student } from "../types";
import { topbar, viewSwitch } from "./common";

const HOME_TOUR: TourStep[] = [
  { icon: "mail", target: '[data-tour="home-top"]', title: "Halo! Ini ruang anonimmu", body: "Pesan masuk ditampilkan pakai julukan, jadi pengirimnya tetap rahasia. Kenalan dulu sama tombol-tombolnya." },
  { icon: "users", target: ".avbtn", title: "Foto akun", body: "Ketuk buat lihat akun yang dipakai dan tombol Keluar." },
  { icon: "bookmark", target: '[aria-label="Pesan ditandai"]', title: "Koleksi pesan", body: "Pesan yang kamu Tandai dari berbagai obrolan terkumpul di sini. Angkanya menunjukkan jumlahnya. Buka buat menggabungkannya jadi satu story." },
  { icon: "bell", target: '[data-tour="home-bell"]', title: "Notifikasi", body: "Ketuk lonceng buat menyalakan notifikasi, supaya tahu ada pesan masuk walau browser sudah ditutup." },
  { icon: "chat", target: '[data-tour="home-tabs"]', title: "Pesan dan Kirim Baru", body: "Tab Pesan buat baca dan balas chat. Tab Kirim Baru buat mulai kirim pesan anonim." },
];
const ADMIN_STEP: TourStep = { icon: "shield", target: ".home .view-switch", title: "Panel Admin", body: "Pindah ke Panel Admin lewat tombol ini." };

/**
 * Tur terpisah untuk kolom cari dan filter. Bagian ini baru ada di layar
 * setelah ada percakapan, jadi tidak bisa digabung dengan tur sambutan.
 */
const SEARCH_TOUR: TourStep[] = [
  {
    target: '[data-tour="home-tools"]',
    icon: "search",
    title: "Cari & saring pesan",
    body: "Kalau percakapan sudah banyak, pakai kolom cari dan filter Semua / Anonim / Kamu di tab Pesan.",
  },
];

/** Tur khusus untuk pengguna lama yang belum mengenal fitur notifikasi push. */
function pushTour(st: PushState): TourStep[] {
  if (st === "ios-install") {
    return [
      {
        target: '[data-tour="home-bell"]',
        icon: "bell",
        title: "Baru! Notifikasi pesan",
        body: "Di iPhone/iPad, notifikasi saat browser ditutup butuh pasang dulu: tekan Bagikan (Share) → Tambah ke Layar Utama (Add to Home Screen), lalu buka dari sana.",
      },
      {
        icon: "eyeOff",
        title: "Tetap rahasia",
        body: "Setelah dibuka dari layar utama, tekan ikon lonceng buat mengaktifkan notifikasi. Nama asli pengirim anonim tetap dirahasiakan.",
      },
    ];
  }
  return [
    {
      target: '[data-tour="home-bell"]',
      icon: "bell",
      title: "Baru! Notifikasi pesan",
      body: "Sekarang ada notifikasi saat pesan masuk, termasuk waktu tab atau browser sudah ditutup. Tekan ikon lonceng ini buat mengaktifkannya.",
    },
    {
      icon: "eyeOff",
      title: "Tetap rahasia",
      body: "Notifikasi untuk pesan anonim masuk cuma menampilkan julukan pengirim. Nama aslinya tetap tidak kelihatan.",
    },
    {
      icon: "send",
      title: "Ketuk buat langsung balas",
      body: "Kalau ada notifikasi masuk, tinggal ketuk buat langsung buka obrolan. Kamu bisa matikan kapan saja lewat ikon lonceng yang sama.",
    },
  ];
}

export function viewHome(): void {
  stopPoll();
  state.view = "home";
  const me = state.me!;

  const body = h("div");
  const listBox = h("div");
  const tabInbox = h("button", { class: "tab", type: "button", onclick: () => setTab("inbox") }, icon("chat"), h("span", null, "Pesan"));
  const tabNew = h("button", { class: "tab", type: "button", onclick: () => setTab("new") }, icon("send"), h("span", null, "Kirim Baru"));
  const marksBtn = h(
    "button",
    {
      class: "iconbtn bellbtn",
      type: "button",
      "aria-label": "Pesan ditandai",
      title: "Pesan ditandai",
      onclick: () => void openMarks(cfg.CLASS_NAME ?? "Kelas"),
    },
    icon("bookmark"),
  );
  const markNum = h("span", { class: "mark-num hidden", "aria-hidden": "true" });
  marksBtn.append(markNum);
  watchMarks(marksBtn, () => {
    const n = markCount();
    markNum.textContent = String(n);
    markNum.classList.toggle("hidden", !n);
    marksBtn.classList.toggle("on", n > 0);
  });
  const bellDot = h("span", { class: "bell-dot hidden", "aria-hidden": "true" });
  const bellBtn = h(
    "button",
    {
      class: "iconbtn bellbtn",
      type: "button",
      "aria-label": "Notifikasi pesan",
      title: "Notifikasi pesan",
      "data-tour": "home-bell",
      onclick: () => void openPushSheet(paintBell),
    },
    icon("bell"),
    bellDot,
  );
  function paintBell(st: PushState): void {
    bellBtn.classList.toggle("on", st === "on");
    bellBtn.classList.toggle("off", st === "off" || st === "ios-install" || st === "inapp");
    bellDot.classList.toggle("hidden", st !== "on" && st !== "off" && st !== "ios-install" && st !== "inapp");
    bellDot.classList.toggle("on", st === "on");
    bellBtn.title = st === "on" ? "Notifikasi aktif" : st === "denied" ? "Notifikasi diblokir" : "Aktifkan notifikasi";
    bellBtn.setAttribute("aria-label", bellBtn.title);
  }
  const pushHint = h("div");
  function showPushHint(st: PushState): void {
    if (store.get(TOUR_KEYS.pushHint) === "1") return;
    let text = "";
    if (st === "ios-install") text = "Di iPhone, pasang AnonTalk ke Layar Utama dulu supaya dapat notifikasi pesan.";
    else if (st === "inapp") text = "Kamu membuka dari dalam aplikasi lain. Buka di Chrome/Safari supaya notifikasi bisa aktif.";
    else return;
    const closeBtn = h("button", { class: "push-hint-x", type: "button", "aria-label": "Tutup saran" }, icon("x"));
    closeBtn.addEventListener("click", () => {
      store.set(TOUR_KEYS.pushHint, "1");
      pushHint.replaceChildren();
    });
    pushHint.replaceChildren(
      h(
        "div",
        { class: "push-hint", role: "note" },
        h("span", { class: "push-hint-ic" }, icon("bell")),
        h("span", { class: "push-hint-tx" }, text),
        btn("Caranya", { cls: "small", onclick: () => void openPushSheet(paintBell) }),
        closeBtn,
      ),
    );
  }
  void getPushState().then((st) => {
    if (state.view !== "home") return;
    paintBell(st);
    showPushHint(st);
    if (store.get(TOUR_KEYS.home) !== "1" || store.get(TOUR_KEYS.push) === "1") return;
    if (st === "unsupported" || st === "unconfigured" || st === "inapp" || st === "ios-old") return;
    if (st === "on") {
      store.set(TOUR_KEYS.push, "1");
      return;
    }
    if (document.querySelector(".sheet")) return;
    tourOnce(TOUR_KEYS.push, pushTour(st));
  });

  const adminBtn = canUseAdminChat(me) ? viewSwitch("shield", "Buka Panel Admin", () => views.admin()) : null;
  const bar = topbar("Halo, " + (me.name.split(" ")[0] ?? me.name), marksBtn, bellBtn, adminBtn);
  bar.dataset.tour = "home-top";
  const noticeSlot = h("div", { class: "notice-slot" });
  const tabs = h("div", { class: "tabs", "data-tour": "home-tabs" }, tabInbox, tabNew);
  mount(h("div", { class: "home" + (adminBtn ? " has-switch" : "") }, noticeSlot, bar, pushHint, tabs, body));
  startNewYearShow(bar, () => {
    if (state.view !== "home") return;
    maybeHomeTour();
    maybeSearchTour();
  });

  let notice: Notice | null = null;
  function maybeShowDailyNotice(tries = 0): void {
    if (state.view !== "home" || !notice || notice.mode !== "daily") return;
    if (noticeSeenToday(me.id, notice)) return;
    if (document.querySelector(".sheet, .tour, .pushask, .confirm, .ny-overlay")) {
      if (tries < 12) {
        window.setTimeout(() => {
          if (state.view === "home") maybeShowDailyNotice(tries + 1);
        }, 1800);
      }
      return;
    }
    const current = notice;
    openNoticePopup(current, () => {
      markNoticeSeen(me.id, current);
      maybeHomeTour();
      maybeSearchTour();
    });
  }
  void call<AppNotice>("app_announcement")
    .then((res) => {
      if (state.view !== "home") return;
      notice = activeNotice(res);
      if (!notice) return;
      if (notice.mode === "always") setChildren(noticeSlot, noticeBanner(notice));
      else maybeShowDailyNotice();
    })
    .catch(() => undefined);

  type KindFilter = typeof state.inboxFilter;
  const savedFilter: KindFilter = state.inboxFilter;
  const FILTERS: [KindFilter, string, string][] = [
    ["all", "Semua", "Semua percakapan"],
    ["unread", "Belum dibaca", "Percakapan dengan pesan belum dibaca"],
    ["in", "Anonim", "Pesan anonim masuk"],
    ["out", "Kamu anonim", "Pesan anonim dari kamu"],
    ["fav", "Favorit", "Percakapan favorit"],
  ];
  const chipBtns: [KindFilter, HTMLButtonElement][] = [];
  const counts: Record<KindFilter, HTMLElement> = {
    all: h("span", { class: "n" }, "0"),
    in: h("span", { class: "n" }, "0"),
    out: h("span", { class: "n" }, "0"),
    fav: h("span", { class: "n" }, "0"),
    unread: h("span", { class: "n" }, "0"),
  };
  const search = h("input", {
    class: "input search", type: "search", placeholder: "Cari nama atau pesan…", "aria-label": "Cari percakapan",
    value: state.inboxQuery ?? "",
    oninput: (e: Event) => {
      state.inboxQuery = (e.target as HTMLInputElement | null)?.value ?? "";
      paintList();
    },
  });
  const chips = FILTERS.map(([key, label, desc]) => {
    const b = h(
      "button",
      {
        class: "filter" + (savedFilter === key ? " on" : ""),
        type: "button",
        "aria-pressed": String(savedFilter === key),
        "aria-label": desc,
        title: desc,
        onclick: () => selectFilter(key),
      },
      label,
      counts[key],
    );
    chipBtns.push([key, b]);
    return b;
  });
  const filterBar = h("div", { class: "filters home-filters", role: "group", "aria-label": "Saring percakapan" }, ...chips);
  const tools = h(
    "div",
    { class: "tools", "data-tour": "home-tools" },
    search,
    h("div", { class: "filterbar" }, filterBar),
  );

  let inbox: InboxItem[] | null = null;
  let poller: Poller | null = null;
  let toolsMounted = false;

  function paintTabs(): void {
    tabInbox.classList.toggle("on", state.tab === "inbox");
    tabNew.classList.toggle("on", state.tab === "new");
    tabInbox.querySelector(".dot")?.remove();
    const unread = (inbox ?? []).reduce((a, c) => a + Number(c.unread || 0), 0);
    if (unread > 0) tabInbox.append(h("span", { class: "dot" }, unread > 99 ? "99+" : unread));
    document.title = unread > 0 ? `(${unread}) AnonTalk` : "AnonTalk";
  }

  function revealChip(k: KindFilter): void {
    const el = chipBtns.find(([key]) => key === k)?.[1];
    if (!el) return;
    const br = filterBar.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (!br.width) return;
    const inset = 6;
    if (er.left < br.left + inset) filterBar.scrollLeft += er.left - br.left - inset;
    else if (er.right > br.right - inset) filterBar.scrollLeft += er.right - br.right + inset;
  }

  function selectFilter(k: KindFilter): void {
    state.inboxFilter = k;
    for (const [key, el] of chipBtns) {
      el.classList.toggle("on", key === k);
      el.setAttribute("aria-pressed", String(key === k));
    }
    revealChip(k);
    paintList();
  }

  function resetFilters(): void {
    state.inboxQuery = "";
    search.value = "";
    selectFilter("all");
  }

  function row(c: InboxItem): HTMLElement {
    const archived = Boolean(c.archived);
    const preview = archived && c.kind === "in" ? "Chat diarsipkan" : (c.last_mine ? "Kamu: " : "") + (c.preview ?? "");
    return h(
      "button",
      { class: "row" + (c.unread > 0 ? " unreadrow" : "") + (archived ? " archivedrow" : ""), type: "button", onclick: () => views.chat(c.id) },
      avatar(c.title),
      h(
        "div",
        { class: "meta" },
        h(
          "div",
          { class: "t" },
          c.favorite ? h("span", { class: "favstar", role: "img", "aria-label": "Favorit", title: "Favorit" }, icon("star")) : null,
          h("span", { class: "tt" }, c.title),
          archived ? h("span", { class: "badge arch" }, "Arsip") : null,
        ),
        h("div", { class: "p" }, preview),
      ),
      h("div", { class: "side" }, timeAgo(c.last_message_at), c.unread > 0 ? h("span", { class: "unread" }, c.unread) : null),
    );
  }

  function paintCounts(): void {
    const list = inbox ?? [];
    const n: Record<KindFilter, number> = {
      all: list.length,
      in: list.filter((c) => c.kind === "in").length,
      out: list.filter((c) => c.kind === "out").length,
      fav: list.filter((c) => c.favorite).length,
      unread: list.filter((c) => c.unread > 0).length,
    };
    for (const k of Object.keys(n) as KindFilter[]) {
      counts[k].textContent = String(n[k]);
      counts[k].classList.toggle("zero", n[k] === 0);
    }
  }

  function paintList(): void {
    if (!inbox) return;
    paintCounts();
    const q = (state.inboxQuery ?? "").trim().toLowerCase();
    const kind = state.inboxFilter;
    const items = inbox.filter((c) => {
      if (kind === "fav") {
        if (!c.favorite) return false;
      } else if (kind === "unread") {
        if (!c.unread) return false;
      } else if (kind !== "all" && c.kind !== kind) {
        return false;
      }
      if (!q) return true;
      const hay = (c.title + " " + (c.preview ?? "") + " " + (c.kind === "in" ? "anonim" : "kamu anonim") + (c.favorite ? " favorit" : "") + (c.archived ? " diarsipkan arsip" : "")).toLowerCase();
      return hay.includes(q);
    });
    if (!items.length) {
      const msg = !q && kind === "unread" ? "Semua pesan sudah dibaca."
        : !q && kind === "fav" ? "Belum ada percakapan favorit."
        : "Belum ada yang cocok.";
      setChildren(
        listBox,
        h(
          "div",
          { class: "empty" },
          h("p", { class: "muted" }, msg),
          btn("Reset", { cls: "ghost small", icon: "refresh", onclick: resetFilters }),
        ),
      );
      return;
    }
    setChildren(listBox, h("div", { class: "list" }, items.map(row)));
  }

  /** Tur sambutan: tetap muncul walau kotak masuk masih kosong. */
  function maybeHomeTour(tries = 0): void {
    if (store.get(TOUR_KEYS.home) === "1") return;
    if (state.view !== "home" || state.tab !== "inbox") return;
    if (document.querySelector(".sheet, .tour, .pushask, .ny-overlay")) {
      // Ada dialog atau tur lain di layar: coba lagi sebentar lagi.
      if (tries < 6) window.setTimeout(() => maybeHomeTour(tries + 1), 1500);
      return;
    }
    store.set(TOUR_KEYS.push, "1"); // pengguna baru: tur notifikasi tidak perlu lagi
    tourOnce(TOUR_KEYS.home, document.querySelector(ADMIN_STEP.target!) ? [...HOME_TOUR, ADMIN_STEP] : HOME_TOUR);
  }

  /**
   * Tur kolom cari hanya bisa tampil setelah ada percakapan, dan sesudah tur
   * sambutan selesai, supaya dua tur tidak bertumpuk.
   */
  function maybeSearchTour(): void {
    if (store.get(TOUR_KEYS.search) === "1") return;
    if (store.get(TOUR_KEYS.home) !== "1") return;
    if (state.view !== "home" || state.tab !== "inbox") return;
    if (!inbox?.length) return;
    if (document.querySelector(".sheet, .tour, .pushask, .ny-overlay")) return;
    tourOnce(TOUR_KEYS.search, SEARCH_TOUR);
  }

  function paintInbox(): void {
    paintTabs();
    if (state.tab !== "inbox") { toolsMounted = false; return; }
    if (!inbox) { toolsMounted = false; return setChildren(body, skeletonList(5)); }
    if (!inbox.length) {
      toolsMounted = false;
      setChildren(
        body,
        emptyState(
          "inbox",
          "Belum ada pesan",
          "Mulai kirim pesan anonim.",
          btn("Kirim pesan", { cls: "mint", icon: "send", onclick: () => setTab("new") }),
        ),
      );
      maybeHomeTour();
      return;
    }
    if (!toolsMounted) {
      setChildren(body, tools, listBox);
      toolsMounted = true;
      revealChip(state.inboxFilter);
    }
    paintList();
    maybeHomeTour();
    maybeSearchTour();
  }

  let askedIncoming = false;
  async function loadInbox(): Promise<boolean> {
    const fresh = await call<InboxItem[]>("app_inbox");
    // Ada pesan anonim masuk = alasan yang pas buat menawarkan notifikasi (sekali per perangkat).
    if (!askedIncoming && fresh.some((c) => c.kind === "in")) {
      askedIncoming = true;
      window.setTimeout(() => {
        if (state.view === "home") void maybeAskPush();
      }, 2500);
    }
    const sig = (l: InboxItem[]) => JSON.stringify(l.map((c) => [c.id, c.last_message_at, c.unread, c.archived, c.preview, c.favorite]));
    const same = inbox !== null && sig(fresh) === sig(inbox);
    inbox = fresh;
    if (same) return false; // tidak ada perubahan: tidak render ulang
    if (state.view === "home" && state.tab === "inbox") paintInbox();
    else paintTabs();
    return true;
  }

  let inboxTimer: number | undefined;
  function scheduleInbox(): void {
    window.clearTimeout(inboxTimer);
    inboxTimer = window.setTimeout(() => {
      inboxTimer = undefined;
      if (state.view !== "home") return;
      void loadInbox().catch(() => undefined);
    }, 60);
  }

  function setTab(t: "inbox" | "new"): void {
    state.tab = t;
    const hash = t === "new" ? "#/baru" : "#/pesan";
    if (state.view === "home" && location.hash !== hash) {
      history.replaceState(null, "", location.pathname + location.search + hash);
    }
    if (t === "new") toolsMounted = false;
    paintInbox();
    if (t === "new") void viewPick(body);
    else void loadInbox().catch(() => undefined);
  }

  setRealtimeHandler((e) => {
    if (e.type === "status") {
      if (e.connected) scheduleInbox();
      else poller?.kick();
      return;
    }
    if (e.type === "message" || e.type === "archive" || e.type === "resume") scheduleInbox();
  });

  paintInbox();
  if (state.tab === "new") void viewPick(body);
  loadInbox().catch((e) => toast(errMsg(e), "bad"));
  // Jaring pengaman: saat Realtime aktif, poller melambat sendiri sampai jeda
  // maksimum; saat koneksi putus, status handler meng-kick-nya kembali cepat.
  poller = poll(loadInbox, { base: 8000, max: 30000 });
}

async function viewPick(body: HTMLElement): Promise<void> {
  setChildren(body, skeletonList(6));
  let list: Student[];
  try {
    list = await call<Student[]>("app_students");
  } catch (e) {
    toast(errMsg(e), "bad");
    return;
  }
  if (state.tab !== "new") return;

  type PickKind = "all" | "chat";
  const total = list.length;
  const chatted = list.filter((s) => s.conv_id).length;
  let kind: PickKind = state.pickFilter === "chat" ? "chat" : "all";
  let query = state.pickQuery ?? "";
  const grid = h("div", { class: "pick" });

  const countEl = (n: number): HTMLElement => h("span", { class: "n" + (n === 0 ? " zero" : "") }, String(n));
  const chip = (k: PickKind, label: string, n: number, desc: string): HTMLButtonElement =>
    h(
      "button",
      {
        class: "filter" + (kind === k ? " on" : ""),
        type: "button",
        "aria-pressed": String(kind === k),
        "aria-label": desc,
        title: desc,
        onclick: () => pick(k),
      },
      label,
      countEl(n),
    );
  const tabAll = chip("all", "Semua", total, "Semua teman");
  const tabChat = chip("chat", "Pernah chat", chatted, "Pernah chat dengan kamu");
  const filters = h("div", { class: "filters", role: "group", "aria-label": "Saring penerima" }, tabAll, tabChat);

  const pick = (k: PickKind): void => {
    kind = k;
    state.pickFilter = k;
    tabAll.classList.toggle("on", k === "all");
    tabAll.setAttribute("aria-pressed", String(k === "all"));
    tabChat.classList.toggle("on", k === "chat");
    tabChat.setAttribute("aria-pressed", String(k === "chat"));
    draw();
  };

  const reset = (): void => {
    query = "";
    state.pickQuery = "";
    search.value = "";
    pick("all");
  };

  const draw = (): void => {
    const term = query.trim().toLowerCase();
    const f = list.filter((s) => {
      if (kind === "chat" && !s.conv_id) return false;
      return !term || s.name.toLowerCase().includes(term);
    });
    if (!f.length) {
      const active = kind === "chat" || term.length > 0;
      const msg = term ? "Tidak ketemu." : kind === "chat" ? "Belum ada teman yang pernah chat." : "Belum ada teman.";
      setChildren(grid, h("div", { class: "empty" }, h("p", { class: "muted" }, msg), active ? btn("Reset", { cls: "ghost small", icon: "refresh", onclick: reset }) : null));
      return;
    }
    setChildren(
      grid,
      f.map((s) =>
        h(
          "button",
          { class: "row", type: "button", onclick: () => (s.conv_id ? views.chat(s.conv_id) : openCompose(s)) },
          avatar(s.name),
          h("div", { class: "t" }, s.name),
          s.conv_id ? h("span", { class: "badge out" }, "pernah chat") : null,
        ),
      ),
    );
  };

  const search = h("input", {
    class: "input search", type: "search", placeholder: "Cari nama teman", "aria-label": "Cari nama teman",
    value: query,
    oninput: (e: Event) => {
      query = (e.target as HTMLInputElement).value;
      state.pickQuery = query;
      draw();
    },
  });
  setChildren(
    body,
    h("p", { class: "muted lead" }, "Pilih penerima. Identitasmu rahasia."),
    h("div", { class: "tools" }, search, h("div", { class: "filterbar" }, filters)),
    grid,
  );
  draw();
}

function openCompose(s: Student): void {
  const draftKey = "new_" + s.id;
  const ta = h("textarea", { class: "textarea", maxlength: 1000, placeholder: "Tulis pesan…", "aria-label": "Isi pesan" });
  const cnt = h("div", { class: "count" }, "0/1000");
  ta.value = loadDraft(draftKey); // draf tersimpan kalau sheet tertutup sebelum terkirim
  cnt.textContent = ta.value.length + "/1000";
  ta.addEventListener("input", () => {
    cnt.textContent = ta.value.length + "/1000";
    saveDraft(draftKey, ta.value);
  });

  const m = openSheet({ label: "Pesan untuk " + s.name });
  const close = (): void => m.close();
  const send = btn("Kirim", { cls: "pink block", icon: "send" });
  let sending = false;
  send.addEventListener("click", async () => {
    if (sending) return; // jangan bisa di-spam saat koneksi lambat
    if (!ta.value.trim()) return toast("Pesan kosong", "bad");
    sending = true;
    send.disabled = true;
    ta.readOnly = true;
    try {
      const r = await call<{ conversation_id: string }>("app_start", { p_recipient: s.id, p_body: ta.value });
      clearDraft(draftKey);
      close();
      toast("Terkirim", "good");
      views.chat(r.conversation_id);
      window.setTimeout(() => void maybeAskPush(), 1800);
    } catch (e) {
      toast(errMsg(e), "bad");
      send.disabled = false;
      ta.readOnly = false;
      sending = false;
    }
  });

  m.card.append(
    sheetHead({
      title: "Untuk " + s.name,
      subtitle: "Pesan anonim",
      lead: avatar(s.name),
      onClose: close,
    }),
    ta,
    cnt,
    h("div", { class: "actions" }, send),
  );
  ta.focus();
}
