// ============================================================================
// kompres.js — inti kompres PDF sesuai target ukuran
// Versi JavaScript dari kompres_pdf.py, memakai MuPDF (mesin yang sama dengan
// PyMuPDF) yang berjalan di browser lewat WebAssembly.
//
// Alur (sama dengan script Python):
//   Langkah A: kompres tanpa menurunkan kualitas (buang data sampah).
//   Langkah B: untuk tiap DPI di DAFTAR_DPI (tajam -> kasar), cari kualitas
//              JPEG tertinggi yang hasilnya masih <= target (binary search).
// ============================================================================

export const DAFTAR_DPI = [300, 200, 150, 120, 96, 72, 60];
export const KUALITAS_MAKS = 95;
export const KUALITAS_MIN = 40;          // batas bawah agar gambar tidak terlalu rusak
export const KUALITAS_MIN_DARURAT = 15;  // hanya dipakai pada resolusi terakhir

const OPSI_SIMPAN = "garbage=deduplicate,compress=yes,clean=yes";
const BATAS_CACHE_BYTE = 300 * 1024 * 1024; // simpan hasil perkecilan gambar di memori maks. ~300 MB
const PIKSEL_MIN = 64 * 64;                  // gambar sangat kecil (ikon) tidak disentuh

export function formatUkuran(b) {
  if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + " MB";
  return Math.round(b / 1024) + " KB";
}

/** Ubah '500KB', '2 MB', '1,5mb' menjadi jumlah byte (sama dengan baca_ukuran). */
export function bacaUkuran(teks) {
  const t = String(teks).trim().toUpperCase().replace(/,/g, ".").replace(/\s+/g, "");
  const m = t.match(/^(\d+(?:\.\d+)?)(KB|MB|K|M)?$/);
  if (!m || parseFloat(m[1]) <= 0) throw new Error("Format ukuran salah");
  const angka = parseFloat(m[1]);
  const satuan = m[2] || "KB";
  return Math.floor(angka * 1024 * (satuan.startsWith("M") ? 1024 : 1));
}

function simpan(doc) {
  const buf = doc.saveToBuffer(OPSI_SIMPAN);
  const hasil = buf.asUint8Array().slice();
  buf.destroy();
  return hasil;
}

function nama(obj) {
  return obj && obj.isName() ? obj.asName() : null;
}

// ---------------------------------------------------------------------------
// Analisis: gambar mana saja yang boleh dikompres, dan seberapa besar
// gambar itu tampil di halaman (untuk menghitung DPI efektifnya).
// ---------------------------------------------------------------------------
function analisis(mupdf, doc) {
  // 1) Ukuran tampil tiap gambar (dalam point, 72 point = 1 inci)
  const tampil = new Map(); // "lebar x tinggi piksel" -> {w, h} terbesar
  let halW = 0, halH = 0;
  const catat = (image, ctm) => {
    const k = image.getWidth() + "x" + image.getHeight();
    const w = Math.hypot(ctm[0], ctm[1]);
    const h = Math.hypot(ctm[2], ctm[3]);
    const lama = tampil.get(k);
    if (!lama || w * h > lama.w * lama.h) tampil.set(k, { w, h });
  };
  const n = doc.countPages();
  for (let i = 0; i < n; i++) {
    const page = doc.loadPage(i);
    const b = page.getBounds();
    halW = Math.max(halW, b[2] - b[0]);
    halH = Math.max(halH, b[3] - b[1]);
    const dev = new mupdf.Device({
      fillImage: (image, ctm) => catat(image, ctm),
    });
    try { page.run(dev, mupdf.Matrix.identity); } catch (e) { /* halaman rusak: lewati */ }
    dev.close(); dev.destroy(); page.destroy();
  }

  // 2) Cari semua objek gambar di PDF
  const jumlahObj = doc.countObjects();
  const dipakaiSebagaiMask = new Set();
  const calon = [];
  for (let i = 1; i < jumlahObj; i++) {
    let obj;
    // (dipakai sebagai referensi tidak langsung: isStream/readRawStream butuh nomor objeknya)
    try { obj = doc.newIndirect(i); if (!obj.isStream()) continue; } catch (e) { continue; }
    if (nama(obj.get("Subtype")) !== "Image") continue;
    for (const kunci of ["SMask", "Mask"]) {
      const m = obj.get(kunci);
      if (m && m.isIndirect()) dipakaiSebagaiMask.add(m.asIndirect());
    }
    calon.push({ num: i, obj });
  }

  const gambar = [];
  for (const { num, obj } of calon) {
    if (dipakaiSebagaiMask.has(num)) continue;                 // mask transparansi
    const im = obj.get("ImageMask");
    if (im && im.isBoolean() && im.asBoolean()) continue;
    const bpc = obj.get("BitsPerComponent");
    if (bpc && bpc.isNumber() && bpc.asNumber() === 1) continue; // hitam-putih 1-bit, sudah kecil
    const filter = obj.get("Filter");
    const f = nama(filter) || (filter && filter.isArray() && filter.length ? nama(filter.get(0)) : null);
    if (f === "JBIG2Decode" || f === "CCITTFaxDecode") continue;
    const mask = obj.get("Mask");
    if (mask && mask.isArray()) continue;                       // color-key mask, rusak bila jadi JPEG
    const smask = obj.get("SMask");
    if (smask && !smask.isNull() && !smask.get("Matte").isNull()) continue;
    const w = obj.get("Width").asNumber(), h = obj.get("Height").asNumber();
    if (!(w * h >= PIKSEL_MIN)) continue;
    const raw = obj.readRawStream();
    const ukuranAsli = raw.getLength();
    raw.destroy();

    // DPI efektif: piksel dibagi ukuran tampil (inci)
    let disp = tampil.get(w + "x" + h);
    if (!disp || disp.w < 1 || disp.h < 1) {
      // tidak ketemu di halaman: anggap tampil sebesar halaman
      const s = Math.min(halW / w, halH / h);
      disp = { w: w * s, h: h * s };
    }
    const dpiEfektif = Math.min(w / (disp.w / 72), h / (disp.h / 72));
    gambar.push({ num, w, h, ukuranAsli, dpiEfektif });
  }
  return gambar;
}

