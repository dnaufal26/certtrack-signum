# Bukti Pengujian CertTrack Signum

Tanggal audit 8 Desember 2026 WIB. Audit Supabase dilakukan pada proyek yang digunakan situs produksi.

## Supabase

| Pemeriksaan | Observasi aktual |
| --- | --- |
| Identitas petugas | Akun lama menggunakan email terkonfirmasi dan memiliki metode login kata sandi. Keanggotaan merujuk UID yang sama. Login terakhir yang tercatat sebelum audit adalah 7 Desember 2026 pukul 15.48 WIB. |
| RLS | Aktif pada `archive_members`, `archive_entries`, dan `storage.objects`. Petugas hanya bisa membaca keanggotaannya sendiri. Akses indeks dan objek memerlukan keanggotaan. |
| Grant | `authenticated` memiliki SELECT pada keanggotaan serta SELECT dan INSERT pada indeks. `anon` tidak memiliki grant ke kedua tabel. |
| Constraint | Keanggotaan memakai PK UID dan FK ke Auth. Indeks memakai PK gabungan dan memeriksa format ID, jenis, format hash, format alamat kontrak, serta hubungan jenis dokumen dengan PID. Seluruh constraint yang diperiksa berstatus tervalidasi. |
| Penyimpanan | Bucket privat dengan batas 10 MiB dan MIME `application/pdf`. Satu baris indeks sertifikat V1 cocok dengan satu objek pada path yang diturunkan dari metadata. |
| Peran database | Pembacaan dalam transaksi read-only sebagai `authenticated` dengan konteks UID petugas menampilkan jumlah keanggotaan, indeks, dan objek 1/1/1. Konteks UID nonanggota menghasilkan 0/0/0. |
| REST anonim | GET ke `archive_entries` dengan publishable key ditolak dengan PostgreSQL `42501`. |
| Storage anonim | Endpoint objek autentikasi menolak request tanpa header Authorization dengan `400 InvalidRequest`. Endpoint objek publik pada bucket yang sama menghasilkan `404 NoSuchBucket`. Kedua probe menggunakan path dari objek yang keberadaannya sudah diverifikasi. |

Kolom `chain_id` di indeks bertipe teks dan belum memiliki CHECK format. CHECK PID berita acara membatasi panjang desimal, sementara batas numerik `uint256` diperiksa di aplikasi. Keanggotaan adalah batas untuk penulisan langsung dalam API. Pencocokan SHA-256 ke blockchain dijalankan oleh aplikasi ketika mengunggah, mengunduh, dan mengambil berita acara untuk B.

Uji peran database memakai konteks klaim untuk mengisolasi RLS. Uji REST dan Storage anonim dilakukan langsung lewat endpoint jaringan. Pengujian ini tidak mengeluarkan token pengguna atau membaca isi dokumen privat.

## Regresi dan bukti deployment

Suite menggunakan Solidity 0.8.38 dan EVM Hardhat lokal. Skenario mencakup penerbitan V1/V2, deteksi PDF berbeda, duplikasi, hak A/B, PID pending, penolakan, persetujuan, pembatalan dan rotasi V2, konflik pengusul, serta pemeriksaan bytes PDF sertifikat dan berita acara terhadap indeks dan kontrak.

- `npm ci` dan `npm test` di `chain/` berhasil. Hasil akhir 14 lulus dari 14 skenario.
- `npm ci` dan `npm run build` di `frontend/` berhasil. Vite 8.3.8 mentransformasi 227 modul. Modul arsip dimuat terpisah di portal pengurus.

Rilis produksi sebelumnya tercatat pada [deployment `CtKG3fQn6`](https://vercel.com/dnaufal26/certtrack-signum/CtKG3fQn6A2WY1u67T9UmHMVCh6d) dengan [commit `696377d`](https://github.com/dnaufal26/certtrack-signum/commit/696377d83a2577d8fef5d3c0e394c02dae1804cf). Bukti rilis tersebut mencakup resolusi QR V2, hasil PDF **Tidak Cocok** di V2, hasil **Tidak Terdaftar** untuk ID yang sama di V1, pembacaan peran V2, dan penolakan unduhan arsip tanpa login.

Bukti audit database dan regresi lokal belum menjadi bukti login pengguna dengan kata sandi, pemulihan byte PDF dari bucket oleh petugas, atau transaksi Sepolia baru. Simpan receipt dan hasil uji alur tersebut setelah sesi petugas dan persetujuan transaksi tersedia.
