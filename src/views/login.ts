import { cfg, ERR, errMsg, rpc } from "../api";
import { btn, h, mount, stopPoll } from "../dom";
import { icon } from "../icons";
import { openQrScanner } from "../scanner";
import { LS_TOKEN, state, store, views } from "../state";
import { TOUR_KEYS, tourOnce, type TourStep } from "../tour";
import type { LoginResult } from "../types";
import { passwordField } from "./common";

const LOGIN_TOUR: TourStep[] = [
  {
    icon: "mail",
    title: "Kenalan dulu, yuk",
    body: "AnonTalk tempat kirim pesan anonim ke teman sekelas. Nggak ada yang tahu siapa pengirimnya.",
  },
  {
    target: '[data-tour="login-fields"]',
    icon: "key",
    title: "Masuk pakai akun dari admin",
    body: "Isi username dan password awal dari admin kelas. Setelah masuk pertama kali, kamu wajib bikin password baru.",
  },
  {
    target: '[data-tour="login-qr"]',
    icon: "qr",
    title: "Lupa password?",
    body: "Minta admin bikin QR reset, lalu scan dari HP ini. QR cuma berlaku 3 menit.",
  },
  {
    icon: "lock",
    title: "Satu akun, satu perangkat",
    body: "Kalau akun masih aktif di perangkat lain, login akan ditolak. Minta admin reset password untuk memutus sesi lama.",
  },
];

export function brand(subtitle: string): HTMLElement {
  return h(
    "div",
    { class: "logo" },
    h("div", { class: "mark" }, icon("mail")),
    h("h1", null, "AnonTalk"),
    h("p", null, subtitle),
  );
}

export function viewLogin(msg?: string): void {
  stopPoll();
  state.view = "login";

  const err = h("div", { class: "err hidden", role: "alert" });
  const showError = (message: string, warning = false): void => {
    err.classList.toggle("warn", warning);
    if (warning) err.replaceChildren(icon("alert"), h("span", null, message));
    else err.textContent = message;
    err.classList.remove("hidden");
  };
  const user = h("input", {
    class: "input", id: "u", autocomplete: "username", autocapitalize: "none",
    autocorrect: "off", spellcheck: "false", placeholder: "contoh: budi", required: true,
  });
  const pass = passwordField("Password", "current-password", "password dari admin");
  const submit = btn("Masuk", { cls: "pink primary", type: "submit", icon: "logout" });
  const label = submit.querySelector("span")!;
  const qrBtn = h(
    "button",
    { class: "auth-alt", type: "button", onclick: () => openQrScanner() },
    icon("qr"),
    h("span", null, "Lupa password? Scan QR"),
  );
  qrBtn.dataset.tour = "login-qr";

  const form = h(
    "form",
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        err.classList.add("hidden");
        submit.disabled = true;
        label.textContent = "Memeriksa…";
        try {
          const r = await rpc<LoginResult>("app_login", { p_username: user.value, p_password: pass.input.value });
          if (!r.ok || !r.token || !r.me) {
            showError(ERR[r.error ?? ""] ?? "Login gagal.", r.error === "AKUN_SEDANG_AKTIF" || r.error === "AKUN_NONAKTIF");
            submit.disabled = false;
            label.textContent = "Masuk";
            return;
          }
          state.token = r.token;
          state.me = r.me;
          store.set(LS_TOKEN, r.token);
          await views.enter();
        } catch (ex) {
          showError(errMsg(ex));
          submit.disabled = false;
          label.textContent = "Masuk";
        }
      },
    },
    err,
    h(
      "div",
      { "data-tour": "login-fields" },
      h("label", { class: "field" }, h("span", null, "Username"), user),
      pass.el,
    ),
    submit,
  );

  mount(
    h(
      "div",
      { class: "center" },
      h(
        "div",
        { class: "wrap auth" },
        brand(`${cfg.CLASS_NAME ?? "Kelas"} · pesan anonim`),
        h(
          "div",
          { class: "card" },
          h("h2", { class: "auth-title" }, "Masuk ke akunmu"),
          msg ? h("div", { class: "err", role: "alert" }, msg) : null,
          form,
          qrBtn,
        ),
        h("p", { class: "auth-note" }, "Akun dari admin kelas."),
      ),
    ),
  );
  tourOnce(TOUR_KEYS.login, LOGIN_TOUR);
}
