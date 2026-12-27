/**
 * Dashboard gaya Botwa (login; owner & CS; data workspace yang login saja).
 *
 *  GET ?aksi=stats|inbox|chat|pelanggan|cases|closing|followup|badge  (+ produk, dari, sampai, tab, cari, urut, id)
 *  GET ?aksi=katalog-kirim                       → produk + paket / ebook gratis yang bisa dikirim manual
 *  POST {action:'kirim', conv_id, teks}          → CS balas manual lewat WA nomor produk
 *  POST {action:'ambil-alih', conv_id}           → status eskalasi + AI mati untuk chat ini
 *  POST {action:'ai', conv_id, aktif}            → AI ON/OFF per chat (ON = keluar dari eskalasi)
 *  POST {action:'selesai' | 'buka', conv_id}     → tutup / buka lagi percakapan
 *  POST {action:'saran-ai', conv_id}             → saran balasan dari AI (tidak dikirim)
 *  POST {action:'kirim-produk', conv_id, pilih}  → kirim link / PDF produk digital manual (owner & CS)
 *  GET ?aksi=closing-info&id=<conv>             → produk + paket, bukti TF pending & order lunas di chat ini
 *  POST {action:'closing', conv_id, product_id, paket, total, catatan, kirim, pakai_order, paksa}
 *                                                → closing manual: order langsung lunas (owner & CS)
 *  GET ?aksi=produk-lead                        → produk yang punya nomor WA (untuk lead manual)
 *  POST {action:'lead-manual', product_id, paket?, nama, nomor, pesan?}
 *                                                → bot menyapa 1 lead baru (owner & CS); nomor lama dilewati
 *  POST {action:'ganti-produk', conv_id, product_id} → pilih produk percakapan (nomor yang sama dipakai banyak produk)
 *  POST {action:'pelanggan-simpan', customer_id, nama, catatan}
 *  POST {action:'followup-produk', product_id, aktif}  (owner)
 */
const { sbGet, sbPatch, bacaBody } = require('./_lib/helpers');
const { wajibLogin, tolakKalauBelumAktif } = require('./_lib/auth');
const D = require('./_lib/dash');
const { kirimTeks } = require('./_lib/send');
const { simpanPesan, riwayatAI } = require('./_lib/customer');
const { resolveAI, callClaude } = require('./_lib/ai');
const { buildPrompt } = require('./_lib/prompt');
const { daftarRekening } = require('./_lib/rekening');
const { hapusPenanda } = require('./_lib/markers');
const fu = require('./followup');
const { katalogKirim, kirimManual } = require('./_lib/kirim-manual');
const { infoClosing, closingManual } = require('./_lib/closing-manual');
const { tambahLead, produkLead } = require('./_lib/lead-manual');

const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

