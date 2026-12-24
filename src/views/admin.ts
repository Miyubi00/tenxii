import { call, errMsg } from "../api";
import { avatar, btn, confirmDialog, emptyState, h, loader, mount, openSheet, poll, setChildren, sheetHead, stopPoll, toast } from "../dom";
import { icon } from "../icons";
import { inputDateToIso, isoToInputDate, localDateInput, noticeBanner } from "../notice";
import { canUseAdminChat, state, views } from "../state";
import { TOUR_KEYS, tourOnce, type TourStep } from "../tour";
import type { AdminStudent, Announcement, Cred, InboxItem, NoticeMode, Overview, ResetStart, ResetState } from "../types";
import { topbar, viewSwitch } from "./common";

const ADMIN_TOUR: TourStep[] = [
  {
    target: '[data-tour="admin-stats"]',
    icon: "users",
    title: "Ringkasan kelas",
    body: "Pantau jumlah siswa, percakapan, dan pesan.",
  },
  {
    target: '[data-tour="admin-add"]',
    icon: "plus",
    title: "Tambah siswa",
    body: "Tempel daftar nama, lalu sistem membuat username dan password awal otomatis.",
  },
  {
    target: '[data-tour="admin-search"]',
    icon: "search",
    title: "Cari, saring, reset, hapus",
    body: "Cari siswa, atau saring yang Aktif, Belum aktif, dan Nonaktif. Tombol Reset membuat QR untuk memutus sesi lama. Tombol Nonaktifkan memutus sesi HP siswa dan memblokir login sementara.",
  },
];

function copy(text: string): void {
  if (!navigator.clipboard) return toast("Browser tidak mendukung salin otomatis", "bad");
  navigator.clipboard.writeText(text).then(
    () => toast("Disalin", "good"),
    () => toast("Gagal menyalin", "bad"),
  );
}

