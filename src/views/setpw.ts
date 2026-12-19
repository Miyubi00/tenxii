import { call } from "../api";
import { h, mount, stopPoll, toast } from "../dom";
import { icon } from "../icons";
import { state, views } from "../state";
import { confirmLogout, newPasswordForm } from "./common";

/** Layar wajib setelah login pertama: ganti password awal sebelum masuk ke halaman utama. */
export function viewSetPassword(): void {
  stopPoll();
  state.view = "setpw";
  const name = state.me?.name.split(" ")[0] ?? "";

  const form = newPasswordForm("Simpan dan lanjut", async (password) => {
    await call("app_set_password", { p_new: password });
    if (state.me) state.me.must_change = false;
    toast("Password berhasil diganti", "good");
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
          h(
            "div",
            { class: "card-head" },
            h("div", { class: "step-ic" }, icon("lock")),
            h(
              "button",
              {
                class: "iconbtn danger", type: "button", "aria-label": "Keluar", title: "Keluar",
                onclick: () => void confirmLogout(),
              },
              icon("logout"),
            ),
          ),
          h("h2", { class: "title" }, `Halo ${name}, buat password baru`),
          h("p", { class: "muted lead" }, "Ganti password awal dari admin."),
          form,
        ),
      ),
    ),
  );
}
