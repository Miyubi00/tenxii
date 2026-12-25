# AnonTalk: pesan anonim 2 arah untuk satu kelas

Website ringan (TypeScript + Vite, tanpa framework) dengan Supabase sebagai backend. Gratis: Supabase free plan + hosting statis (Netlify / Cloudflare Pages / Vercel / GitHub Pages).

## Alur pemakaian
1. **Admin** menempel daftar nama siswa. Sistem membuat **username + password awal** otomatis.
2. **Siswa** login memakai itu. Satu akun hanya bisa login di **satu perangkat**; kalau akun masih aktif di perangkat lain, login ditolak dengan peringatan agar siswa minta admin reset password lewat QR. Saat **pertama kali masuk, wajib membuat password baru** dulu, baru masuk halaman utama.
3. Siswa A mengirim pesan ke B. B melihat pengirim sebagai julukan acak (mis. "Panda Rahasia"). B bisa membalas, A menerima balasannya, dan tidak ada yang tahu identitas lawan bicaranya. Tekan ikon bintang di header chat untuk menandai percakapan sebagai **Favorit**; di tab **Pesan** tersedia filter **Favorit** dan percakapan favorit diberi ikon bintang.
4. **Lupa password?** Siswa minta admin. Admin cari nama siswa, tekan **Reset**, muncul **QR**. Siswa scan QR itu dengan kamera HP **dalam 3 menit**, lalu membuat password baru sendiri. Admin tidak pernah tahu password siswa.
5. **Pertama kali buka?** Muncul tur singkat yang bisa dilewati: cara masuk, reset lewat QR, aturan satu akun satu perangkat, lalu panduan singkat halaman Pesan/Kirim Baru atau panel admin. Tur hanya muncul sekali per browser.
6. **Ada info penting?** Admin bisa memasang **pengumuman** di halaman Pesan: sebagai popup yang muncul sekali sehari per siswa, atau banner yang selalu tampil. Contoh: "Web akan berakhir 19 Des 2027". Pengumuman bisa diberi tanggal berakhir atau ditampilkan tanpa batas waktu.
7. **Admin ikut chat?** Admin yang diberi izin `can_anon_chat` lewat SQL bisa berpindah dari **Panel Admin** ke halaman **Pesan** dengan tombol switch di bagian atas. Ia bisa memilih siswa dan memulai percakapan; siswa melihat admin sebagai julukan anonim biasa dan bisa membalas. Siswa tidak bisa memulai chat ke admin, dan admin lain tanpa izin tetap hanya melihat Panel Admin.

## Story gabungan (pesan ditandai)
Di chat: ikon share > pilih pesan > **Tandai**. Ulangi di percakapan lain, lalu buka ikon penanda di halaman utama > **Buat gambar**. Database yang sudah berjalan cukup menjalankan `supabase/tandai-pesan.sql` sekali di SQL Editor.

## Setup (±10 menit)

### 1. Supabase
1. Daftar di https://supabase.com, **New project** (region Singapore), tunggu selesai.
2. **SQL Editor > New query**, tempel seluruh isi `supabase/schema.sql`, klik **Run**. Skema ini sekaligus mengatur Supabase Realtime (channel privat per sesi + izin baca); tidak perlu mengubah apa pun di menu Realtime dashboard.
3. **Project baru**: query baru, jalankan (ganti password, minimal 8 karakter):
   ```sql
   select public.bootstrap_admin('PASSWORD-ADMIN-KAMU');
   ```
   Opsional, agar admin utama bisa ikut memakai halaman Pesan (default-nya mati):
   ```sql
   update public.students set can_anon_chat = true where username = 'admin';
   ```
   Ganti `true` menjadi `false` untuk mencabut izin. Hanya admin dengan flag ini yang melihat tombol switch **Admin ↔ Pesan**.
4. **Project Settings > API**: salin **Project URL** dan key **anon / publishable**.

