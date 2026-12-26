/**
 * QC order berbayar dari order ADSY (dashboard, perlu password).
 *  GET  ?status=pending|approved|rejected|all  → daftar order berbayar + link bukti TF
 *  POST {action:'approve', id, note}           → kirim link paket ke WA customer
 *  POST {action:'reject',  id, note}           → beri tahu customer transfer belum masuk
 */
const { sbGet, sbPatch, bacaBody, rp } = require('./_lib/helpers');
const { tolakKalauBukanAdmin } = require('./_lib/admin');
const { kirimTeks } = require('./_lib/send');
const { kirimOrder } = require('./_lib/kirim-link');
const { updateState, simpanPesan } = require('./_lib/customer');

const UUID = /^[0-9a-f-]{36}$/i;

/* Setelah satu order selesai dicek: masih ada order lain yang pending di percakapan ini? */
async function rapikanState(convId, patch) {
  const sisa = await sbGet('orders', `?conversation_id=eq.${convId}&qc_status=eq.pending&select=id&limit=1`).catch(() => []);
  await updateState(convId, { ...patch, awaiting_qc: sisa.length > 0, order_pending_id: sisa[0]?.id });
}

module.exports = async (req, res) => {
  if (tolakKalauBukanAdmin(req, res)) return;
  try {
    if (req.method === 'GET') {
      const st = String(req.query?.status || 'pending');
      const filter = ['pending', 'approved', 'rejected'].includes(st) ? `&qc_status=eq.${st}` : '';
      return res.status(200).json(await sbGet('orders', `?jenis=eq.berbayar&order=created_at.desc&limit=100${filter}`));
    }

    const b = await bacaBody(req);
    if (!UUID.test(b.id || '')) return res.status(400).json({ error: 'id tidak valid' });

    if (b.action === 'approve') {
      // Ubah status hanya kalau masih pending → tekan 2x tidak kirim dobel
      const upd = await sbPatch('orders', `?id=eq.${b.id}&jenis=eq.berbayar&qc_status=eq.pending`, {
        qc_status: 'approved', qc_at: new Date().toISOString(), qc_note: b.note || null,
      });
      if (!upd.length) return res.status(409).json({ error: 'Order ini sudah diproses' });
      const o = upd[0];
      const [customer] = await sbGet('customers', `?id=eq.${o.customer_id}&limit=1`);
      if (customer) {
        await sbPatch('customers', `?id=eq.${customer.id}`, { total_order: (customer.total_order || 0) + 1, last_order_at: new Date().toISOString() }).catch(() => {});
      }
      if (o.conversation_id) await rapikanState(o.conversation_id, { order_terakhir_at: new Date().toISOString(), paket_nama: o.paket_nama, ditolak_at: undefined });

      const kirim = await kirimOrder(o.id);

      const [product] = await sbGet('products', `?id=eq.${o.product_id}&limit=1`);
      const grup = product?.recap_group_jid || process.env.RECAP_GROUP_JID;
      if (grup && product?.wa_session_id) {
        const rekap = `✅ Order digital ACC\n${o.product_nama} · ${o.paket_nama}\n${o.customer_nama} · ${o.customer_phone}\n${rp(o.total)} · ${kirim.status === 'terkirim' ? 'link terkirim' : 'link BELUM terkirim: ' + (kirim.error || '')}`;
        await kirimTeks(product.wa_session_id, grup, rekap).catch(e => console.error('[qc] rekap grup gagal:', e.message));
      }
      return res.status(200).json({ ok: true, kirim });
    }

    if (b.action === 'reject') {
      const upd = await sbPatch('orders', `?id=eq.${b.id}&jenis=eq.berbayar&qc_status=eq.pending`, {
        qc_status: 'rejected', qc_at: new Date().toISOString(), qc_note: b.note || null,
      });
      if (!upd.length) return res.status(409).json({ error: 'Order ini sudah diproses' });
      const o = upd[0];
      if (o.conversation_id) await rapikanState(o.conversation_id, { ditolak_at: new Date().toISOString() });
      const [customer] = await sbGet('customers', `?id=eq.${o.customer_id}&limit=1`);
      const [product] = await sbGet('products', `?id=eq.${o.product_id}&limit=1`);
      if (customer && product?.wa_session_id) {
        const sapa = customer.nama ? customer.nama.split(' ')[0] : '';
        const pesan = `Halo kak ${sapa} 🙏 Setelah kami cek, pembayaran untuk *${o.paket_nama}* belum masuk ke rekening kami.${b.note ? `\nCatatan: ${b.note}` : ''}\n\nBoleh dicek lagi ya kak, atau balas chat ini kalau sudah transfer.`;
        await kirimTeks(product.wa_session_id, customer.reply_jid || customer.wa_number, pesan).catch(e => console.error('[qc] kirim tolak gagal:', e.message));
        if (o.conversation_id) await simpanPesan(o.conversation_id, 'sistem', pesan);
      }
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[qc]', e);
    return res.status(500).json({ error: e.message });
  }
};