// ---------------------------------------------------------------------------
// Perkecil satu gambar ke DPI tertentu -> Pixmap RGB/Gray siap dijadikan JPEG
// ---------------------------------------------------------------------------
function siapkanPixmap(mupdf, doc, g, dpi) {
  const img = doc.loadImage(doc.newIndirect(g.num));
  let pix = img.toPixmap();
  img.destroy();
  const cs = pix.getColorSpace();
  const abu = !!(cs && cs.isGray());
  const csTarget = abu ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
  if (!cs || !(cs.isGray() || cs.isRGB()) || pix.getAlpha()) {
    const p2 = pix.convertToColorSpace(csTarget, false);
    pix.destroy();
    pix = p2;
  }
  let nw = g.w, nh = g.h;
  if (g.dpiEfektif > dpi + 10) {                 // sama dengan dpi_threshold = dpi + 10
    const skala = dpi / g.dpiEfektif;
    nw = Math.max(1, Math.round(g.w * skala));
    nh = Math.max(1, Math.round(g.h * skala));
    const sumber = new mupdf.Image(pix);
    const hasil = new mupdf.Pixmap(csTarget, [0, 0, nw, nh], false);
    hasil.clear(255);
    const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, hasil);
    dev.fillImage(sumber, [nw, 0, 0, nh, 0, 0], 1);
    dev.close(); dev.destroy(); sumber.destroy(); pix.destroy();
    pix = hasil;
  }
  return { pix, abu, nw, nh };
}

// ---------------------------------------------------------------------------
// Satu percobaan: buka ulang PDF, tulis gambar JPEG pada DPI & kualitas tsb.
// ---------------------------------------------------------------------------
function kompresGambar(mupdf, dataPdf, gambar, dpi, kualitas, cache) {
  const doc = new mupdf.PDFDocument(dataPdf);
  for (const g of gambar) {
    let siap = cache.get(g.num);
    const sementara = !siap;
    if (!siap) siap = siapkanPixmap(mupdf, doc, g, dpi);
    const jpeg = siap.pix.asJPEG(kualitas, false);
    if (jpeg.length < g.ukuranAsli) {          // hanya ganti kalau memang lebih kecil
      const ref = doc.newIndirect(g.num);
      ref.writeRawStream(jpeg);
      ref.put("Filter", doc.newName("DCTDecode"));
      ref.put("ColorSpace", doc.newName(siap.abu ? "DeviceGray" : "DeviceRGB"));
      ref.put("BitsPerComponent", doc.newInteger(8));
      ref.put("Width", doc.newInteger(siap.nw));
      ref.put("Height", doc.newInteger(siap.nh));
      ref.delete("DecodeParms");
      ref.delete("Decode");
    }
    if (sementara) siap.pix.destroy();
  }
  const hasil = simpan(doc);
  doc.destroy();
  return hasil;
}

