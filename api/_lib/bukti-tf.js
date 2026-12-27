/**
 * Bukti transfer lewat chat WA (cadangan selama order ADSY belum tersambung).
 *
 *  Alur: customer bilang sudah transfer → AI minta foto bukti + tulis [MINTA_BUKTI] (state.minta_bukti_at)
 *        → customer kirim foto → foto disimpan di Supabase Storage (bucket privat "bukti-tf")
 *        → order berbayar pending masuk QC (paket boleh kosong, CS pilih waktu ACC)
 *        → ACC kirim link / PDF paket (alur ACC biasa), tolak kabari customer (alur tolak biasa).
 *
 *  Foto datang dari gateway sebagai media_url "data:image/...;base64,..." (sama dengan Botwa).
 *  Foto juga dibaca AI (bank & nominal) hanya sebagai bantuan; keputusan tetap di QC.
 *  Satu percakapan hanya punya satu order pending: foto berikutnya ditempel ke order itu.
 */
const crypto = require('crypto');
const { sbGet, sbPost, sbPatch, rp } = require('./helpers');
const { callClaude } = require('./ai');
const { daftarPaket } = require('./paket');
const { updateState, simpanPesan } = require('./customer');
const { kirimTeks } = require('./send');
const { grupNotif } = require('./auth');

const BUCKET = 'bukti-tf';
const MAKS_BYTE = 5 * 1024 * 1024;
const MINTA_BERLAKU_MS = 3 * 86400000;   // permintaan bukti berlaku 3 hari
const BALAS_DITERIMA = 'Terima kasih kak 🙏 Bukti transfernya sudah kami terima dan sedang dicek tim. Link ebook-nya langsung kami kirim di chat ini begitu selesai ya.';

const sbUrl = () => String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const sbHeader = () => ({ apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}` });

/* data:image/...;base64 → { buf, ext, mime } atau null */
function bacaDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAKS_BYTE) return null;
  const ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
  return { buf, ext, mime: `image/${ext}`, base64: m[2].replace(/\s/g, '') };
}

/* Simpan foto ke bucket privat → path (atau null kalau gagal) */
async function simpanFoto(W, convId, foto) {
  if (!foto) return null;
  const path = `${W}/${convId}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${foto.ext}`;
  try {
    const res = await fetch(`${sbUrl()}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST', headers: { ...sbHeader(), 'Content-Type': foto.mime, 'x-upsert': 'false' }, body: foto.buf,
    });
    if (!res.ok) { console.error('[bukti-tf] upload gagal', res.status, (await res.text().catch(() => '')).slice(0, 200)); return null; }
    return path;
  } catch (e) { console.error('[bukti-tf] upload error', e.message); return null; }
}

/* path[] → { path: url bertanda tangan (1 jam) } untuk halaman QC */
async function urlBukti(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  try {
    const res = await fetch(`${sbUrl()}/storage/v1/object/sign/${BUCKET}`, {
      method: 'POST', headers: { ...sbHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600, paths: list }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    const out = {};
    for (const r of Array.isArray(data) ? data : []) if (r.path && r.signedURL) out[r.path] = `${sbUrl()}/storage/v1${r.signedURL.startsWith('/') ? '' : '/'}${r.signedURL}`;
    return out;
  } catch { return {}; }
}

/* AI baca foto: { bukti, bank, nominal } atau null kalau gagal */
async function bacaFoto(foto, ai) {
  if (!foto || !ai?.key) return null;
  try {
    const teks = await callClaude('Kamu membaca foto yang dikirim customer toko ebook. Jawab hanya satu objek JSON.', [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: foto.mime, data: foto.base64 } },
      { type: 'text', text: 'Apakah ini bukti transfer / pembayaran (struk atau screenshot m-banking / e-wallet yang menunjukkan transaksi berhasil)? Jawab JSON: {"bukti": true/false, "bank": "nama bank / e-wallet atau null", "nominal": angka rupiah tanpa titik atau null}' },
    ] }], 'claude-haiku-5-5', ai.key, ai.base, ai.fallback);
    const j = JSON.parse(String(teks).match(/\{[\s\S]*\}/)?.[0] || 'null');
    if (!j || typeof j !== 'object') return null;
    const nominal = Math.round(Number(String(j.nominal ?? '').replace(/[^\d]/g, '')));
    return { bukti: j.bukti === true, bank: j.bank ? String(j.bank).slice(0, 40) : null, nominal: Number.isFinite(nominal) && nominal > 0 ? nominal : null };
  } catch (e) { console.error('[bukti-tf] baca foto', e.message); return null; }
}

