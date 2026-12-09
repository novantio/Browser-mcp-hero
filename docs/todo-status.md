# Penyelesaian audit TODO — 8 September 2026

Lingkup: enam temuan audit terakhir, dengan mempertahankan profil dan login yang sudah ada.

- [x] P1: HTML, outline dan ekstraksi menyaring password/token tersembunyi; DOM asli tidak diubah.
- [x] P1: Audit menyamarkan seluruh isi ketikan, selector kompleks, query token dan raw error.
- [x] P1: Aksi membutuhkan task RUNNING, pemilik sesi yang cocok dan profil/tab yang benar; task dijeda menolak aksi.
- [x] P1: MCP menyediakan start/list/status/pause/resume/complete/cancel task. Intervensi mengembalikan human_required dan resumeToken.
- [x] P2: Kontrak input/output ketat, structuredContent, deadline nyata, dan pembatalan diteruskan ke browser.
- [x] P2: Tidak ada retry otomatis untuk tindakan yang telah dikirim.
- [x] UI: status bridge, kunci profil dan daftar task mengikuti keadaan aktual.
- [x] Dokumentasi: alur MCP, batas jaminan login dan status milestone diselaraskan.

## Bukti

30 unit test dan 31 kelompok E2E lulus. Typecheck lulus. Audit dependensi runtime: 0 kerentanan yang dilaporkan saat pemeriksaan.

tests/security.test.cjs menguji kegagalan dan batas API, termasuk klien MCP nyata dan simulasi aksi yang sudah terjadi sebelum respons gagal.
tests/automation.cjs menjalankan stdio MCP sampai Electron, memverifikasi bahwa ketikan ditolak selama WAITING_FOR_HUMAN serta cancellation melepaskan lock.
tests/persistence.cjs dan tests/sharing.cjs memverifikasi sesi sintetis melalui restart dan pemulihan sesi pribadi.

## Data akun

Tidak ada penghapusan, reset, ekspor atau migrasi data profil pengguna. Jendela akun pengguna tidak ditutup oleh proses perbaikan. Perubahan aplikasi dipakai setelah aplikasi dibuka ulang secara normal; sesi dan identitas partisi tetap sama.

## Batas yang tetap berlaku

Pembatalan tidak mengurungkan klik yang sudah terjadi. Screenshot memuat konten terlihat. Filter DOM menyaring kategori rahasia yang dikenal, bukan semua kemungkinan data sensitif dalam teks bebas. Login nyata tunduk pada kedaluwarsa dan kebijakan situs.

Tidak ada jaminan bahwa semua fitur lanjutan di luar enam temuan audit sudah menjadi fitur produksi; detail batas MVP ada di architecture.md.

## Catatan tindak lanjut (belum dikerjakan)

### Halaman detik.com kadang tidak tergambar (layar putih) — dicatat 1 November 2026

**Gejala:** artikel `news.detik.com` dibuka di tab, tetapi seluruh area halaman tetap kosong. Yang terlihat hanya latar UI Hero (`#f7f8fa`). Status bar terus menampilkan "Memuat halaman…", dan tombol reload berubah menjadi ×. Kondisi ini bisa bertahan lama, bahkan setelah Hero di-restart.

**Yang sudah dipastikan bukan penyebab:**
- View halaman terlihat (`visible: true`) dengan ukuran yang pas. Tidak ada dialog, error, atau peringatan sertifikat.
- `browser_reload { force: true }` dengan renderer baru tidak menolong.
- Membawa jendela ke depan (occlusion) tidak menolong.
- Stealth aktif maupun mati, dan engine Electron 45.2.1: di instance uji yang bersih, detik selalu tampil.
- Isi halaman sebenarnya ada. `browser_screenshot` (capture tab) menampilkan detik lengkap, `evaluate` merespons, dan `readyState` sudah `complete`.

