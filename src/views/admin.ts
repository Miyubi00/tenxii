import { call, errMsg } from "../api";
import { avatar, btn, confirmDialog, emptyState, h, loader, mount, setChildren, stopPoll, toast } from "../dom";
import { icon } from "../icons";
import { state } from "../state";
import { TOUR_KEYS, tourOnce, type TourStep } from "../tour";
import type { AdminStudent, Cred, Overview, ResetStart, ResetState } from "../types";
import { topbar } from "./common";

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
    body: "Cari siswa, atau saring yang Aktif dan Belum aktif. Tombol Reset membuat QR untuk memutus sesi lama saat siswa minta reset password.",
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

function modal(label: string, ...content: (HTMLElement | null)[]): { sheet: HTMLElement; close: () => void } {
  const close = (): void => sheet.remove();
  const sheet = h(
    "div",
    { class: "sheet", onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h("div", { class: "card scroll", role: "dialog", "aria-modal": "true", "aria-label": label }, ...content),
  );
  document.body.append(sheet);
  return { sheet, close };
}

function showCreds(rows: Cred[]): void {
  const url = location.href.split("#")[0];
  const text = rows.map((r) => `${r.name}\nUsername: ${r.username}\nPassword awal: ${r.password}`).join("\n\n");
  const m = modal(
    "Akun berhasil dibuat",
    h("h3", null, "Akun berhasil dibuat"),
    h("p", { class: "muted lead" }, "Password awal hanya tampil sekali."),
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
              h("td", { class: "mono", "data-label": "Password" }, h("span", null, r.password)),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "actions wrap" },
      btn("Salin semua", { cls: "pink small grow", icon: "copy", onclick: () => copy(`AnonTalk: ${url}\n\n${text}`) }),
      btn("Unduh CSV", { cls: "ghost small grow", icon: "download", onclick: () => downloadCsv(rows) }),
      btn("Tutup", { cls: "ghost small grow", icon: "x", onclick: () => m.close() }),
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
  const again = btn("Buat QR baru", { cls: "blue small hidden grow", icon: "refresh" });
  const m = modal(
    "QR reset password",
    h("h3", null, "Reset password " + s.name),
    h("p", { class: "muted lead" }, "Scan dalam 3 menit."),
    qrBox,
    bar,
    note,
    h("div", { class: "actions wrap" }, again, btn("Tutup", { cls: "ghost small grow", icon: "x", onclick: () => stop() })),
  );

  let timers: number[] = [];
  const stop = (): void => {
    timers.forEach((t) => window.clearInterval(t));
    timers = [];
    m.close();
  };
  const clearTimers = (): void => {
    timers.forEach((t) => window.clearInterval(t));
    timers = [];
  };
  m.sheet.addEventListener("click", (e) => { if (e.target === m.sheet) clearTimers(); });

  const run = async (): Promise<void> => {
    clearTimers();
    again.classList.add("hidden");
    qrBox.classList.remove("dim");
    barFill.style.width = "100%";
    setChildren(qrBox, loader());
    say("");
    let r: ResetStart;
    try {
      r = await call<ResetStart>("admin_start_reset", { p_student: s.id });
    } catch (e) {
      setChildren(qrBox);
      say(errMsg(e), "bad");
      again.classList.remove("hidden");
      return;
    }
    const { renderSVG } = await import("uqr");
    const link = location.href.split("#")[0] + "#/reset/" + r.token;
    qrBox.innerHTML = renderSVG(link, { ecc: "M", border: 2, blackColor: "#1c1b33", whiteColor: "#ffffff" });

    const deadline = Date.now() + r.expires_in * 1000;
    let finished = false;
    const end = (text: string, ok: boolean): void => {
      finished = true;
      clearTimers();
      barFill.style.width = ok ? "100%" : "0%";
      say(text, ok ? "ok" : "bad");
      if (!ok) { qrBox.classList.add("dim"); again.classList.remove("hidden"); }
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
    const countdown = window.setInterval(updateCountdown, 1000);

    const status = window.setInterval(async () => {
      if (finished) return;
      try {
        const st = await call<{ state: ResetState }>("admin_reset_status", { p_reset: r.token });
        if (finished) return;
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
    // jendela ditutup lewat tombol "Tutup" atau klik di luar; setelahnya status berhenti
    const watcher = window.setInterval(() => { if (!document.body.contains(m.sheet)) clearTimers(); }, 1000);
    timers.push(watcher);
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
  mount(topbar("Panel Admin", refresh), body);

  let students: AdminStudent[] = [];
  let query = "";
  type Filter = "all" | "active" | "pending";
  let filter: Filter = "all";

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

  const list = h("div");
  function drawStudents(): void {
    const f = students.filter(
      (s) =>
        (filter === "all" || (filter === "pending") === s.pending) &&
        (s.name + " " + s.username).toLowerCase().includes(query.toLowerCase()),
    );
    setChildren(
      list,
      f.length
        ? f.map((s) =>
            h(
              "div",
              { class: "srow" },
              h(
                "div",
                { class: "av-wrap" },
                avatar(s.name, true),
                h("span", {
                  class: "state " + (s.pending ? "wait" : "ok"),
                  role: "img",
                  "aria-label": s.pending ? "Belum aktif" : "Aktif",
                  title: s.pending ? "Belum aktif" : "Aktif",
                }),
              ),
              h("div", { class: "meta" }, h("b", null, s.name), h("small", null, "@" + s.username)),
              h(
                "div",
                { class: "acts" },
                btn("Reset", { cls: "blue small", icon: "qr", title: "Buat QR reset password", onclick: () => void openResetQr(s) }),
                btn("Hapus", {
                  cls: "red small", icon: "trash",
                  onclick: async () => {
                    const yes = await confirmDialog(`${s.name} dan semua chatnya akan dihapus.`, {
                      title: "Hapus siswa?",
                      ok: "Hapus",
                      danger: true,
                    });
                    if (yes) await act(() => call("admin_delete_student", { p_student: s.id }), "Siswa dihapus");
                  },
                }),
              ),
            ),
          )
        : emptyState("users", students.length ? "Tidak ketemu" : "Belum ada siswa", students.length ? "Coba kata kunci atau filter lain." : "Tambahkan siswa di atas."),
    );
  }

  function draw(d: Overview): void {
    students = d.students;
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

    const FILTERS: [Filter, string][] = [["all", "Semua"], ["active", "Aktif"], ["pending", "Belum aktif"]];
    const total = (k: Filter): number => students.filter((s) => k === "all" || (k === "pending") === s.pending).length;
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
        key === "all" ? null : h("span", { class: "sd " + (key === "active" ? "ok" : "wait"), "aria-hidden": "true" }),
        label,
        h("span", { class: "n" + (n === 0 ? " zero" : "") }, n),
      );
      chips.push([key, b]);
    }
    const tools = h(
      "div",
      { class: "tools", "data-tour": "admin-search" },
      search,
      h("div", { class: "filterbar" }, h("div", { class: "filters", role: "group", "aria-label": "Saring siswa" }, ...chips.map(([, el]) => el))),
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
