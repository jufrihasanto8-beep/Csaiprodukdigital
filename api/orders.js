/**
 * Pesanan (dashboard, login; owner dan CS). Data dibatasi workspace yang login.
 *  GET ?hari=30&jenis=gratis|berbayar&status=belum|terkirim|gagal  → daftar + ringkasan angka
 *  POST {action:'kirim-ulang', id}  → kirim ulang link untuk order ACC yang gagal / belum terkirim
 */
const { sbGet, sbPatch, bacaBody } = require('./_lib/helpers');
const { wajibLogin, tolakKalauBelumAktif } = require('./_lib/auth');
const { kirimOrder } = require('./_lib/kirim-link');

const UUID = /^[0-9a-f-]{36}$/i;

module.exports = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  try {
    if (req.method === 'GET') {
      const hari = Math.min(Math.max(parseInt(req.query?.hari) || 30, 1), 365);
      const sejak = new Date(Date.now() - hari * 86400000).toISOString();
      const fp = UUID.test(req.query?.produk || '') ? `&product_id=eq.${req.query.produk}` : '';
      let q = `?workspace_id=eq.${W}${fp}&created_at=gte.${sejak}&order=created_at.desc&limit=1000`;
      if (['gratis', 'berbayar'].includes(req.query?.jenis)) q += `&jenis=eq.${req.query.jenis}`;
      if (['belum', 'terkirim', 'gagal'].includes(req.query?.status)) q += `&status_kirim=eq.${req.query.status}`;
      const rows = await sbGet('orders', q);
      const acc = rows.filter(r => r.jenis === 'berbayar' && r.qc_status === 'approved');
      return res.status(200).json({
        ringkasan: {
          gratis: rows.filter(r => r.jenis === 'gratis').length,
          berbayar: acc.length,
          omset: acc.reduce((a, r) => a + (r.total || 0), 0),
          menunggu_qc: rows.filter(r => r.jenis === 'berbayar' && r.qc_status === 'pending').length,
          belum_terkirim: acc.filter(r => r.status_kirim !== 'terkirim').length,
        },
        orders: rows,
      });
    }
    const b = await bacaBody(req);
    if (b.action === 'kirim-ulang') {
      if (!UUID.test(b.id || '')) return res.status(400).json({ error: 'id tidak valid' });
      if (tolakKalauBelumAktif(s, res)) return;
      const [o] = await sbGet('orders', `?id=eq.${b.id}&workspace_id=eq.${W}&select=id&limit=1`);
      if (!o) return res.status(404).json({ error: 'Order tidak ditemukan' });
      await sbPatch('orders', `?id=eq.${b.id}&workspace_id=eq.${W}&status_kirim=eq.gagal`, { status_kirim: 'belum', kirim_coba: 0 }).catch(() => {});
      return res.status(200).json(await kirimOrder(b.id));
    }
    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[orders]', e);
    return res.status(500).json({ error: e.message });
  }
};