### Sudah pernah memakai versi sebelumnya (login dengan PIN)?
Cukup jalankan `supabase/schema.sql` yang baru di SQL Editor. Skemanya otomatis meng-upgrade: data siswa dan pesan tetap aman, password admin tetap, dan siswa lama diminta mengganti password saat login berikutnya (PIN lama dipakai sebagai password awal). Sesi ganda dari versi lama dirapikan menjadi satu sesi terbaru per siswa. Versi ini juga menambahkan Realtime; setelah menjalankan ulang skema, muat ulang tab yang masih terbuka. Aman dijalankan berulang kali.

### 2. Isi config
Edit `public/config.js` (atau `dist/config.js` kalau sudah build):
```js
SUPABASE_URL: "https://abcdxyz.supabase.co",
SUPABASE_KEY: "eyJ... atau sb_publishable_...",
CLASS_NAME: "XII IPA 2"
```
Jangan pernah memakai key `service_role`.

### 3. Build (Node.js 22+)
```
npm install
npm run dev      # mode pengembangan
npm run build    # cek tipe TypeScript + hasilkan folder dist/
```
Folder `dist/` sudah ikut di zip. Kalau tidak mau memasang Node.js, cukup isi `dist/config.js` lalu deploy `dist/` apa adanya.

### 4. Deploy gratis
- **Netlify**: https://app.netlify.com/drop, seret folder `dist`.
- Alternatif: Cloudflare Pages / Vercel (build `npm run build`, output `dist`) atau GitHub Pages.
- File `dist/_headers` otomatis dipakai Netlify dan Cloudflare untuk cache aset.

### 4b. Cegah project Supabase di-pause (opsional)
Supabase gratis mem-pause project setelah 7 hari tanpa permintaan. Workflow `.github/workflows/keep-supabase-awake.yml` mengirim satu permintaan ke database setiap Senin, Rabu, dan Jumat.

1. Buka repo di GitHub: **Settings > Secrets and variables > Actions > New repository secret**.
2. Tambah `SUPABASE_ANON_KEY` dengan key anon/publishable dari `config.js` milik project **production** (`xnrewbfgucixcugisoaa`). Jangan pakai `service_role`.
3. Tambah `SUPABASE_URL` kalau ingin menjaga project lain, mis. sandbox `obaoqzyaaqrghrzkxrnk`.
4. Uji lewat tab **Actions > Keep Supabase awake > Run workflow**.

Catatan: GitHub mematikan jadwal otomatis kalau repo tidak ada aktivitas selama 60 hari. Buka tab Actions sekali untuk menyalakannya lagi.

### 5. Aktifkan Web Push (opsional — notif saat browser ditutup)
App ini sudah mendukung PWA + Web Push (`manifest.webmanifest`, `sw.js`, `src/push.ts`, dan Edge Function `supabase/functions/send-push`). Supaya notifikasi tetap masuk saat tab/browser ditutup:

1. Pastikan `supabase/schema.sql` terbaru sudah dijalankan di SQL Editor.
2. Buat kunci VAPID dan secret webhook:
   ```
   node scripts/generate-vapid.mjs
   ```
3. Isi `VAPID_PUBLIC_KEY` yang keluar ke `public/config.js` (atau `dist/config.js`), lalu rebuild/deploy frontend. **Jangan pernah menaruh `VAPID_PRIVATE_KEY` di frontend atau git.**
4. Login Supabase CLI lalu deploy Edge Function dan secret-nya:
   ```
   supabase login
   supabase link --project-ref <PROJECT_REF>
   supabase secrets set VAPID_PUBLIC_KEY="..." VAPID_PRIVATE_KEY="..." VAPID_SUBJECT="mailto:admin@example.com" PUSH_WEBHOOK_SECRET="..."
   supabase functions deploy send-push --no-verify-jwt
   ```
   (`--no-verify-jwt` dipakai karena fungsi ini diverifikasi dengan header `x-push-secret`.)
5. Hubungkan trigger database ke Edge Function lewat **SQL Editor**:
   ```sql
   select public.configure_push(
     'https://<PROJECT_REF>.supabase.co/functions/v1/send-push',
     '<PUSH_WEBHOOK_SECRET>'
   );
   ```
