# CertTrack Signum

CertTrack Signum memeriksa keaslian sertifikat PDF dengan mencocokkan SHA-256 dokumen dengan catatan di Ethereum Sepolia. PDF pemeriksaan diproses di browser. Salinan dari petugas arsip disimpan di bucket privat Supabase.

## Memeriksa sertifikat

1. Buka [CertTrack Signum](https://certtrack-signum.vercel.app/) atau pindai QR pada sertifikat.
2. Pilih registry yang tercantum pada QR atau informasi penerbitan, masukkan ID, lalu pilih PDF.
3. Klik **Periksa Sertifikat**. Hasil dapat berupa **Valid**, **Tidak Cocok**, **Tidak Terdaftar**, atau **Dicabut**.

QR lama yang hanya berisi ID diarahkan ke V1. QR baru memuat ID dan versi. Status **Dicabut** tetap ditampilkan ketika PDF asli cocok dengan hash penerbitan.

## Operasi pengurus

Buka [Portal Pengurus](https://certtrack-signum.vercel.app/?admin=1). Hubungkan wallet dengan chain ID Sepolia `11155111`. Portal mendeteksi peran dari kontrak yang dipilih. Untuk penerbitan baru gunakan V2.

| Peran | Tindakan |
| --- | --- |
| Penerbit A | Buat QR, terbitkan hash PDF final, dan ajukan pencabutan dengan PDF berita acara |
| Pengesah B | Tinjau PID yang masih pending. Untuk menyetujui, pilih berita acara yang hash-nya cocok |
| Governance G | Di V2, ganti alamat A dan B atau batalkan usulan pending. Alamat G tetap sejak deployment |
| Anggota arsip | Login dengan akun individual Supabase, lalu simpan atau pulihkan dokumen berdasarkan registry, ID, dan PID untuk berita acara |

Penerbitan baru memakai ID 1–100 karakter berupa huruf, angka, tanda hubung, atau garis bawah. Masukkan QR ke PDF sebelum menerbitkan hash. Catat registry, ID, dan hash transaksi. Pencabutan yang disetujui bersifat permanen. Menolak atau membatalkan usulan mempertahankan status sertifikat dan memungkinkan pengajuan ulang. Kontrak V2 menolak peninjauan oleh pengusul yang kemudian menjabat sebagai B.

## Registry Sepolia

| Versi | Kontrak |
| --- | --- |
| V1 | [0x4fA14044501169Ee12D955492f7457091Fc8fDbA](https://sepolia.etherscan.io/address/0x4fA14044501169Ee12D955492f7457091Fc8fDbA) |
| V2 | [0xdd46a8bdd707d981846b4e4a48615aaf69050f9f](https://sepolia.etherscan.io/address/0xdd46a8bdd707d981846b4e4a48615aaf69050f9f) |

Deployment V2 dicatat di [Etherscan](https://sepolia.etherscan.io/tx/0x0be595e00ef49ba3dff350c367b2802fcd979516a52e80764d0213caa7b8babc). Simpan referensi registry bersama ID saat memindahkan atau membuat ulang QR. Registry merupakan namespace terpisah.

## Menjalankan dan menerbitkan frontend

Gunakan Node.js 22.12+ dan npm.

```sh
cd frontend
npm ci
npm run dev
```

Salin `frontend/.env.example` ke `frontend/.env.local` untuk konfigurasi lokal. Isi URL dan publishable key proyek Supabase untuk mengaktifkan arsip. Variabel `VITE_` dapat dibaca dari bundel browser. Simpan kunci privat wallet, password, dan Supabase service-role key di luar variabel tersebut.

Untuk Vercel, gunakan framework Vite, direktori proyek `frontend`, perintah `npm run build`, dan output `dist`. Konfigurasikan URL dan publishable key Supabase untuk Preview dan Production, lalu bangun ulang. Periksa tautan produksi setelah promosi. Jika rollback diperlukan, pulihkan deployment Vercel sebelumnya. Rollback frontend hanya memulihkan versi situs. Status blockchain dan data arsip tetap mengikuti sistem masing-masing.

Supabase memakai tabel `archive_members` dan `archive_entries` serta bucket privat `certificates`. Pastikan RLS membatasi pembacaan dan penulisan kepada anggota yang berwenang. Arsip mencocokkan hash dengan blockchain saat menyimpan dan mengunduh. Path file dibedakan berdasarkan chain, alamat kontrak, ID, jenis, PID, dan hash. Keanggotaan arsip dikelola terpisah dari peran wallet.

## Pengujian 7 Desember 2026

- Build produksi Vite berhasil dari dependensi yang dipasang melalui `npm ci`.
- Sepuluh tes regresi menggunakan kontrak V1/V2 yang dipasang pada EVM lokal Hardhat dan byte [PDF contoh](docs/samples/sertifikat-dummy.pdf) sungguhan.
- Hasil mencakup file diubah, ID belum terdaftar atau duplikat, otorisasi A/B, usulan pending, penolakan, persetujuan, rotasi pengurus, konflik pengusul, dan pembatalan usulan.
- Uji transaksi lokal memakai akun uji Hardhat. Deployment Sepolia yang tercatat sebelumnya menjadi target baca frontend.

Catatan kronologis tersedia di [docs/progress](docs/progress).
