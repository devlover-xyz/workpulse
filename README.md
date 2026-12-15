# WorkPulse

Aplikasi pelacak waktu & produktivitas karyawan (terinspirasi Traqq): tracker desktop **native macOS (Swift/SwiftUI)** + dashboard web + API.

## Fitur

| Area | Fitur |
|---|---|
| **Desktop tracker** (native Swift, menu bar macOS 14+) | Start/stop timer per proyek, ganti proyek, tingkat aktivitas (input keyboard/mouse per detik, isi ketikan tidak pernah direkam), deteksi idle + dialog *Keep / Discard*, total jam hari ini & bulan ini, deteksi laptop sleep, screenshot acak per interval (bisa diburamkan), pelacakan aplikasi & domain website, mode offline dengan antrean persisten + sinkronisasi otomatis, pemulihan setelah crash, timer langsung di menu bar |
| **Dashboard** | Siapa yang sedang online & mengerjakan proyek apa, jam hari ini/minggu ini, rata-rata aktivitas, penghasilan, peringatan melebihi batas jam mingguan, screenshot terbaru |
| **Timeline** | Bar 24 jam, slot 10 menit berisi % aktivitas + screenshot (bisa dihapus), daftar entri, tambah waktu manual, aplikasi & website |
| **Timesheet** | Tampilan mingguan, input waktu manual (wajib catatan; kalau bentrok dengan jam yang sudah ada — otomatis maupun manual — muncul konfirmasi lalu bagian yang bertabrakan ditimpa; default langsung disetujui, bisa diubah jadi perlu persetujuan manager di Pengaturan) |
| **Boards** | Satu board kanban per proyek: list & kartu dengan drag & drop, deskripsi dengan editor WYSIWYG (tebal, miring, judul, daftar, kutipan, kode, tautan), label warna, anggota, due date, checklist, komentar, log aktivitas, arsip, pencarian/filter, tampilan kalender; waktu manual bisa dicatat ke kartu sehingga terlihat jam per tugas; tombol **Start tracking** di kartu membuka aplikasi desktop (tautan `workpulse://`) dan menjalankan timer pada kartu itu |
| **Laporan** | Rentang tanggal & preset, filter anggota/proyek, total/tracked/manual/aktivitas/idle/penghasilan, grafik per hari & per proyek, ekspor CSV |
| **Tim & proyek** | Peran owner/manager/member, tarif per jam, batas jam mingguan, nonaktifkan akun, proyek dengan warna/klien/arsip |
| **Pengaturan** | Interval screenshot, level blur (Off / Ringan / Sedang / Kuat, dengan preview), timeout idle, tracking aplikasi/URL, persetujuan waktu manual, mata uang |
| **Meeting** (opsional, LiveKit) | Video call ala Google Meet: share screen, webcam, mic, banyak peserta dalam satu room. Ringan karena pakai SFU (tiap peserta kirim 1 stream) + simulcast + hardware encode. Room per proyek atau ad-hoc. **Mac native** (di dalam app tracker, screen share via ScreenCaptureKit) dan **web** (dashboard, untuk Windows/OS lain) join room yang sama. Dibuka dari tombol "Start meeting" di tracker, menu **Meetings** di dashboard, atau tautan `workpulse://meet` |

## Menjalankan (Bun)