6. Siswa cukup menekan ikon **lonceng** di halaman Pesan → **Aktifkan notifikasi**.
   - **Android Chrome & desktop**: langsung jalan.
   - **iPhone/iPad (iOS 16.4+)**: wajib tekan **Share → Add to Home Screen** dulu, lalu buka AnonTalk dari ikon layar utama dan tekan lonceng.
   - **Brave**: push dimatikan secara bawaan. Siswa pengguna Brave perlu membuka `brave://settings/privacy`, mengaktifkan **Use Google Services for Push Messaging**, lalu restart Brave (tidak jalan di Private Window).
   - **Browser dalam aplikasi** (Instagram, WhatsApp, TikTok, dll.): tidak mendukung push. Aplikasi menampilkan tombol **Salin link** supaya dibuka di Chrome/Safari.
   - **iOS di bawah 16.4**: tidak ada Web Push; aplikasi menampilkan petunjuk memperbarui iOS.
   - **HP Xiaomi/Oppo/Vivo/Realme**: matikan penghemat baterai untuk browsernya agar notif tidak telat.
   - **Privasi**: saat ada pesan anonim masuk, judul notifikasi memakai **julukan** (tidak pernah nama asli pengirim). Saat logout atau reset QR, langganan push perangkat lama ikut terhapus otomatis.

### 6. Pakai
1. Buka website **lewat alamat aslinya** (bukan localhost), login `admin`.
2. **Tambah siswa**: tempel nama (satu per baris), klik **Buat akun**. Salin atau unduh CSV daftar username + password awal, lalu bagikan ke siswa. Password awal hanya tampil sekali.
3. **Reset password siswa**: cari namanya di daftar, klik **Reset**, tunjukkan QR ke siswa. Layar admin menampilkan status: menunggu scan, sudah di-scan, selesai.
4. **Nonaktifkan / aktifkan akun**: klik **Nonaktifkan** di daftar siswa. Siswa langsung keluar dari HP-nya dan tidak bisa login. Teman masih bisa mengirim chat ke akun itu. QR reset ditolak selama akun nonaktif; klik **Aktifkan** dulu untuk menyalakan lagi.
5. **Pengumuman**: di kartu **Pengumuman**, klik **Buat pengumuman**, isi pengumuman (maks. 300 karakter), pilih cara tampil, atur tanggal berakhir bila perlu, lalu klik **Tayangkan**. Klik **Atur pengumuman** untuk mengubah (**Simpan**) atau menyembunyikan (**Matikan**).

> QR berisi alamat website tempat admin membuka panel. Kalau admin membuka dari `localhost`, QR akan mengarah ke localhost dan tidak bisa dibuka HP siswa.

## Pengumuman dari admin
- **Sekali sehari**: popup muncul saat siswa membuka halaman Pesan, sekali per hari per siswa. Jika admin mengubah isi lalu menyimpan, popup muncul lagi pada hari yang sama. Menutup popup dengan **Mengerti** atau tombol ✕ menandai pengumuman sudah dibaca.
- **Selalu tampil**: strip pengumuman muncul di bagian paling atas halaman Pesan dan tidak bisa ditutup siswa selama pengumuman aktif.
- **Tanggal berakhir**: pengumuman berlaku sampai akhir hari tanggal yang dipilih (zona waktu perangkat admin). Setelah lewat, pengumuman otomatis tidak tampil dan kartu admin berstatus **Kedaluwarsa**. Tekan tombol ikon reset di samping tanggal untuk mengosongkan dan berlaku tanpa batas.
- **Matikan**: menyembunyikan pengumuman dari siswa tanpa menghapus isi dan pengaturannya. Status di kartu admin menjadi **Nonaktif**.
- Pengumuman tidak butuh notifikasi push; hanya tampil saat siswa membuka halaman Pesan.

