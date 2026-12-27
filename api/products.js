/**
 * Produk (dashboard, login). Lihat: owner & CS. Simpan/hapus: owner.
 *  Semua dibatasi workspace yang login. WA session id hanya bisa diubah superadmin (lihat api/superadmin.js).
 *  GET                              → daftar produk
 *  POST {action:'simpan', product}  → insert / update
 *  POST {action:'hapus', id}
 */
const { sbGet, sbPost, sbPatch, sbDelete, bacaBody } = require('./_lib/helpers');
const { wajibLogin } = require('./_lib/auth');
const { linkAman, pdfAman, MAKS_PDF_PAKET, MAKS_PDF_GRATIS } = require('./_lib/paket');

const KOLOM = ['nama', 'kode_orderadsy', 'aktif', 'wa_session_id', 'paket', 'link_order', 'ebook_gratis',
  'gratis_otomatis_ctwa', 'pesan_gratis', 'pesan_pengantar', 'qc_group_jid', 'recap_group_jid',
  'product_knowledge', 'persona_cs_nama', 'persona_cs_gaya', 'ai_provider', 'ai_api_key'];
const UUID = /^[0-9a-f-]{36}$/i;

/* PDF dari form: pdfs [{url, nama}] (baru) atau pdf 'https://...' (lama). Baris kosong dibuang. */
function bersihPdf(x) {
  const mentah = Array.isArray(x?.pdfs) ? x.pdfs : (x?.pdf ? [{ url: x.pdf }] : []);
  return mentah.map(f => ({ url: String((typeof f === 'string' ? f : f?.url) || '').trim(), nama: String(f?.nama || '').trim().slice(0, 100) }))
    .filter(f => f.url);
}

function bersihkan(p) {
  const out = {};
  const salah = [];
  for (const k of KOLOM) if (k in p) out[k] = p[k];
  if ('paket' in out) {
    const kode = new Set();
    out.paket = (Array.isArray(out.paket) ? out.paket : []).map(x => ({
      kode: String(x.kode || '').trim(), nama: String(x.nama || '').trim(), harga: Math.max(0, parseInt(x.harga) || 0),
      link: String(x.link || '').trim(), pdfs: bersihPdf(x), isi: String(x.isi || '').trim(), prioritas: !!x.prioritas,
    })).filter(x => x.kode || x.nama);
    for (const x of out.paket) {
      const k = (x.kode || x.nama).toLowerCase();
      if (kode.has(k)) salah.push(`kode paket "${x.kode || x.nama}" dobel`);
      kode.add(k);
      if (x.link && !linkAman(x.link)) salah.push(`link paket "${x.kode || x.nama}" harus https`);
      if (x.pdfs.some(f => !pdfAman(f.url))) salah.push(`link PDF paket "${x.kode || x.nama}" harus https`);
      if (x.pdfs.length > MAKS_PDF_PAKET) salah.push(`paket "${x.kode || x.nama}" maksimal ${MAKS_PDF_PAKET} PDF`);
      x.pdfs = x.pdfs.map(f => ({ ...f, url: pdfAman(f.url) || f.url }));
    }
  }
  if ('link_order' in out && out.link_order && !linkAman(out.link_order)) salah.push('link order harus https');
  if (out.ebook_gratis?.link && !linkAman(out.ebook_gratis.link)) salah.push('link ebook gratis harus https');
  if (out.ebook_gratis) {
    const pdfs = bersihPdf(out.ebook_gratis);
    if (pdfs.some(f => !pdfAman(f.url))) salah.push('link PDF ebook gratis harus https');
    if (pdfs.length > MAKS_PDF_GRATIS) salah.push(`ebook gratis maksimal ${MAKS_PDF_GRATIS} PDF`);
    const { pdf, ...sisa } = out.ebook_gratis;
    out.ebook_gratis = { ...sisa, pdfs: pdfs.map(f => ({ ...f, url: pdfAman(f.url) || f.url })) };
  }
  for (const k of ['kode_orderadsy', 'wa_session_id', 'ai_api_key', 'ai_provider', 'qc_group_jid', 'recap_group_jid', 'link_order']) {
    if (k in out && !String(out[k] || '').trim()) out[k] = null;
    else if (k in out && typeof out[k] === 'string') out[k] = out[k].trim();
  }
  return { data: out, salah };
}

module.exports = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  try {
    if (req.method === 'GET') {
      const rows = await sbGet('products', `?workspace_id=eq.${W}&order=created_at.asc`);
      return res.status(200).json(rows.map(r => ({ ...r, ai_api_key: r.ai_api_key ? '••••' : '' })));
    }
    if (s.role !== 'owner') return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa mengubah produk' });
    const b = await bacaBody(req);
    if (b.action === 'simpan') {
      const { data, salah } = bersihkan(b.product || {});
      if (salah.length) return res.status(400).json({ error: salah.join('; ') });
      if (data.ai_api_key === '••••') delete data.ai_api_key;
      // Nomor WA (session VPS) dipasang superadmin; pemilik biasa tidak bisa mengubahnya
      if (!s.user.is_superadmin) delete data.wa_session_id;
      if (b.product?.id) {
        if (!UUID.test(b.product.id)) return res.status(400).json({ error: 'id tidak valid' });
        const r = await sbPatch('products', `?id=eq.${b.product.id}&workspace_id=eq.${W}`, data);
        if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
        return res.status(200).json({ ok: true, product: { ...r[0], ai_api_key: r[0].ai_api_key ? '••••' : '' } });
      }
      if (!data.nama) return res.status(400).json({ error: 'Nama produk wajib' });
      const r = await sbPost('products', { ...data, workspace_id: W });
      return res.status(200).json({ ok: true, product: { ...r[0], ai_api_key: r[0].ai_api_key ? '••••' : '' } });
    }
    if (b.action === 'hapus') {
      if (!UUID.test(b.id || '')) return res.status(400).json({ error: 'id tidak valid' });
      await sbDelete('products', `?id=eq.${b.id}&workspace_id=eq.${W}`);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[products]', e);
    const dobel = /duplicate|unique/i.test(e.message);
    return res.status(dobel ? 409 : 500).json({ error: dobel ? 'Kode order sudah dipakai produk lain di workspace ini, atau WA session id sudah dipakai' : e.message });
  }
};
