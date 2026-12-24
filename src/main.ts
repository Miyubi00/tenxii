import "./style.css";
import { ApiError, call, errMsg, hooks, isConfigured } from "./api";
import { btn, h, mount } from "./dom";
import { applyDataEpoch } from "./epoch";
import { stopMusic } from "./music";
import { initNetBar } from "./netbar";
import { connectRealtime, disconnectRealtime, setRealtimeHandler } from "./realtime";
import { initPush, syncPushSubscription } from "./push";
import { canUseAdminChat, LS_TOKEN, state, store, views } from "./state";
import type { Me } from "./types";
import { viewAdmin } from "./views/admin";
import { viewChat } from "./views/chat";
import { logout } from "./views/common";
import { viewHome } from "./views/home";
import { viewLogin } from "./views/login";
import { viewReset } from "./views/reset";
import { viewSetPassword } from "./views/setpw";

const RESET_HASH = /^#\/reset\/([0-9a-f]{32})$/;
const CHAT_HASH = /^#\/chat\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const LOGIN_HASH = "#/login";
const SETPW_HASH = "#/ganti-password";
const ADMIN_HASH = "#/admin";
const INBOX_HASH = "#/pesan";
const NEW_HASH = "#/baru";

let loginNote: string | undefined;
let routeSeq = 0;
let lastRenderedHash = "";

function replaceRoute(hash: string): void {
  if (location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash);
  void route();
}

function goto(hash: string, replace = false): void {
  if (location.hash !== hash) {
    const url = location.pathname + location.search + hash;
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  }
  void route();
}

/** Satu pintu masuk layar: hash URL menentukan tampilan, jadi refresh tidak mental ke awal. */
async function route(): Promise<void> {
  const seq = ++routeSeq;
  const hash = location.hash;
  lastRenderedHash = hash;
  setRealtimeHandler(null);
  stopMusic(); // pindah layar: musik latar berhenti

  const reset = RESET_HASH.exec(hash);
  if (reset?.[1]) {
    disconnectRealtime();
    return void viewReset(reset[1]);
  }

  const token = state.token;
  if (!token) {
    disconnectRealtime();
    if (hash === LOGIN_HASH) {
      const note = loginNote;
      loginNote = undefined;
      viewLogin(note);
    } else {
      replaceRoute(LOGIN_HASH);
    }
    return;
  }
  connectRealtime(token);

  let me = state.me;
  if (!me) {
    try {
      me = await call<Me>("app_me");
      if (seq !== routeSeq) return;
      state.me = me;
    } catch (e) {
      if (seq !== routeSeq) return;
      // Hanya sesi yang benar-benar habis yang boleh mengeluarkan pengguna.
      // Gangguan jaringan/server sesaat tidak boleh menghapus token, karena sesi di server
      // masih aktif dan justru akan memblokir login berikutnya.
      if (e instanceof ApiError && e.code === "SESI_HABIS") {
        state.token = null;
        state.me = null;
        store.del(LS_TOKEN);
        loginNote = "Sesi habis, silakan login lagi.";
        replaceRoute(LOGIN_HASH);
        return;
      }
      mount(
        h(
          "div",
          { class: "center" },
          h(
            "div",
            { class: "card" },
            h("h2", null, "Tidak bisa memuat"),
            h("p", { class: "lead" }, errMsg(e)),
            btn("Coba lagi", { cls: "pink block", icon: "refresh", onclick: () => void route() }),
            h("p", { class: "muted fine" }, "Kamu tetap login. Tidak perlu masuk ulang."),
          ),
        ),
      );
      return;
    }
  }

  if (me.must_change) {
    if (hash === SETPW_HASH) return void viewSetPassword();
    return replaceRoute(SETPW_HASH);
  }

  if (me.is_admin) {
    if (hash === ADMIN_HASH) return void viewAdmin();
    if (!canUseAdminChat(me)) return replaceRoute(ADMIN_HASH);
  }

  if (hash === NEW_HASH) {
    state.tab = "new";
    void syncPushSubscription();
    return void viewHome();
  }
  if (hash === INBOX_HASH || hash === "" || hash === "#" || hash === "#/") {
    state.tab = "inbox";
    void syncPushSubscription();
    return void viewHome();
  }
  const chat = CHAT_HASH.exec(hash);
  if (chat?.[1]) {
    void syncPushSubscription();
    return void viewChat(chat[1].toLowerCase());
  }

  return replaceRoute(INBOX_HASH);
}

views.login = (msg?: string): void => {
  disconnectRealtime();
  setRealtimeHandler(null);
  state.token = null;
  state.me = null;
  store.del(LS_TOKEN);
  loginNote = msg;
  goto(LOGIN_HASH, true);
};
views.setpw = (): void => {
  if (state.me) state.me.must_change = true;
  goto(SETPW_HASH, true);
};
views.reset = (t: string): void => goto("#/reset/" + t, true);
views.home = (): void => {
  state.tab = "inbox";
  goto(INBOX_HASH, true);
};
views.chat = (id: string): void => goto("#/chat/" + id);
views.admin = (): void => goto(ADMIN_HASH, true);
views.enter = async (): Promise<void> => {
  if (!state.me) {
    try {
      state.me = await call<Me>("app_me");
    } catch {
      return;
    }
  }
  if (!state.me) return;
  if (state.me.must_change) goto(SETPW_HASH, true);
  else if (state.me.is_admin) goto(ADMIN_HASH, true);
  else goto(INBOX_HASH, true);
};

hooks.onExpired = () => logout(true);
hooks.onMustChange = () => views.setpw();

function onHistoryChange(): void {
  if (location.hash === lastRenderedHash) return;
  void route();
}
window.addEventListener("hashchange", onHistoryChange);
window.addEventListener("popstate", onHistoryChange);

async function init(): Promise<void> {
  if (!isConfigured()) {
    mount(
      h(
        "div",
        { class: "center" },
        h(
          "div",
          { class: "card" },
          h("h2", null, "Belum dikonfigurasi"),
          h("p", { class: "lead" }, "Buka file config.js lalu isi SUPABASE_URL dan SUPABASE_KEY (lihat README)."),
        ),
      ),
    );
    return;
  }

  applyDataEpoch(); // database di-reset? bersihkan catatan lokal lama (sekali)
  initNetBar();
  initPush((convId) => {
    if (convId) views.chat(convId);
    else views.home();
  });
  state.token = store.get(LS_TOKEN);
  await route();
}

void init();