## Chat anonim untuk admin
- Izin diatur per akun admin lewat kolom `students.can_anon_chat`. Buka **SQL Editor**, lalu jalankan `update public.students set can_anon_chat = true where username = 'admin';` (sesuaikan username admin). Untuk mencabut, ganti `true` menjadi `false`.
- Admin berizin melihat tombol ikon pesan di Panel Admin (badge merah muncul saat ada pesan baru), dan tombol ikon perisai di halaman Pesan untuk kembali. Di halaman Pesan, admin memakai tab **Kirim Baru** untuk memilih siswa dan memulai chat, lalu membalas dari tab **Pesan** seperti siswa biasa.
- Admin berizin juga bisa mengaktifkan notifikasi push seperti siswa, supaya tahu saat ada balasan baru.
- Bagi siswa, admin berizin tampil sebagai julukan anonim biasa dan tidak bisa dibedakan dari pengirim anonim lain. Siswa juga tidak bisa memulai percakapan baru ke akun admin; percakapan hanya dimulai dari sisi admin.
- Izin juga dicek di server pada semua fungsi chat. Admin tanpa izin yang mencoba memanggil fungsi chat langsung akan ditolak, bukan hanya disembunyikan tombolnya di tampilan.

## Arsip percakapan oleh admin
- Di dalam chat, admin berizin melihat tombol ikon arsip di bilah atas. Tekan, lalu konfirmasi **Arsipkan**. Tindakan ini sepihak: siswa penerima tidak perlu setuju.
- Saat siswa penerima membuka percakapan yang diarsipkan, seluruh pesan disembunyikan, kolom ketik hilang, dan tampil tulisan **Chat diarsipkan**. Pesan lama tetap tersimpan di database, tetapi tidak dikirim ke sisi siswa dan siswa tidak bisa mengirim balasan (`app_post`/`app_react` ditolak).
- Di daftar Pesan siswa, percakapan arsip tetap terlihat dengan keterangan **Chat diarsipkan** dan tanpa jumlah belum dibaca.
- Admin masih bisa melihat isi percakapan arsip dan membuka arsip lewat tombol **Buka arsip** di banner chat. Setelah dibuka, siswa bisa melihat dan membalas lagi.
- Status disimpan di kolom `conversations.archived_at`; aksi admin memakai RPC `admin_archive_chat`. Sinyal Realtime `archive` membuat layar siswa yang sedang terbuka langsung berubah tanpa muat ulang.

## Musik latar dari admin
- Di dalam chat, admin berizin melihat tombol ikon musik. Tekan, tempel tautan **langsung ke file audio** (`https://…/lagu.mp3`, `.m4a`, `.ogg`), lalu **Simpan musik**. Tautan halaman YouTube atau Spotify tidak bisa dipakai.
- Siswa mendengar musik itu pelan (volume 22%, naik perlahan) saat membuka chat tersebut. Musik berulang dan berhenti sendiri saat siswa keluar dari chat.
- Siswa bisa mematikan musik lewat tombol **Matikan** di bar musik. Pilihan itu disimpan di perangkatnya, jadi musik tidak berbunyi lagi di chat mana pun sampai tombol **Putar** ditekan.
- Browser melarang suara tanpa sentuhan. Kalau musik tidak langsung bunyi saat chat dibuka dari tautan, siswa cukup menekan **Putar** sekali.
- Satu musik per percakapan, dan hanya admin yang bisa mengubahnya (`app_set_music`). Tautan disimpan di kolom `conversations.music_url`.

## Gaya story
Di sheet **Bagikan ke story** ada 3 gaya (Sticker, Catatan, Komik; pilihan terakhir diingat di perangkat), kolom **Nama di gambar** dan **Nama kelas** yang bisa diubah, serta opsi menyembunyikan keduanya. Tanda tangan di bawah nama kelas selalu bertuliskan "AnonTalk". Kode gambar ada di `src/share.ts`.

