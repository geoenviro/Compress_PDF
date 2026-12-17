// app.js — tampilan & alur halaman (proses berat ada di worker.js)
import { bacaUkuran, formatUkuran } from "./kompres.js";

const $ = (id) => document.getElementById(id);
const zona = $("zona"), pilihFile = $("pilihFile"), daftarEl = $("daftar"), kosongEl = $("kosong");
const angkaEl = $("angka"), satuanEl = $("satuan"), mulaiBtn = $("mulai"), batalBtn = $("batal");
const statusEl = $("statusMesin");

let daftar = [];          // { id, file, el, url }
let nomor = 0;
let worker = null, mesinSiap = false, sedangProses = false, antrean = [], aktif = null;

// ----------------------------------------------------------------- mesin PDF
function buatWorker() {
  mesinSiap = false;
  statusEl.innerHTML = '<span class="putar"></span> Menyiapkan mesin PDF…';
  worker = new Worker("worker.js", { type: "module" });
  worker.onmessage = terimaPesan;
  worker.onerror = (e) => {
    e.preventDefault();
    statusEl.textContent = location.protocol === "file:"
      ? "Mesin PDF gagal dimuat: halaman ini harus dibuka lewat server (mis. Cloudflare Pages), bukan dengan klik ganda file index.html."
      : "Mesin PDF gagal dimuat. Coba muat ulang halaman, atau pakai Chrome/Edge/Firefox versi terbaru.";
    perbaruiTombol();
  };
}

function terimaPesan(e) {
  const m = e.data;
  if (m.type === "siap") {
    mesinSiap = true;
    statusEl.textContent = "Mesin siap.";
    perbaruiTombol();
    return;
  }
  const item = daftar.find((d) => d.id === m.id);
  if (m.type === "log") {
    if (item) item.el.querySelector("pre").textContent += m.teks + "\n";
    return;
  }
  if (item) {
    if (m.type === "hasil") tampilkanHasil(item, m);
    else tampilkanGagal(item, m.pesan);
  }
  aktif = null;
  lanjutAntrean();
}

// ----------------------------------------------------------------- daftar file
function tambahFile(files) {
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") continue;
    const id = ++nomor;
    const li = document.createElement("li");
    li.className = "file";
    li.innerHTML = `
      <div class="file-atas">
        <div><div class="file-nama"></div><div class="file-info"></div></div>
        <button class="hapus" title="Hapus dari daftar" aria-label="Hapus">×</button>
      </div>
      <div class="status"></div>
      <div class="file-bawah"></div>
      <details hidden><summary>Lihat rincian proses</summary><pre class="log"></pre></details>`;
    li.querySelector(".file-nama").textContent = file.name;
    li.querySelector(".file-info").textContent = "Ukuran asli: " + formatUkuran(file.size);
    li.querySelector(".hapus").onclick = () => hapusFile(id);
    daftarEl.appendChild(li);
    daftar.push({ id, file, el: li, url: null });
  }
  perbaruiTombol();
}

function hapusFile(id) {
  if (sedangProses) return;
  const i = daftar.findIndex((d) => d.id === id);
  if (i < 0) return;
  if (daftar[i].url) URL.revokeObjectURL(daftar[i].url);
  daftar[i].el.remove();
  daftar.splice(i, 1);
  perbaruiTombol();
}

function perbaruiTombol() {
  kosongEl.hidden = daftar.length > 0;
  mulaiBtn.disabled = !mesinSiap || sedangProses || daftar.length === 0;
  batalBtn.hidden = !sedangProses;
  for (const d of daftar) d.el.querySelector(".hapus").disabled = sedangProses;
}

// ----------------------------------------------------------------- proses
async function mulai() {
  let target;
  try {
    target = bacaUkuran(angkaEl.value + satuanEl.value);
  } catch {
    alert("Target ukuran belum benar. Contoh: 300 KB, 1 MB, 1.5 MB");
    angkaEl.focus();
    return;
  }
  sedangProses = true;
  antrean = daftar.map((d) => ({ item: d, target }));
  for (const d of daftar) {
    if (d.url) { URL.revokeObjectURL(d.url); d.url = null; }
    setStatus(d, "", "");
    d.el.querySelector(".file-bawah").innerHTML = "";
    d.el.querySelector("pre").textContent = "";
    d.el.querySelector("details").hidden = true;
    d.el.querySelector(".catatan")?.remove();
  }
  perbaruiTombol();
  lanjutAntrean();
}