**Pola yang teramati:**
- Hanya terjadi di detik (sekitar 100 skrip, 33 iframe iklan, dan kurang lebih 100 request yang tidak selesai), saat detik dibuka langsung di tab itu.
- Setelah tab membuka halaman lain (example.com, Wikipedia) lalu kembali ke detik, halaman tampil normal.
- `browser_read_text { source: "live" }` sempat gagal dengan `PAGE_UNRESPONSIVE` di halaman ini.
- Dugaan (belum terbukti): skrip atau iklan render-blocking menahan *first paint*.

**Langkah penyelidikan berikutnya:**
1. Rekam timeline pemuatan (CDP `Performance`, event `Page.lifecycleEvent` / `firstContentfulPaint`) saat putih, lalu bandingkan dengan saat tampil normal.
2. Catat request yang masih tertunda saat putih (`browser_get_network_activity`) untuk mencari skrip penahan.
3. Uji dengan Mode tanpa video atau Mode hemat, dan dengan profil baru, untuk melihat pengaruh cache atau cookie profil.

**Pemulihan sementara:** buka halaman lain lalu kembali, atau tekan Ctrl+R. Untuk mengambil data, pakai `browser_read_text { source: "fetch" }`: teks bersih dalam sekitar 0,6 detik dan tidak terpengaruh iklan.

Detail investigasi: komentar koreksi di PR #1 (novantio/Browser-mcp-hero).

### Daftar request "masih berjalan" tidak pernah dibersihkan — dicatat 1 November 2026 (Selesai 8 November 2026)

- [x] **Perbaikan di `src/main/data/network-intelligence.ts`:**
  1. Setiap entri `pendingRequests` menyimpan `contentsId`, `frameId`, dan `loaderId`, serta otomatis dibersihkan saat navigasi dokumen utama baru (`did-start-navigation` / pergantian `loaderId`) dan saat `contents` `destroyed`.
  2. URL `blob:`, `data:`, dan `devtools:` diabaikan dari perhitungan `inflightCount` dan `inflightRequests`.
  3. Entri pending yang melebihi batas umur 60 detik (`MAX_PENDING_AGE_MS`) otomatis dipangkas agar tidak menggantung selamanya.

### Temuan evaluasi menggambar di AutoDraw & peningkatan AI Vision — dicatat 7 November 2026 (Selesai 8 November 2026)

Berdasarkan uji coba menggambar objek orang di `https://www.autodraw.com/` menggunakan `browser_mouse_move` (`automation.mouseMove`) dan pengambilan screenshot:

#### 1. Opsi capture screenshot langsung format Base64 / Data URL untuk AI Vision
- [x] **Selesai (`src/main/browser-page.ts`, `src/shared/mcp-contracts.ts`, `src/mcp/index.ts`):**
  1. `browser_screenshot` mendukung `returnFormat: 'image' | 'base64' | 'dataUrl'`. Pada `returnFormat: 'image'` (bawaan), gambar dikirim **hanya sekali** di blok `content: [{ type: 'image' }]` dan `structuredContent.result` hanya berisi metadata `{ mimeType, format, width, height }` tanpa duplikasi string `base64` atau `dataUrl` yang memboroskan token.
  2. Mendukung `imageFormat: 'png' | 'jpeg' | 'webp'`, `quality` (`1–100`), dan `maxWidth` (downscale proporsional otomatis) agar payload gambar tetap ringkas untuk AI Vision.

#### 2. Deteksi `<canvas>`, toolbar `div.tool`, dan saran `<img src>` di `browser_observe`
- [x] **Selesai (`src/main/page-observer.ts`, `src/shared/mcp-schemas.ts`):**
  1. Elemen `<canvas>` yang terlihat kini masuk ke kandidat `observePage` dengan `role: "canvas"` beserta `bounds: { x, y, width, height }` dan ringkasan dimensi `(width×height @ x,y)`.
  2. Elemen kontrol kustom (`.tool`, `[class*="btn"]`, `[class*="button"]`, `[class*="swatch"]`, `[data-tool]`, `[data-action]`, serta `div, span, img, svg, li, i` dengan `cursor: pointer`) kini terdeteksi tanpa terbuang oleh elemen anak dekoratif (`img`/`svg`/`span`), lengkap dengan fallback ekstraksi nama ikon dari stem nama file `img[src]` (mis. `fill`, `bicycle`).

