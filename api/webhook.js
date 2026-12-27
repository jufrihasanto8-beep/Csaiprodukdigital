/**
 * Webhook pesan masuk dari worker Baileys di VPS.
 * Payload sama dengan Botwa: { secret, session_id, wa_number, reply_jid, push_name, msg_id,
 *                              message, message_type, media_url, referral }
 *
 *  - Lead CTWA baru            → bot sapa + kirim link ebook gratis (kalau diaktifkan di produk)
 *  - Mau beli                  → [KIRIM_LINK_ORDER] → sistem kirim link form order ADSY
 *  - Sudah order di order ADSY → order dicari lewat nomor WA, bot bilang pembayaran sedang dicek
 *  - Sudah transfer (tanpa order ADSY) → bot minta foto bukti [MINTA_BUKTI] → foto masuk QC (api/_lib/bukti-tf.js)
 *  - Satu nomor banyak produk  → produk dipilih lewat api/_lib/rute.js (iklan CTWA → percakapan → order → AI tanya)
 */
const crypto = require('crypto');
const { sbGet, sbPost, sbPatch, normalizeWA, bacaBody } = require('./_lib/helpers');
const { resolveAI, callClaude } = require('./_lib/ai');
const { cariAtauBuatCustomer, updateState, simpanPesan, tandaiPesanTerakhir, riwayatAI } = require('./_lib/customer');
const { buildPrompt, buildPromptPilih } = require('./_lib/prompt');
const { kandidatProduk, pilihPercakapan, tetapkanProduk } = require('./_lib/rute');
const { bacaPenanda, hapusPenanda } = require('./_lib/markers');
const { linkAman, gratisSiap } = require('./_lib/paket');
const { kirimTeks } = require('./_lib/send');
const { kirimGratis } = require('./_lib/kirim-link');
const { kirimUlangEbook, eskalasiKeCs, kirimUlangTerbaru, sisaKirimUlang } = require('./_lib/after-sales');
const { ambilWorkspace, wsAktif } = require('./_lib/auth');
const { prosesGambar } = require('./_lib/bukti-tf');