module.exports = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  try {
    if (req.method === 'GET') {
      const q = req.query || {};
      switch (q.aksi) {
        case 'stats': return res.status(200).json(await D.stats(W, q));
        case 'inbox': return res.status(200).json(await D.inbox(W, q));
        case 'pelanggan': return res.status(200).json(await D.pelanggan(W, q));
        case 'cases': return res.status(200).json(await D.cases(W, q));
        case 'closing': return res.status(200).json(await D.closing(W, q));
        case 'followup': return res.status(200).json(await D.followup(W, q, fu));
        case 'katalog-kirim': return res.status(200).json({ produk: await katalogKirim(W) });
        case 'produk-lead': return res.status(200).json({ produk: await produkLead(W) });
        case 'closing-info': {
          const conv = await D.ambilConv(W, q.id);
          if (!conv) return res.status(404).json({ error: 'Percakapan tidak ditemukan' });
          return res.status(200).json(await infoClosing(W, conv));
        }
        case 'badge': {
          const rows = await sbGet('conversations', `?workspace_id=eq.${W}&last_role=eq.customer&last_msg_at=gte.${new Date(Date.now() - 7 * 86400000).toISOString()}&select=last_role,last_msg_at,dibaca_at&limit=5000`);
          return res.status(200).json({ percakapan: rows.filter(D.belumDibaca).length });
        }
        case 'chat': {
          const data = await D.chat(W, q.id);
          if (!data) return res.status(404).json({ error: 'Percakapan tidak ditemukan' });
          await sbPatch('conversations', `?id=eq.${data.conv.id}&workspace_id=eq.${W}`, { dibaca_at: new Date().toISOString() }).catch(() => {});
          return res.status(200).json(data);
        }
        default: return res.status(400).json({ error: 'aksi tidak dikenal' });
      }
    }

    const b = await bacaBody(req);

    if (b.action === 'pelanggan-simpan') {
      if (!D.UUID.test(b.customer_id || '')) return res.status(400).json({ error: 'customer_id tidak valid' });
      const patch = {};
      if ('nama' in b) patch.nama = String(b.nama || '').trim().slice(0, 80) || null;
      if ('catatan' in b) patch.catatan = String(b.catatan || '').trim().slice(0, 1000) || null;
      const r = await sbPatch('customers', `?id=eq.${b.customer_id}&workspace_id=eq.${W}`, patch);
      if (!r.length) return res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
      return res.status(200).json({ ok: true, customer: { id: r[0].id, nama: r[0].nama, catatan: r[0].catatan || '' } });
    }

    if (b.action === 'followup-produk') {
      if (s.role !== 'owner') return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa mengubah ini' });
      if (!D.UUID.test(b.product_id || '')) return res.status(400).json({ error: 'product_id tidak valid' });
      const r = await sbPatch('products', `?id=eq.${b.product_id}&workspace_id=eq.${W}`, { followup_aktif: !!b.aktif });
      if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      return res.status(200).json({ ok: true, followup_aktif: r[0].followup_aktif });
    }

    if (b.action === 'lead-manual') {
      // Menyapa lewat WA → workspace harus aktif
      if (tolakKalauBelumAktif(s, res)) return;
      try {
        return res.status(200).json(await tambahLead({ W, b, user: s.user }));
      } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        throw e;
      }
    }

    // Aksi percakapan
    const conv = await D.ambilConv(W, b.conv_id);
    if (!conv) return res.status(404).json({ error: 'Percakapan tidak ditemukan' });
    const ubah = async patch => (await sbPatch('conversations', `?id=eq.${conv.id}&workspace_id=eq.${W}`, patch))[0];

    if (b.action === 'ambil-alih') {
      const c = await ubah({ status: 'eskalasi', ai_aktif: false, eskalasi_at: new Date().toISOString(), ditangani_oleh: s.user.id });
      await simpanPesan(conv.id, 'sistem', `${s.user.nama} mengambil alih chat. AI dimatikan.`);
      return res.status(200).json({ ok: true, status: c.status, ai_aktif: c.ai_aktif });
    }
    if (b.action === 'ai') {
      const aktif = !!b.aktif;
      const patch = { ai_aktif: aktif };
      if (aktif && conv.status === 'eskalasi') patch.status = 'aktif';
      const c = await ubah(patch);
      await simpanPesan(conv.id, 'sistem', aktif ? `AI diaktifkan lagi oleh ${s.user.nama}.` : `AI dimatikan oleh ${s.user.nama}.`);
      return res.status(200).json({ ok: true, status: c.status, ai_aktif: c.ai_aktif });
    }
    if (b.action === 'selesai' || b.action === 'buka') {
      const c = await ubah({ status: b.action === 'selesai' ? 'selesai' : 'aktif' });
      return res.status(200).json({ ok: true, status: c.status });
    }

    // Nomor dipakai banyak produk: CS memilih / mengganti produk percakapan ini
    if (b.action === 'ganti-produk') {
      if (!D.UUID.test(b.product_id || '')) return res.status(400).json({ error: 'product_id tidak valid' });
      const [[baru], [lama]] = await Promise.all([
        sbGet('products', `?id=eq.${b.product_id}&workspace_id=eq.${W}&select=id,nama,wa_session_id&limit=1`),
        sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&select=id,nama,wa_session_id&limit=1`),
      ]);
      if (!baru) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      if (lama?.wa_session_id && baru.wa_session_id !== lama.wa_session_id) return res.status(400).json({ error: 'Produk itu memakai nomor WA lain' });
      if (conv.state?.awaiting_qc) return res.status(409).json({ error: 'Ada order yang sedang dicek, produk tidak bisa diganti dulu' });
      const c = await ubah({ product_id: baru.id, state: { ...(conv.state || {}), produk_pasti: true } });
      await simpanPesan(conv.id, 'sistem', `Produk percakapan: ${baru.nama} (dipilih ${s.user.nama})`);
      return res.status(200).json({ ok: true, product_id: c.product_id });
    }

    if (b.action === 'kirim') {
      const teks = String(b.teks || '').trim();
      if (!teks) return res.status(400).json({ error: 'Pesan kosong' });
      if (teks.length > 4000) return res.status(400).json({ error: 'Pesan terlalu panjang' });
      if (tolakKalauBelumAktif(s, res)) return;
      const [[product], [customer]] = await Promise.all([
        sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&limit=1`),
        sbGet('customers', `?id=eq.${conv.customer_id}&workspace_id=eq.${W}&limit=1`),
      ]);
      if (!product?.wa_session_id) return res.status(400).json({ error: 'Produk ini belum punya nomor WA' });
      if (!customer) return res.status(400).json({ error: 'Customer tidak ditemukan' });
      const pernahChat = await sbGet('conv_messages', `?conversation_id=eq.${conv.id}&role=eq.customer&select=id&limit=1`);
      try {
        await kirimTeks(product.wa_session_id, customer.reply_jid || customer.wa_number, teks, !pernahChat.length);
      } catch (e) {
        return res.status(502).json({ error: `Gagal kirim WA: ${e.message}` });
      }
      const [m] = await simpanPesan(conv.id, 'cs', teks, null, s.user.id);
      if (conv.status === 'baru') await ubah({ status: 'aktif' }).catch(() => {});
      return res.status(200).json({ ok: true, message: m ? { id: m.id, role: 'cs', isi: teks, created_at: m.created_at, user_id: s.user.id } : null });
    }

    if (b.action === 'kirim-produk') {
      if (tolakKalauBelumAktif(s, res)) return;
      try {
        const r = await kirimManual({ W, conv, pilih: b.pilih, user: s.user });
        if (conv.status === 'baru') await ubah({ status: 'aktif' }).catch(() => {});
        return res.status(r.terkirim.length ? 200 : 502).json({ ok: r.terkirim.length > 0, ...r,
          ...(r.terkirim.length ? {} : { error: r.gagal[0]?.error ? `Gagal kirim WA: ${r.gagal[0].error}` : 'Tidak ada yang terkirim' }) });
      } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        throw e;
      }
    }

    if (b.action === 'closing') {
      // Kirim PDF / rekap grup lewat WA → workspace harus aktif
      if (tolakKalauBelumAktif(s, res)) return;
      try {
        const r = await closingManual({ W, conv, b, user: s.user });
        if (conv.status === 'baru') await ubah({ status: 'aktif' }).catch(() => {});
        return res.status(200).json({ ok: true, ...r });
      } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message, ...(e.pending ? { pending: true } : {}), ...(e.dobel ? { dobel: e.dobel } : {}) });
        throw e;
      }
    }

    if (b.action === 'saran-ai') {
      if (tolakKalauBelumAktif(s, res)) return;
      const [[product], [customer]] = await Promise.all([
        sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&limit=1`),
        sbGet('customers', `?id=eq.${conv.customer_id}&workspace_id=eq.${W}&limit=1`),
      ]);
      if (!product) return res.status(400).json({ error: 'Produk tidak ditemukan' });
      const ai = resolveAI(product);
      if (!ai.key) return res.status(400).json({ error: 'API key AI belum diisi' });
      const riwayat = await riwayatAI(conv.id);
      if (!riwayat.length) return res.status(400).json({ error: 'Belum ada pesan customer untuk dibalas' });
      const prompt = buildPrompt(product, customer, conv, { rekening: daftarRekening(s.workspace).length > 0 })
        + '\n\n[SISTEM] Kamu sedang membantu CS manusia. Tulis SATU saran balasan untuk pesan terakhir customer. Jangan tulis penanda apa pun dan jangan tulis link.';
      const jawaban = await callClaude(prompt, riwayat, AI_MODEL, ai.key, ai.base, ai.fallback);
      if (!jawaban) return res.status(502).json({ error: 'AI tidak menjawab, coba lagi' });
      return res.status(200).json({ ok: true, saran: hapusPenanda(jawaban) });
    }

    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[dashboard]', e);
    return res.status(500).json({ error: e.message });
  }
};