function isiCache(mupdf, dataPdf, gambar, dpi) {
  const cache = new Map();
  const doc = new mupdf.PDFDocument(dataPdf);
  let total = 0;
  const ukuran = [];
  for (const g of gambar) {
    const skala = g.dpiEfektif > dpi + 10 ? dpi / g.dpiEfektif : 1;
    const perkiraan = Math.round(g.w * skala) * Math.round(g.h * skala) * 3;
    ukuran.push(Math.round(g.w * skala) + "x" + Math.round(g.h * skala));
    if (total + perkiraan > BATAS_CACHE_BYTE) continue; // terlalu besar: dihitung ulang tiap percobaan
    cache.set(g.num, siapkanPixmap(mupdf, doc, g, dpi));
    total += perkiraan;
  }
  doc.destroy();
  return { cache, tanda: ukuran.join(",") };
}

function kosongkanCache(cache) {
  for (const s of cache.values()) s.pix.destroy();
  cache.clear();
}

function cariKualitasTerbaik(mupdf, dataPdf, gambar, dpi, target, qMin, cache, log) {
  let data = kompresGambar(mupdf, dataPdf, gambar, dpi, qMin, cache);
  log(`    ${dpi} DPI, kualitas ${qMin}% -> ${formatUkuran(data.length)}`);
  if (data.length > target) return { terbaik: null, gagal: data };

  let terbaik = { kualitas: qMin, data };
  let bawah = qMin + 1, atas = KUALITAS_MAKS;
  while (bawah <= atas) {
    const tengah = Math.floor((bawah + atas) / 2);
    data = kompresGambar(mupdf, dataPdf, gambar, dpi, tengah, cache);
    log(`    ${dpi} DPI, kualitas ${tengah}% -> ${formatUkuran(data.length)}`);
    if (data.length <= target) { terbaik = { kualitas: tengah, data }; bawah = tengah + 1; }
    else atas = tengah - 1;
  }
  return { terbaik, gagal: null };
}

/**
 * Hasil: { data, dpi, kualitas, tercapai, alasan }
 * @param mupdf  modul mupdf.js yang sudah dimuat
 * @param asli   Uint8Array isi file PDF
 * @param target batas ukuran dalam byte
 * @param log    fungsi untuk menampilkan progres
 */
export function kompresKeTarget(mupdf, asli, target, log = () => {}) {
  let doc;
  try {
    doc = mupdf.Document.openDocument(asli, "application/pdf");
  } catch (e) {
    throw new Error("File bukan PDF atau rusak");
  }
  if (doc.needsPassword()) { doc.destroy(); throw new Error("PDF terkunci password"); }
  doc.destroy();

  // Langkah A: kompres tanpa menurunkan kualitas
  let rapi;
  try {
    const d = new mupdf.PDFDocument(asli);
    rapi = simpan(d);
    d.destroy();
  } catch (e) { rapi = asli; }
  if (rapi.length > asli.length) rapi = asli;
  log(`  Kompres tanpa kehilangan kualitas -> ${formatUkuran(rapi.length)}`);
  if (rapi.length <= target) return { data: rapi, dpi: null, kualitas: null, tercapai: true };

  // Langkah B: turunkan kualitas & resolusi gambar bertahap
  const docA = new mupdf.PDFDocument(rapi);
  const gambar = analisis(mupdf, docA);
  docA.destroy();
  log(`  Ditemukan ${gambar.length} gambar yang bisa diperkecil`);
  if (!gambar.length) {
    return { data: rapi, dpi: null, kualitas: null, tercapai: false, alasan: "tanpa-gambar" };
  }

  let terkecil = rapi;
  let tandaSebelum = null;
  for (let i = 0; i < DAFTAR_DPI.length; i++) {
    const dpi = DAFTAR_DPI[i];
    const terakhir = i === DAFTAR_DPI.length - 1;
    const qMin = terakhir ? KUALITAS_MIN_DARURAT : KUALITAS_MIN;
    const { cache, tanda } = isiCache(mupdf, rapi, gambar, dpi);
    // Kalau DPI ini tidak mengubah ukuran gambar apa pun dibanding DPI sebelumnya,
    // hasilnya pasti sama -> lewati (kecuali DPI terakhir yang memakai kualitas darurat).
    if (tanda === tandaSebelum && !terakhir) { kosongkanCache(cache); continue; }
    tandaSebelum = tanda;
    const { terbaik, gagal } = cariKualitasTerbaik(mupdf, rapi, gambar, dpi, target, qMin, cache, log);
    kosongkanCache(cache);
    if (terbaik) return { data: terbaik.data, dpi, kualitas: terbaik.kualitas, tercapai: true };
    if (gagal.length < terkecil.length) terkecil = gagal;
  }
  return { data: terkecil, dpi: null, kualitas: null, tercapai: false, alasan: "terlalu-kecil" };
}
