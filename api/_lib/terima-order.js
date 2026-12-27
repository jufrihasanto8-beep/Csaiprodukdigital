/**
 * Simpan order berbayar yang masuk dari order ADSY (dipakai /api/order-masuk dan /api/form-lead).
 *  - order_id unik per workspace → kiriman ulang tidak bikin order dobel
 *  - customer + percakapan sumber 'form' (percakapan "produk belum pasti" di nomor yang sama ikut dipastikan)
 *  - order qc_status 'pending' → muncul di QC
 *  - paket boleh kosong (form lead tanpa paket): CS memilih paket waktu ACC
 */
const { sbGet, sbPost, rp } = require('./helpers');
const { cariAtauBuatCustomer, updateState, simpanPesan } = require('./customer');
const { percakapanUntukProduk } = require('./rute');
const { kirimTeks } = require('./send');
const { grupNotif } = require('./auth');

/* → { duplikat, order, conv } */
async function terimaOrder({ ws, product, orderId, paket, nama, wa, total, bukti, catatan = [], sapaNanti = false }) {
  if (orderId) {
    const lama = await sbGet('orders', `?workspace_id=eq.${ws.id}&orderadsy_id=eq.${encodeURIComponent(orderId)}&select=id,qc_status&limit=1`);
    if (lama.length) return { duplikat: true, order: lama[0] };
  }

  const customer = await cariAtauBuatCustomer(ws.id, wa, nama, null);
  const { conv } = await percakapanUntukProduk({ W: ws.id, customer, p: product, sumber: 'form' });
  const paketNama = paket ? (paket.nama || paket.kode) : null;

  let order;
  try {
    [order] = await sbPost('orders', {
      workspace_id: ws.id, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'berbayar',
      orderadsy_id: orderId || null, paket_kode: paket?.kode || null, paket_nama: paketNama, total,
      bukti_url: bukti, catatan: catatan.join('. ') || null, qc_status: 'pending',
      customer_nama: nama, customer_phone: wa, product_nama: product.nama,
    });
  } catch (e) {
    // dua kiriman berbarengan → yang kedua kena unique orderadsy_id
    if (orderId && /duplicate|unique/i.test(e.message)) return { duplikat: true, order: null };
    throw e;
  }

  await updateState(conv.id, {
    awaiting_qc: true, paket_nama: paketNama || undefined, order_pending_id: order.id, ditolak_at: undefined, is_cancelled: false,
    ...(conv.state?.produk_pasti === false ? { produk_pasti: true } : {}),   // nomor banyak produk: order memastikan produknya
    ...(sapaNanti ? { sapa_form_jadwal: new Date(Date.now() + 2 * 60000).toISOString(), sapa_form_order: order.id } : {}),
  }, { status: 'aktif', ...(conv.sumber === 'ctwa' ? {} : { sumber: 'form' }) });
  await simpanPesan(conv.id, 'sistem', `[Order ADSY ${orderId || '-'}] ${paketNama || 'paket belum dipilih'} · ${rp(total)} · menunggu QC`);

  const grup = grupNotif(product, 'qc');
  if (grup && product.wa_session_id) {
    const notif = `🧾 Order digital masuk, perlu QC\n${product.nama} · ${paketNama || 'paket belum dipilih'}\n${nama} · ${wa}\n${rp(total)}${catatan.length ? `\n⚠️ ${catatan.join('. ')}` : ''}\nCek di dashboard QC.`;
    await kirimTeks(product.wa_session_id, grup, notif).catch(e => console.error('[order] notif grup gagal:', e.message));
  }
  return { duplikat: false, order, conv };
}

module.exports = { terimaOrder };
