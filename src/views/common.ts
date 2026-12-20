import { rpc } from "../api";
import { avatar, btn, confirmDialog, h, stopPoll } from "../dom";
import { clearAllDrafts } from "../draft";
import { icon } from "../icons";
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
    avatar(state.me?.name ?? "?", true),
    h("h2", null, title),
    ...extra,
    h(
      "button",
      {
        class: "iconbtn danger", type: "button", "aria-label": "Keluar dari akun", title: "Keluar",
        onclick: () => void confirmLogout(),
      },
      icon("logout"),
    ),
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

/**
 * Formulir "password baru + ulangi". Dipakai di layar ganti password pertama dan
 * layar reset lewat QR. onSubmit hanya dipanggil kalau input lolos pemeriksaan dasar.
 */
export function newPasswordForm(
  submitLabel: string,
  onSubmit: (password: string) => Promise<void>,
): HTMLFormElement {
  const err = h("div", { class: "err hidden", role: "alert" });
  const a = passwordField("Password baru", "new-password", "minimal 6 karakter");
  const b = passwordField("Ulangi password baru", "new-password", "ketik lagi");
  const submit = btn(submitLabel, { cls: "pink block", type: "submit", icon: "check" });
  const label = submit.querySelector("span")!;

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
        if (a.input.value.length < 6) return show("Password minimal 6 karakter.");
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
    b.el,
    h("p", { class: "hint-line" }, "Minimal 6 karakter dan tidak boleh sama dengan username."),
    submit,
  );
}
