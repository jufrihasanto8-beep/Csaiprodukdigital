/**
 * Data untuk dashboard gaya Botwa (Ringkasan, Percakapan, Cases, Pelanggan, Closing, Follow-up).
 * Semua fungsi menerima W (workspace_id) dan hanya membaca data workspace itu.
 */
const { sbGet } = require('./helpers');

const UUID = /^[0-9a-f-]{36}$/i;
const HARI = 86400000;

/* Ambil semua baris (PostgREST maksimal 1000 per request) */
async function sbGetAll(table, query, maks = 10000) {
  const out = [];
  for (let offset = 0; offset < maks; offset += 1000) {
    const rows = await sbGet(table, `${query}&limit=1000&offset=${offset}`);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/* Ambil per potongan id (URL tidak kepanjangan) */
async function sbGetIn(table, kolom, ids, extra = '') {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out = [];
  for (let i = 0; i < uniq.length; i += 100) {
    out.push(...await sbGet(table, `?${kolom}=in.(${uniq.slice(i, i + 100).join(',')})${extra}`));
  }
  return out;
}

/* Rentang tanggal dari query (?dari=ISO&sampai=ISO), bawaan 30 hari terakhir.
   Tanpa sampai = sampai sekarang (tidak dibatasi, supaya beda jam browser/server tidak menyembunyikan chat terbaru). */
function rentang(q = {}) {
  const ok = s => s && !Number.isNaN(Date.parse(s));
  const sampai = ok(q.sampai) ? new Date(q.sampai).toISOString() : null;
  const dari = ok(q.dari) ? new Date(q.dari) : new Date((sampai ? Date.parse(sampai) : Date.now()) - 30 * HARI);
  return { dari: dari.toISOString(), sampai };
}
const batasAtas = (kolom, sampai) => (sampai ? `&${kolom}=lte.${sampai}` : '');

const filterProduk = q => (UUID.test(q?.produk || '') ? `&product_id=eq.${q.produk}` : '');
const tglWIB = iso => new Date(new Date(iso).getTime() + 7 * 3600000).toISOString().slice(0, 10);

/* Status order per percakapan → label untuk inbox */
function ringkasOrder(orders) {
  const bayar = orders.filter(o => o.jenis === 'berbayar').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const acc = bayar.filter(o => o.qc_status === 'approved');
  const terakhir = bayar[0];
  const gagalKirim = acc.some(o => o.status_kirim === 'gagal'
    || (o.status_kirim === 'belum' && o.qc_at && Date.now() - new Date(o.qc_at).getTime() > 10 * 60000));
  return {
    closing: acc.length > 0,
    menunggu_qc: bayar.some(o => o.qc_status === 'pending'),
    ditolak: terakhir?.qc_status === 'rejected',
    gagal_kirim: gagalKirim,
    gratis: orders.some(o => o.jenis === 'gratis'),
    omset: acc.reduce((a, o) => a + (o.total || 0), 0),
  };
}

const bermasalah = r => r.ditolak || r.gagal_kirim;
const belumDibaca = c => c.last_role === 'customer' && (!c.dibaca_at || new Date(c.dibaca_at) < new Date(c.last_msg_at || 0));

function tabCocok(tab, c, r) {
  if (tab === 'eskalasi') return c.status === 'eskalasi';
  if (tab === 'live') return c.status === 'baru' || c.status === 'aktif';
  if (tab === 'closing') return r.closing || c.status === 'selesai';
  if (tab === 'bermasalah') return bermasalah(r);
  return true;
}

/* ── Ringkasan ─────────────────────────────────────────────── */
async function stats(W, q) {
  const { dari, sampai } = rentang(q);
  const fp = filterProduk(q);
  const [convs, orders, aktif24, eskal, produk] = await Promise.all([
    sbGetAll('conversations', `?workspace_id=eq.${W}${fp}&created_at=gte.${dari}${batasAtas('created_at', sampai)}&select=id,product_id,sumber,status,created_at&order=created_at.asc`),
    sbGetAll('orders', `?workspace_id=eq.${W}${fp}&created_at=gte.${dari}${batasAtas('created_at', sampai)}&select=id,product_id,jenis,qc_status,status_kirim,total,qc_at,created_at,paket_nama&order=created_at.asc`),
    sbGet('conversations', `?workspace_id=eq.${W}${fp}&last_msg_at=gte.${new Date(Date.now() - HARI).toISOString()}&select=id&limit=5000`),
    sbGet('conversations', `?workspace_id=eq.${W}${fp}&status=eq.eskalasi&select=id&limit=5000`),
    sbGet('products', `?workspace_id=eq.${W}&select=id,nama&order=created_at.asc`),
  ]);
  const bayar = orders.filter(o => o.jenis === 'berbayar');
  const acc = bayar.filter(o => o.qc_status === 'approved');
  const lead = convs.length;
  const closing = acc.length;

  // Per hari (WIB), dari tanggal awal sampai hari terakhir rentang
  const hari = {};
  const akhir = sampai ? new Date(sampai).getTime() : Date.now();
  const kAkhir = tglWIB(new Date(akhir).toISOString());
  for (let t = new Date(dari).getTime(); ; t += HARI) {
    const k = tglWIB(new Date(t).toISOString());
    hari[k] = { tgl: k, lead: 0, closing: 0, omset: 0 };
    if (k >= kAkhir || Object.keys(hari).length > 400) break;
  }
  convs.forEach(c => { const k = tglWIB(c.created_at); if (hari[k]) hari[k].lead++; });
  acc.forEach(o => { const k = tglWIB(o.qc_at || o.created_at); if (hari[k]) { hari[k].closing++; hari[k].omset += o.total || 0; } });

  const perProduk = produk.map(p => {
    const l = convs.filter(c => c.product_id === p.id).length;
    const a = acc.filter(o => o.product_id === p.id);
    return { id: p.id, nama: p.nama, lead: l, closing: a.length, omset: a.reduce((s, o) => s + (o.total || 0), 0), closing_rate: l ? Math.round(a.length / l * 100) : 0 };
  });
  const perPaket = {};
  acc.forEach(o => { const k = o.paket_nama || '-'; perPaket[k] = perPaket[k] || { paket: k, closing: 0, omset: 0 }; perPaket[k].closing++; perPaket[k].omset += o.total || 0; });

  return {
    dari, sampai,
    lead, closing,
    closing_rate: lead ? Math.round(closing / lead * 100) : 0,
    eskalasi: eskal.length,
    sesi_aktif: aktif24.length,
    omset: acc.reduce((s, o) => s + (o.total || 0), 0),
    gratis: orders.filter(o => o.jenis === 'gratis').length,
    menunggu_qc: bayar.filter(o => o.qc_status === 'pending').length,
    ditolak: bayar.filter(o => o.qc_status === 'rejected').length,
    sumber: { ctwa: convs.filter(c => c.sumber === 'ctwa').length, form: convs.filter(c => c.sumber === 'form').length, inbound: convs.filter(c => c.sumber === 'inbound').length, manual: convs.filter(c => c.sumber === 'manual').length },
    per_hari: Object.values(hari),
    per_produk: perProduk,
    per_paket: Object.values(perPaket).sort((a, b) => b.omset - a.omset),
  };
}

/* ── Inbox ─────────────────────────────────────────────────── */
async function inbox(W, q) {
  const { dari, sampai } = rentang(q);
  const fp = filterProduk(q);
  const urut = q.urut === 'asc' ? 'asc' : 'desc';
  const convs = await sbGetAll('conversations',
    `?workspace_id=eq.${W}${fp}&created_at=gte.${dari}${batasAtas('created_at', sampai)}&order=last_msg_at.${urut}.nullslast&select=id,product_id,customer_id,status,ai_aktif,sumber,state,last_preview,last_role,last_msg_at,dibaca_at,created_at`);
  const [custs, orders, produk] = await Promise.all([
    sbGetIn('customers', 'id', convs.map(c => c.customer_id), `&workspace_id=eq.${W}&select=id,nama,wa_number`),
    sbGetIn('orders', 'conversation_id', convs.map(c => c.id), `&workspace_id=eq.${W}&select=conversation_id,jenis,qc_status,status_kirim,qc_at,total,created_at`),
    sbGet('products', `?workspace_id=eq.${W}&select=id,nama`),
  ]);
  const cust = Object.fromEntries(custs.map(c => [c.id, c]));
  const prod = Object.fromEntries(produk.map(p => [p.id, p.nama]));
  const ordPer = {};
  orders.forEach(o => (ordPer[o.conversation_id] = ordPer[o.conversation_id] || []).push(o));

  const cari = String(q.cari || '').trim().toLowerCase();
  const semua = convs.map(c => {
    const r = ringkasOrder(ordPer[c.id] || []);
    const k = cust[c.customer_id] || {};
    return {
      id: c.id, product_id: c.product_id, product_nama: prod[c.product_id] || '',
      customer: { id: k.id || null, nama: k.nama || '', wa_number: k.wa_number || '' },
      status: c.status, ai_aktif: c.ai_aktif !== false, sumber: c.sumber,
      last_preview: c.last_preview || '', last_role: c.last_role || null, last_msg_at: c.last_msg_at, created_at: c.created_at,
      belum_dibaca: belumDibaca(c), batal: !!c.state?.is_cancelled, produk_pasti: c.state?.produk_pasti !== false,
      ...r, bermasalah: bermasalah(r),
      _r: r,
    };
  }).filter(x => !cari || x.customer.nama.toLowerCase().includes(cari) || x.customer.wa_number.includes(cari.replace(/\D/g, '') || '#'));

  const counts = { semua: semua.length };
  for (const t of ['eskalasi', 'live', 'closing', 'bermasalah']) counts[t] = semua.filter(x => tabCocok(t, x, x._r)).length;
  const tab = ['eskalasi', 'live', 'closing', 'bermasalah'].includes(q.tab) ? q.tab : 'semua';
  const items = semua.filter(x => tabCocok(tab, x, x._r)).map(({ _r, ...x }) => x);
  return { counts, items, belum_dibaca: semua.filter(x => x.belum_dibaca).length };
}

/* Percakapan milik workspace (atau null) */
async function ambilConv(W, id) {
  if (!UUID.test(id || '')) return null;
  const [c] = await sbGet('conversations', `?id=eq.${id}&workspace_id=eq.${W}&limit=1`);
  return c || null;
}

/* Produk yang boleh dipilih CS untuk percakapan: yang memakai nomor WA yang sama */
async function pilihanProduk(W, product) {
  if (!product?.wa_session_id) return [];
  const rows = await sbGet('products', `?workspace_id=eq.${W}&wa_session_id=eq.${encodeURIComponent(product.wa_session_id)}&order=created_at.asc&select=id,nama,aktif`);
  return rows.length > 1 ? rows.map(p => ({ id: p.id, nama: p.nama, aktif: p.aktif !== false })) : [];
}

async function chat(W, id) {
  const conv = await ambilConv(W, id);
  if (!conv) return null;
  const [[customer], [product], messages, orders] = await Promise.all([
    conv.customer_id ? sbGet('customers', `?id=eq.${conv.customer_id}&workspace_id=eq.${W}&limit=1`) : [[]],
    sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&select=id,nama,persona_cs_nama,link_order,wa_session_id&limit=1`),
    sbGet('conv_messages', `?conversation_id=eq.${conv.id}&order=created_at.desc&limit=300&select=id,role,isi,created_at,user_id`),
    sbGet('orders', `?conversation_id=eq.${conv.id}&workspace_id=eq.${W}&order=created_at.desc&select=id,jenis,paket_nama,total,qc_status,status_kirim,created_at,qc_at,orderadsy_id`),
  ]);
  return {
    conv: {
      id: conv.id, status: conv.status, ai_aktif: conv.ai_aktif !== false, sumber: conv.sumber, created_at: conv.created_at,
      last_msg_at: conv.last_msg_at, eskalasi_at: conv.eskalasi_at || null,
      state: { gratis_terkirim_at: conv.state?.gratis_terkirim_at || null, awaiting_qc: !!conv.state?.awaiting_qc,
        order_terakhir_at: conv.state?.order_terakhir_at || null, ditolak_at: conv.state?.ditolak_at || null,
        link_order_at: conv.state?.link_order_at || null, is_cancelled: !!conv.state?.is_cancelled, paket_nama: conv.state?.paket_nama || null,
        produk_pasti: conv.state?.produk_pasti !== false },
    },
    customer: customer ? { id: customer.id, nama: customer.nama, wa_number: customer.wa_number, catatan: customer.catatan || '',
      total_order: customer.total_order || 0, last_order_at: customer.last_order_at, created_at: customer.created_at } : null,
    product: product ? { id: product.id, nama: product.nama, persona_cs_nama: product.persona_cs_nama, punya_nomor: !!product.wa_session_id } : null,
    pilihan_produk: await pilihanProduk(W, product),
    messages: messages.reverse(),
    orders,
    ringkas: ringkasOrder(orders),
  };
}

/* ── Pelanggan ─────────────────────────────────────────────── */
async function pelanggan(W, q) {
  const fp = filterProduk(q);
  let custs = await sbGetAll('customers', `?workspace_id=eq.${W}&order=created_at.desc&select=id,nama,wa_number,catatan,total_order,last_order_at,created_at`);
  const convs = await sbGetAll('conversations', `?workspace_id=eq.${W}${fp}&select=id,customer_id,product_id,status,last_msg_at,sumber&order=last_msg_at.desc.nullslast`);
  const perCust = {};
  convs.forEach(c => (perCust[c.customer_id] = perCust[c.customer_id] || []).push(c));
  if (fp) custs = custs.filter(c => perCust[c.id]);
  const cari = String(q.cari || '').trim().toLowerCase();
  if (cari) custs = custs.filter(c => (c.nama || '').toLowerCase().includes(cari) || (c.wa_number || '').includes(cari.replace(/\D/g, '') || '#'));
  const st = q.status;
  const rows = custs.map(c => {
    const cv = perCust[c.id] || [];
    return { ...c, catatan: c.catatan || '', jumlah_chat: cv.length, last_msg_at: cv[0]?.last_msg_at || null,
      conv_id: cv[0]?.id || null, sumber: cv[0]?.sumber || null, status: (c.total_order || 0) > 0 ? 'pembeli' : 'lead' };
  }).filter(c => !st || c.status === st);
  return {
    ringkasan: { total: rows.length, pembeli: rows.filter(r => r.status === 'pembeli').length, lead: rows.filter(r => r.status === 'lead').length,
      repeat: rows.filter(r => (r.total_order || 0) > 1).length },
    items: rows.slice(0, 1000),
  };
}

/* ── Cases: yang butuh tangan manusia ─────────────────────── */
async function cases(W, q) {
  const fp = filterProduk(q);
  const [eskal, pending, acc, tolak] = await Promise.all([
    sbGet('conversations', `?workspace_id=eq.${W}${fp}&status=eq.eskalasi&order=last_msg_at.desc.nullslast&limit=300&select=id,customer_id,product_id,last_msg_at,last_preview,last_role,eskalasi_at`),
    sbGet('orders', `?workspace_id=eq.${W}${fp}&jenis=eq.berbayar&qc_status=eq.pending&order=created_at.asc&limit=300`),
    sbGet('orders', `?workspace_id=eq.${W}${fp}&jenis=eq.berbayar&qc_status=eq.approved&status_kirim=in.(belum,gagal)&order=qc_at.asc&limit=300`),
    sbGet('orders', `?workspace_id=eq.${W}${fp}&jenis=eq.berbayar&qc_status=eq.rejected&qc_at=gte.${new Date(Date.now() - 7 * HARI).toISOString()}&order=qc_at.desc&limit=300`),
  ]);
  const custs = await sbGetIn('customers', 'id', [...eskal.map(c => c.customer_id), ...pending, ...acc, ...tolak].map(x => x.customer_id || x), `&workspace_id=eq.${W}&select=id,nama,wa_number`);
  const cu = Object.fromEntries(custs.map(c => [c.id, c]));
  const prod = Object.fromEntries((await sbGet('products', `?workspace_id=eq.${W}&select=id,nama`)).map(p => [p.id, p.nama]));
  const baris = [];
  eskal.forEach(c => baris.push({ jenis: 'eskalasi', label: 'Eskalasi (CS ambil alih)', conv_id: c.id, customer: cu[c.customer_id] || null,
    produk: prod[c.product_id] || '', waktu: c.last_msg_at || c.eskalasi_at, detail: c.last_preview || '', menunggu_balasan: c.last_role === 'customer' }));
  pending.forEach(o => baris.push({ jenis: 'qc', label: 'Transfer menunggu QC', conv_id: o.conversation_id, order_id: o.id, customer: cu[o.customer_id] || { nama: o.customer_nama, wa_number: o.customer_phone },
    produk: o.product_nama || '', waktu: o.created_at, detail: `${o.paket_nama || ''} · Rp ${Number(o.total || 0).toLocaleString('id-ID')}` }));
  acc.filter(o => o.status_kirim === 'gagal' || (o.qc_at && Date.now() - new Date(o.qc_at).getTime() > 10 * 60000)).forEach(o => baris.push({
    jenis: 'gagal_kirim', label: 'Link belum terkirim', conv_id: o.conversation_id, order_id: o.id, customer: cu[o.customer_id] || { nama: o.customer_nama, wa_number: o.customer_phone },
    produk: o.product_nama || '', waktu: o.qc_at, detail: o.kirim_error || 'Belum terkirim' }));
  tolak.forEach(o => baris.push({ jenis: 'ditolak', label: 'Transfer ditolak (7 hari)', conv_id: o.conversation_id, order_id: o.id, customer: cu[o.customer_id] || { nama: o.customer_nama, wa_number: o.customer_phone },
    produk: o.product_nama || '', waktu: o.qc_at, detail: o.qc_note || o.paket_nama || '' }));
  const hitung = j => baris.filter(b => b.jenis === j).length;
  return { ringkasan: { total: baris.length, eskalasi: hitung('eskalasi'), qc: hitung('qc'), gagal_kirim: hitung('gagal_kirim'), ditolak: hitung('ditolak') }, items: baris };
}

/* ── Closing ───────────────────────────────────────────────── */
async function closing(W, q) {
  const { dari, sampai } = rentang(q);
  const fp = filterProduk(q);
  const rows = await sbGetAll('orders', `?workspace_id=eq.${W}${fp}&jenis=eq.berbayar&qc_status=eq.approved&qc_at=gte.${dari}${batasAtas('qc_at', sampai)}&order=qc_at.desc`);
  const items = rows.map(o => ({ id: o.id, conv_id: o.conversation_id, customer_nama: o.customer_nama, customer_phone: o.customer_phone, product_nama: o.product_nama,
    paket_nama: o.paket_nama, total: o.total, qc_at: o.qc_at, status_kirim: o.status_kirim, orderadsy_id: o.orderadsy_id }));
  const custSet = new Set(rows.map(o => o.customer_phone));
  return { dari, sampai, ringkasan: { closing: rows.length, omset: rows.reduce((s, o) => s + (o.total || 0), 0), pembeli: custSet.size,
    terkirim: rows.filter(o => o.status_kirim === 'terkirim').length, rata2: rows.length ? Math.round(rows.reduce((s, o) => s + (o.total || 0), 0) / rows.length) : 0 }, items };
}

/* ── Follow-up ─────────────────────────────────────────────── */
async function followup(W, q, fu) {
  const fp = filterProduk(q);
  const sejak = new Date(Date.now() - fu.MAKS_HARI * HARI).toISOString();
  const [convs, produk] = await Promise.all([
    sbGetAll('conversations', `?workspace_id=eq.${W}${fp}&last_msg_at=gte.${new Date(Date.now() - 7 * HARI).toISOString()}&select=id,customer_id,product_id,status,ai_aktif,state,last_role,last_msg_at,last_preview`),
    sbGet('products', `?workspace_id=eq.${W}&select=id,nama,followup_aktif&order=created_at.asc`),
  ]);
  const log = await sbGetIn('followup_log', 'conversation_id', convs.map(c => c.id), '&order=created_at.desc');
  const custs = await sbGetIn('customers', 'id', convs.map(c => c.customer_id), `&workspace_id=eq.${W}&select=id,nama,wa_number`);
  const cu = Object.fromEntries(custs.map(c => [c.id, c]));
  const pr = Object.fromEntries(produk.map(p => [p.id, p]));
  const logPer = {};
  log.forEach(l => (logPer[l.conversation_id] = logPer[l.conversation_id] || []).push(l));

  const antrian = convs.filter(c => {
    const tahap = fu.tahapFU(c.state || {}, c);
    if (!tahap || c.last_role === 'customer' || !c.last_msg_at || c.last_msg_at < sejak) return false;
    if ((logPer[c.id] || []).length >= fu.MAKS_HARI) return false;
    return pr[c.product_id]?.followup_aktif !== false;
  }).map(c => {
    const tahap = fu.tahapFU(c.state || {}, c);
    const siap = Date.now() - new Date(c.last_msg_at).getTime() >= fu.JEDA[tahap] * 60000;
    return { conv_id: c.id, customer: cu[c.customer_id] || null, produk: pr[c.product_id]?.nama || '', tahap,
      fu_ke: (logPer[c.id] || []).length + 1, last_msg_at: c.last_msg_at, siap };
  });
  const convMap = Object.fromEntries(convs.map(c => [c.id, c]));
  const riwayat = log.slice(0, 300).map(l => {
    const c = convMap[l.conversation_id] || {};
    const balas = c.last_role === 'customer' && c.last_msg_at > l.created_at;
    return { conv_id: l.conversation_id, tahap: l.tahap, hari: l.hari, created_at: l.created_at, customer: cu[c.customer_id] || null, produk: pr[c.product_id]?.nama || '', dibalas: balas };
  });
  return {
    ringkasan: { terkirim_7hari: log.length, dibalas: riwayat.filter(r => r.dibalas).length, antrian: antrian.length, siap: antrian.filter(a => a.siap).length,
      gratis_belum_beli: log.filter(l => l.tahap === 'gratis_belum_beli').length, dingin: log.filter(l => l.tahap === 'dingin').length },
    produk: produk.map(p => ({ id: p.id, nama: p.nama, followup_aktif: p.followup_aktif !== false })),
    antrian, riwayat,
  };
}

module.exports = { UUID, rentang, sbGetAll, sbGetIn, stats, inbox, ambilConv, chat, pelanggan, cases, closing, followup, belumDibaca };