## Keamanan
- Password disimpan sebagai hash bcrypt. Admin tidak bisa melihatnya.
- Password baru minimal 8 karakter dan wajib memuat huruf kapital, angka, serta karakter unik (mis. `!@#`).
- Login dibatasi 8 kali salah per 10 menit per username.
- Satu akun hanya bisa login di satu perangkat. Sesi dianggap aktif jika aplikasi terlihat dalam 3 menit terakhir. Kalau perangkat lain masih aktif, login ditolak; kalau sesi sudah diam selama 3 menit, login baru otomatis menggantikan perangkat lama.
- Reset QR: token acak 128-bit, sekali pakai, hanya hash-nya disimpan di database. Berlaku 3 menit untuk di-scan. Setelah di-scan, hanya perangkat yang men-scan yang bisa melanjutkan (scan kedua dari perangkat lain ditolak) dan ada waktu 5 menit untuk mengetik password baru. Tautan memakai bagian `#` sehingga tidak ikut terkirim ke server hosting.
- Password lama tidak berubah sampai siswa benar-benar menyimpan password baru. Setelah reset, semua sesi lama siswa itu otomatis keluar.
- Database terkunci (RLS). Browser hanya bisa memanggil fungsi yang tidak pernah mengembalikan identitas pengirim ke penerima.
- Realtime memakai channel privat `session:<token>` dengan izin baca yang dicek ke tabel sesi. Sinyal yang dikirim hanya berisi ID percakapan (bukan isi pesan atau identitas), lalu data diambil lewat RPC.
- Batas 30 pesan per menit per siswa, maksimal 1000 karakter per pesan.
- Akses chat admin memakai flag `students.can_anon_chat` dan dicek di server melalui `_require_chat`. Admin tanpa izin tidak bisa membaca daftar siswa, inbox, percakapan, atau mengirim pesan lewat RPC chat.

### Soal anonimitas (jujur ya)
Anonim di antara siswa, bukan terhadap pemilik project. Database menyimpan siapa mengirim ke siapa, jadi siapa pun yang punya akses dashboard Supabase (yaitu kamu) secara teknis bisa melihatnya lewat Table Editor. Sebaiknya jangan dibuka demi kepercayaan teman sekelas.

## Ringan dan kuat untuk 35-40 siswa
- **Halaman pertama ±45 KB** (gzip), termasuk pustaka Realtime resmi. Tanpa font eksternal, tanpa animasi berat. Pustaka pemindai QR (`jsQR`, ±47 KB gzip) hanya diunduh saat kamera dipakai untuk scan QR.
- **Realtime + polling jaring pengaman**: pesan baru, status dibaca, dan perubahan daftar pesan dikirim instan lewat WebSocket. Polling adaptif tetap berjalan pelan sebagai cadangan: saat Realtime aktif, jedanya memanjang sendiri sampai maksimum (chat 20 detik, daftar pesan 30 detik); kalau koneksi putus, poller langsung dipercepat kembali (mulai 4 dan 8 detik). Tab tersembunyi tidak mengirim request, dan ada jitter acak supaya 40 HP tidak menembak bersamaan. Di chat, server hanya mengirim **pesan baru** (balasan kosong ±140 byte).
- Hasil uji di komputer pengembang (Postgres 16 dengan skema ini, 40 klien serentak tanpa jeda, data ±1.400 pesan): ±4.000 request per detik tanpa error, jauh di atas kebutuhan. Login 40 orang serentak rata-rata ±170 ms per login.
- Catatan jujur: angka itu mengukur biaya query database, bukan server Supabase sungguhan. Free plan Supabase memakai CPU bersama, jadi sebaiknya jangan semua siswa login pada detik yang sama (tiap siswa menjalankan bcrypt dua kali di login pertama: login dan ganti password).
- Free plan di-**pause setelah 1 minggu tanpa aktivitas**. Sehari sebelum acara, buka website dan login sekali. Kalau ter-pause, klik **Restore** di dashboard Supabase.
- Website statis disajikan CDN hosting, jadi tidak ikut down saat ramai.

## Struktur kode
```
src/main.ts          titik masuk + routing (termasuk tautan reset QR)
src/api.ts           panggilan ke Supabase (RPC) + pesan error
src/realtime.ts      koneksi Supabase Realtime (channel privat per sesi)
src/state.ts         state & penyimpanan sesi
src/notice.ts        helper pengumuman (format tanggal, banner, popup, penanda harian)
src/dom.ts           helper DOM, avatar inisial, toast, polling adaptif
src/icons.ts         ikon SVG
src/types.ts         tipe data
src/views/           login, setpw (ganti password pertama), reset (halaman QR),
                     home, chat, admin
src/style.css        tampilan
supabase/schema.sql  database (baru + upgrade)
```

