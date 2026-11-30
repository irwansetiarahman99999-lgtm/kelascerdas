![Logo KelasCerdas](logo-kelascerdas.png)

# KelasCerdas Online

**Belajar · Berlatih · Bertumbuh**  
Untuk guru dan siswa SDN Barambai Kolam Kiri 5.  
Pembuat: **Irwan Setia Rahman, S.Pd.** (dicantumkan pada halaman Tentang di panel guru).

KelasCerdas adalah aplikasi kuis, tugas/PR, dan latihan Simulasi TKA dengan tema Midnight Professional. Antarmuka dirancang agar langkah kerja guru tetap sederhana.

## Yang tersedia dalam paket ini

- Panel guru menggunakan login Supabase.
- Pengelolaan kelas dan siswa.
- Editor kuis dengan 2, 3, atau 4 pilihan per soal, soal isian singkat, poin, Tujuan Pembelajaran/indikator, timer, dan pembahasan.
- Pengaturan massal: centang beberapa soal atau pilih semua, lalu terapkan jumlah opsi A–B/A–C/A–D dan poin seragam sekaligus.
- Saat membuat tugas, guru dapat memilih apakah kunci jawaban benar dan/atau pembahasan ditampilkan setelah siswa mengirim jawaban. Pilihan tersembunyi tidak dikirim oleh fungsi server ke perangkat siswa.
- **Unggah soal melalui template Excel** (`Template_Soal_KelasCerdas.xlsx`) atau template CSV cadangan.
- Pratinjau dan validasi sebelum soal dipindahkan ke editor. Soal baru benar-benar tersimpan setelah guru menekan **Simpan kuis online**.
- Bank kuis untuk dipakai kembali.
- Tugas/PR dan kuis kelas dengan kode serta tautan untuk siswa.
- Mode Standar dan Simulasi TKA dipilih guru saat membuat aktivitas.
- Halaman siswa responsif untuk HP, timer per soal, dan penilaian berbobot poin di database.
- Setelah jawaban berhasil terkirim, tampilan ulasan mengikuti kebijakan tiap tugas: kunci benar dan pembahasan bisa ditampilkan atau disembunyikan oleh guru.
- Hasil siswa di panel guru.
- Modul Administrasi & Remedial: profil sekolah, database siswa (nama, NIS, kelas), tambah/ubah/hapus, pencarian dan filter kelas, TP/KKM, pemetaan soal, bank soal remedial, diagnosis hasil per TP, dan impor siswa CSV.
- Halaman Tentang berada di bagian paling bawah panel guru.

## Isi file

- `index.html` — panel guru.
- `student.html` — halaman peserta/siswa.
- `remedial-admin.html` — administrasi TP/KKM, pemetaan, bank remedial, diagnosis, profil sekolah, dan impor siswa.
- `about.html` — informasi aplikasi dan nama pembuat.
- `config.js` — URL project dan publishable/anon key Supabase.
- `supabase.sql` — tabel, aturan keamanan, dan fungsi database.
- `Template_Soal_KelasCerdas.xlsx` — template utama soal.
- `Template_Soal_KelasCerdas.csv` — template alternatif jika pembaca Excel tidak bisa dimuat.
- `logo-kelascerdas.png` dan `logo-icon.png` — logo terpilih.
- `MULAI_DI_SINI.txt` — panduan langkah demi langkah.

## Status deployment

Situs KelasCerdas sudah diterbitkan melalui GitHub Pages dan terhubung ke proyek Supabase yang sudah ada. Panel guru, ruang siswa, dan modul Administrasi & Remedial menggunakan `config.js` yang sudah tersimpan di repository. Jangan menimpa `config.js` atau menjalankan ulang migrasi awal pada proyek yang sudah aktif. Perubahan database lanjutan dilakukan melalui migrasi tambahan yang sesuai dengan skema aktif.

Layanan pembaca Excel (SheetJS) dan Supabase JS dimuat dari CDN saat situs online. Jika CDN Excel tidak tersedia, impor CSV tetap disediakan sebagai alternatif. GitHub Pages adalah hosting statis, bukan database.

## Keamanan

`config.js` boleh berisi Project URL dan **publishable key** Supabase (atau anon/public key lama). Jangan pernah menaruh `secret` atau `service_role` key di halaman web. Pastikan SQL dijalankan dan Row Level Security aktif sebelum dipakai oleh siswa. Baca langkah konfigurasi pada `MULAI_DI_SINI.txt`.


## Struktur teknis setelah perapian

- `assets/css/kelascerdas-ui.css` — lapisan tampilan bersama: ukuran huruf, kontras, navigasi, tombol, tabel, dan responsivitas.
- `assets/css/panel-guru.css`, `ruang-siswa.css`, `administrasi-remedial.css`, `tentang.css` — gaya khusus setiap halaman.
- `assets/js/panel-guru.js`, `ruang-siswa.js`, `administrasi-remedial.js` — logika aplikasi dipisahkan dari HTML agar lebih mudah dirawat.
- `config.js` tetap menjadi satu-satunya berkas konfigurasi koneksi Supabase dan tidak diubah.

Menu Data Siswa dan Import Siswa pada Administrasi digabung dalam satu area kerja. Impor massal tetap tersedia, berdampingan dengan pengelolaan data per siswa.

 
## Workspace guru dua kolom

Panel Guru menggunakan navigasi samping dengan alur Beranda, Persiapan, Buat & Kelola, Pelaksanaan & Hasil, Tindak Lanjut, lalu Pengaturan. Editor kuis dipisahkan dari Perpustakaan Kuis agar guru dapat membuat atau mengelola kuis tanpa panel yang terlalu padat. Database siswa, diagnosis TP, remedial, dan koneksi Supabase tetap menggunakan data serta fungsi yang sudah ada.

Perbaikan database 30 November 2026 pada `get_public_activity` memastikan kolom `is_remedial` ikut dibaca sebelum dikembalikan pada aktivitas publik.

 
## Arsip rekap nilai ke Google Drive

Pada menu Hasil Siswa, guru dapat mengunduh rekap dalam format Excel atau mengunggahnya ke folder Google Drive `KelasCerdas/Rekap Nilai`. Unggah menggunakan Edge Function `google-drive-oauth` dan refresh token yang disimpan terenkripsi di Supabase Vault. Token Google tidak dikirim ke browser.

 
## Penambahan siswa sekaligus

Pada Panel Guru > Kelas & Siswa, guru membuat kelas lalu memilih kelas tujuan dan menempel daftar nama siswa (satu nama per baris). Nama yang sudah terdaftar pada kelas tersebut dilewati agar tidak ganda. NIS bersifat opsional dan dapat ditulis setelah nama dengan pemisah `|`.
