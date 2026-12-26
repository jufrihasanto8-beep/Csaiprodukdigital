/**
 * Penanda yang ditulis AI di akhir balasan, dibaca sistem lalu dihapus sebelum dikirim.
 *   [KIRIM_GRATIS]      → kirim link ebook gratis (sekali per percakapan)
 *   [KIRIM_LINK_ORDER]  → sistem kirim link form order ADSY produk ini
 *   [BATAL]             → customer tidak jadi beli (follow up berhenti)
 * Link selalu ditempel sistem dari data produk, bukan ditulis AI (cegah link karangan).
 */
function bacaPenanda(teks) {
  const t = String(teks || '');
  return {
    kirimGratis: /\[KIRIM_GRATIS\]/i.test(t),
    linkOrder: /\[KIRIM_LINK_ORDER\]/i.test(t),
    batal: /\[BATAL\]/i.test(t),
  };
}

function hapusPenanda(teks) {
  return String(teks || '')
    .replace(/\[(KIRIM_GRATIS|KIRIM_LINK_ORDER|BATAL)\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')        // AI tidak boleh menulis link sendiri
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { bacaPenanda, hapusPenanda };
