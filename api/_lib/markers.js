/**
 * Penanda yang ditulis AI di akhir balasan, dibaca sistem lalu dihapus sebelum dikirim.
 *   [KIRIM_GRATIS]      → kirim link ebook gratis (sekali per percakapan)
 *   [KIRIM_LINK_ORDER]  → sistem kirim link form order ADSY produk ini
 *   [KIRIM_REKENING]    → sistem kirim rekening pembayaran workspace (Pengaturan), lalu tunggu foto bukti TF
 *   [BATAL]             → customer tidak jadi beli (follow up berhenti)
 *   [MINTA_BUKTI]       → customer bilang sudah transfer: foto berikutnya diperlakukan sebagai bukti TF (masuk QC)
 *   [PRODUK:n]          → nomor dipakai banyak produk: customer jelas maksudnya produk ke-n di daftar
 *   [ESKALASI]          → komplain / minta refund / minta admin / ebook hilang: chat pindah ke Eskalasi, AI mati, grup diberi tahu
 * Link selalu ditempel sistem dari data produk, bukan ditulis AI (cegah link karangan).
 */
function bacaPenanda(teks) {
  const t = String(teks || '');
  return {
    kirimGratis: /\[KIRIM_GRATIS\]/i.test(t),
    linkOrder: /\[KIRIM_LINK_ORDER\]/i.test(t),
    kirimRekening: /\[KIRIM_REKENING\]/i.test(t),
    batal: /\[BATAL\]/i.test(t),
    mintaBukti: /\[MINTA_BUKTI\]/i.test(t),
    eskalasi: /\[ESKALASI\]/i.test(t),
    produk: (() => { const m = t.match(/\[PRODUK\s*:\s*(\d{1,2})\]/i); return m ? parseInt(m[1], 10) : null; })(),
  };
}

function hapusPenanda(teks) {
  return String(teks || '')
    .replace(/\[(KIRIM_GRATIS|KIRIM_LINK_ORDER|KIRIM_REKENING|BATAL|MINTA_BUKTI|ESKALASI)\]/gi, '')
    .replace(/\[PRODUK\s*:\s*\d*\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')        // AI tidak boleh menulis link sendiri
    .replace(/\d(?:[ -]?\d){8,}/g, '')         // ... atau nomor rekening / HP (9+ digit; harga pakai titik jadi aman)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { bacaPenanda, hapusPenanda };
