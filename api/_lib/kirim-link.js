/**
 * Kirim link ebook ke customer.
 *  - kirimGratis : link ebook gratis (1x per percakapan), dicatat sebagai order jenis 'gratis'
 *  - kirimOrder  : order berbayar yang sudah ACC → pesan pengantar berisi link paket
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');
const { kirimTeks } = require('./send');
const { isiTemplate, cariPaket, linkAman } = require('./paket');
const { ambilWorkspace, wsAktif } = require('./auth');

const MAKS_COBA = 5;

async function kirimGratis({ product, conv, customer, sessionId }) {
  const g = product.ebook_gratis;
  const link = linkAman(g?.link);
  if (!link) return { ok: false, alasan: 'link ebook gratis belum diisi' };
  if (conv.state?.gratis_terkirim_at) return { ok: false, alasan: 'sudah pernah dikirim' };
  const teks = isiTemplate(product.pesan_gratis, { nama: customer.nama, judul: g.judul, link });
  await kirimTeks(sessionId, customer.reply_jid || customer.wa_number, teks);
  await sbPost('orders', {
    workspace_id: product.workspace_id, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'gratis',
    paket_nama: g.judul, link, total: 0, qc_status: 'approved', status_kirim: 'terkirim', terkirim_at: new Date().toISOString(),
    customer_nama: customer.nama, customer_phone: customer.wa_number, product_nama: product.nama,
  }, 'return=minimal').catch(e => console.error('[gratis] catat order gagal:', e.message));
  return { ok: true, teks };
}

/* Kirim link paket untuk order yang sudah ACC. Link diambil dari produk saat ini (kalau link diganti, yang terbaru yang dikirim). */
async function kirimOrder(orderId) {
  const [order] = await sbGet('orders', `?id=eq.${orderId}&limit=1`);
  if (!order) throw new Error('order tidak ditemukan');
  if (order.qc_status !== 'approved') throw new Error('order belum di-ACC');
  if (order.status_kirim === 'terkirim') return { ok: true, status: 'terkirim', sudah: true };
  const patch = { kirim_coba: (order.kirim_coba || 0) + 1, kirim_error: null };
  try {
    const [[product], [customer]] = await Promise.all([
      sbGet('products', `?id=eq.${order.product_id}&limit=1`),
      sbGet('customers', `?id=eq.${order.customer_id}&limit=1`),
    ]);
    if (!product?.wa_session_id) throw new Error('produk tidak punya WA session id');
    if (product.workspace_id !== order.workspace_id) throw new Error('produk bukan milik workspace order ini');
    if (!wsAktif(await ambilWorkspace(product.workspace_id))) throw new Error('workspace belum aktif / disuspend');
    if (!customer) throw new Error('customer tidak ditemukan');
    const paket = cariPaket(product, order.paket_kode || order.paket_nama);
    const link = linkAman(paket?.link || order.link);
    if (!link) throw new Error(`link paket ${order.paket_kode || order.paket_nama || ''} belum diisi di produk`);
    const teks = isiTemplate(product.pesan_pengantar, {
      nama: customer.nama || order.customer_nama, paket: paket?.nama || order.paket_nama || 'paket', link, total: order.total,
    });
    // Customer form yang belum pernah chat → pesan ini pesan pertama ke nomornya (dihitung outbound di VPS)
    const pernahChat = order.conversation_id
      ? await sbGet('conv_messages', `?conversation_id=eq.${order.conversation_id}&role=eq.customer&select=id&limit=1`).catch(() => [{}])
      : [];
    await kirimTeks(product.wa_session_id, customer.reply_jid || customer.wa_number, teks, !pernahChat.length);
    Object.assign(patch, { link, status_kirim: 'terkirim', terkirim_at: new Date().toISOString() });
    if (order.conversation_id) {
      await sbPost('conv_messages', { conversation_id: order.conversation_id, role: 'sistem', isi: teks }, 'return=minimal').catch(() => {});
    }
  } catch (e) {
    patch.kirim_error = e.message.slice(0, 300);
    patch.status_kirim = patch.kirim_coba >= MAKS_COBA ? 'gagal' : 'belum';
    console.error(`[kirimOrder] ${order.id}:`, e.message);
  }
  await sbPatch('orders', `?id=eq.${order.id}`, patch);
  return { ok: !patch.kirim_error, status: patch.status_kirim, error: patch.kirim_error };
}

module.exports = { kirimGratis, kirimOrder };