async function lanjutAntrean() {
  const job = antrean.shift();
  if (!job) {
    sedangProses = false;
    statusEl.textContent = "Selesai.";
    perbaruiTombol();
    return;
  }
  const { item, target } = job;
  aktif = item;
  setStatus(item, "proses", '<span class="putar"></span> Sedang dikompres…');
  item.el.querySelector("details").hidden = false;
  item.el.querySelector("pre").textContent = `Target: ${formatUkuran(target)}\n`;
  statusEl.textContent = `Memproses ${item.file.name}…`;
  const data = await item.file.arrayBuffer();
  worker.postMessage({ id: item.id, data, target }, [data]);
}

function batal() {
  worker.terminate();
  if (aktif) setStatus(aktif, "gagal", "Dibatalkan");
  for (const { item } of antrean) setStatus(item, "", "");
  antrean = []; aktif = null; sedangProses = false;
  buatWorker();
  perbaruiTombol();
}

function setStatus(item, jenis, html) {
  const el = item.el.querySelector(".status");
  el.innerHTML = jenis ? `<span class="lencana ${jenis}">${html}</span>` : "";
}

function namaHasil(nama) {
  return nama.replace(/\.pdf$/i, "") + "_kompres.pdf";
}

function tampilkanHasil(item, m) {
  const blob = new Blob([m.data], { type: "application/pdf" });
  item.url = URL.createObjectURL(blob);
  const asli = item.file.size, baru = blob.size;
  const hemat = asli > 0 ? Math.max(0, Math.round((1 - baru / asli) * 100)) : 0;

  let label, jenis;
  if (m.tercapai && m.dpi) { label = `OK · ${m.dpi} DPI, kualitas ${m.kualitas}%`; jenis = "ok"; }
  else if (m.tercapai) { label = "OK · tanpa penurunan kualitas"; jenis = "ok"; }
  else { label = "Target tidak tercapai · disimpan versi terkecil"; jenis = "warn"; }
  setStatus(item, jenis, label);

  const bawah = item.el.querySelector(".file-bawah");
  bawah.innerHTML = `<a class="tombol unduh"></a><span class="file-info"></span>`;
  const a = bawah.querySelector("a");
  a.href = item.url;
  a.download = namaHasil(item.file.name);
  a.textContent = "Unduh hasil";
  bawah.querySelector("span").textContent =
    `${formatUkuran(asli)} → ${formatUkuran(baru)} (hemat ${hemat}%)`;

  if (!m.tercapai) {
    const p = document.createElement("p");
    p.className = "catatan";
    p.textContent = m.alasan === "tanpa-gambar"
      ? "PDF ini isinya teks/vektor (bukan gambar), sehingga tidak bisa diperkecil lagi dengan cara menurunkan kualitas gambar."
      : "Sudah diperkecil sampai batas terendah tetapi masih di atas target. Coba target yang lebih besar, atau pecah PDF menjadi beberapa file.";
    item.el.appendChild(p);
  }
}

function tampilkanGagal(item, pesan) {
  setStatus(item, "gagal", "Gagal diproses");
  const p = document.createElement("p");
  p.className = "catatan";
  p.textContent = /password/i.test(pesan)
    ? "PDF ini terkunci password. Buka kuncinya dulu, lalu coba lagi."
    : "Gagal: " + pesan;
  item.el.appendChild(p);
}

// ----------------------------------------------------------------- event
zona.onclick = () => pilihFile.click();
zona.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pilihFile.click(); } };
pilihFile.onchange = () => { tambahFile(pilihFile.files); pilihFile.value = ""; };
for (const ev of ["dragenter", "dragover"]) zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.add("aktif"); });
for (const ev of ["dragleave", "drop"]) zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.remove("aktif"); });
zona.addEventListener("drop", (e) => tambahFile(e.dataTransfer.files));
// cegah browser membuka PDF kalau dilepas di luar zona
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

document.querySelectorAll("#cepat button").forEach((b) => {
  b.onclick = () => { angkaEl.value = b.dataset.v; satuanEl.value = b.dataset.s; };
});
mulaiBtn.onclick = mulai;
batalBtn.onclick = batal;

buatWorker();
perbaruiTombol();
