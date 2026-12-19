import { call, errMsg } from "../api";
import { avatar, btn, emptyState, h, loader, mount, poll, setChildren, stopPoll, timeAgo, toast, type Poller } from "../dom";
import { icon } from "../icons";
import { state, views } from "../state";
import { TOUR_KEYS, tourOnce, type TourStep } from "../tour";
import type { InboxItem, Student } from "../types";
import { topbar } from "./common";

const HOME_TOUR: TourStep[] = [
  {
    target: '[data-tour="home-top"]',
    icon: "mail",
    title: "Halo! Ini ruang anonimmu",
    body: "Pesan masuk ditampilkan pakai julukan, jadi pengirimnya tetap rahasia.",
  },
  {
    target: '[data-tour="home-tabs"]',
    icon: "chat",
    title: "Dua tab, gampang",
    body: "Tab Pesan buat baca dan balas chat. Tab Kirim Baru buat mulai kirim pesan anonim.",
  },
  {
    target: '[data-tour="home-tools"]',
    icon: "search",
    title: "Cari & saring pesan",
    body: "Kalau percakapan sudah banyak, pakai kolom cari dan filter Semua / Anonim / Kamu di tab Pesan.",
  },
];

export function viewHome(): void {
  stopPoll();
  state.view = "home";
  const me = state.me!;

  const body = h("div");
  const listBox = h("div");
  const tabInbox = h("button", { class: "tab", type: "button", onclick: () => setTab("inbox") }, icon("chat"), h("span", null, "Pesan"));
  const tabNew = h("button", { class: "tab", type: "button", onclick: () => setTab("new") }, icon("send"), h("span", null, "Kirim Baru"));
  const bar = topbar("Halo, " + (me.name.split(" ")[0] ?? me.name));
  bar.dataset.tour = "home-top";
  const tabs = h("div", { class: "tabs", "data-tour": "home-tabs" }, tabInbox, tabNew);
  mount(bar, tabs, body);
  tourOnce(TOUR_KEYS.home, HOME_TOUR);

  type KindFilter = typeof state.inboxFilter;
  const savedFilter: KindFilter = state.inboxFilter === "in" || state.inboxFilter === "out" ? state.inboxFilter : "all";
  const FILTERS: [KindFilter, string, string][] = [
    ["all", "Semua", "Semua percakapan"],
    ["in", "Anonim", "Pesan anonim masuk"],
    ["out", "Kamu anonim", "Pesan anonim dari kamu"],
  ];
  const chipBtns: [KindFilter, HTMLButtonElement][] = [];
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
      key === "out"
        ? [h("span", { class: "only-wide" }, label), h("span", { class: "only-narrow" }, "Kamu")]
        : label,
    );
    chipBtns.push([key, b]);
    return b;
  });
  const tools = h(
    "div",
    { class: "tools", "data-tour": "home-tools" },
    search,
    h("div", { class: "filterbar" }, h("div", { class: "filters", role: "group", "aria-label": "Saring percakapan" }, ...chips)),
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
    document.title = unread > 0 ? `(${unread}) Surat Kaleng` : "Surat Kaleng";
  }

  function selectFilter(k: KindFilter): void {
    state.inboxFilter = k;
    for (const [key, el] of chipBtns) {
      el.classList.toggle("on", key === k);
      el.setAttribute("aria-pressed", String(key === k));
    }
    paintList();
  }

  function resetFilters(): void {
    state.inboxQuery = "";
    search.value = "";
    selectFilter("all");
  }

  function row(c: InboxItem): HTMLElement {
    return h(
      "button",
      { class: "row" + (c.unread > 0 ? " unreadrow" : ""), type: "button", onclick: () => views.chat(c.id) },
      avatar(c.title),
      h(
        "div",
        { class: "meta" },
        h("div", { class: "t" }, h("span", { class: "tt" }, c.title)),
        h("div", { class: "p" }, (c.last_mine ? "Kamu: " : "") + (c.preview ?? "")),
      ),
      h("div", { class: "side" }, timeAgo(c.last_message_at), c.unread > 0 ? h("span", { class: "unread" }, c.unread) : null),
    );
  }

  function paintList(): void {
    if (!inbox) return;
    const q = (state.inboxQuery ?? "").trim().toLowerCase();
    const kind = state.inboxFilter === "in" || state.inboxFilter === "out" ? state.inboxFilter : "all";
    const items = inbox.filter((c) => {
      if (kind !== "all" && c.kind !== kind) return false;
      if (!q) return true;
      const hay = (c.title + " " + (c.preview ?? "") + " " + (c.kind === "in" ? "anonim" : "kamu anonim")).toLowerCase();
      return hay.includes(q);
    });
    if (!items.length) {
      setChildren(
        listBox,
        h(
          "div",
          { class: "empty" },
          h("p", { class: "muted" }, "Belum ada yang cocok."),
          btn("Reset", { cls: "ghost small", icon: "refresh", onclick: resetFilters }),
        ),
      );
      return;
    }
    setChildren(listBox, h("div", { class: "list" }, items.map(row)));
  }

  function paintInbox(): void {
    paintTabs();
    if (state.tab !== "inbox") { toolsMounted = false; return; }
    if (!inbox) { toolsMounted = false; return setChildren(body, loader()); }
    if (!inbox.length) {
      toolsMounted = false;
      return setChildren(
        body,
        emptyState(
          "inbox",
          "Belum ada pesan",
          "Mulai kirim pesan anonim.",
          btn("Kirim pesan", { cls: "mint", icon: "send", onclick: () => setTab("new") }),
        ),
      );
    }
    if (!toolsMounted) {
      setChildren(body, tools, listBox);
      toolsMounted = true;
    }
    paintList();
  }

  async function loadInbox(): Promise<boolean> {
    const fresh = await call<InboxItem[]>("app_inbox");
    const sig = (l: InboxItem[]) => JSON.stringify(l.map((c) => [c.id, c.last_message_at, c.unread]));
    const same = inbox !== null && sig(fresh) === sig(inbox);
    inbox = fresh;
    if (same) return false; // tidak ada perubahan: tidak render ulang
    if (state.view === "home" && state.tab === "inbox") paintInbox();
    else paintTabs();
    return true;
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
    else poller?.kick();
  }

  paintInbox();
  if (state.tab === "new") void viewPick(body);
  loadInbox().catch((e) => toast(errMsg(e), "bad"));
  poller = poll(loadInbox, { base: 8000, max: 30000 });
}