#### 3. Dukungan *Multi-Stroke* (`strokes`) bebas garis liar dan interpolasi `steps` proporsional di `browser_mouse_move`
- [x] **Selesai (`src/main/browser-manager.ts`, `src/shared/mcp-contracts.ts`, `src/shared/mcp-schemas.ts`):**
  1. Parameter `strokes: Array<Array<{ x: number; y: number }>>` ditambahkan pada `browser_mouse_move` dengan pemisahan fase *pen-up* (`mouseReleased` + jeda sinkronisasi `requestAnimationFrame` + perpindahan `mouseMoved` dengan `buttons: 0`) antar goresan serta konfirmasi pengiriman CDP tunggal agar tidak terjadi garis liar antar goresan.
  2. Nilai `steps` kini didistribusikan secara proporsional berdasarkan panjang piksel tiap segmen terhadap total panjang lintasan.

#### 4. Indikator kursor virtual (`#__hero_virtual_cursor__`) pada screenshot
- [x] **Selesai (`src/main/browser-page.ts`, `src/main/browser-manager.ts`):**
  1. `#__hero_virtual_cursor__` disembunyikan sementara saat `captureScreenshot` dijalankan (kecuali diberi opsi `includeCursor: true`), serta dilengkapi *auto-fade* (`opacity` menjadi `0` setelah idle 1,2 detik).

#### 5. *Dynamic Tool Reload* & Sinkronisasi Siap-Pakai pada `browser_restart_app` (`src/mcp/index.ts`)
- [x] **Selesai (`src/mcp/index.ts`, `src/shared/mcp-contracts.ts`):**
  1. Server MCP menyediakan `reloadContractTools()` yang membersihkan cache modul kontrak (`mcp-schemas`, `mcp-contracts`, `data-contracts`), mendaftarkan ulang definisi tool terbaru, menerapkan ulang preset aktif, dan memanggil `server.sendToolListChanged()`.
  2. `browser_restart_app` (dengan `waitForReady: true` bawaan) kini melacak `pid`/`createdAt` proses lama dan menunggu hingga proses Electron baru naik serta merespons `ping`, lalu mengembalikan `{ restarting: true, ready: true, pid }`.

#### 6. Deteksi & Pemulihan Jendela Terminimalkan (`0×0` Viewport), Klik Koordinat/`times`, dan Unwrap `Promise` pada `browser_evaluate`
- [x] **Selesai (`src/main/browser-base.ts`, `src/main/mcp-bridge.ts`, `src/main/mcp-browser-actions.ts`, `src/main/browser-page.ts`, `src/main/browser-manager.ts`):**
  1. Saat jendela diminimalkan, `layout()` menerapkan `Emulation.setDeviceMetricsOverride` agar `window.innerWidth`/`innerHeight` di dalam halaman tetap mempertahankan ukuran viewport normal (bukan `0×0`). `browser_start_task` dan `browser_navigate` menyertakan status `windowState`, `viewport`, peringatan (`warning`/`hint`), serta opsi `restoreWindow: true`.
  2. `browser_click` mendukung koordinat langsung `x, y` (absolut maupun relatif terhadap `selector`/`elementId`) serta pengulangan `times`/`repeat` dan `delayMs`.
  3. `browser_evaluate` menggunakan dua tahap CDP (`Runtime.evaluate` + `Runtime.callFunctionOn` dengan `awaitPromise: true`) sehingga ekspresi yang mengembalikan `Promise` atau async IIFE tanpa top-level `await` ditunggu hingga selesai (bukan lagi menghasilkan `{}`).
