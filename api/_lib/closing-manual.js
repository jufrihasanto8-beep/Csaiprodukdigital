/**
 * Closing manual dari Percakapan (owner & CS).
 *
 *  infoClosing(W, conv)  → produk + paket (harga), order bukti TF yang masih menunggu QC di chat ini,
 *                          dan order lunas terbaru di chat ini (buat peringatan dobel).
 *  closingManual({...})  → bikin order berbayar yang langsung lunas (ACC), atau ACC order bukti TF yang
 *                          masih pending di chat ini (pakai_order). Efeknya sama dengan ACC di QC:
 *                          customer total_order +1, chat ditandai sudah beli (follow-up berhenti),
 *                          masuk Closing / Ringkasan / Pelanggan, rekap ke grup. PDF paket dikirim kalau kirim = true.
 *                          kirim = false → status_kirim 'manual' (tidak dikirim otomatis, tidak dianggap gagal kirim).
 *
 *  Penjaga dobel: kalau chat ini sudah punya order lunas produk + paket yang sama dalam 3 hari terakhir,
 *  atau masih ada order bukti TF yang menunggu QC, ditolak 409 sampai CS menekan "tetap closing" (paksa).
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');
const { daftarPaket, cariPaket } = require('./paket');
const { simpanPesan } = require('./customer');
const { setelahLunas } = require('./acc');

const UUID = /^[0-9a-f-]{36}$/i;
const JENDELA_DOBEL_MS = 3 * 86400000;

function galat(pesan, status = 400, extra = {}) { const e = new Error(pesan); e.status = status; Object.assign(e, extra); return e; }

/* Nomor WA percakapan: produk lain hanya boleh dipilih kalau memakai nomor yang sama (PDF dikirim dari nomor produk) */
async function sesiConv(W, conv) {
  if (!conv.product_id) return null;
  const [p] = await sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&select=wa_session_id&limit=1`);
  return p?.wa_session_id || null;
}

async function infoClosing(W, conv) {
  const sesi = await sesiConv(W, conv);
  const [produk, pending, lunas] = await Promise.all([
    sbGet('products', `?workspace_id=eq.${W}${sesi ? `&wa_session_id=eq.${encodeURIComponent(sesi)}` : ''}&order=created_at.asc&select=id,nama,aktif,paket`),
    sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.pending&order=created_at.desc&select=id,product_id,product_nama,paket_kode,paket_nama,total,bukti_path,created_at`),
    sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.approved&order=qc_at.desc&limit=5&select=id,product_id,product_nama,paket_kode,paket_nama,total,qc_at`),
  ]);
  return {
    product_id: conv.product_id || null,
    produk: produk.map(p => ({ id: p.id, nama: p.nama, aktif: p.aktif !== false,
      paket: daftarPaket(p).map(pk => ({ kode: pk.kode || pk.nama, nama: pk.nama || pk.kode, harga: Number(pk.harga) || 0 })) })),
    pending: pending.map(({ bukti_path, ...o }) => ({ ...o, ada_bukti: !!bukti_path })),
    lunas,
  };
}

function bacaTotal(v, cadangan) {
  if (v == null || v === '') return cadangan;
  const t = Math.round(Number(v));
  if (!Number.isFinite(t) || t < 0) throw galat('Nominal tidak valid');
  return t;
}

async function closingManual({ W, conv, b, user }) {
  const kirim = b.kirim !== false;
  const catatanCs = String(b.catatan || '').trim().slice(0, 300);
  const oleh = user?.nama || user?.email || 'CS';
  const qcNote = `Closing manual dari Percakapan oleh ${oleh}${catatanCs ? ` · ${catatanCs}` : ''}`;
  const statusAwal = kirim ? {} : { status_kirim: 'manual' };

  let order;
  if (b.pakai_order) {
    // ACC order bukti TF yang masih menunggu QC di chat ini
    if (!UUID.test(b.pakai_order)) throw galat('Order tidak valid');
    const [awal] = await sbGet('orders', `?id=eq.${b.pakai_order}&workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&limit=1`);
    if (!awal) throw galat('Order tidak ditemukan di percakapan ini', 404);
    if (awal.qc_status !== 'pending') throw galat('Order ini sudah diproses', 409);
    const [prod] = await sbGet('products', `?id=eq.${awal.product_id}&workspace_id=eq.${W}&limit=1`);
    const pk = prod ? cariPaket(prod, b.paket || awal.paket_kode || awal.paket_nama) : null;
    if (!pk) throw galat('Pilih paket dulu');
    const upd = await sbPatch('orders', `?id=eq.${awal.id}&workspace_id=eq.${W}&qc_status=eq.pending`, {
      paket_kode: pk.kode || null, paket_nama: pk.nama || pk.kode,
      total: bacaTotal(b.total, awal.total || Number(pk.harga) || 0),
      qc_status: 'approved', qc_at: new Date().toISOString(), qc_note: qcNote, ...statusAwal,
    });
    if (!upd.length) throw galat('Order ini sudah diproses', 409);
    order = upd[0];
  } else {
    if (!UUID.test(b.product_id || '')) throw galat('Pilih produk dulu');
    const [[prod], [customer]] = await Promise.all([
      sbGet('products', `?id=eq.${b.product_id}&workspace_id=eq.${W}&limit=1`),
      sbGet('customers', `?id=eq.${conv.customer_id}&workspace_id=eq.${W}&limit=1`),
    ]);
    if (!prod) throw galat('Produk tidak ditemukan', 404);
    const sesi = await sesiConv(W, conv);
    if (sesi && prod.wa_session_id !== sesi) throw galat('Produk ini memakai nomor WA lain, pilih produk dari nomor chat ini');
    if (!customer) throw galat('Customer tidak ditemukan', 404);
    const pk = cariPaket(prod, b.paket);
    if (!pk) throw galat('Pilih paket dulu');
    const total = bacaTotal(b.total, Number(pk.harga) || 0);

    if (!b.paksa) {
      const [pending, lunas] = await Promise.all([
        sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.pending&select=id&limit=1`),
        sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.approved&product_id=eq.${prod.id}` +
          `&qc_at=gte.${new Date(Date.now() - JENDELA_DOBEL_MS).toISOString()}&order=qc_at.desc&select=id,paket_kode,paket_nama,total,qc_at`),
      ]);
      if (pending.length) throw galat('Chat ini masih punya bukti TF yang menunggu QC. Pakai order itu, atau tetap bikin order baru.', 409, { pending: true });
      const sama = lunas.find(o => (o.paket_kode || o.paket_nama) === (pk.kode || pk.nama) || o.paket_nama === (pk.nama || pk.kode));
      if (sama) throw galat(`Chat ini sudah closing ${sama.paket_nama || 'paket yang sama'} dalam 3 hari terakhir. Yakin mau closing lagi?`, 409, { dobel: sama });
    }

    [order] = await sbPost('orders', {
      workspace_id: W, product_id: prod.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'berbayar',
      paket_kode: pk.kode || null, paket_nama: pk.nama || pk.kode, total,
      catatan: 'Closing manual dari Percakapan', qc_status: 'approved', qc_at: new Date().toISOString(), qc_note: qcNote,
      customer_nama: customer.nama || null, customer_phone: customer.wa_number, product_nama: prod.nama, ...statusAwal,
    });
  }

  const hasil = await setelahLunas(W, order, { kirim, judulRekap: `Closing manual (${oleh})` });
  await simpanPesan(conv.id, 'sistem', `[Closing manual oleh ${oleh}] ${order.product_nama} · ${order.paket_nama} · Rp${Number(order.total || 0).toLocaleString('id-ID')}` +
    (kirim ? (hasil.status === 'terkirim' ? ' · ebook terkirim' : ` · ebook belum terkirim${hasil.error ? `: ${hasil.error}` : ''}`) : ' · ebook tidak dikirim')).catch(() => {});
  return { order: { id: order.id, product_nama: order.product_nama, paket_nama: order.paket_nama, total: order.total }, kirim: hasil };
}

module.exports = { infoClosing, closingManual, JENDELA_DOBEL_MS };