async function viewPick(body: HTMLElement): Promise<void> {
  setChildren(body, loader());
  let list: Student[];
  try {
    list = await call<Student[]>("app_students");
  } catch (e) {
    toast(errMsg(e), "bad");
    return;
  }
  if (state.tab !== "new") return;

  const grid = h("div", { class: "pick" });
  const draw = (q: string): void => {
    const f = list.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
    setChildren(
      grid,
      f.length
        ? f.map((s) =>
            h(
              "button",
              { class: "row", type: "button", onclick: () => (s.conv_id ? views.chat(s.conv_id) : openCompose(s)) },
              avatar(s.name),
              h("div", { class: "t" }, s.name),
              s.conv_id ? h("span", { class: "badge out" }, "pernah chat") : null,
            ),
          )
        : h("p", { class: "muted" }, "Tidak ketemu."),
    );
  };

  const search = h("input", {
    class: "input search", type: "search", placeholder: "Cari nama teman", "aria-label": "Cari nama teman",
    oninput: (e: Event) => draw((e.target as HTMLInputElement).value),
  });
  setChildren(body, h("p", { class: "muted lead" }, "Pilih penerima. Identitasmu rahasia."), search, grid);
  draw("");
}

function openCompose(s: Student): void {
  const ta = h("textarea", { class: "textarea", maxlength: 1000, placeholder: "Tulis pesan…", "aria-label": "Isi pesan" });
  const cnt = h("div", { class: "count" }, "0/1000");
  ta.addEventListener("input", () => (cnt.textContent = ta.value.length + "/1000"));

  const close = (): void => sheet.remove();
  const send = btn("Kirim", { cls: "pink grow", icon: "send" });
  send.addEventListener("click", async () => {
    if (!ta.value.trim()) return toast("Pesan kosong", "bad");
    send.disabled = true;
    try {
      const r = await call<{ conversation_id: string }>("app_start", { p_recipient: s.id, p_body: ta.value });
      close();
      toast("Terkirim", "good");
      views.chat(r.conversation_id);
    } catch (e) {
      toast(errMsg(e), "bad");
      send.disabled = false;
    }
  });

  const sheet = h(
    "div",
    { class: "sheet", onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h(
      "div",
      { class: "card", role: "dialog", "aria-modal": "true", "aria-label": "Pesan untuk " + s.name },
      h("div", { class: "sheet-head" }, avatar(s.name), h("div", null, h("h3", null, "Untuk " + s.name), h("p", { class: "muted" }, "Pesan anonim"))),
      ta,
      cnt,
      h("div", { class: "actions" }, btn("Batal", { cls: "ghost", onclick: close }), send),
    ),
  );
  document.body.append(sheet);
  ta.focus();
}
