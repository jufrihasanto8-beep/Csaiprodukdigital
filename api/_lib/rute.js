/**
 * Satu nomor WA bisa dipakai banyak produk di satu workspace.
 * Chat masuk dipasangkan ke produk dengan urutan:
 *   1. ID iklan CTWA (referral.ad_id) yang diisi di produk
 *   2. Percakapan customer yang sudah jelas produknya (termasuk dari form order ADSY)
 *   3. Order terakhir customer di salah satu produk nomor ini
 *   4. Belum ketahuan → percakapan "produk belum pasti" (state.produk_pasti = false),
 *      AI menebak dari obrolan / bertanya, lalu menulis [PRODUK:n].
 * Sekali ketahuan, produk menempel di percakapan, jadi follow-up, ACC dan kirim PDF memakai produk itu.
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');
const { cariAtauBuatPercakapan } = require('./customer');

const waktu = c => Date.parse(c.last_msg_at || c.created_at || 0) || 0;

/* Produk aktif yang memakai session ini, hanya dari satu workspace (pemilik nomor) */
async function kandidatProduk(sessionId) {
  const sid = encodeURIComponent(sessionId);
  const nomor = await sbGet('wa_nomor', `?session_id=eq.${sid}&limit=1`).catch(() => []);
  const rows = await sbGet('products', `?wa_session_id=eq.${sid}&aktif=eq.true&order=created_at.asc`);
  const W = nomor[0]?.workspace_id || rows[0]?.workspace_id || null;
  return { workspaceId: W, produk: rows.filter(p => p.workspace_id === W) };
}

/* Pakai produk p: percakapan p yang sudah ada, atau percakapan "belum pasti" yang dipindah ke p, atau baru */
async function pakaiProduk({ W, customer, p, ragu, sumber }) {
  const ada = await sbGet('conversations', `?customer_id=eq.${customer.id}&product_id=eq.${p.id}&workspace_id=eq.${W}&order=created_at.desc&limit=5`);
  const pasti = ada.filter(c => c.state?.produk_pasti !== false);
  if (pasti.length) return { conv: pasti.sort((a, b) => waktu(b) - waktu(a))[0], baru: false };
  if (ragu) return { conv: await tetapkanProduk(ragu, p), baru: false };
  return cariAtauBuatPercakapan(W, customer.id, p.id, sumber);
}

/**
 * Percakapan untuk produk yang sudah pasti (order form / token form): percakapan produk itu yang sudah ada,
 * atau percakapan "belum pasti" customer di nomor yang sama yang dipindah ke produk ini, atau baru.
 */
async function percakapanUntukProduk({ W, customer, p, sumber }) {
  let ragu = null;
  if (p.wa_session_id) {
    const sekandang = await sbGet('products', `?workspace_id=eq.${W}&wa_session_id=eq.${encodeURIComponent(p.wa_session_id)}&select=id`);
    if (sekandang.length > 1) {
      const ids = sekandang.map(x => x.id);
      const semua = await sbGet('conversations', `?customer_id=eq.${customer.id}&workspace_id=eq.${W}&product_id=in.(${ids.join(',')})&order=created_at.desc&limit=20`);
      ragu = semua.filter(c => c.state?.produk_pasti === false).sort((a, b) => waktu(b) - waktu(a))[0] || null;
    }
  }
  const r = await pakaiProduk({ W, customer, p, ragu, sumber });
  if (r.conv?.state?.produk_pasti === false) return { conv: await tetapkanProduk(r.conv, p), baru: r.baru };
  return r;
}

/* Tandai percakapan sudah jelas produknya */
async function tetapkanProduk(conv, p) {
  const state = { ...(conv.state || {}), produk_pasti: true };
  const [r] = await sbPatch('conversations', `?id=eq.${conv.id}&workspace_id=eq.${conv.workspace_id}`, { product_id: p.id, state });
  return r || { ...conv, product_id: p.id, state };
}

/**
 * → { product, conv, baru, pasti, cara }
 * cara: tunggal | iklan | percakapan | order | ragu
 */
async function pilihPercakapan({ W, kandidat, customer, referral, sumber }) {
  if (kandidat.length === 1) {
    const p = kandidat[0];
    const { conv, baru } = await cariAtauBuatPercakapan(W, customer.id, p.id, sumber);
    if (conv.state?.produk_pasti === false) return { product: p, conv: await tetapkanProduk(conv, p), baru, pasti: true, cara: 'tunggal' };
    return { product: p, conv, baru, pasti: true, cara: 'tunggal' };
  }

  const ids = kandidat.map(p => p.id);
  const semua = await sbGet('conversations', `?customer_id=eq.${customer.id}&workspace_id=eq.${W}&product_id=in.(${ids.join(',')})&order=created_at.desc&limit=20`);
  semua.sort((a, b) => waktu(b) - waktu(a));
  const ragu = semua.find(c => c.state?.produk_pasti === false) || null;

  // 1. Iklan CTWA yang dipasangkan ke produk
  const ad = referral?.ad_id ? String(referral.ad_id).trim() : '';
  if (ad) {
    const p = kandidat.find(k => (k.ctwa_ad_ids || []).includes(ad));
    if (p) return { product: p, ...(await pakaiProduk({ W, customer, p, ragu, sumber })), pasti: true, cara: 'iklan' };
  }

  // 2. Percakapan terakhir yang sudah jelas produknya
  const terakhir = semua[0];
  if (terakhir && terakhir.state?.produk_pasti !== false) {
    return { product: kandidat.find(k => k.id === terakhir.product_id), conv: terakhir, baru: false, pasti: true, cara: 'percakapan' };
  }

  // 3. Order terakhir customer (form order ADSY / ebook gratis)
  const [o] = await sbGet('orders', `?customer_id=eq.${customer.id}&workspace_id=eq.${W}&product_id=in.(${ids.join(',')})&order=created_at.desc&limit=1`).catch(() => []);
  if (o) {
    const p = kandidat.find(k => k.id === o.product_id);
    if (p) return { product: p, ...(await pakaiProduk({ W, customer, p, ragu, sumber })), pasti: true, cara: 'order' };
  }

  // 4. Belum ketahuan
  if (ragu) return { product: kandidat.find(k => k.id === ragu.product_id) || kandidat[0], conv: ragu, baru: false, pasti: false, cara: 'ragu' };
  const [conv] = await sbPost('conversations', { workspace_id: W, customer_id: customer.id, product_id: kandidat[0].id, sumber, status: 'baru', state: { produk_pasti: false } });
  return { product: kandidat[0], conv, baru: true, pasti: false, cara: 'ragu' };
}

/**
 * Session WA hanya boleh dipakai satu workspace (dulu dijaga unique di products.wa_session_id).
 * → { boleh, nomor } ; nomor = baris wa_nomor workspace itu kalau ada.
 */
async function cekSesiWorkspace(sesi, W, kecualiProduk = null) {
  const s = encodeURIComponent(sesi);
  const [nomor, prod] = await Promise.all([
    sbGet('wa_nomor', `?session_id=eq.${s}&limit=1`).catch(() => []),
    sbGet('products', `?wa_session_id=eq.${s}&select=id,workspace_id`),
  ]);
  const lain = (nomor[0] && nomor[0].workspace_id !== W) || prod.some(p => p.workspace_id !== W && p.id !== kecualiProduk);
  return { boleh: !lain, nomor: nomor[0] && nomor[0].workspace_id === W ? nomor[0] : null };
}

module.exports = { kandidatProduk, pilihPercakapan, tetapkanProduk, cekSesiWorkspace, percakapanUntukProduk };
