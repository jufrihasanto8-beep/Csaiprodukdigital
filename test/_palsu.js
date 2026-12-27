// Database Supabase, VPS dan AI palsu untuk tes (fetch diganti). Bukan file tes (tidak berakhiran .test.js).
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_KEY: 'k', BAILEYS_URL: 'https://vps.test',
  WEBHOOK_SECRET: 's', ANTHROPIC_KEY: 'ak', ORDERADSY_SECRET: 'rahasia-order', ADMIN_PASSWORD: 'admin-bootstrap', CRON_SECRET: 'cron' });

const { WS_ADSY } = require('../api/_lib/auth');

const DEFAULT = {
  conversations: { sumber: 'inbound', status: 'baru', state: {}, ai_aktif: true },
  orders: { jenis: 'berbayar', qc_status: 'pending', status_kirim: 'belum', kirim_coba: 0, total: 0 },
  customers: { total_order: 0 },
  workspaces: { status: 'pending' },
  users: { is_superadmin: false, gagal_login: 0 },
  products: { aktif: true, paket: [], followup_aktif: true },
};
// unik: string = 1 kolom, array = gabungan kolom (sama dengan index di migrasi)
const UNIK = {
  orders: [['workspace_id', 'orderadsy_id']], customers: [['workspace_id', 'wa_number']],
  products: [['workspace_id', 'kode_orderadsy']], wa_nomor: ['session_id'],
  users: ['email'], workspace_members: ['user_id'], sessions: ['token_hash'], workspaces: ['order_secret_hash'],
};

const P1 = 'aaaaaaaa-0000-4000-8000-000000000011';
const PRODUK_ADSY = () => ({ id: P1, workspace_id: WS_ADSY, nama: 'Resep Jualan', aktif: true, followup_aktif: true, wa_session_id: 'sess1', kode_orderadsy: 'RSJ',
  link_order: 'https://orderadsy.vercel.app/rsj', gratis_otomatis_ctwa: true,
  ebook_gratis: { judul: 'Sambal', link: 'https://drive.google.com/gratis' }, pesan_gratis: 'Gratis {judul}\n{link}',
  pesan_pengantar: 'Halo {nama}, ini {paket}: {link}',
  paket: [{ kode: 'A', nama: 'Paket 5', harga: 99000, link: 'https://drive.google.com/a', prioritas: true },
          { kode: 'B', nama: 'Paket 10', harga: 179000, link: 'https://drive.google.com/b' }] });