## Troubleshooting
| Gejala | Solusi |
|---|---|
| "Belum dikonfigurasi" | `config.js` belum diisi (di `dist/` setelah build) |
| Login admin gagal | Pastikan sudah menjalankan `bootstrap_admin`; username `admin` |
| `Could not find the function` | Jalankan ulang `schema.sql` (aman diulang) |
| "Akun ini masih login di perangkat lain" | Minta admin klik **Reset** untuk siswa itu, scan QR-nya, lalu buat password baru. Sesi lama otomatis keluar. |
| QR "kedaluwarsa" / "sudah pernah di-scan" | Minta admin menekan Reset lagi. Jangan scan dari aplikasi pemindai yang membuka tautan lalu berpindah browser |
| Lupa password admin | Table Editor > `students` > hapus baris `admin`, lalu jalankan `bootstrap_admin` lagi |
| Pesan tidak langsung muncul (baru upgrade) | Jalankan ulang `supabase/schema.sql` di SQL Editor, lalu muat ulang halaman. Selama Realtime belum tersambung, aplikasi tetap memakai polling fallback. |

## Reset data uji coba (DATA_EPOCH)

Setelah mengosongkan / me-reset database, ganti nilai `DATA_EPOCH` di `config.js` (mis. `"2"`, lalu `"3"`, atau `"2026-12-25-a"`) dan deploy ulang.
Setiap perangkat yang membuka web dengan nomor baru akan otomatis menghapus catatan lokalnya (login, panduan/tour, draf, pesan tertunda) **satu kali saja**, lalu mulai dari awal seperti pengguna baru.
Kosongkan `DATA_EPOCH` (`""`) kalau fitur ini tidak diperlukan. Tombol **?** di halaman utama tetap bisa dipakai pengguna untuk mengulang panduan sendiri.


## Balas pesan tertentu (geser)

Geser gelembung lawan ke kanan, atau gelembung sendiri ke kiri (HP), sampai terasa getar, lepas, lalu tulis balasan. Geser balik sebelum lepas, tombol ✕, atau Esc membatalkan. Di desktop: klik gelembung lalu tombol panah balas. Mengetuk kutipan melompat ke pesan asli.

**Urutan deploy:** jalankan ulang seluruh `supabase/schema.sql` di SQL Editor (menambah kolom `messages.reply_to`, parameter `p_reply_to` pada `app_post`, kolom `students.disabled`, fungsi `admin_set_disabled`, serta tabel `announcement` dan fungsi `app_announcement`/`admin_save_announcement`) SEBELUM mengunggah frontend baru. Klien lama tetap jalan di database baru, tapi klien baru gagal kirim di database lama.

**Urutan deploy pengumuman:** jalankan ulang `supabase/schema.sql` di SQL Editor SEBELUM mengunggah frontend baru. Tanpa itu, pengumuman tidak bisa disimpan dan tidak tampil ke siswa.

**Urutan deploy chat admin:** jalankan ulang `supabase/schema.sql` di SQL Editor SEBELUM mengunggah frontend baru. Skema baru menambahkan kolom `students.can_anon_chat` (default `false`), helper `_require_chat`, dan field `can_anon_chat` di respons login/`app_me`. Setelah itu, aktifkan izin untuk admin yang dipilih lewat SQL seperti di bagian **Chat anonim untuk admin**. Frontend baru tetap bisa dipakai admin biasa meski flag belum diaktifkan; halaman Pesan baru terbuka setelah flag bernilai `true`.

**Urutan deploy arsip chat:** jalankan ulang `supabase/schema.sql` di SQL Editor SEBELUM mengunggah frontend baru. Skema baru menambahkan kolom `conversations.archived_at`, RPC `admin_archive_chat`, serta pengecekan arsip di `app_thread`, `app_inbox`, `app_post`, `app_start`, dan `app_react`. Tanpa itu, tombol arsip admin tidak berfungsi.