const SKIP_TYPES = ['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'ephemeralMessage'];
const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).json({ ok: true, service: 'webhook botwa digital' });
  const body = await bacaBody(req);
  const a = String(process.env.WEBHOOK_SECRET || ''), b = String(body.secret || '');
  const secretOK = a && b && crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
  if (!secretOK) {
    return res.status(200).json({ ok: false, reason: 'invalid_secret' });
  }

  try {
    const sessionId   = body.session_id;
    const wa_number   = normalizeWA(body.wa_number || '');
    const reply_jid   = body.reply_jid || wa_number;
    const msgId       = body.msg_id || null;
    const messageType = body.message_type || 'text';
    const referral    = body.referral || null;
    const message     = String(body.message || '').trim();

    if (SKIP_TYPES.includes(messageType)) return res.status(200).json({ ok: true, skipped: 'non_chat' });
    if (!sessionId || !wa_number) return res.status(200).json({ ok: false, reason: 'data_kurang' });
    if (!message && messageType === 'text') return res.status(200).json({ ok: false, reason: 'pesan_kosong' });

    if (msgId) {
      const dobel = await sbGet('conv_messages', `?wamid=eq.${encodeURIComponent(msgId)}&select=id&limit=1`);
      if (dobel.length) return res.status(200).json({ ok: true, skipped: 'duplicate' });
    }

    const { workspaceId: W, produk: kandidat } = await kandidatProduk(sessionId);
    if (!kandidat.length) return res.status(200).json({ ok: false, reason: 'produk_tidak_ditemukan' });
    // Workspace pending / suspend: tidak ada AI, tidak ada kirim WA
    const ws = await ambilWorkspace(W);
    if (!wsAktif(ws)) return res.status(200).json({ ok: false, reason: 'workspace_tidak_aktif' });

    const customer = await cariAtauBuatCustomer(W, wa_number, body.push_name || null, reply_jid);
    const isCTWA = !!(referral?.ad_id || referral?.headline);
    const pilih = await pilihPercakapan({ W, kandidat, customer, referral, sumber: isCTWA ? 'ctwa' : 'inbound' });
    let { product, conv } = pilih;
    const convBaru = pilih.baru;
    let pasti = pilih.pasti;
    if (isCTWA && conv.sumber === 'inbound') {
      await sbPatch('conversations', `?id=eq.${conv.id}`, { sumber: 'ctwa' }).catch(() => {});
      conv.sumber = 'ctwa';
    }

    const isiSimpan = messageType === 'image' ? `[gambar]${message ? ' ' + message : ''}` : (message || `[${messageType}]`);
    try {
      await sbPost('conv_messages', { conversation_id: conv.id, role: 'customer', isi: isiSimpan, wamid: msgId }, 'return=minimal');
    } catch (e) {
      if (/duplicate|unique/i.test(e.message)) return res.status(200).json({ ok: true, skipped: 'duplicate' });
      throw e;
    }

    await tandaiPesanTerakhir(conv.id, 'customer', isiSimpan);

    // CS sudah ambil alih / AI dimatikan untuk chat ini → bot diam, CS balas dari dashboard
    if (conv.status === 'eskalasi' || conv.ai_aktif === false) {
      return res.status(200).json({ ok: true, action: 'cs_manual' });
    }

    const state = conv.state || {};
    const jid = customer.reply_jid || reply_jid;

    // Gambar: bukti transfer lewat chat → simpan + order pending di QC; saat order dicek → ditempel, jawab tetap tanpa AI
    if (messageType === 'image') {
      const g = await prosesGambar({ W, product, conv, customer, sessionId, jid, mediaUrl: body.media_url, ai: resolveAI(product), pasti });
      if (g) return res.status(200).json({ ok: true, action: g.aksi });
    }

    let catatan = '';
    if (messageType === 'image') catatan = '\n\n[SISTEM] Customer mengirim gambar. Kamu tidak bisa melihatnya; tanya dengan sopan maksud gambarnya.';
    else if (messageType !== 'text' && !message) catatan = `\n\n[SISTEM] Customer mengirim ${messageType}. Minta dengan sopan untuk diketik saja.`;

    const ai = resolveAI(pasti ? product : kandidat[0]);
    if (!ai.key) {
      console.error('[webhook] ANTHROPIC_KEY / ai_api_key belum diset');
      return res.status(200).json({ ok: false, reason: 'ai_key_kosong' });
    }

    // Lead CTWA pertama kali → link ebook gratis otomatis
    const gratisOtomatis = pasti && conv.sumber === 'ctwa' && product.gratis_otomatis_ctwa
      && gratisSiap(product) && !state.gratis_terkirim_at && !state.awaiting_qc;
    let prompt = (pasti ? buildPrompt(product, customer, conv) : buildPromptPilih(kandidat, customer, conv)) + catatan;
    if (gratisOtomatis) {
      prompt += `\n\n[SISTEM] Setelah balasanmu, sistem otomatis mengirim ebook gratis "${product.ebook_gratis.judul}". Sapa customer, bilang hadiahnya dikirim sekarang, lalu tanya mau jualan atau masak di rumah. Jangan tulis [KIRIM_GRATIS].`;
    }

    const riwayat = await riwayatAI(conv.id);
    if (!riwayat.length) riwayat.push({ role: 'user', content: message || '[gambar]' });
    const jawaban = await callClaude(prompt, riwayat, AI_MODEL, ai.key, ai.base, ai.fallback);
    if (!jawaban) return res.status(200).json({ ok: false, reason: 'ai_gagal' });

    const tanda = bacaPenanda(jawaban);
    const teks = hapusPenanda(jawaban);
    const patch = {};

    // Nomor banyak produk: AI sudah tahu customer maksudnya produk yang mana
    if (!pasti) {
      const dipilih = tanda.produk ? kandidat[tanda.produk - 1] : null;
      if (dipilih) {
        conv = await tetapkanProduk(conv, dipilih);
        product = dipilih;
        pasti = true;
        patch.produk_pasti = true;
        await simpanPesan(conv.id, 'sistem', `Produk percakapan: ${dipilih.nama} (dari obrolan)`);
      } else {
        // Tanpa produk yang jelas, tidak ada link order / ebook gratis / kirim ulang
        tanda.kirimGratis = false; tanda.linkOrder = false; tanda.kirimUlang = false;
      }
    }

    if (teks) {
      await kirimTeks(sessionId, jid, teks);
      await simpanPesan(conv.id, 'ai', teks);
    }

    if ((tanda.kirimGratis || gratisOtomatis) && !state.gratis_terkirim_at) {
      try {
        const g = await kirimGratis({ product, conv, customer, sessionId });
        if (g.ok) {
          patch.gratis_terkirim_at = new Date().toISOString();
          await simpanPesan(conv.id, 'sistem', g.teks);
        } else console.log(`[gratis] tidak dikirim: ${g.alasan}`);
      } catch (e) {
        console.error('[gratis] gagal kirim:', e.message);
        await simpanPesan(conv.id, 'sistem', `⚠️ Link ebook gratis gagal dikirim: ${e.message}`);
      }
    }

    // Link order hanya kalau order sebelumnya tidak sedang dicek
    if (tanda.linkOrder && !state.awaiting_qc) {
      const link = linkAman(product.link_order);
      if (link) {
        const pesan = `Ini link order-nya kak 😊\n${link}\n\nSetelah transfer dan upload bukti di sana, link ebook-nya kami kirim di chat ini begitu pembayarannya dicek 🙏`;
        await kirimTeks(sessionId, jid, pesan);
        await simpanPesan(conv.id, 'sistem', pesan);
        patch.link_order_at = new Date().toISOString();
      } else {
        await simpanPesan(conv.id, 'sistem', '⚠️ Link order produk belum diisi di dashboard');
      }
    }
    // Sudah beli, ebook hilang / tidak bisa dibuka → kirim ulang paket yang dibeli (maks 2x / 24 jam)
    if (tanda.kirimUlang && state.order_terakhir_at && !tanda.eskalasi) {
      if (sisaKirimUlang(state) > 0) {
        try {
          const r = await kirimUlangEbook({ W, product, conv, customer, sessionId, jid });
          if (r.ok) {
            patch.kirim_ulang = [...kirimUlangTerbaru(state), new Date().toISOString()];
            await simpanPesan(conv.id, 'sistem', `Ebook ${r.paket} dikirim ulang otomatis (${r.terkirim} item${r.sisa ? `, ${r.sisa} PDF belum sempat, kirim lewat tombol Kirim Produk` : ''})`);
          } else {
            await simpanPesan(conv.id, 'sistem', `⚠️ Kirim ulang otomatis tidak bisa: ${r.alasan}. Kirim manual lewat tombol Kirim Produk.`);
          }
        } catch (e) {
          console.error('[kirim-ulang] gagal:', e.message);
          await simpanPesan(conv.id, 'sistem', `⚠️ Kirim ulang otomatis gagal: ${e.message}. Kirim manual lewat tombol Kirim Produk.`);
        }
      } else {
        await simpanPesan(conv.id, 'sistem', '⚠️ Kirim ulang otomatis dilewati: sudah 2x dalam 24 jam. Cek manual.');
      }
    }
    if (tanda.batal) patch.is_cancelled = true;
    // Customer bilang sudah transfer → foto berikutnya diperlakukan sebagai bukti TF
    if (tanda.mintaBukti && !state.awaiting_qc) patch.minta_bukti_at = new Date().toISOString();

    if (tanda.eskalasi) {
      // Komplain / refund / minta admin → CS ambil alih, AI diam
      await updateState(conv.id, patch);
      await eskalasiKeCs({ W, product: pasti ? product : kandidat[0], conv, customer, sessionId, pesan: message });
      return res.status(200).json({ ok: true, action: 'eskalasi', penanda: tanda, conv_baru: convBaru });
    }

    await updateState(conv.id, patch, { status: conv.status === 'baru' ? 'aktif' : conv.status });
    return res.status(200).json({ ok: true, action: 'ai_reply', penanda: tanda, conv_baru: convBaru });
  } catch (e) {
    console.error('[webhook] error:', e);
    return res.status(200).json({ ok: false, error: e.message });
  }
};
