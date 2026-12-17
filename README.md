# Kompres PDF Sesuai Target Ukuran (versi website)

Versi website dari script `kompres_pdf.py`. Pengguna memilih PDF, mengisi target
ukuran (KB/MB), lalu mengunduh hasilnya dengan nama `namafile_kompres.pdf`.

**Penting:** PDF diproses di browser pengguna (memakai MuPDF versi WebAssembly,
mesin yang sama dengan PyMuPDF). Tidak ada file yang dikirim ke server, sehingga
hosting di Cloudflare cukup yang gratis dan tidak butuh Python.

## Isi folder

| File | Fungsi |
|---|---|
| `index.html` | Tampilan halaman |
| `app.js` | Mengatur tombol, daftar file, dan unduhan |
| `worker.js` | Menjalankan proses kompres di latar belakang agar halaman tidak macet |
| `kompres.js` | Inti kompres (terjemahan langsung dari `kompres_pdf.py`) |
| `lib/` | Mesin MuPDF (jangan diubah) |
| `_headers` | Pengaturan cache untuk Cloudflare |
| `LICENSE` | Lisensi AGPL (wajib karena memakai MuPDF) |

## Cara kerja (sama dengan script Python)

1. **Langkah A** – kompres tanpa menurunkan kualitas (buang data sampah).
   Kalau sudah di bawah target → selesai.
2. **Langkah B** – coba resolusi gambar 300 → 200 → 150 → 120 → 96 → 72 → 60 DPI.
   Pada tiap DPI, cari kualitas JPEG tertinggi (40–95%) yang masih muat di target
   dengan cara *bagi dua* (binary search). DPI terakhir boleh turun sampai kualitas 15%.
3. Kalau tetap tidak muat, yang disimpan adalah versi terkecil.

Angka-angka ini bisa diubah di bagian atas `kompres.js` (`DAFTAR_DPI`, `KUALITAS_MIN`, dst.).

## Langkah 1 — Upload ke GitHub (tanpa perlu Git)

1. Masuk ke github.com → klik **New repository**.
2. Isi nama, misalnya `kompres-pdf`. Pilih **Public** (lihat catatan lisensi di bawah).
   Klik **Create repository**.
3. Di halaman repo yang masih kosong, klik tautan **uploading an existing file**.
4. Ekstrak zip ini di komputer. Buka foldernya, **pilih semua isinya** (termasuk folder `lib`),
   lalu seret ke halaman GitHub. Jangan seret file zip-nya.
5. Pastikan file `index.html` ada di halaman utama repo (bukan di dalam subfolder),
   lalu klik **Commit changes**.

## Langkah 2 — Hosting di Cloudflare Pages

1. Masuk ke dash.cloudflare.com → menu **Workers & Pages** → **Create**.
2. Pilih tab/tautan **Pages** → **Import an existing Git repository**
   (kalau yang muncul pilihan Workers, cari tautan untuk Pages).
3. Hubungkan akun GitHub, pilih repo `kompres-pdf` → **Begin setup**.
4. Isi pengaturan:
   - Framework preset: **None**
   - Build command: **kosongkan** (atau isi `exit 0`)
   - Build output directory: **kosongkan** (atau isi `/`)
5. Klik **Save and Deploy**. Setelah 1–2 menit website aktif di alamat
   `https://kompres-pdf.pages.dev` (atau nama lain sesuai nama proyek).

Setiap kali file di GitHub diubah, Cloudflare otomatis memperbarui website.

## Setelah online

- Ganti tautan "Kode sumber" di bagian bawah `index.html` (cari `id="linkSumber"`)
  dengan alamat repo GitHub Anda.
- Website **tidak bisa** dibuka dengan klik ganda `index.html` di komputer,
  karena mesin PDF harus dimuat lewat server. Untuk mencoba di komputer sendiri:
  buka Terminal di folder ini, ketik `python -m http.server 8000`, lalu buka
  `http://localhost:8000`.

## Catatan lisensi

MuPDF (dan PyMuPDF) memakai lisensi **AGPL**. Artinya, kalau website ini dibuka
untuk umum, kode sumbernya juga harus bisa diakses umum. Cara paling mudah:
repo GitHub dibuat **Public** dan tautan "Kode sumber" di halaman diarahkan ke repo itu.

## Batasan

- PDF yang isinya teks/vektor (bukan gambar) hampir tidak bisa diperkecil lagi.
- Gambar hitam-putih 1-bit (hasil scan mode "dokumen") tidak diubah karena sudah sangat kecil.
- PDF berpassword harus dibuka kuncinya dulu.
- Kecepatan tergantung perangkat pengguna; PDF scan puluhan halaman di HP bisa lambat.