/**
 * Dipanggil webhook untuk pesan gambar. → { aksi } kalau ditangani (bot sudah balas), atau null (lanjut AI biasa).
 */
async function prosesGambar({ W, product, conv, customer, sessionId, jid, mediaUrl, ai, pasti }) {
  const state = conv.state || {};
  const foto = bacaDataUrl(mediaUrl);

  // 1. Sudah ada order pending di percakapan ini → foto ditempel ke order itu, tidak bikin order baru
  const [pending] = await sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.pending&order=created_at.desc&limit=1`);
  if (pending || state.awaiting_qc) {
    if (pending && foto) {
      const path = await simpanFoto(W, conv.id, foto);
      if (path) {
        const patch = pending.bukti_path || pending.bukti_url
          ? { catatan: [pending.catatan, 'Ada foto bukti tambahan di chat WA'].filter(Boolean).join('. ') }
          : { bukti_path: path, catatan: String(pending.catatan || '').split('. ').filter(x => x && x !== 'Tanpa foto bukti transfer').join('. ') || null };
        await sbPatch('orders', `?id=eq.${pending.id}&workspace_id=eq.${W}`, patch).catch(e => console.error('[bukti-tf] tempel', e.message));
      }
    }
    await kirimTeks(sessionId, jid, BALAS_DITERIMA);
    await simpanPesan(conv.id, 'ai', BALAS_DITERIMA);
    return { aksi: 'gambar_saat_qc' };
  }

  // 2. Belum ada order: jadi bukti TF kalau bot tadi minta bukti, atau AI yakin ini bukti transfer
  const diminta = state.minta_bukti_at && Date.now() - Date.parse(state.minta_bukti_at) < MINTA_BERLAKU_MS;
  const baca = await bacaFoto(foto, ai);
  if (!diminta && !baca?.bukti) return null;

  const path = await simpanFoto(W, conv.id, foto);
  const paketCocok = baca?.nominal ? daftarPaket(product).filter(p => Number(p.harga) === baca.nominal) : [];
  const paket = paketCocok.length === 1 ? paketCocok[0] : null;
  const catatan = ['Bukti dari chat WA'];
  if (baca?.bukti) catatan.push(`dibaca AI: ${[baca.bank, baca.nominal ? rp(baca.nominal) : null].filter(Boolean).join(' ') || 'bukti transfer'}`);
  else if (baca && !baca.bukti) catatan.push('⚠️ AI ragu ini bukti transfer, cek fotonya');
  if (!paket) catatan.push('Pilih paket waktu ACC');
  if (!path) catatan.push(foto ? 'Foto gagal disimpan, minta customer kirim ulang' : 'Foto tidak terbaca dari WA, cek di HP');
  if (!pasti) catatan.push('Produk percakapan belum pasti, cek dulu');

  const [order] = await sbPost('orders', {
    workspace_id: W, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'berbayar',
    paket_kode: paket?.kode || null, paket_nama: paket ? (paket.nama || paket.kode) : null, total: baca?.nominal || 0,
    bukti_path: path, catatan: catatan.join('. '), qc_status: 'pending',
    customer_nama: customer.nama || null, customer_phone: customer.wa_number, product_nama: product.nama,
  });
  await updateState(conv.id, { awaiting_qc: true, order_pending_id: order.id, minta_bukti_at: undefined, ditolak_at: undefined,
    is_cancelled: false, paket_nama: paket ? (paket.nama || paket.kode) : undefined });
  await simpanPesan(conv.id, 'sistem', `[Bukti TF dari chat] ${paket ? (paket.nama || paket.kode) : 'paket belum dipilih'} · ${rp(order.total)} · menunggu QC`);
  await kirimTeks(sessionId, jid, BALAS_DITERIMA);
  await simpanPesan(conv.id, 'ai', BALAS_DITERIMA);

  const grup = grupNotif(product, 'qc');
  if (grup) {
    const notif = `🧾 Bukti transfer masuk dari chat WA, perlu QC\n${product.nama} · ${paket ? (paket.nama || paket.kode) : 'paket belum dipilih'}\n${customer.nama || '-'} · ${customer.wa_number}\n${rp(order.total)}\nCek di dashboard QC.`;
    await kirimTeks(sessionId, grup, notif).catch(e => console.error('[bukti-tf] notif grup', e.message));
  }
  return { aksi: 'bukti_tf_qc', order_id: order.id };
}

module.exports = { prosesGambar, urlBukti, bacaDataUrl, BALAS_DITERIMA, BUCKET };
