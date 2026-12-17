// worker.js — proses kompres berjalan di "latar belakang" browser
// supaya halaman tidak macet saat PDF besar sedang diproses.
import * as mupdf from "./lib/mupdf.js";
import { kompresKeTarget } from "./kompres.js";

self.onmessage = (e) => {
  const { id, data, target } = e.data;
  try {
    const log = (teks) => self.postMessage({ type: "log", id, teks });
    const r = kompresKeTarget(mupdf, new Uint8Array(data), target, log);
    const salinan = r.data.slice(); // pastikan buffer milik sendiri sebelum dikirim
    self.postMessage(
      { type: "hasil", id, data: salinan.buffer, dpi: r.dpi, kualitas: r.kualitas,
        tercapai: r.tercapai, alasan: r.alasan || null },
      [salinan.buffer]
    );
  } catch (err) {
    self.postMessage({ type: "gagal", id, pesan: (err && err.message) || String(err) });
  }
};

self.postMessage({ type: "siap" });
