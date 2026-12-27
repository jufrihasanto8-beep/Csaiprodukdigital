/**
 * Rekening pembayaran per workspace (Pengaturan → Rekening, owner).
 * Bot TIDAK pernah menulis nomor rekening sendiri: AI menulis [KIRIM_REKENING],
 * lalu sistem mengirim pesanRekening() dari data ini apa adanya.
 */
const MAKS_REKENING = 5;

const bersih = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/* Isian dari Pengaturan → { list, salah[] } */
function rapikanRekening(input) {
  const salah = [];
  const list = (Array.isArray(input) ? input : []).map(r => ({
    bank: bersih(r?.bank, 40), nomor: bersih(r?.nomor, 40), nama: bersih(r?.nama, 60),
  })).filter(r => r.bank || r.nomor || r.nama);
  if (list.length > MAKS_REKENING) salah.push(`Maksimal ${MAKS_REKENING} rekening`);
  list.forEach((r, i) => {
    const ke = `Rekening ${i + 1}`;
    if (r.bank.length < 2) salah.push(`${ke}: nama bank / e-wallet wajib diisi`);
    const digit = r.nomor.replace(/\D/g, '');
    if (!/^[\d .-]+$/.test(r.nomor) || digit.length < 5 || digit.length > 25) salah.push(`${ke}: nomor rekening hanya angka (5–25 digit)`);
    if (r.nama.length < 2) salah.push(`${ke}: atas nama wajib diisi`);
  });
  return { list: list.slice(0, MAKS_REKENING), salah };
}

/* Rekening tersimpan di workspace (aman kalau kolom belum ada / isinya rusak) */
function daftarRekening(ws) {
  return (Array.isArray(ws?.rekening) ? ws.rekening : [])
    .filter(r => r && r.bank && r.nomor && r.nama)
    .map(r => ({ bank: String(r.bank), nomor: String(r.nomor), nama: String(r.nama) }))
    .slice(0, MAKS_REKENING);
}

function pesanRekening(list) {
  const baris = list.map(r => `🏦 *${r.bank}* ${r.nomor}\n    a.n. ${r.nama}`).join('\n');
  return `Untuk pembayarannya bisa transfer ke${list.length > 1 ? ' salah satu' : ''}:\n${baris}\n\nNominalnya sesuai paket yang kakak pilih ya. Setelah transfer, kirim foto / screenshot bukti transfernya di chat ini, nanti kami cek lalu ebook-nya langsung dikirim 🙏`;
}

module.exports = { rapikanRekening, daftarRekening, pesanRekening, MAKS_REKENING };
