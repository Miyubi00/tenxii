import { rpc } from "../api";
import { avatar, btn, confirmDialog, h, openSheet, sheetHead, stopPoll } from "../dom";
import { clearAllDrafts } from "../draft";
import { icon, type IconName } from "../icons";
import { detachPushOnLogout } from "../push";
import { LS_TOKEN, state, store, views } from "../state";

export function logout(expired = false): void {
  const token = state.token;
  // Lepas langganan push & hapus sesi di server (termasuk saat kedaluwarsa) supaya
  // perangkat lama tidak menerima notif dan tidak memblokir login berikutnya.
  if (token) {
    void detachPushOnLogout(token).finally(() => {
      rpc("app_logout", { p_token: token }).catch(() => undefined);
    });
  }
  stopPoll();
  clearAllDrafts();
  state.token = null;
  state.me = null;
  state.inboxFilter = "all";
  state.inboxQuery = "";
  state.pickFilter = "all";
  state.pickQuery = "";
  store.del(LS_TOKEN);
  document.title = "AnonTalk";
  views.login(expired ? "Sesi habis, silakan login lagi." : undefined);
}

export async function confirmLogout(): Promise<void> {
  const yes = await confirmDialog("Yakin mau keluar? Kamu perlu login lagi untuk membuka chat.", {
    title: "Keluar dari akun?",
    ok: "Keluar",
    danger: true,
  });
  if (yes) logout();
}

export function topbar(title: string, ...extra: (HTMLElement | null)[]): HTMLElement {
  return h(
    "div",
    { class: "topbar" },
    h(
      "button",
      { class: "avbtn", type: "button", "aria-label": "Akun saya", title: "Akun saya", "aria-haspopup": "dialog", onclick: openAccount },
      avatar(state.me?.name ?? "?", true),
    ),
    h("h2", null, title),
    ...extra,
  );
}

function openAccount(): void {
  const me = state.me;
  if (!me) return;
  const m = openSheet({ label: "Akun saya" });
  m.card.append(
    sheetHead({ title: me.name, subtitle: "Akun yang sedang dipakai", lead: avatar(me.name), onClose: () => m.close() }),
    btn("Keluar", {
      cls: "block av-out",
      icon: "logout",
      onclick: () => {
        m.close(); // tutup panel akun dulu, baru konfirmasi
        void confirmLogout();
      },
    }),
  );
}

export function viewSwitch(iconName: IconName, title: string, onclick: () => void): HTMLButtonElement {
  return h(
    "button",
    { class: "view-switch", type: "button", title, "aria-label": title, onclick },
    icon(iconName),
  );
}

/** Kolom password dengan tombol tampil/sembunyikan. */
export function passwordField(label: string, autocomplete: string, placeholder = ""): { el: HTMLElement; input: HTMLInputElement } {
  const input = h("input", {
    class: "input", type: "password", autocomplete, placeholder, required: true,
    autocapitalize: "none", autocorrect: "off", spellcheck: "false",
  });
  const eye = h("button", { class: "eye", type: "button", "aria-label": "Tampilkan password", "aria-pressed": "false" }, icon("eye"));
  eye.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.setAttribute("aria-pressed", String(show));
    eye.setAttribute("aria-label", show ? "Sembunyikan password" : "Tampilkan password");
    eye.replaceChildren(icon(show ? "eyeOff" : "eye"));
  });
  const el = h("label", { class: "field" }, h("span", null, label), h("div", { class: "pw" }, input, eye));
  return { el, input };
}

export const PASSWORD_MIN = 8;

export interface PasswordChecks {
  length: boolean;
  upper: boolean;
  digit: boolean;
  symbol: boolean;
}

export function passwordChecks(pw: string): PasswordChecks {
  return {
    length: Array.from(pw).length >= PASSWORD_MIN,
    upper: /[A-Z]/.test(pw),
    digit: /[0-9]/.test(pw),
    symbol: /[^A-Za-z0-9\s]/.test(pw),
  };
}

export function passwordProblem(pw: string): string | null {
  const c = passwordChecks(pw);
  if (!c.length) return `Password minimal ${PASSWORD_MIN} karakter.`;
  if (!c.upper) return "Password harus memuat minimal satu huruf kapital (A-Z).";
  if (!c.digit) return "Password harus memuat minimal satu angka (0-9).";
  if (!c.symbol) return "Password harus memuat minimal satu karakter unik (mis. !@#).";
  return null;
}

let pwFormSeq = 0;

/**
 * Formulir "password baru + ulangi". Dipakai di layar ganti password pertama dan
 * layar reset lewat QR. onSubmit hanya dipanggil kalau input lolos pemeriksaan dasar.
 */
export function newPasswordForm(
  submitLabel: string,
  onSubmit: (password: string) => Promise<void>,
): HTMLFormElement {
  const seq = ++pwFormSeq;
  const rulesId = `pw-rules-${seq}`;
  const noteId = `pw-note-${seq}`;
  const err = h("div", { class: "err hidden", role: "alert" });
  const a = passwordField("Password baru", "new-password", "minimal 8 karakter");
  const b = passwordField("Ulangi password baru", "new-password", "ketik lagi");
  a.input.setAttribute("aria-describedby", `${rulesId} ${noteId}`);
  const submit = btn(submitLabel, { cls: "pink block", type: "submit", icon: "check" });
  const label = submit.querySelector("span")!;

  const rules: { key: keyof PasswordChecks; label: string }[] = [
    { key: "length", label: "Minimal 8 karakter" },
    { key: "upper", label: "Ada huruf kapital (A-Z)" },
    { key: "digit", label: "Ada angka (0-9)" },
    { key: "symbol", label: "Ada karakter unik (!@#)" },
  ];
  const ruleEls = rules.map((r) => {
    const state = h("span", { class: "sr-only" }, " (belum terpenuhi)");
    const li = h(
      "li",
      { class: "pw-rule" },
      h("span", { class: "pw-rule-ic", "aria-hidden": "true" }, icon("check")),
      h("span", null, r.label),
      state,
    );
    return { ...r, li, state };
  });
  const paintRules = (): void => {
    const c = passwordChecks(a.input.value);
    for (const r of ruleEls) {
      const ok = c[r.key];
      r.li.classList.toggle("ok", ok);
      r.state.textContent = ok ? " (terpenuhi)" : " (belum terpenuhi)";
    }
  };
  a.input.addEventListener("input", paintRules);
  paintRules();

  const show = (m: string): void => {
    err.textContent = m;
    err.classList.remove("hidden");
  };

  return h(
    "form",
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        err.classList.add("hidden");
        const problem = passwordProblem(a.input.value);
        if (problem) {
          paintRules();
          return show(problem);
        }
        if (a.input.value !== b.input.value) return show("Kedua password belum sama.");
        submit.disabled = true;
        label.textContent = "Menyimpan…";
        try {
          await onSubmit(a.input.value);
        } catch (ex) {
          show(ex instanceof Error ? ex.message : "Gagal menyimpan.");
          submit.disabled = false;
          label.textContent = submitLabel;
        }
      },
    },
    err,
    a.el,
    h("ul", { class: "pw-rules", id: rulesId, "aria-label": "Syarat password" }, ...ruleEls.map((r) => r.li)),
    b.el,
    h("p", { class: "hint-line", id: noteId }, "Tidak boleh sama dengan username."),
    submit,
  );
}
