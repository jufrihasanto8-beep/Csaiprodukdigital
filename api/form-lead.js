/**
 * Order form dari order ADSY, format sama persis dengan kiriman order ADSY ke Botwa (POST /api/gmail Botwa).
 *
 *  POST /api/form-lead   (juga diterima di /api/gmail, lihat vercel.json)
 *  Body : { form_token, nama, hp, alamat, produk, keluhan, order_id }
 *         opsional kalau order ADSY mengirim: paket, total, bukti_url
 *  form_token juga boleh lewat header x-form-token.
 *
 *  - form_token = Form Token per produk (Katalog & SOP) → produk + workspace langsung ketahuan,
 *    jadi satu nomor WA untuk banyak produk tidak perlu menebak.
 *  - order_id unik → kiriman ulang tidak bikin order dobel.
 *  - Order masuk QC sebagai pending. Paket / total yang tidak dikirim dilengkapi CS waktu ACC.
 *  - Sapa customer di WA (opsional per produk) dikirim cron 2+ menit kemudian, hanya kalau customer belum chat duluan.
 */
const { sbGet, normalizeWA, bacaBody, rp } = require('./_lib/helpers');
const { cariPaket, linkAman, daftarPaket } = require('./_lib/paket');
const { ambilWorkspace, wsAktif } = require('./_lib/auth');
const { terimaOrder } = require('./_lib/terima-order');

const TOKEN = /^[A-Za-z0-9_-]{16,100}$/;
const teks = (v, n) => String(v ?? '').trim().slice(0, n);

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Pakai POST' });
  try {
    const b = await bacaBody(req);
    const token = teks(b.form_token || req.headers['x-form-token'], 100);
    if (!TOKEN.test(token)) return res.status(401).json({ ok: false, error: 'form_token tidak valid' });

    const [product] = await sbGet('products', `?form_token=eq.${encodeURIComponent(token)}&limit=1`);
    if (!product) return res.status(401).json({ ok: false, error: 'form_token tidak valid' });
    if (product.aktif === false) return res.status(403).json({ ok: false, error: 'Produk nonaktif' });
    const ws = await ambilWorkspace(product.workspace_id);
    if (!wsAktif(ws)) return res.status(403).json({ ok: false, error: 'Workspace belum aktif atau disuspend' });

    const nama = teks(b.nama, 80) || 'Customer';
    const wa = normalizeWA(b.hp || b.wa || '');
    if (!/^62\d{8,12}$/.test(wa)) return res.status(400).json({ ok: false, error: 'hp wajib diisi (nomor WA)' });
    const orderId = teks(b.order_id, 100) || null;
    const bukti = b.bukti_url ? linkAman(b.bukti_url) : null;
    if (b.bukti_url && !bukti) return res.status(400).json({ ok: false, error: 'bukti_url harus https' });

    // Tanpa order_id: kiriman ulang dalam 10 menit untuk nomor & produk yang sama dianggap dobel
    if (!orderId) {
      const sejak = new Date(Date.now() - 10 * 60000).toISOString();
      const [dobel] = await sbGet('orders', `?workspace_id=eq.${ws.id}&product_id=eq.${product.id}&customer_phone=eq.${wa}&qc_status=eq.pending&created_at=gte.${sejak}&select=id,qc_status&limit=1`);
      if (dobel) return res.status(200).json({ ok: true, duplikat: true, id: dobel.id, qc_status: dobel.qc_status });
    }

    // Paket: dari field paket kalau ada, kalau produk cuma 1 paket pakai itu, sisanya dipilih CS di QC
    const paket = cariPaket(product, b.paket);
    const catatan = [];
    if (b.paket && !paket) catatan.push(`Paket "${teks(b.paket, 60)}" tidak ada di produk, pilih paket waktu ACC`);
    else if (!paket && daftarPaket(product).length > 1) catatan.push('Paket belum dikirim order ADSY, pilih paket waktu ACC');

    let total = Math.round(Number(b.total));
    if (!Number.isFinite(total) || total < 0 || b.total == null || b.total === '') {
      total = Number(paket?.harga) || 0;
      if (paket) catatan.push(`Total dari harga paket ${rp(total)}`);
    } else if (paket && Number(paket.harga) && Number(paket.harga) !== total) {
      catatan.push(`Total ${rp(total)} beda dengan harga paket ${rp(paket.harga)}`);
    }
    if (!bukti) catatan.push('Tanpa foto bukti transfer');
    const keluhan = teks(b.keluhan, 200);
    if (keluhan) catatan.push(`Catatan form: ${keluhan}`);

    const r = await terimaOrder({ ws, product, orderId, paket, nama, wa, total, bukti, catatan, sapaNanti: product.sapa_form === true && !!product.wa_session_id });
    if (r.duplikat) return res.status(200).json({ ok: true, duplikat: true, id: r.order?.id, qc_status: r.order?.qc_status });
    return res.status(200).json({ ok: true, id: r.order.id, qc_status: 'pending', produk: product.nama, paket: paket?.nama || paket?.kode || null });
  } catch (e) {
    console.error('[form-lead]', e);
    return res.status(500).json({ ok: false, error: 'Gagal menyimpan order, coba kirim ulang' });
  }
};
