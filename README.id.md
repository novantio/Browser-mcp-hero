<p align="center">
  <img src="docs/images/banner.svg" alt="Hero Browser: browser yang dipakai bersama oleh manusia dan agent AI" width="100%">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Bahasa Indonesia</b>
</p>

<p align="center">
  <a href="https://www.paypal.com/qrcodes/p2pqrc/UGWZ2YHA66678"><img src="docs/images/donate-paypal.svg" alt="Donasi lewat PayPal" height="44"></a>
</p>

<p align="center"><sub>Hero Browser gratis untuk penggunaan pribadi dan nonkomersial (lihat [Lisensi](#lisensi)). Kalau membantu pekerjaan Anda, donasi membantu proyek ini terus dirawat.</sub></p>

Browser desktop Electron + TypeScript untuk fondasi runtime browser bersama manusia dan AI.

**Versi 0.4:** AI Browser Runtime berbasis Electron + MCP Server (`@modelcontextprotocol/sdk`). Mendukung otomasi browser (navigate, click, type, screenshot, structured extraction), tab browser, profil persisten dengan isolasi data, Share sesi, popup OAuth Google/TikTok/Twitter native, Task Engine dengan ownership lock, dan alur **Human-in-the-loop Challenge Handling** (CAPTCHA/MFA/verifikasi manual).

<p align="center">
  <img src="docs/images/hero-browsing.id.png" alt="Jendela Hero Browser dengan satu halaman terbuka dan panel ruang kerja di kanan" width="900">
</p>

> Dokumentasi utama repositori ini berbahasa Inggris (README.md). Halaman ini adalah salinan bahasa Indonesia. Jendela Hero tersedia dalam Bahasa Indonesia, English, dan 中文: pilih di menu 🌐 pojok kanan atas. Saat pertama dibuka, bahasa mengikuti bahasa sistem Anda (atau set `HERO_LANG=id`, `en`, atau `zh`). Beberapa pesan inti (sebagian teks error, status pembaruan engine, dan judul tab baru "Tab baru") masih hanya berbahasa Indonesia.

## Instalasi untuk AI agent

Beri agent Anda (Claude Code, Codex, Cursor, Cline, Gemini CLI, opencode, ...) satu kalimat ini:

```text
Pasang Hero Browser mengikuti https://github.com/novantio/Browser-mcp-hero/blob/main/docs/INSTALL.id.md
```

📖 **[docs/INSTALL.id.md](docs/INSTALL.id.md)** berisi clone, build, pendaftaran MCP per client, verifikasi, cara pakai, dan tabel pemulihan error.

## Menjalankan

Prasyarat: Node.js 22 atau lebih baru.

```sh
npm ci
npm start
```

Pada Windows, setelah dependensi terpasang, klik dua kali **start.cmd** atau jalankan:

```sh
node scripts/start.cjs
```

Launcher membangun TypeScript lalu membuka Electron. `npm run restart` membangun ulang dan membuka ulang aplikasi yang sedang berjalan (agent bisa memakai tool `browser_restart_app`). Aplikasi tidak memerlukan API key atau server pengembangan. Jika versi persisten sudah terbuka, peluncuran kedua akan memfokuskan jendela tersebut.

Wrapper npm global pada mesin pengembangan awal bermasalah. Launcher langsung di atas tetap dapat dipakai setelah dependensi terpasang.

## Galeri

<table>
  <tr>
    <td width="50%"><img src="docs/images/hero-intervention.id.png" alt="Banner intervensi manusia di atas halaman"><br><sub><b>Manusia mengambil alih.</b> Banner muncul saat situs meminta verifikasi.</sub></td>
    <td width="50%"><img src="docs/images/hero-profiles.id.png" alt="Dialog kelola profil"><br><sub><b>Profil.</b> Duplikat beserta login, ganti nama, hapus data situs, hapus.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/hero-mcp.id.png" alt="Dialog integrasi MCP berisi konfigurasi siap salin"><br><sub><b>Konfigurasi MCP sekali klik.</b> Salin untuk Claude Desktop, Cursor, Gemini, atau CLI.</sub></td>
    <td width="50%"><img src="docs/images/hero-data.id.png" alt="Panel Data & AI Runtime pada tab Jobs"><br><sub><b>Data & AI Runtime.</b> Jobs, copilot, network, review, recorder, dataset, search.</sub></td>
  </tr>
</table>

### Alur agent

<p align="center">
  <img src="docs/images/workflow.svg" alt="Alur: daftar profil, mulai task, navigasi, baca atau bertindak, selesai; saat CAPTCHA agent berhenti dan meminta intervensi manusia" width="100%">
</p>

### Arsitektur

<p align="center">
  <img src="docs/images/architecture.svg" alt="Klien AI terhubung ke server MCP Hero lewat stdio; server terhubung ke aplikasi Hero Browser lewat RPC lokal terautentikasi; manusia bekerja di jendela yang sama" width="100%">
</p>


### Satu aplikasi, tiga bahasa

<table>
  <tr>
    <td width="33%"><img src="docs/images/hero-home.png" alt="Hero Browser in English"><br><sub><b>English</b></sub></td>
    <td width="33%"><img src="docs/images/hero-home.id.png" alt="Hero Browser dalam Bahasa Indonesia"><br><sub><b>Bahasa Indonesia</b></sub></td>
    <td width="33%"><img src="docs/images/hero-home.zh.png" alt="Hero Browser 中文界面"><br><sub><b>中文</b></sub></td>
  </tr>
</table>

## Skill untuk agent

Folder [`skills/hero-browser`](skills/hero-browser/SKILL.md) berisi playbook `SKILL.md` yang memberi tahu agent **kapan** memilih Hero dan **bagaimana** memakainya dengan aman: alur task, aturan berhenti saat CAPTCHA, tool mana untuk membaca, dan pemulihan error. Skill ini tidak menggantikan server MCP; ia membuat agent memakainya dengan benar.

- Pasang untuk Claude Code: salin `skills/hero-browser` ke `~/.claude/skills/hero-browser`.
- Buat zip untuk marketplace: `npm run skill:pack` menghasilkan `dist-skill/hero-browser.zip`.
- Detail ada di [skills/README.md](skills/README.md) (bahasa Inggris).

## Pembaruan engine otomatis

Hero memeriksa rilis stabil Electron secara berkala dan menyiapkan Chromium baru di latar belakang. Panel **ENGINE BROWSER** menampilkan versi, progres, opsi otomatis, dan tombol periksa manual. Engine terverifikasi dipakai saat peluncuran berikutnya melalui **start.cmd** atau **npm start**, tanpa restart paksa atau penghapusan data login.

Fitur ini mendukung Windows x64/arm64 saat aplikasi dijalankan dari proyek. Detail penyimpanan, verifikasi, MCP, dan batas distribusi installer tersedia di [panduan pembaruan engine](docs/engine-updates.md).

## Mulai memakai profil

1. Pilih **Instagram** melalui menu **Profil** di kanan atas.
2. Klik pintasan Instagram, lalu login secara manual.
3. Pilih profil **YouTube**, buka pintasan YouTube, lalu login.
4. Klik **Simpan sekarang** untuk segera menyimpan perubahan yang masih menunggu penulisan ke disk. Penyimpanan Chromium juga berjalan otomatis, dan aplikasi menunggu proses simpan ketika ditutup normal.
5. Buka ulang aplikasi dan pilih profil yang sama untuk memakai data situs tersebut kembali.

Profil bawaan: Default, Instagram, YouTube, Riset. Nama profil adalah label, bukan pembatas situs: setiap profil bisa membuka situs apa pun. Secara default cookie, localStorage, IndexedDB dan cache dipisahkan per profil. Opsi Share menghubungkan profil pilihan ke sesi sumber yang sama. Tab tetap hidup saat berpindah profil selama aplikasi terbuka.

Form **Profil baru** membuat profil tambahan, maksimal 20. **Hapus profil** menampilkan konfirmasi lalu menutup tab dan membersihkan data situs milik profil itu saja. Default tidak dapat dihapus. Penghapusan menggunakan API Chromium; direktori kontainer yang kosong mungkin tetap ada di disk.

## Login dari versi 0.1

Versi pertama memakai partisi memori sementara. Login pada jendela versi 0.1 yang masih terbuka **tidak otomatis berpindah** ke versi 0.2. Tidak tersedia jalur migrasi live pada versi lama.

Versi persisten menggunakan direktori data berbeda agar dapat dibuka bersamaan dengan jendela lama. Login sekali lagi pada profil versi baru. Jangan mengandalkan jendela versi 0.1 untuk menyimpan login setelah ditutup.

## Penyimpanan dan batas sesi

Di Windows, data versi persisten berada di:

```text
%APPDATA%/Hero Browser Profiles/
  profiles.json                Nama, ID, waktu dibuat, dan pilihan profil
  Partitions/hero-<profileId>/  Data situs yang dikelola Chromium
```

Direktori aktual partisi mengikuti Electron. Nama pengguna untuk profil tidak dipakai sebagai path; profil tambahan menggunakan UUID. File metadata ditulis atomik. Metadata rusak dilaporkan dan tidak diganti diam-diam.

**Penyimpanan persisten tidak menjamin login selamanya.** Cookie dengan masa berlaku disimpan oleh Chromium. sessionStorage tidak dijamin bertahan setelah restart, dan situs juga dapat mengakhiri login atau meminta verifikasi ulang.

**Cookie sesi** (tanpa tanggal kedaluwarsa) diatur per profil lewat **Kelola profil → "Sesi: diingat / tidak diingat"**:
- **Diingat**: cookie sesi diperpanjang menjadi 30 hari supaya login tidak hilang setelah restart. Ini default untuk profil lama. Kekurangannya, status sesi yang buruk, misalnya verifikasi yang gagal, juga ikut tersimpan.
- **Tidak diingat**: perilaku browser biasa, cookie sesi hilang saat Hero ditutup. Ini default untuk profil baru.
- Cookie sesi **Shopee selalu dikecualikan** dan tidak pernah diperpanjang, karena Shopee menyimpan status verifikasi anti-bot di sana.

Kalau sebuah situs terus gagal karena sesi atau penanda lama, pakai **Kelola profil → "Hapus data situs…"**. Aplikasi tidak mengekspor token dan tidak menebak status autentikasi.

Pilihan profil terakhir dipulihkan saat membuka aplikasi. Daftar URL/tab belum dipulihkan setelah restart. Tidak ada penyimpanan password buatan aplikasi atau impor cookie akun lain.

## Browser

- Tab, address bar, pencarian Google, back/forward, reload dan stop.
- Popup HTTP/HTTPS menjadi tab yang dikelola.
- Halaman gagal memuat menampilkan tombol coba lagi.
- Maksimal 30 tab total di semua profil.
- Ctrl/Cmd+L, Ctrl/Cmd+T, Ctrl/Cmd+W, Ctrl/Cmd+R; Alt+Left/Right.
- Panel sesi dapat disembunyikan.

Remote page tidak memiliki Node.js, preload internal, atau akses filesystem. Kamera, mikrofon, geolokasi, notifikasi dan unduhan ditolak sampai permission UI tersedia. Protokol lokal/eksternal tidak dibuka.

ProfileManager memiliki lock berdasarkan owner task dan menolak owner berbeda serta penghapusan profil terkunci. Lock sudah terhubung ke task engine dan setiap aksi MCP. Status task dan aktivitas ditampilkan di UI.

## Dukung proyek ini

Hero Browser gratis untuk penggunaan pribadi dan nonkomersial (lihat [Lisensi](#lisensi)). Kalau membantu pekerjaan Anda, Anda bisa donasi lewat PayPal: klik tombolnya, atau scan kodenya dengan ponsel.

<p align="center">
  <a href="https://www.paypal.com/qrcodes/p2pqrc/UGWZ2YHA66678"><img src="docs/images/donate-qr.svg" alt="Kartu kode QR untuk donasi ke Hero Browser lewat PayPal" width="300"></a>
</p>

## Pemeriksaan

```sh
npm run typecheck
npm test
npm run test:e2e
```

Alternatif tanpa wrapper npm:

```sh
node scripts/build.cjs
node --test tests/*.test.cjs
node tests/electron.cjs
node tests/persistence.cjs
```

Unit tests memverifikasi URL, IPC, metadata, validasi profil, penghapusan, dan ownership lock.

Tes Electron menggunakan server localhost dan data sintetis di direktori pengujian terpisah. Tes persistence menutup dan membuka ulang Electron; memverifikasi cookie persisten, localStorage, IndexedDB, pemisahan profil, single-instance, pembatalan/penghapusan profil serta kebersihan renderer. Akun Instagram/YouTube pengguna tidak diakses oleh tes.

Screenshot: `test-results/home.png`, `test-results/compact.png`, `test-results/profiles.png`.

### Membuat ulang gambar README

```sh
npm run docs:screenshots
```

Perintah ini membangun aplikasi, membukanya sekali per bahasa (Inggris, Indonesia, China) dengan profil sementara dan halaman uji lokal, lalu menulis ulang file PNG di `docs/images/`: `hero-<nama>.png` bahasa Inggris, `.id.png` bahasa Indonesia, `.zh.png` bahasa China. Diagram SVG (`banner.svg`, `architecture.svg`, `workflow.svg`) ditulis tangan dan ada di folder yang sama.

## Struktur

```text
src/main/
  index.ts               Lifecycle, single-instance, IPC dan konfirmasi hapus
  browser-manager.ts     Tab dan navigasi per profil
  profile-manager.ts     Metadata persisten dan ownership lock
  session-manager.ts     Partisi Chromium, flush, dan penghapusan data
src/mcp/                 Server MCP stdio dan instruksi yang dikirim ke client
src/preload/index.ts     API UI terbatas
src/renderer/           Antarmuka browser
src/shared/             Tipe dan validasi input
skills/hero-browser/     Playbook SKILL.md untuk agent AI
tests/                  Unit dan integrasi Electron
docs/architecture.md    Arsitektur dan roadmap
docs/images/            Banner, diagram, dan screenshot README
```

Electron 44.2.0, TypeScript 7.0.2, Playwright 1.63.0. Dependensi dikunci di `package-lock.json`.

## Kelola profil: duplikat login, ganti nama, hapus

Klik **⚙ Kelola** di kanan atas (atau Ctrl+Shift+P). Setiap profil punya tombol **Pakai**, **Duplikat…**, **Ganti nama**, dan **Hapus**. Kalau sebuah tombol tidak bisa dipakai, alasannya muncul saat kursor diarahkan ke tombol itu.

- **Duplikat** membuat profil baru yang terpisah. Kalau **Salin login** dicentang, cookie login profil asal ikut disalin, misalnya profil A yang login Google a1 menghasilkan profil B yang juga login Google a1. localStorage tidak ikut disalin. Karena akunnya sama, logout di satu profil bisa ikut mengakhiri login di profil lain.
- **Pakai login bersama…** (dulu "Share sesi") membuat beberapa profil memakai satu sesi yang sama secara langsung.
- Panel samping bisa disembunyikan dengan **◧ Sembunyikan panel**, tombol **»**, atau Ctrl+Shift+B, supaya halaman web memakai seluruh lebar. Pilihan ini diingat setelah restart.

## Mode hemat (tanpa gambar & video)

Klik **▣ Gambar & video: aktif** di toolbar (atau Ctrl+Shift+L) untuk beralih ke **Mode hemat**. Halaman dan JavaScript tetap berjalan, jadi komentar, thread, dan hasil pencarian tetap muncul. Yang tidak dimuat adalah gambar, video, dan audio. Font dan teks tetap dimuat, dan teks alt gambar tetap tampil.

Contoh: di sebuah artikel Wikipedia, data yang diunduh turun dari 642 KB menjadi 90 KB. Pilihan ini berlaku untuk semua tab dan profil, dan diingat setelah restart. Gambar CAPTCHA atau puzzle verifikasi selalu tetap dimuat supaya bisa diselesaikan.

Agent memakai tool `browser_set_media_mode`, lalu `browser_read_text` dengan `source: "live"`.

TikTok, Threads, dan marketplace punya deteksi bot yang ketat. Gunakan profil yang sudah Anda login-kan sendiri, jangan reload berulang, dan serahkan ke manusia begitu muncul popup verifikasi.

## Gmail / Google dan Share sesi

1. Pilih profil yang sudah memiliki login Google, misalnya YouTube.
2. Tombol **Gmail / Google** membuka Gmail pada tab baru di sesi profil itu. Jika belum login, masuk melalui halaman Google seperti biasa.
3. Klik **Share sesi**, pilih profil tujuan atau **Pilih semua**, lalu **Gunakan sesi bersama**.
4. Baca konfirmasi profil yang terdampak. Tab tujuan ditutup untuk mengganti sesi; simpan pekerjaan terlebih dahulu.

Share memakai satu sesi Chromium yang sama secara langsung, tanpa ekspor/impor cookie atau password. **Semua login situs** di sesi sumber ikut digunakan, bukan hanya Google. Logout dari satu profil juga berlaku pada anggota sesi bersama. Ini tidak membuat akun Instagram otomatis login dengan akun Google.

Sesi pribadi tujuan tetap disimpan. **Hentikan berbagi** pada profil penerima mengembalikannya ke sesi pribadi tersebut. Pada profil sumber, tombol itu mengembalikan semua penerima ke sesi pribadi masing-masing. Tab profil yang berubah ditutup; buka lagi situs yang ingin digunakan.

Jika tujuan sebelumnya adalah sumber sebuah kelompok, anggota kelompok itu ikut dipindahkan dan dicantumkan dalam konfirmasi. Profil sumber tidak dapat dihapus selama masih dipakai profil lain. Menghapus profil penerima hanya membersihkan sesi pribadinya, bukan sesi sumber.

**Pilih semua** berlaku untuk profil yang ada saat itu. Profil baru tetap pribadi sampai dipilih untuk berbagi. Pilihan berbagi bertahan setelah restart. Login mengikuti aturan situs dan tidak dijamin aktif selamanya.

Tes `tests/sharing.cjs` memverifikasi konfirmasi dibatalkan, berbagi pilihan/semua, logout bersama, pemulihan sesi pribadi, restart, penghapusan penerima, dan pintasan Google. Semuanya menggunakan data sintetis localhost.

## Model Context Protocol (MCP) & Integrasi Editor AI

Hero Browser menyediakan **113 MCP tool**. Secara default hanya preset **core** (34 tool esensial) yang aktif supaya hemat token; agent bisa membuka preset `automation`, `data`, atau `all` dengan `browser_set_tool_preset`, atau set env `HERO_TOOL_PROFILE=all`. Tool-tool ini dapat dihubungkan ke berbagai Code Editor dan AI Client favorit Anda (Cursor, VS Code Cline/Roo, Windsurf, Claude Desktop, Zed, Antigravity, dll).

📖 **[BACA PANDUAN LENGKAP INTEGRASI MULTI-EDITOR (docs/mcp-client-setup.id.md)](docs/mcp-client-setup.md)**

### Konfigurasi Cepat (Quickstart MCP JSON)

Tambahkan blok berikut ke konfigurasi MCP editor Anda:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": ["/path/ke/hero-browser/dist/mcp/index.js"]
    }
  }
}
```

Claude Code: `claude mcp add hero-browser --scope user -- node /path/ke/hero-browser/dist/mcp/index.js`

| Editor / AI Client | Lokasi File Konfigurasi |
|---|---|
| **Cursor** | `.cursor/mcp.json` di root proyek atau *Cursor Settings → Features → MCP* |
| **VS Code (Cline / Roo)** | `cline_mcp_settings.json` atau via tab MCP Servers di sidebar Cline |
| **Windsurf** | `%USERPROFILE%\.codeium\windsurf\mcp_config.json` |
| **Claude Desktop** | `%APPDATA%\Claude\claude_desktop_config.json` |
| **Antigravity / Gemini** | `mcp_config.json` pada folder workspace |

### Alur Agen Otomasi & Web Data OS

1. `browser_get_profile_logins` atau `browser_list_profiles` untuk mengecek profil mana yang sudah login ke platform target (TikTok, YouTube, Instagram, X, GitHub, dll.) melalui `loggedInServices`.
2. `browser_start_task({ profileId })` menggunakan profil yang sudah login untuk menghasilkan `taskId` dan mengunci sesi.
3. **Membaca informasi:** `browser_read_text({ taskId, url? })` mengubah halaman menjadi markdown ringkas ala lynx dengan tautan bernomor `[teks][n]`. Mode `fetch` mengunduh HTML dengan cookie profil tanpa menjalankan JavaScript, jadi halaman berat tidak membuat agent hang.
4. **Berinteraksi:** `browser_observe` (elemen bernomor; tombol kembar diberi konteks `(dekat: ...)`), lalu `browser_act`, `browser_click` dengan `elementId`, atau `browser_fill_form`. `browser_act` menolak target ambigu dengan `ELEMENT_AMBIGUOUS` beserta kandidatnya, tidak menebak.
5. **Pemulihan:** `PAGE_UNRESPONSIVE` → `browser_read_text` lalu `browser_reload({ force: true })`; cache usang → `browser_reload({ hard: true })`; aplikasi macet total → `browser_restart_app`.
6. Gunakan `browser_set_visibility({ taskId, visible: false })` jika ingin berjalan dalam mode Headless.
7. **Human Intervention & Deteksi CAPTCHA:** Hero Browser otomatis mendeteksi tantangan keamanan bot (TikTok SecSDK slider/rotate/2-objects puzzle, Cloudflare Turnstile, reCAPTCHA, hCaptcha, Arkose, Geetest, DataDome). Saat tantangan terdeteksi, tugas otomatis dialihkan ke manusia (`human_required`) atau agent dapat memanggil `browser_request_human_intervention`. Jendela Hero Browser akan memunculkan banner intervensi (puzzle/bot alert) agar pengguna dapat menyelesaikannya langsung di browser lalu klik "Lanjutkan".

8. **Multi-Strategy Data Extraction:** Panggil `data_extract_multistrategy` untuk ekstraksi data 6 layer otomatis (CDP Network response, embedded hydration JSON, JSON-LD, DOM, dan ARIA).
9. **Selector Self-Healing:** Jika website target mengubah markup / class CSS, `scraper_heal_selector` otomatis memulihkan selector berdasarkan atribut semantik.
10. `browser_complete_task({ taskId })` melepaskan kunci sesi setelah ekstraksi selesai.

### Ringkasan Katalog MCP Tool

| Domain | Total | Contoh Tool Utama |
|---|---|---|
| **Browser & kontrol** | 62 tool | `browser_navigate`, `browser_click`, `browser_type`, `browser_scroll`, `browser_observe`, `browser_act`, `browser_read_text`, `browser_extract_list`, `browser_set_visibility`, `browser_evaluate`, `browser_request_human_intervention` |
| **Scraping, ekstraksi & dataset** | 51 tool | `scrape_create_job`, `scrape_run_job`, `scrape_get_results`, `data_extract_multistrategy`, `browser_collect`, `scraper_heal_selector`, `schema_check_drift`, `dataset_build`, `dataset_export`, `data_search`, `monitor_create`, `recorder_start`, `network_get_recipe`, `network_replay_recipe`, `frontier_push_urls`, `data_get_lineage` |

Daftar lengkap per fungsi ada di [skills/hero-browser/references/tool-catalog.md](skills/hero-browser/references/tool-catalog.md) (bahasa Inggris).

Task dijeda tetap mengunci seluruh kelompok sesi bersama. Jika profil aktif berubah manual, aktifkan kembali profil task sebelum melanjutkan. Operasi bersamaan mendapat BROWSER_BUSY.

### Pembatalan dan data sensitif

Timeout menghentikan request; pembatalan MCP diteruskan ke penantian browser dan task. Klik yang sudah terjadi tidak dapat diurungkan. Runner tidak mengulangi tindakan otomatis saat respons gagal diterima.

Pembacaan DOM bekerja pada salinan tersaring; password, hidden input, nilai formulir dan script tidak dikirim. Audit tidak menyimpan isi ketikan. Screenshot tetap memuat konten yang terlihat pada layar.

Lihat [arsitektur](docs/architecture.md) dan [checklist penyelesaian audit](docs/todo-status.md) untuk bukti pengujian serta batas implementasi.

### Memakai pembaruan tanpa mereset login

Lokasi data dan identitas partisi profil tidak berubah. Ketika siap, klik Simpan sekarang, lalu tutup dan buka aplikasi secara normal untuk memakai kode baru. Jangan hapus profil atau folder data untuk memperbarui aplikasi. Sesi login tetap tunduk pada kebijakan situs.

## Lisensi

Hero Browser berlisensi [PolyForm Noncommercial License 1.0.0](LICENSE). Ini lisensi *source-available*, bukan lisensi open source yang disetujui OSI.

- **Gratis** untuk penggunaan pribadi, riset, proyek hobi, serta untuk lembaga amal, sekolah, lembaga riset publik, dan instansi pemerintah.
- **Perlu lisensi komersial** bila dipakai untuk bisnis atau untuk mencari uang: dijalankan di dalam perusahaan, dipakai menjual jasa, atau menjadi bagian dari produk berbayar.

Untuk lisensi komersial, buka issue berjudul "Commercial license" di https://github.com/novantio/Browser-mcp-hero/issues atau kirim pesan ke [novantio](https://github.com/novantio) di GitHub. Teks lisensi resminya berbahasa Inggris dan itulah yang mengikat (file `LICENSE`).

Required Notice: Copyright (c) 2026 novantio (https://github.com/novantio/Browser-mcp-hero)
