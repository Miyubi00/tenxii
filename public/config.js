// Isi dua nilai ini dari Supabase: Project Settings > API
// (pakai "Project URL" dan key "anon" / "publishable". JANGAN pakai service_role!)
window.APP_CONFIG = {
  SUPABASE_URL: "https://xnrewbfgucixcugisoaa.supabase.co",
  SUPABASE_KEY: "sb_publishable_VAjeQc9dNYo4kjnxoNAOTw_PmuDGh6C",
  CLASS_NAME: "tenxii",   // ganti dengan nama kelasmu, mis. "XII IPA 2"
  VAPID_PUBLIC_KEY: "BHQ1Y6uXR5EqSQvnTNM3CEp5NYA41Xwsj_e8iBWC3LHGI7jh4_7ugTdHO6gafHe8yNkwuU9V1QganEH5ycK7ITM"    // opsional: isi dari `node scripts/generate-vapid.mjs` untuk notif saat browser ditutup
};
