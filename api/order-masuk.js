/**
 * Order berbayar masuk dari server order ADSY (bukan dari browser).
 *
 *  POST /api/order-masuk
 *  Header: x-orderadsy-secret: <secret>
 *    - secret order workspace (dibuat pemilik di halaman Workspace) → order masuk ke workspace itu
 *    - env ORDERADSY_SECRET (lama) → order masuk ke workspace ADSY, jadi order ADSY yang sudah jalan tidak perlu diubah
 *  Body  : { order_id, kode_produk, paket, nama, wa, total, bukti_url }
 *
 *  - order_id unik → kiriman ulang order yang sama tidak bikin order dobel
 *  - Buat/ambil customer (nomor WA) + percakapan sumber 'form' + order qc_status 'pending'
 *  - Customer yang chat WA dari nomor itu langsung tersambung: bot bilang pembayaran sedang dicek
 */
const { sbGet, sbPost, normalizeWA, bacaBody, rp } = require('./_lib/helpers');
const { cariAtauBuatCustomer, cariAtauBuatPercakapan, updateState, simpanPesan } = require('./_lib/customer');
const { cariPaket, linkAman } = require('./_lib/paket');
const { kirimTeks } = require('./_lib/send');
const { WS_ADSY, ambilWorkspace, wsAktif, samaAman, sha256, grupNotif } = require('./_lib/auth');

/* Secret → workspace tujuan order (null kalau salah) */
async function workspaceDariSecret(req) {
  const kiriman = String(req.headers['x-orderadsy-secret'] || '');
  if (!kiriman || kiriman.length > 200) return null;
  if (process.env.ORDERADSY_SECRET && samaAman(kiriman, process.env.ORDERADSY_SECRET)) return ambilWorkspace(WS_ADSY);
  const [ws] = await sbGet('workspaces', `?order_secret_hash=eq.${sha256(kiriman)}&limit=1`);
  return ws || null;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Pakai POST' });
  let ws;
  try { ws = await workspaceDariSecret(req); }
  catch (e) { console.error('[order-masuk] cek secret', e); return res.status(500).json({ ok: false, error: 'Gagal menyimpan order, coba kirim ulang' }); }
  if (!ws) return res.status(401).json({ ok: false, error: 'Secret salah' });
  if (!wsAktif(ws)) return res.status(403).json({ ok: false, error: 'Workspace belum aktif atau disuspend' });

  try {
    const b = await bacaBody(req);
    const orderId = String(b.order_id || '').trim().slice(0, 100);
    const kode = String(b.kode_produk || '').trim();
    const nama = String(b.nama || '').trim().slice(0, 80);
    const wa = normalizeWA(b.wa);
    const total = Math.round(Number(b.total));
    const bukti = b.bukti_url ? linkAman(b.bukti_url) : null;

    const salah = [];
    if (!orderId) salah.push('order_id');
    if (!kode) salah.push('kode_produk');
    if (!nama) salah.push('nama');
    if (!/^62\d{8,12}$/.test(wa)) salah.push('wa');
    if (!Number.isFinite(total) || total < 0) salah.push('total');
    if (b.bukti_url && !bukti) salah.push('bukti_url (harus https)');
    if (salah.length) return res.status(400).json({ ok: false, error: `Field tidak valid: ${salah.join(', ')}` });

    const lama = await sbGet('orders', `?workspace_id=eq.${ws.id}&orderadsy_id=eq.${encodeURIComponent(orderId)}&select=id,qc_status&limit=1`);
    if (lama.length) return res.status(200).json({ ok: true, duplikat: true, id: lama[0].id, qc_status: lama[0].qc_status });

    const [product] = await sbGet('products', `?workspace_id=eq.${ws.id}&kode_orderadsy=eq.${encodeURIComponent(kode)}&aktif=eq.true&limit=1`);
    if (!product) return res.status(404).json({ ok: false, error: `Produk dengan kode ${kode} tidak ada / nonaktif` });
    const paket = cariPaket(product, b.paket);
    if (!paket) return res.status(404).json({ ok: false, error: `Paket "${b.paket || ''}" tidak ada di produk ${kode}` });

    const catatan = [];
    if (Number(paket.harga) && Number(paket.harga) !== total) catatan.push(`Total ${rp(total)} beda dengan harga paket ${rp(paket.harga)}`);
    if (!bukti) catatan.push('Tanpa foto bukti transfer');

    const customer = await cariAtauBuatCustomer(ws.id, wa, nama, null);
    const { conv } = await cariAtauBuatPercakapan(ws.id, customer.id, product.id, 'form');

    let order;
    try {
      [order] = await sbPost('orders', {
        workspace_id: ws.id, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'berbayar',
        orderadsy_id: orderId, paket_kode: paket.kode || null, paket_nama: paket.nama || paket.kode, total,
        bukti_url: bukti, catatan: catatan.join('. ') || null, qc_status: 'pending',
        customer_nama: nama, customer_phone: wa, product_nama: product.nama,
      });
    } catch (e) {
      // dua kiriman berbarengan → yang kedua kena unique orderadsy_id
      if (/duplicate|unique/i.test(e.message)) return res.status(200).json({ ok: true, duplikat: true });
      throw e;
    }

    await updateState(conv.id, {
      awaiting_qc: true, paket_nama: paket.nama || paket.kode, order_pending_id: order.id, ditolak_at: undefined, is_cancelled: false,
      ...(conv.state?.produk_pasti === false ? { produk_pasti: true } : {}),   // nomor banyak produk: order memastikan produknya
    }, { status: 'aktif', ...(conv.sumber === 'ctwa' ? {} : { sumber: 'form' }) });
    await simpanPesan(conv.id, 'sistem', `[Order ADSY ${orderId}] ${paket.nama || paket.kode} · ${rp(total)} · menunggu QC`);

    const grup = grupNotif(product, 'qc');
    if (grup && product.wa_session_id) {
      const notif = `🧾 Order digital masuk, perlu QC\n${product.nama} · ${paket.nama || paket.kode}\n${nama} · ${wa}\n${rp(total)}${catatan.length ? `\n⚠️ ${catatan.join('. ')}` : ''}\nCek di dashboard QC.`;
      await kirimTeks(product.wa_session_id, grup, notif).catch(e => console.error('[order-masuk] notif grup gagal:', e.message));
    }
    if (process.env.ORDER_MASUK_KIRIM_WA === '1' && product.wa_session_id) {
      const pesan = `Halo kak ${nama.split(' ')[0]} 😊 Pesanan *${paket.nama || paket.kode}* sudah kami terima. Pembayarannya sedang dicek, link ebook-nya kami kirim di chat ini begitu selesai ya 🙏`;
      await kirimTeks(product.wa_session_id, wa, pesan, true)
        .then(() => simpanPesan(conv.id, 'ai', pesan))
        .catch(e => console.error('[order-masuk] kirim WA gagal:', e.message));
    }

    return res.status(200).json({ ok: true, id: order.id, qc_status: 'pending', catatan: catatan.length ? catatan : undefined });
  } catch (e) {
    console.error('[order-masuk]', e);
    return res.status(500).json({ ok: false, error: 'Gagal menyimpan order, coba kirim ulang' });
  }
};
