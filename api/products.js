/**
 * Produk (dashboard, login). Lihat: owner & CS. Simpan/hapus: owner.
 *  Semua dibatasi workspace yang login. Nomor WA dipilih lewat wa_nomor_id (nomor milik workspace yang sama);
 *  wa_session_id ikut diisi dari nomor itu. Mengisi wa_session_id langsung hanya bisa superadmin.
 *  ctwa_ad_ids: ID iklan CTWA yang chat-nya otomatis pakai knowledge produk ini (unik per workspace).
 *  GET                              → daftar produk
 *  POST {action:'simpan', product}  → insert / update
 *  POST {action:'hapus', id}
 *  POST {action:'form-token', id}  → buat Form Token baru (token lama langsung mati). Token hanya terlihat pemilik.
 */
const { sbGet, sbPost, sbPatch, sbDelete, bacaBody } = require('./_lib/helpers');
const { wajibLogin } = require('./_lib/auth');
const { cekSesiWorkspace } = require('./_lib/rute');
const { linkAman, pdfAman, MAKS_PDF_PAKET, MAKS_PDF_GRATIS } = require('./_lib/paket');

const KOLOM = ['nama', 'kode_orderadsy', 'aktif', 'wa_session_id', 'paket', 'link_order', 'ebook_gratis',
  'gratis_otomatis_ctwa', 'pesan_gratis', 'pesan_pengantar', 'qc_group_jid', 'recap_group_jid',
  'product_knowledge', 'persona_cs_nama', 'persona_cs_gaya', 'ai_provider', 'ai_api_key', 'wa_nomor_id', 'ctwa_ad_ids', 'sapa_form', 'pesan_form', 'sop_after_sales'];
const UUID = /^[0-9a-f-]{36}$/i;
const crypto = require('crypto');
const AD_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAKS_AD_ID = 50;

/* "123, 456\n789" atau ['123','456'] → ['123','456','789'] (unik, tanpa spasi) */
function bersihAdIds(v) {
  const mentah = Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/);
  return [...new Set(mentah.map(x => String(x || '').trim()).filter(Boolean))];
}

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
  if ('ctwa_ad_ids' in out) {
    out.ctwa_ad_ids = bersihAdIds(out.ctwa_ad_ids);
    if (out.ctwa_ad_ids.length > MAKS_AD_ID) salah.push(`ID iklan CTWA maksimal ${MAKS_AD_ID}`);
    const jelek = out.ctwa_ad_ids.filter(x => !AD_ID.test(x));
    if (jelek.length) salah.push(`ID iklan CTWA tidak valid: ${jelek.slice(0, 3).join(', ')}`);
  }
  if ('sapa_form' in out) out.sapa_form = !!out.sapa_form;
  if ('pesan_form' in out) out.pesan_form = String(out.pesan_form || '').trim().slice(0, 1000) || null;
  if ('wa_nomor_id' in out && out.wa_nomor_id && !UUID.test(String(out.wa_nomor_id))) salah.push('nomor WA tidak valid');
  for (const k of ['wa_nomor_id', 'kode_orderadsy', 'wa_session_id', 'ai_api_key', 'ai_provider', 'qc_group_jid', 'recap_group_jid', 'link_order']) {
    if (k in out && !String(out[k] || '').trim()) out[k] = null;
    else if (k in out && typeof out[k] === 'string') out[k] = out[k].trim();
  }
  return { data: out, salah };
}

/* Data produk ke browser: API key disamarkan, Form Token hanya untuk pemilik */
const keluar = (r, owner) => ({ ...r, ai_api_key: r.ai_api_key ? '••••' : '', form_token: owner ? (r.form_token || null) : (r.form_token ? '••••' : null) });

module.exports = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  try {
    if (req.method === 'GET') {
      const rows = await sbGet('products', `?workspace_id=eq.${W}&order=created_at.asc`);
      return res.status(200).json(rows.map(r => keluar(r, s.role === 'owner')));
    }
    if (s.role !== 'owner') return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa mengubah produk' });
    const b = await bacaBody(req);
    if (b.action === 'simpan') {
      const { data, salah } = bersihkan(b.product || {});
      if (salah.length) return res.status(400).json({ error: salah.join('; ') });
      if (data.ai_api_key === '••••') delete data.ai_api_key;
      // Session VPS diisi dari nomor WA milik workspace; mengisi session id langsung hanya superadmin
      if (!s.user.is_superadmin) delete data.wa_session_id;
      else if (data.wa_session_id && !(await cekSesiWorkspace(data.wa_session_id, W, b.product?.id)).boleh) {
        return res.status(409).json({ error: 'WA session id ini sudah dipakai workspace lain' });
      }
      if ('wa_nomor_id' in data) {
        if (data.wa_nomor_id) {
          const [n] = await sbGet('wa_nomor', `?id=eq.${data.wa_nomor_id}&workspace_id=eq.${W}&limit=1`);
          if (!n) return res.status(400).json({ error: 'Nomor WA tidak ditemukan di workspace ini' });
          data.wa_session_id = n.session_id;
        } else if (!('wa_session_id' in data)) data.wa_session_id = null;
      }
      if (data.ctwa_ad_ids?.length) {
        const lain = await sbGet('products', `?workspace_id=eq.${W}&select=id,nama,ctwa_ad_ids`);
        for (const p of lain) {
          if (p.id === b.product?.id) continue;
          const sama = (p.ctwa_ad_ids || []).find(x => data.ctwa_ad_ids.includes(x));
          if (sama) return res.status(400).json({ error: `ID iklan ${sama} sudah dipakai produk "${p.nama}"` });
        }
      }
      if (b.product?.id) {
        if (!UUID.test(b.product.id)) return res.status(400).json({ error: 'id tidak valid' });
        const r = await sbPatch('products', `?id=eq.${b.product.id}&workspace_id=eq.${W}`, data);
        if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
        return res.status(200).json({ ok: true, product: keluar(r[0], true) });
      }
      if (!data.nama) return res.status(400).json({ error: 'Nama produk wajib' });
      const r = await sbPost('products', { ...data, workspace_id: W });
      return res.status(200).json({ ok: true, product: keluar(r[0], true) });
    }
    if (b.action === 'form-token') {
      if (!UUID.test(b.id || '')) return res.status(400).json({ error: 'id tidak valid' });
      const token = 'pf_' + crypto.randomBytes(20).toString('hex');
      const r = await sbPatch('products', `?id=eq.${b.id}&workspace_id=eq.${W}`, { form_token: token });
      if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      return res.status(200).json({ ok: true, form_token: token });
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