function dbPalsu() {
  const db = {
    workspaces: [{ id: WS_ADSY, nama: 'ADSY', status: 'aktif' }],
    users: [], workspace_members: [], sessions: [],
    products: [PRODUK_ADSY()],
    customers: [], conversations: [], conv_messages: [], orders: [], followup_log: [], wa_nomor: [],
  };
  let n = 0, aiJawab = [], vpsMati = false, dokMati = false, storageMati = false;
  const storage = {};
  const kirim = [], aiPrompt = [];
  const gateway = { sesi: {}, log: [] };
  const ambil = (row, k) => k.includes('->>') ? row[k.split('->>')[0]]?.[k.split('->>')[1]] : row[k];
  const cocok = (row, qs) => qs.every(([k, v]) => {
    if (['select', 'order', 'limit', 'offset'].includes(k)) return true;
    const i = v.indexOf('.'); const op = v.slice(0, i), val = decodeURIComponent(v.slice(i + 1)); const x = ambil(row, k);
    if (op === 'eq') return String(x) === val;
    if (op === 'neq') return String(x) !== val;
    if (op === 'in') return val.replace(/[()]/g, '').split(',').includes(String(x));
    if (op === 'lt') return x != null && String(x) < val;
    if (op === 'gte') return x != null && String(x) >= val;
    if (op === 'lte') return x != null && String(x) <= val;
    throw new Error(`operator ${op} belum didukung db palsu`);
  });
  const nilaiUnik = (r, k) => Array.isArray(k) ? (k.every(c => r[c] != null) ? k.map(c => r[c]).join('|') : null) : (r[k] ?? null);
  global.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    const ok = (b, status = 200) => ({ ok: status < 300, status, json: async () => b, text: async () => (typeof b === 'string' ? b : JSON.stringify(b)) });
    if (u.host === 'api.anthropic.com') { const b = JSON.parse(opt.body); aiPrompt.push(b.system); return ok({ content: [{ type: 'text', text: aiJawab.shift() || 'Halo kak' }] }); }
    if (u.host === 'vps.test') {
      if (u.pathname === '/send') {
        const b = JSON.parse(opt.body);
        if (vpsMati || (dokMati && b.document_url && (dokMati === true || dokMati === b.document_url))) return ok('Session tidak aktif', 500);
        kirim.push(b); return ok({ ok: true });
      }
      // Gateway palsu: cek secret seperti VPS (GET lewat header, POST lewat body)
      const secret = opt.method === 'POST' ? JSON.parse(opt.body).secret : opt.headers?.['x-gateway-secret'];
      gateway.log.push({ path: u.pathname, method: opt.method || 'GET', query: u.search, body: opt.body ? JSON.parse(opt.body) : null });
      if (secret !== process.env.WEBHOOK_SECRET) return ok({ error: 'Unauthorized' }, 401);
      if (gateway.mati) return ok({ error: 'gateway error' }, 500);
      const id = decodeURIComponent(u.pathname.split('/').pop());
      if (u.pathname === '/session/start') { const b = JSON.parse(opt.body); gateway.sesi[b.session_id] = { status: 'qr_ready', waNumber: null }; return ok({ ok: true }); }
      if (u.pathname === '/session/stop') { const b = JSON.parse(opt.body); if (!gateway.sesi[b.session_id]) return ok({ error: 'Session tidak ditemukan' }, 404); delete gateway.sesi[b.session_id]; return ok({ ok: true }); }
      if (u.pathname.startsWith('/session/status/')) { const x = gateway.sesi[id]; return ok(x ? { status: x.status, waNumber: x.waNumber } : { status: 'not_found', waNumber: null }); }
      if (u.pathname.startsWith('/qr-data/')) { const x = gateway.sesi[id]; return ok(x?.status === 'qr_ready' ? { qrDataUrl: 'data:image/png;base64,QQ==', status: 'qr_ready' } : { qrDataUrl: null, status: x?.status || 'not_found' }); }
      return ok({ error: 'not found' }, 404);
    }
    if (u.pathname.startsWith('/storage/v1/object/sign/')) {
      const b = JSON.parse(opt.body);
      return ok(b.paths.map(p => storage[p] ? { path: p, signedURL: `/object/sign/bukti-tf/${p}?token=t` } : { path: p, error: 'not found' }));
    }
    if (u.pathname.startsWith('/storage/v1/object/')) {
      if (storageMati) return ok({ error: 'storage mati' }, 500);
      const p = decodeURIComponent(u.pathname.replace(/^\/storage\/v1\/object\/[^/]+\//, ''));
      storage[p] = { type: opt.headers?.['Content-Type'], size: opt.body?.length };
      return ok({ Key: p });
    }
    const tabel = u.pathname.split('/').pop();
    const qs = [...u.searchParams.entries()];
    const rows = db[tabel];
    if (!rows) return ok(`tabel ${tabel} tidak ada`, 404);
    const langgar = (r, kecuali) => (UNIK[tabel] || []).find(k => {
      const v = nilaiUnik(r, k);
      return v != null && rows.some(x => x !== kecuali && nilaiUnik(x, k) === v);
    });
    if (opt.method === 'POST') {
      const b = JSON.parse(opt.body);
      const r = { id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`, created_at: new Date(Date.now() + n).toISOString(), ...(DEFAULT[tabel] ? JSON.parse(JSON.stringify(DEFAULT[tabel])) : {}), ...b };
      const k = langgar(r);
      if (k) return ok(`duplicate key value violates unique constraint (${k})`, 409);
      rows.push(r); return ok([r]);
    }
    if (opt.method === 'PATCH') {
      const b = JSON.parse(opt.body); const m = rows.filter(r => cocok(r, qs));
      for (const r of m) { const k = langgar({ ...r, ...b }, r); if (k) return ok(`duplicate key value violates unique constraint (${k})`, 409); }
      m.forEach(r => Object.assign(r, b)); return ok(m);
    }
    if (opt.method === 'DELETE') { const m = rows.filter(r => cocok(r, qs)); db[tabel] = rows.filter(r => !m.includes(r)); return ok(''); }
    let m = rows.filter(r => cocok(r, qs));
    if ((qs.find(q => q[0] === 'order') || [])[1]?.includes('desc')) m = [...m].reverse();
    const off = qs.find(q => q[0] === 'offset'); if (off) m = m.slice(+off[1]);
    const lim = qs.find(q => q[0] === 'limit'); if (lim) m = m.slice(0, +lim[1]);
    return ok(m);
  };
  return { db, kirim, aiPrompt, gateway, storage, setStorage: mati => { storageMati = mati; }, setAI: (...j) => { aiJawab = j; }, setVPS: mati => { vpsMati = mati; }, setDok: mati => { dokMati = mati; } };
}

/* Panggil handler Vercel; cookie dari Set-Cookie dikembalikan sebagai .cookie */
function panggil(handler, { body, headers = {}, method = 'POST', query = {}, cookie } = {}) {
  return new Promise(resolve => {
    let code = 200, setCookie = null;
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    const res = {
      status(c) { code = c; return this; },
      setHeader(k, v) { if (k.toLowerCase() === 'set-cookie') setCookie = v; },
      json(d) { resolve({ code, ...d, cookie: setCookie ? setCookie.split(';')[0] : undefined }); },
    };
    handler({ method, body, headers: h, query }, res);
  });
}

module.exports = { dbPalsu, panggil, WS_ADSY, PRODUK_ADSY, P1 };
