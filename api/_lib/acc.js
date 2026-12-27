/**
 * Langkah setelah order berbayar lunas (ACC di QC atau Closing manual di Percakapan):
 *  - customer: total_order + 1, last_order_at
 *  - percakapan: tanda sudah beli (follow-up berhenti), status order dicek dirapikan
 *  - kirim link / PDF paket (kalau diminta)
 *  - rekap ke grup WA (kalau grup rekap diisi di produk)
 */
const { sbGet, sbPatch, rp } = require('./helpers');
const { updateState } = require('./customer');
const { kirimTeks } = require('./send');
const { kirimOrder } = require('./kirim-link');
const { grupNotif } = require('./auth');

/* Setelah satu order selesai dicek: masih ada order lain yang pending di percakapan ini? */
async function rapikanState(wsId, convId, patch) {
  const sisa = await sbGet('orders', `?workspace_id=eq.${wsId}&conversation_id=eq.${convId}&qc_status=eq.pending&select=id&limit=1`).catch(() => []);
  await updateState(convId, { ...patch, awaiting_qc: sisa.length > 0, order_pending_id: sisa[0]?.id });
}

/* → hasil kirim ({ status, error, sebagian }) atau { status: 'tanpa_kirim' } */
async function setelahLunas(W, o, { kirim = true, judulRekap = 'Order digital ACC' } = {}) {
  const [customer] = await sbGet('customers', `?id=eq.${o.customer_id}&limit=1`);
  if (customer) {
    await sbPatch('customers', `?id=eq.${customer.id}`, { total_order: (customer.total_order || 0) + 1, last_order_at: new Date().toISOString() }).catch(() => {});
  }
  if (o.conversation_id) await rapikanState(W, o.conversation_id, { order_terakhir_at: new Date().toISOString(), paket_nama: o.paket_nama, ditolak_at: undefined });

  const hasil = kirim ? await kirimOrder(o.id) : { ok: true, status: 'tanpa_kirim' };

  const [product] = await sbGet('products', `?id=eq.${o.product_id}&limit=1`);
  const grup = grupNotif(product, 'recap');
  if (grup && product?.wa_session_id) {
    const ket = !kirim ? 'ebook tidak dikirim otomatis'
      : hasil.status === 'terkirim' ? 'ebook terkirim' : hasil.sebagian ? hasil.error : 'ebook BELUM terkirim: ' + (hasil.error || '');
    const rekap = `✅ ${judulRekap}\n${o.product_nama} · ${o.paket_nama}\n${o.customer_nama || '-'} · ${o.customer_phone || '-'}\n${rp(o.total)} · ${ket}`;
    await kirimTeks(product.wa_session_id, grup, rekap).catch(e => console.error('[acc] rekap grup gagal:', e.message));
  }
  return hasil;
}

module.exports = { rapikanState, setelahLunas };
