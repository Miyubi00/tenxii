import { ERR, errMsg, rpc } from "../api";
import { btn, h, loader, mount, stopPoll, toast } from "../dom";
import { icon } from "../icons";
import { LS_TOKEN, SS_RESET, session, state, store, views } from "../state";
import type { LoginResult, ResetPeek } from "../types";
import { newPasswordForm } from "./common";

interface Claim { token: string; claim: string; name: string; until: number }

function readClaim(token: string): Claim | null {
  try {
    const c = JSON.parse(session.get(SS_RESET) ?? "null") as Claim | null;
    return c && c.token === token && c.until > Date.now() ? c : null;
  } catch {
    return null;
  }
}

function clearHash(): void {
  history.replaceState(null, "", location.pathname + location.search);
}

function errorScreen(message: string): void {
  mount(
    h(
      "div",
      { class: "center" },
      h(
        "div",
        { class: "wrap" },
        h(
          "div",
          { class: "card empty" },
          h("div", { class: "ei bad" }, icon("alert")),
          h("h3", null, "QR tidak bisa dipakai"),
          h("p", { class: "muted" }, message),
          btn("Ke halaman login", { cls: "mint", icon: "back", onclick: () => { clearHash(); session.del(SS_RESET); views.login(); } }),
        ),
      ),
    ),
  );
}

/** Halaman yang terbuka setelah siswa men-scan QR dari admin. */
export async function viewReset(token: string): Promise<void> {
  stopPoll();
  state.view = "reset";
  mount(h("div", { class: "center" }, loader()));

  let c = readClaim(token);
  if (!c) {
    try {
      const p = await rpc<ResetPeek>("reset_peek", { p_token: token });
      c = { token, claim: p.claim, name: p.name, until: Date.now() + p.seconds * 1000 };
      session.set(SS_RESET, JSON.stringify(c));
    } catch (e) {
      return errorScreen(errMsg(e));
    }
  }
  const claim = c;

  const clock = h("b", null, "");
  const timer = h("div", { class: "timer-pill", role: "timer", "aria-label": "Sisa waktu" }, "Sisa ", clock);
  const paint = (): void => {
    const left = Math.max(0, Math.round((claim.until - Date.now()) / 1000));
    clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (left === 0) {
      window.clearInterval(tick);
      errorScreen(ERR["QR_KEDALUWARSA"] ?? "QR kedaluwarsa.");
    }
  };
  const tick = window.setInterval(paint, 500);
  paint();

  const form = newPasswordForm("Simpan password baru", async (password) => {
    const r = await rpc<LoginResult>("reset_apply", { p_token: token, p_claim: claim.claim, p_new: password });
    window.clearInterval(tick);
    if (!r.ok || !r.token || !r.me) throw new Error("Gagal mereset password.");
    session.del(SS_RESET);
    clearHash();
    state.token = r.token;
    state.me = r.me;
    store.set(LS_TOKEN, r.token);
    toast("Password baru tersimpan", "good");
    await views.enter();
  });

  mount(
    h(
      "div",
      { class: "center" },
      h(
        "div",
        { class: "wrap" },
        h(
          "div",
          { class: "card" },
          h("div", { class: "card-head" }, h("div", { class: "step-ic" }, icon("key")), timer),
          h("h2", { class: "title" }, "Buat password baru"),
          h("p", { class: "muted lead" }, "Untuk akun ", h("b", null, claim.name), "."),
          form,
        ),
      ),
    ),
  );
}
