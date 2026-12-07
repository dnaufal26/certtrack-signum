# Operasi dan Pemeliharaan CertTrack Signum

Situs tersedia di [CertTrack Signum](https://certtrack-signum.vercel.app/). Pengurus menggunakan [portal pengurus](https://certtrack-signum.vercel.app/?admin=1). Kedua registry memakai Ethereum Sepolia dengan chain ID `11155111`. Pertahankan V1 untuk sertifikat dan QR lama. Gunakan V2 untuk sertifikat baru.

## SOP penggunaan

| Pelaksana | Prosedur | Bukti yang dicatat |
| --- | --- | --- |
| Pemeriksa | Buka tautan QR, cocokkan ID dan registry, pilih PDF dan klik **Periksa Sertifikat**. Masukkan ID dan registry secara manual bila QR tidak tersedia. | Versi, ID, status, dan SHA-256 yang ditampilkan |
| Penerbit A | Pilih registry dan buat QR dari ID yang belum digunakan. Tempel QR pada PDF, simpan versi final, kemudian terbitkan hash dengan wallet A. | ID, alamat registry, hash PDF, dan hash transaksi |
| Penerbit A | Simpan PDF final di arsip. Untuk pencabutan, siapkan PDF berita acara, ajukan dengan wallet A, catat PID, lalu simpan PDF sebagai **Berita Acara** dengan ID, registry, dan PID tersebut. | Receipt penerbitan, receipt usulan, PID, dan SHA-256 berita acara |
| Pengesah B | Buka registry dan PID pending. Masuk ke arsip dengan akun petugas. Klik **Ambil Berita Acara dari Arsip**, lalu buka PDF terverifikasi. PDF asli juga dapat dipilih dari komputer. Periksa isi dan hash sebelum memutuskan. | PID, SHA-256, dan hash transaksi persetujuan atau penolakan |
| Petugas arsip | Pilih registry, ID, dan jenis dokumen. Untuk berita acara, isi PID. Simpan dari PDF asli atau unduh kembali. Pastikan laporan aplikasi menampilkan hash yang cocok dengan kontrak. | Registry, ID, jenis dokumen, PID, dan SHA-256 |
| Governance G | Pada V2, periksa ID dan PID pending sebelum membatalkan. Pastikan sertifikat tetap aktif, status proposal menjadi **Cancelled**, dan PID pending kembali ke nol. | Hash transaksi pembatalan dan pembacaan status sesudahnya |

Pencabutan yang disetujui bersifat permanen pada registry itu. Setelah disetujui, PDF yang byte-nya masih identik tetap berstatus **Dicabut**. Penolakan dan pembatalan memungkinkan pengajuan baru dengan PID baru.

### Pemulihan akun petugas

1. Di Supabase Authentication, cocokkan pengguna yang sudah tercatat dengan `archive_members.user_id`. Periksa konfirmasi email, identitas email, pemblokiran, dan waktu login terakhir.
2. Minta pemegang akun memasukkan kredensial langsung di portal. Untuk kata sandi yang terlupa, gunakan pemulihan pada pengguna tersebut di dashboard dan minta pemegang akun menyelesaikan email pemulihan.
3. Bandingkan UID dan baris keanggotaan sebelum dan sesudah pengujian. Gunakan status **Petugas arsip terautentikasi** dan akses fixture sebagai bukti.

## SOP pergantian pengurus

1. Catat alamat A, B dan G saat ini, alamat pengganti, chain ID, registry, dan daftar usulan pending. Cocokkan kepemilikan wallet baru secara terpisah dan pastikan A, B, serta G berbeda.
2. Untuk setiap usulan V2 pending, identifikasi pengusul historis dan rencanakan peninjauan sebelum rotasi atau pembatalan oleh G. Kontrak melarang pengusul meninjau usulannya sendiri setelah ia menjadi B.
3. Pemegang G memilih **Ganti Pengurus**, memeriksa alamat dan jaringan, lalu menandatangani transaksi yang telah disetujui. Setelah konfirmasi, baca ulang `issuerA()`, `approverB()`, dan `governance()`. Alamat G pada kontrak V2 bersifat tetap.
4. Uji hak wallet pengganti dengan fixture. Simpan receipt, alamat lama dan baru serta waktu perubahan. Untuk V1, alamat A dan B tetap sejak deployment. Bawa catatan V1 sebagai arsip historis.
5. Kelola hak arsip terpisah dari wallet. Gunakan akun individual dan UID yang tervalidasi. Jika dukungan akses harus dihentikan, administrator menghapus keanggotaan pihak yang bersangkutan sesuai persetujuan tim. Pastikan pengguna kehilangan akses metadata dan objek meskipun sesi Auth masih aktif.

## Arsitektur dan batas kepercayaan

```mermaid
flowchart TD
    U["Pemeriksa dan pengurus"] --> W["Portal Vite di Vercel"]
    W --> R["Registry V1 dan V2 di Sepolia"]
    W --> A["Supabase Auth"]
    W --> D["Postgres dan Storage privat"]
    A --> D
```

- **Ethereum** menyimpan hash PDF, status sertifikat, serta hash, status, dan PID usulan. Wallet menandatangani transaksi. QR membawa ID dan versi registry sehingga satu ID dapat dicek pada namespace yang tepat.
- **Auth** memverifikasi akun email. UID mengacu ke `archive_members.user_id`. Pemeriksaan wallet dan keanggotaan arsip merupakan dua pemeriksaan terpisah.
- **Postgres** menyimpan metadata dengan kunci gabungan chain ID, alamat registry, ID sertifikat, jenis, dan PID. RLS mengizinkan petugas membaca arsip dan menambah metadata dengan UID sendiri.
- **Storage** menyimpan PDF di bucket privat `certificates`. Nama objek mencakup chain, kontrak, ID, jenis, PID, dan hash. Aplikasi memeriksa indeks, byte hasil unduh, dan catatan blockchain sebelum membuka dokumen.
- Pemeriksaan hash di aplikasi melengkapi kewenangan kontrak. Keputusan on-chain yang ditandatangani B tetap berlaku bila dikirim lewat antarmuka lain yang sah.

## Pemeliharaan dan rilis

1. Jalankan `npm ci` dan `npm test` dari `chain/`. Jalankan `npm ci` dan `npm run build` dari `frontend/`. Gunakan Node.js 22.12 atau lebih baru.
2. Cocokkan SHA dari commit GitHub dengan kolom **Source** deployment Vercel. Root proyek Vercel adalah `frontend`. Output build adalah `dist`. Uji QR V1/V2, status koneksi portal, dan sesi arsip pada preview sebelum menetapkan rilis produksi.
3. Isi pengaturan Vercel memakai URL Supabase dan publishable key yang memang ditujukan untuk browser. Simpan kata sandi, private key wallet, dan kunci service-role di penyimpanan kredensial yang semestinya.
4. Audit ulang grant, RLS, constraints, bucket, dan keanggotaan setelah perubahan hak akses. Jaga bucket dalam mode privat. Lacak percobaan penyimpanan yang gagal dan pasangan indeks–objek yang tidak lengkap.
5. Jika situs perlu dipulihkan, pilih deployment Vercel terakhir yang sudah diuji. Catat kembali SHA yang aktif. Riwayat transaksi dan isi arsip mengikuti sistem masing-masing.

Lihat [bukti pengujian](TEST-EVIDENCE.md) untuk batas audit dan skenario yang sudah dijalankan.