Kebutuhan: [Bun](https://bun.sh) ≥ 1.2, Xcode (untuk aplikasi desktop), macOS 14+.

```bash
bun install
bun run seed        # opsional: data demo (demo@workpulse.test / password123)
bun run start       # build dashboard + server di http://localhost:4000
bun run desktop     # build & buka WorkPulse.app (ikon/timer muncul di menu bar)
```

Mode pengembangan (dua terminal): `bun run dev:server` (API :4000, auto-reload) dan `bun run dev:web` (Vite :5173, proxy ke :4000).

### Database: MySQL atau SQLite

Kalau `DATABASE_URL` diisi, server memakai MySQL 8 / MariaDB 10.5+ (skema di `server/migrations-mysql/`, dibuat
otomatis saat start). Kalau kosong, server memakai file SQLite di `DATA_DIR` (praktis untuk development).

```bash
DATABASE_URL=mysql://workpulse:password@127.0.0.1:3306/workpulse bun run start
```

Memindahkan data SQLite lama ke MySQL (sekali saja; skrip menolak jalan kalau database MySQL sudah berisi data):
`DATABASE_URL=mysql://… bun server/src/migrate-to-mysql.js data/workpulse.db`.
Test API terhadap MySQL (database sementara dibuat lalu dihapus): `TEST_DATABASE_URL=mysql://root@127.0.0.1:3306 bun test`.

Variabel lingkungan server: `PORT`, `DATA_DIR`, `DB_FILE`, `DATABASE_URL`, `JWT_SECRET` (wajib di production), contoh:
`JWT_SECRET=rahasia-panjang PORT=8080 bun run start`. Server juga tetap jalan di Node 22+: `node server/src/index.js`.

`desktop/scripts/build-app.sh` menghasilkan `desktop/build/WorkPulse.app` (~49 MB sejak fitur meeting: framework WebRTC + LiveKit ikut dibundel). Salin ke `/Applications` untuk dipakai sehari-hari.
Beri izin *Screen Recording* (screenshot) dan *Automation* (domain browser) saat diminta macOS. Sesi login disimpan di `~/Library/Application Support/WorkPulse` (izin file 600).

## Deploy ke server (154.26.139.37 — Docker di belakang Nginx)

Server produksi yang sama dengan amphuri-web-v2, BTU, dan DSL. WorkPulse berjalan sebagai container Docker
yang hanya mendengarkan `127.0.0.1:4100`; Nginx server (vhost `/etc/nginx/conf.d/workpulse.conf`) meneruskan
`workpulse.amanahworks.com` ke sana, HTTPS oleh Certbot. Database di MySQL host lewat socket yang di-mount ke container (`DATABASE_URL=mysql://workpulse:…@localhost/workpulse?socket=/var/run/mysqld/mysqld.sock` di `/opt/workpulse/.env`); screenshot di volume `workpulse-data`.

1. DNS (Cloudflare, zone amanahworks.com): record **A** `workpulse` → `154.26.139.37`.
2. Konfigurasi: `.deploy.conf` (contoh `.deploy.conf.example`, key SSH `~/.ssh/amanahcodeworks`).
3. Deploy:
   ```bash
   bun run deploy -- --check   # hanya memeriksa server (Docker, Nginx, port, vhost, sertifikat)
   bun run deploy              # upload → docker compose up → vhost Nginx (sekali) → certbot (sekali)
   ```
   `JWT_SECRET` dibuat acak di server pada deploy pertama (`/opt/workpulse/.env`). Vhost tidak pernah ditimpa;
   Nginx hanya di-reload jika `nginx -t` lolos.
4. Backup: `deploy/backup.sh` → `./backups/workpulse-<waktu>.tar.gz`.

Log: `ssh -i ~/.ssh/amanahcodeworks root@154.26.139.37 'docker logs -f workpulse'`.

## Update otomatis (OTA) aplikasi desktop

Aplikasi mengecek `https://workpulse.amanahworks.com/downloads/latest.json` saat dibuka dan tiap 6 jam (juga tombol *Check for updates*). Jika ada versi baru muncul banner **Install & Restart**: arsip diunduh, SHA-256 + tanda tangan **Ed25519** diverifikasi dengan kunci publik di dalam aplikasi (tanda tangan juga mengikat nomor versi/build → update palsu & downgrade ditolak), lalu aplikasi mengganti dirinya dan terbuka kembali. Timer dihentikan & data disinkron dulu.

```bash
desktop/scripts/keygen.sh                       # SEKALI: buat kunci (sudah dibuat) — backup ~/.config/workpulse/update_signing_key
bun run desktop:release 1.2.0 "Catatan rilis"   # build + zip + tanda tangan → web/public/downloads/
bun run deploy                                  # publikasikan; aplikasi terpasang akan menawarkan update
```

Versi ada di `desktop/VERSION`, nomor build di `desktop/BUILD_NUMBER` (dinaikkan otomatis oleh skrip rilis).
**Kunci privat hilang = tidak bisa mengirim update lagi** ke aplikasi yang sudah terpasang (harus instal ulang manual).

## Meeting video (LiveKit) — opsional

Fitur meeting mati total kalau `LIVEKIT_*` tidak diisi (dashboard menyembunyikan menu, app desktop menyembunyikan tombol, `/api/meet/token` balas 503). Server **tidak pernah merelai media** — ia hanya menandatangani token join; audio/video/share mengalir langsung antara klien dan SFU lewat WebRTC.

Cara mengaktifkan di server produksi:

1. `.env` (`/opt/workpulse/.env`): kunci acak, URL publik, dan profil compose supaya `bun run deploy` ikut menjaga SFU tetap jalan:
   ```bash
   LIVEKIT_API_KEY=$(openssl rand -hex 12)
   LIVEKIT_API_SECRET=$(openssl rand -hex 32)
   LIVEKIT_URL=wss://workpulse.amanahworks.com
   COMPOSE_PROFILES=meet
   ```
   `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` dipakai app **dan** service `livekit` (lewat `LIVEKIT_KEYS`), jadi harus sama.
2. Nginx: di vhost `workpulse.conf` yang sudah ada, tambahkan `location /rtc` yang mem-proxy WebSocket ke `127.0.0.1:7880` (klien LiveKit selalu menyambung ke `<URL>/rtc`). Dengan begitu tidak perlu subdomain, DNS, atau sertifikat baru, dan tetap jalan di belakang Cloudflare. Alternatif subdomain terpisah: `deploy/nginx/workpulse-meet.conf`.
3. Firewall: **UDP 50000-50200** dan **TCP 7881** harus bisa dijangkau dari internet (jalur media WebRTC, langsung ke IP server, tidak lewat Nginx/Cloudflare).
4. Jalankan SFU: `docker compose --profile meet up -d` (service `livekit`, `network_mode: host`).

Lokal/dev: jalankan `livekit-server --dev` (key/secret `devkey`/`secret`) lalu set `LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret`.

Klien: **web** (`web/`, paket `@livekit/components-react` + `livekit-client`, dimuat lazy jadi bundel utama tetap ramping) menyajikan halaman **Meetings**; **Mac native** (`desktop/`, paket `client-sdk-swift`) membuka jendela meeting dari tombol *Start meeting*. Keduanya join room yang sama (di-namespace per organisasi), jadi tim campuran Mac + Windows bisa rapat bareng.

## Pengujian

```bash
bun run test       # semua: unit + E2E
bun run test:unit  # 11 tes API server + 24 tes XCTest (engine tracker + verifikasi update)
bun run test:e2e   # 8 tes Playwright (browser + WorkPulse.app native asli)
```

Tes E2E mencakup: registrasi & setup lewat UI, engine tracker → dashboard/timeline/laporan/CSV/aplikasi, alur persetujuan waktu manual, isolasi hak akses, serta WorkPulse.app asli (login, tracking, idle keep/discard, muncul online di dashboard, offline lalu sinkron ulang, sesi tetap ada setelah restart, keluar dengan bersih). Aplikasi dikendalikan lewat hook otomasi khusus tes (`WP_E2E_DIR`) yang memanggil fungsi yang sama dengan tombol UI; klik UI SwiftUI-nya sendiri tidak diotomasi.

## Struktur

```
server/   Hono API di Bun + SQLite (node:sqlite); migrations/ = skema database
web/      React 18 + Vite + Recharts
desktop/  Swift package: WorkPulseCore (engine, tanpa UI, dites XCTest),
          WorkPulse (app menu bar SwiftUI + sensor macOS), WorkPulseSim (alat tes)
e2e/      Playwright
```

## Kenapa native

Sensor memakai API sistem langsung: `CGEventSource` (waktu idle, 1 panggilan/detik), `NSWorkspace` (aplikasi aktif), `ScreenCaptureKit` (screenshot hanya 1× per interval). Hasil ukur saat timer berjalan: ±75–80 MB RAM, ±0,3% CPU, bundle 1,2 MB.

Catatan: aplikasi desktop (tracker) saat ini hanya untuk macOS. Untuk Windows perlu klien terpisah (mis. C#/.NET) yang memakai API server yang sama. Khusus **meeting**, pengguna Windows/OS lain cukup pakai halaman **Meetings** di dashboard web (browser) — join room yang sama dengan pengguna Mac native.