function downloadCsv(rows: Cred[]): void {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const csv = "Nama,Username,Password awal\n" + rows.map((r) => [esc(r.name), r.username, r.password].join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = h("a", { href: url, download: "akun-anontalk.csv" });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showCreds(rows: Cred[]): void {
  const url = location.href.split("#")[0];
  const text = rows.map((r) => `${r.name}\nUsername: ${r.username}\nPassword awal: ${r.password}`).join("\n\n");
  const m = openSheet({ label: "Akun berhasil dibuat" });
  m.card.append(
    sheetHead({
      title: "Akun berhasil dibuat",
      subtitle: "Password awal hanya tampil sekali.",
      onClose: () => m.close(),
    }),
    h(
      "div",
      { class: "tablewrap" },
      h(
        "table",
        { class: "table" },
        h("thead", null, h("tr", null, h("th", null, "Nama"), h("th", null, "Username"), h("th", null, "Password awal"))),
        h(
          "tbody",
          null,
          rows.map((r) =>
            h(
              "tr",
              null,
              h("td", { "data-label": "Nama" }, h("span", null, r.name)),
              h("td", { class: "mono", "data-label": "Username" }, h("span", null, r.username)),
              h("td", { class: "mono", "data-label": "Password awal" }, h("span", null, r.password)),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "actions" },
      btn("Salin semua", { cls: "pink grow", icon: "copy", onclick: () => copy(`AnonTalk: ${url}\n\n${text}`) }),
      btn("Unduh CSV", { cls: "ghost grow", icon: "download", onclick: () => downloadCsv(rows) }),
    ),
  );
}

/** Jendela QR reset: berlaku 3 menit untuk di-scan, status dipantau otomatis. */
async function openResetQr(s: AdminStudent): Promise<void> {
  const qrBox = h("div", { class: "qr" }, loader());
  const note = h("p", { class: "qr-note" }, "");
  const say = (text: string, tone: "" | "info" | "ok" | "bad" = ""): void => {
    note.textContent = text;
    note.className = "qr-note " + tone;
  };
  const bar = h("div", { class: "bar" }, h("i"));
  const barFill = bar.firstElementChild as HTMLElement;
  const again = btn("Buat QR baru", { cls: "blue block", icon: "refresh" });
  const againWrap = h("div", { class: "actions hidden" }, again);
  const showAgain = (show: boolean): void => {
    againWrap.classList.toggle("hidden", !show);
  };

  let closed = false;
  let timers: number[] = [];
  const clearTimers = (): void => {
    timers.forEach((t) => window.clearInterval(t));
    timers = [];
  };
  const m = openSheet({
    label: "QR reset password",
    onClose: () => {
      closed = true;
      clearTimers();
    },
  });
  m.card.append(
    sheetHead({
      title: "Reset password " + s.name,
      subtitle: "Scan dalam 3 menit.",
      onClose: () => m.close(),
    }),
    qrBox,
    bar,
    note,
    againWrap,
  );

  const run = async (): Promise<void> => {
    clearTimers();
    showAgain(false);
    qrBox.classList.remove("dim");
    barFill.style.width = "100%";
    setChildren(qrBox, loader());
    say("");
    let r: ResetStart;
    try {
      r = await call<ResetStart>("admin_start_reset", { p_student: s.id });
    } catch (e) {
      if (closed) return;
      setChildren(qrBox);
      say(errMsg(e), "bad");
      showAgain(true);
      return;
    }
    if (closed) return;
    const { renderSVG } = await import("uqr");
    if (closed) return;
    const link = location.href.split("#")[0] + "#/reset/" + r.token;
    qrBox.innerHTML = renderSVG(link, { ecc: "M", border: 2, blackColor: "#1c1b33", whiteColor: "#ffffff" });

    const deadline = Date.now() + r.expires_in * 1000;
    let finished = false;
    const end = (text: string, ok: boolean): void => {
      finished = true;
      clearTimers();
      barFill.style.width = ok ? "100%" : "0%";
      say(text, ok ? "ok" : "bad");
      if (!ok) { qrBox.classList.add("dim"); showAgain(true); }
      else setChildren(qrBox, h("div", { class: "done" }, icon("check")));
    };

    const updateCountdown = (): void => {
      const left = deadline - Date.now();
      if (left <= 0) return end("QR kedaluwarsa.", false);
      barFill.style.width = (left / (r.expires_in * 1000)) * 100 + "%";
      const secs = Math.ceil(left / 1000);
      const mins = Math.floor(secs / 60);
      const rest = secs % 60;
      say(mins > 0
        ? `Berlaku ${mins} menit${rest ? ` ${rest} detik` : ""} lagi`
        : `Berlaku ${rest} detik lagi`);
    };
    updateCountdown();
    if (closed || finished) return;
    const countdown = window.setInterval(updateCountdown, 1000);

    const status = window.setInterval(async () => {
      if (finished || closed) return;
      try {
        const st = await call<{ state: ResetState }>("admin_reset_status", { p_reset: r.token });
        if (finished || closed) return;
        if (st.state === "done") end("Selesai, password sudah diganti.", true);
        else if (st.state === "scanned") {
          // QR sudah di-scan: hitung mundur 3 menit tidak relevan lagi
          window.clearInterval(countdown);
          barFill.style.width = "100%";
          qrBox.classList.add("dim");
          say(`Sudah di-scan. Menunggu ${s.name}…`, "info");
        } else if (st.state === "expired") end("QR kedaluwarsa.", false);
      } catch { /* abaikan, coba lagi */ }
    }, 2500);
    timers.push(countdown, status);
  };
  again.addEventListener("click", () => void run());
  await run();
}

export async function viewAdmin(): Promise<void> {
  stopPoll();
  state.view = "admin";
  document.title = "Panel Admin";
  const body = h("div", { class: "admin" }, loader());
  const refresh = btn("Segarkan", { cls: "ghost small icononly", icon: "refresh", title: "Segarkan data", onclick: () => void load().catch((e) => toast(errMsg(e), "bad")) });
  const chatBtn = canUseAdminChat(state.me) ? viewSwitch("chat", "Buka halaman Pesan", () => views.home()) : null;
  const chatBadge = chatBtn ? h("span", { class: "dot" }) : null;
  if (chatBtn && chatBadge) chatBtn.append(chatBadge);
  const bar = topbar("Panel Admin", chatBtn, refresh);
  bar.classList.add("admin-topbar");
  if (chatBtn) bar.classList.add("has-switch");
  mount(bar, body);

  // Tanda pesan baru di tombol Pesan: cek berkala, hemat request saat tidak ada perubahan.
  if (chatBtn && chatBadge) {
    let lastUnread = -1;
    const refreshChatBadge = async (): Promise<boolean> => {
      const inbox = await call<InboxItem[]>("app_inbox");
      const unread = inbox.reduce((a, c) => a + Number(c.unread || 0), 0);
      const txt = unread > 99 ? "99+" : String(unread);
      chatBadge.textContent = unread > 0 ? txt : "";
      chatBtn.classList.toggle("has-unread", unread > 0);
      chatBtn.setAttribute("aria-label", unread > 0 ? "Buka halaman Pesan, " + txt + " pesan baru" : "Buka halaman Pesan");
      document.title = unread > 0 ? "(" + txt + ") Panel Admin" : "Panel Admin";
      const changed = unread !== lastUnread;
      lastUnread = unread;
      return changed;
    };
    void refreshChatBadge().catch(() => undefined);
    poll(refreshChatBadge, { base: 20000, max: 120000 });
  }

  let students: AdminStudent[] = [];
  let query = "";
  type Filter = "all" | "active" | "pending" | "off";
  let filter: Filter = "all";
  const matchFilter = (s: AdminStudent, k: Filter): boolean =>
    k === "all" ? true
      : k === "off" ? s.disabled
      : k === "pending" ? !s.disabled && s.pending
      : !s.disabled && !s.pending;
  const statusOf = (s: AdminStudent): string =>
    s.disabled ? "Nonaktif" : s.pending ? "Belum aktif" : "Aktif";

  const act = async (fn: () => Promise<unknown>, okMsg?: string): Promise<void> => {
    try {
      await fn();
      if (okMsg) toast(okMsg, "good");
      await load();
    } catch (e) {
      toast(errMsg(e), "bad");
    }
  };

  async function load(): Promise<void> {
    draw(await call<Overview>("admin_overview"));
  }

  function openAnnouncementSheet(a: Announcement): void {
    const m = openSheet({ label: "Atur pengumuman", cls: "notice-admin-sheet" });
    const close = (): void => m.close();
    const bodyIn = h("textarea", {
      class: "textarea", maxlength: 300, placeholder: "Tulis pengumuman…", "aria-label": "Isi pengumuman",
    });
    bodyIn.value = a.body;
    const count = h("div", { class: "count" }, bodyIn.value.length + "/300");
    bodyIn.addEventListener("input", () => {
      count.textContent = bodyIn.value.length + "/300";
    });

    const dailyInput = h("input", { type: "radio", name: "notice-mode", value: "daily", checked: a.mode === "daily" });
    const alwaysInput = h("input", { type: "radio", name: "notice-mode", value: "always", checked: a.mode === "always" });
    const modeCard = (input: HTMLInputElement, iconName: "megaphone" | "eye", title: string): HTMLElement =>
      h(
        "label",
        { class: "notice-mode" },
        input,
        h(
          "span",
          { class: "nm-box" },
          h("span", { class: "nm-ic", "aria-hidden": "true" }, icon(iconName)),
          h("span", { class: "nm-tx" }, h("b", null, title)),
        ),
      );

    const dateIn = h("input", {
      class: "input", type: "date", id: "notice-ends-at", min: localDateInput(), value: isoToInputDate(a.ends_at),
    });
    const clearDate = btn("Kosongkan tanggal berakhir", {
      cls: "ghost icononly notice-date-reset", icon: "refresh", title: "Kosongkan tanggal berakhir",
      onclick: () => { dateIn.value = ""; dateIn.focus(); },
    });
    clearDate.setAttribute("aria-label", "Kosongkan tanggal berakhir");

    const save = btn(a.enabled ? "Simpan" : "Tayangkan", { cls: "pink block", icon: "megaphone" });
    const off = a.enabled ? btn("Matikan", { cls: "ghost block", icon: "power" }) : null;
    let busy = false;

    const send = async (enabled: boolean, okMsg: string): Promise<void> => {
      if (busy) return;
      const body = bodyIn.value.trim();
      const mode: NoticeMode = dailyInput.checked ? "daily" : "always";
      if (enabled && !body) {
        toast("Isi pengumuman dulu", "bad");
        bodyIn.focus();
        return;
      }
      const endsAt = inputDateToIso(dateIn.value);
      if (dateIn.value && !endsAt) {
        toast("Tanggal berakhir tidak valid.", "bad");
        dateIn.focus();
        return;
      }
      if (enabled && endsAt && new Date(endsAt).getTime() <= Date.now()) {
        toast("Tanggal berakhir sudah lewat.", "bad");
        dateIn.focus();
        return;
      }
      busy = true;
      save.disabled = true;
      if (off) off.disabled = true;
      try {
        await call("admin_save_announcement", {
          p_enabled: enabled,
          p_title: "",
          p_body: body,
          p_mode: mode,
          p_ends_at: endsAt,
        });
        close();
        toast(okMsg, "good");
        await load().catch((e) => toast(errMsg(e), "bad"));
      } catch (e) {
        toast(errMsg(e), "bad");
        busy = false;
        save.disabled = false;
        if (off) off.disabled = false;
      }
    };
    save.addEventListener("click", () => void send(true, a.enabled ? "Pengumuman diperbarui" : "Pengumuman ditayangkan"));
    off?.addEventListener("click", () => {
      void (async () => {
        const yes = await confirmDialog("Pengumuman disembunyikan dari siswa. Isi tetap tersimpan.", {
          title: "Matikan pengumuman?", ok: "Matikan", danger: true,
        });
        if (yes) await send(false, "Pengumuman dimatikan");
      })();
    });

    m.card.append(
      sheetHead({ title: "Atur pengumuman", onClose: close }),
      h(
        "label",
        { class: "field" },
        h("span", null, "Isi pengumuman"),
        h("div", { class: "notice-bodywrap" }, bodyIn, count),
      ),
      h(
        "div",
        { class: "field" },
        h("span", null, "Cara tampil"),
        h(
          "div",
          { class: "notice-modes", role: "radiogroup", "aria-label": "Cara tampil pengumuman" },
          modeCard(dailyInput, "megaphone", "Sekali sehari"),
          modeCard(alwaysInput, "eye", "Selalu tampil"),
        ),
      ),
      h(
        "div",
        { class: "field" },
        h("label", { class: "field-label", for: "notice-ends-at" }, "Tanggal berakhir"),
        h("div", { class: "notice-date-row" }, dateIn, clearDate),
      ),
      h("div", { class: "notice-form-actions" }, save, off),
    );
    bodyIn.focus();
  }

  function announcementCard(a: Announcement): HTMLElement {
    const status = a.active ? "Tayang" : a.enabled ? "Kedaluwarsa" : "Nonaktif";
    const info = a.active
      ? a.mode === "daily"
        ? "Popup sekali sehari di halaman Pesan."
        : "Banner di halaman Pesan."
      : a.enabled
        ? "Masa tayang sudah lewat."
        : "Tidak ditampilkan ke siswa.";
    const preview = a.body.trim()
      ? h("div", { class: "notice-preview" }, noticeBanner({
          body: a.body, mode: a.mode, ends_at: a.ends_at, updated_at: a.updated_at,
        }))
      : null;
    return h(
      "div",
      { class: "section card announce-card" },
      h("div", { class: "card-head announce-head" }, h("h3", null, "Pengumuman"), h("span", { class: "badge" + (a.active ? " in" : "") }, status)),
      h("p", { class: "muted lead" }, info),
      preview,
      btn(a.body.trim() ? "Atur pengumuman" : "Buat pengumuman", {
        cls: "ghost block announce-edit", icon: "megaphone", onclick: () => openAnnouncementSheet(a),
      }),
    );
  }

  /** Sheet aksi per siswa: tombol jadi lega dan daftar tetap ringkas. */
  function openStudentActions(s: AdminStudent): void {
    const m = openSheet({ label: "Aksi untuk " + s.name });
    const close = (): void => m.close();
    const reset = btn("Reset password", {
      cls: "blue block", icon: "qr", title: "Buat QR reset password",
      onclick: () => { close(); void openResetQr(s); },
    });
    if (s.disabled) {
      reset.disabled = true;
      reset.title = "Nyalakan akun dulu untuk reset password";
    }
    m.card.append(
      sheetHead({
        title: s.name,
        subtitle: "@" + s.username + " · " + statusOf(s),
        lead: h(
          "div",
          { class: "av-wrap" },
          avatar(s.name, true),
          h("span", { class: "state " + (s.disabled ? "off" : s.pending ? "wait" : "ok") }),
        ),
        onClose: close,
      }),
      h(
        "div",
        { class: "sa-list" },
        reset,
        s.disabled
          ? btn("Aktifkan akun", {
              cls: "mint block", icon: "power", title: "Nyalakan akun supaya bisa login lagi",
              onclick: () => { close(); void act(() => call("admin_set_disabled", { p_student: s.id, p_disabled: false }), "Akun diaktifkan"); },
            })
          : btn("Nonaktifkan akun", {
              cls: "amber block", icon: "power", title: "Putus sesi HP dan blokir login sementara",
              onclick: async () => {
                const yes = await confirmDialog(
                  `${s.name} akan keluar dari HP-nya dan tidak bisa login. Teman masih bisa mengirim chat ke akun ini.`,
                  { title: "Nonaktifkan akun?", ok: "Nonaktifkan", danger: true },
                );
                if (!yes) return;
                close();
                await act(() => call("admin_set_disabled", { p_student: s.id, p_disabled: true }), "Akun dinonaktifkan");
              },
            }),
        btn("Hapus siswa", {
          cls: "red block", icon: "trash",
          onclick: async () => {
            const yes = await confirmDialog(`${s.name} dan semua chatnya akan dihapus.`, {
              title: "Hapus siswa?",
              ok: "Hapus",
              danger: true,
            });
            if (!yes) return;
            close();
            await act(() => call("admin_delete_student", { p_student: s.id }), "Siswa dihapus");
          },
        }),
      ),
    );
  }

  const list = h("div");
  function drawStudents(): void {
    const f = students.filter(
      (s) =>
        matchFilter(s, filter) &&
        (s.name + " " + s.username).toLowerCase().includes(query.toLowerCase()),
    );
    setChildren(
      list,
      f.length
        ? f.map((s) => {
            const more = btn("Aksi", {
              cls: "ghost small icononly", icon: "more", title: "Aksi untuk " + s.name,
              onclick: () => openStudentActions(s),
            });
            more.setAttribute("aria-label", "Aksi untuk " + s.name);
            return h(
              "div",
              { class: "srow" },
              h(
                "div",
                { class: "av-wrap" },
                avatar(s.name, true),
                h("span", {
                  class: "state " + (s.disabled ? "off" : s.pending ? "wait" : "ok"),
                  role: "img",
                  "aria-label": statusOf(s),
                  title: statusOf(s),
                }),
              ),
              h("div", { class: "meta" }, h("b", null, s.name), h("small", null, "@" + s.username)),
              more,
            );
          })
        : emptyState("users", students.length ? "Tidak ketemu" : "Belum ada siswa", students.length ? "Coba kata kunci atau filter lain." : "Tambahkan siswa di atas."),
    );
  }

  function draw(d: Overview): void {
    students = d.students;
    const announcement: Announcement = d.announcement ?? {
      enabled: false, active: false, title: "", body: "", mode: "daily", ends_at: null, updated_at: "",
    };
    const names = h("textarea", { class: "textarea", placeholder: "Satu nama per baris:\nBudi Santoso\nSiti Aminah", "aria-label": "Daftar nama siswa" });
    const add = btn("Buat akun", { cls: "pink block", icon: "plus" });
    add.addEventListener("click", async () => {
      const lines = names.value.split("\n").map((s) => s.trim()).filter(Boolean);
      if (!lines.length) return toast("Isi nama dulu", "bad");
      add.disabled = true;
      try {
        const rows = await call<Cred[]>("admin_add_students", { p_names: lines });
        names.value = "";
        showCreds(rows);
        await load();
      } catch (e) {
        toast(errMsg(e), "bad");
      }
      add.disabled = false;
    });

    const stat = (n: number, label: string) => h("div", { class: "stat" }, h("b", null, n), label);

    const search = h("input", {
      class: "input", type: "search", placeholder: "Cari siswa", "aria-label": "Cari siswa",
      value: query, oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; drawStudents(); },
    });

    const FILTERS: [Filter, string][] = [["all", "Semua"], ["active", "Aktif"], ["pending", "Belum aktif"], ["off", "Nonaktif"]];
    const total = (k: Filter): number => students.filter((s) => matchFilter(s, k)).length;
    const chips: [Filter, HTMLButtonElement][] = [];
    for (const [key, label] of FILTERS) {
      const n = total(key);
      const b = h(
        "button",
        {
          class: "filter" + (filter === key ? " on" : ""), type: "button", "aria-pressed": String(filter === key),
          onclick: () => {
            filter = key;
            for (const [k, el] of chips) {
              el.classList.toggle("on", k === key);
              el.setAttribute("aria-pressed", String(k === key));
            }
            drawStudents();
          },
        },
        key === "all" ? null : h("span", { class: "sd " + (key === "active" ? "ok" : key === "off" ? "off" : "wait"), "aria-hidden": "true" }),
        label,
        h("span", { class: "n" + (n === 0 ? " zero" : "") }, n),
      );
      chips.push([key, b]);
    }
    const tools = h(
      "div",
      { class: "tools", "data-tour": "admin-search" },
      search,
      h("div", { class: "filterbar" }, h("div", { class: "filters home-filters", role: "group", "aria-label": "Saring siswa" }, ...chips.map(([, el]) => el))),
    );

    setChildren(
      body,
      h("div", { class: "stats", "data-tour": "admin-stats" }, stat(d.stats.students, "Siswa"), stat(d.stats.conversations, "Percakapan"), stat(d.stats.messages, "Pesan")),
      h(
        "div",
        { class: "section card", "data-tour": "admin-add" },
        h("h3", null, "Tambah siswa"),
        h("p", { class: "muted lead" }, "Username dan password dibuat otomatis."),
        names,
        h("div", { class: "gap" }),
        add,
      ),
      announcementCard(announcement),
      h("div", { class: "section" }, h("h3", null, "Daftar siswa"), tools, list),
      h("div", { class: "gap-lg" }),
    );
    drawStudents();
  }

  try {
    await load();
    if (state.view === "admin") tourOnce(TOUR_KEYS.admin, ADMIN_TOUR);
  } catch (e) {
    toast(errMsg(e), "bad");
  }
}
