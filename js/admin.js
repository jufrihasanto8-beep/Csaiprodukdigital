// Dipakai semua halaman dashboard Botwa Digital: sidebar ala Botwa, cek login (cookie sesi), toast, panggil API.
let SAYA = null;      // { user, workspace, role } setelah mulai()
let _navAktif = '';

function keLogin() {
  const hal = location.pathname.split('/').pop() || 'ringkasan.html';
  location.href = 'login.html' + (/^[a-z-]+\.html$/.test(hal) ? '?lanjut=' + encodeURIComponent(hal) : '');
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.kode === 'belum_login') { keLogin(); throw new Error('Silakan login dulu'); }
  if (res.status === 403 && data.kode === 'workspace_tidak_aktif' && !SAYA?.user?.is_superadmin) { location.reload(); throw new Error(data.error); }
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const tgl = s => s ? new Date(s).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
const isOwner = () => SAYA?.role === 'owner';
const isSuperadmin = () => !!SAYA?.user?.is_superadmin;

// Ikon sama dengan sidebar Botwa
const SVG = (d) => `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`;
const IKON = {
  ringkasan: SVG("<line x1='18' y1='20' x2='18' y2='10'/><line x1='12' y1='20' x2='12' y2='4'/><line x1='6' y1='20' x2='6' y2='14'/>"),
  percakapan: SVG("<path d='M7.9 20A9 9 0 1 0 4 16.1L2 22Z'/>"),
  cases: SVG("<rect x='3' y='5' width='6' height='6' rx='1'/><path d='m3 17 2 2 4-4'/><path d='M13 6h8'/><path d='M13 12h8'/><path d='M13 18h8'/>"),
  pelanggan: SVG("<path d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'/><circle cx='9' cy='7' r='4'/><path d='M22 21v-2a4 4 0 0 0-3-3.87'/><path d='M16 3.13a4 4 0 0 1 0 7.75'/>"),
  closing: SVG("<polyline points='22 7 13.5 15.5 8.5 10.5 2 17'/><polyline points='16 7 22 7 22 13'/>"),
  pesanan: SVG("<path d='M11 21H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5'/><path d='M22 13V6a2 2 0 0 0-2-2h-5'/><rect x='9' y='11' width='6' height='11' rx='1'/><path d='M9 7h6'/>"),
  qc: SVG("<path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/><polyline points='14 2 14 8 20 8'/><line x1='16' y1='13' x2='8' y2='13'/><line x1='16' y1='17' x2='8' y2='17'/><polyline points='10 9 9 9 8 9'/>"),
  followup: SVG("<path d='M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9'/><path d='M10.3 21a1.94 1.94 0 0 0 3.4 0'/>"),
  produk: SVG("<path d='m7.5 4.27 9 5.15'/><path d='M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z'/><path d='m3.3 7 8.7 5 8.7-5'/><path d='M12 22V12'/>"),
  pengaturan: SVG("<path d='M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z'/><circle cx='12' cy='12' r='3'/>"),
  superadmin: SVG("<path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'/>"),
};

/* ── Pemilih produk (Semua Produk / 1 produk), disimpan di localStorage ── */
const PRODUK_KEY = 'pd_produk';
let DAFTAR_PRODUK = [];
const WARNA = ['#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4', '#10b981', '#f97316', '#ec4899'];
function produkAktif() {
  const id = localStorage.getItem(PRODUK_KEY) || '';
  return DAFTAR_PRODUK.some(p => p.id === id) ? id : '';
}
function setProdukAktif(id) {
  if (id) localStorage.setItem(PRODUK_KEY, id); else localStorage.removeItem(PRODUK_KEY);
  window.dispatchEvent(new CustomEvent('produkGanti', { detail: id }));
}
function inisial(n) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'; }
function warnaAvatar(n) { let h = 0; for (const c of String(n || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return WARNA[h % WARNA.length]; }

/* Query string standar: produk + rentang tanggal */
function qsDasar(extra = {}) {
  const p = new URLSearchParams();
  const pr = produkAktif(); if (pr) p.set('produk', pr);
  for (const [k, v] of Object.entries(extra)) if (v != null && v !== '') p.set(k, v);
  return p.toString();
}
function rentangHari(n) {
  const dari = new Date(); dari.setHours(0, 0, 0, 0); dari.setDate(dari.getDate() - (n - 1));
  return { dari: dari.toISOString() };
}

function gambarPemilihProduk() {
  const root = document.getElementById('prod-sw-root');
  if (!root) return;
  if (!DAFTAR_PRODUK.length) { root.innerHTML = ''; return; }
  const aktif = DAFTAR_PRODUK.find(p => p.id === produkAktif());
  const idx = aktif ? DAFTAR_PRODUK.indexOf(aktif) : -1;
  const av = aktif ? `<div class="prod-sw-av" style="background:${WARNA[idx % WARNA.length]}">${esc(inisial(aktif.nama))}</div>` : '<div class="prod-sw-av all">📋</div>';
  const sub = aktif ? (aktif.wa_session_id ? '<span style="color:#22c55e">● Nomor WA dipasang</span>' : '<span style="color:#f59e0b">● Nomor WA belum dipasang</span>') : `${DAFTAR_PRODUK.length} produk`;
  root.innerHTML = `<div class="prod-sw-trigger" id="ps-trigger" role="button" tabindex="0" aria-haspopup="listbox">
      ${av}<div class="prod-sw-info"><div class="prod-sw-name">${esc(aktif ? aktif.nama : 'Semua Produk')}</div><div class="prod-sw-sub">${sub}</div></div>
      <div class="prod-sw-arrow">▼</div></div>`;
  const trig = document.getElementById('ps-trigger');
  const buka = e => {
    e.stopPropagation();
    const ada = document.getElementById('ps-drop');
    if (ada) { ada.remove(); trig.classList.remove('open'); return; }
    trig.classList.add('open');
    const r = trig.getBoundingClientRect();
    const opsi = [{ id: '', nama: 'Semua Produk', sub: `${DAFTAR_PRODUK.length} produk` }, ...DAFTAR_PRODUK.map(p => ({ id: p.id, nama: p.nama, sub: p.aktif ? 'Aktif' : 'Nonaktif' }))];
    document.body.insertAdjacentHTML('beforeend', `<div class="prod-sw-dropdown" id="ps-drop" role="listbox" style="top:${r.bottom + 4}px;left:${r.left}px;width:${r.width}px">
      ${opsi.map((o, i) => `${i === 1 ? '<div class="prod-sw-divider"></div>' : ''}<div class="prod-sw-opt${o.id === produkAktif() ? ' active' : ''}" data-pid="${esc(o.id)}" role="option">
        ${o.id ? `<div class="prod-sw-opt-av" style="background:${WARNA[(i - 1) % WARNA.length]}">${esc(inisial(o.nama))}</div>` : '<div class="prod-sw-opt-av all">📋</div>'}
        <div class="prod-sw-opt-info"><div class="prod-sw-opt-name">${esc(o.nama)}</div><div class="prod-sw-opt-sub">${esc(o.sub)}</div></div>
        ${o.id === produkAktif() ? '<div class="prod-sw-opt-check">✓</div>' : ''}</div>`).join('')}</div>`);
    document.getElementById('ps-drop').addEventListener('click', ev => {
      const o = ev.target.closest('[data-pid]'); if (!o) return;
      document.getElementById('ps-drop').remove();
      setProdukAktif(o.dataset.pid);
      gambarPemilihProduk();
    });
  };
  trig.onclick = buka;
  trig.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') buka(e); };
}
document.addEventListener('click', () => { const d = document.getElementById('ps-drop'); if (d) { d.remove(); document.getElementById('ps-trigger')?.classList.remove('open'); } });

/* Sidebar ala Botwa. Halaman menyediakan <div id="sidebar"></div> */
function nav(aktif) {
  _navAktif = aktif;
  gambarNav();
}

function gambarNav() {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const menu = [
    ['ringkasan.html', 'ringkasan', 'Ringkasan'],
    ['percakapan.html', 'percakapan', 'Percakapan', '<span class="sbadge" id="badge-percakapan" style="display:none">0</span>'],
    ['cases.html', 'cases', 'Cases'],
    ['pelanggan.html', 'pelanggan', 'Pelanggan'],
    ['closing.html', 'closing', 'Closing'],
    ['pesanan.html', 'pesanan', 'Pesanan'],
    ['qc.html', 'qc', 'QC Transfer'],
    ['followup.html', 'followup', 'Follow-up'],
    ['produk.html', 'produk', 'Katalog & SOP'],
  ];
  const akun = [['workspace.html', 'pengaturan', SAYA && !isOwner() ? 'Akun Saya' : 'Pengaturan']];
  const admin = isSuperadmin() ? [['superadmin.html', 'superadmin', 'Semua Workspace']] : [];
  const item = ([h, ik, t, extra = '']) => `<a class="sb-item${h === _navAktif ? ' active' : ''}" href="${h}"><span class="si">${IKON[ik]}</span> ${t}${extra}</a>`;
  const nama = SAYA?.user?.nama || '...';
  sb.innerHTML = `
    <div class="sb-brand">
      <img src="img/logo-adsy.png" class="sb-logo" style="background:none;object-fit:contain;" alt="">
      <div style="min-width:0"><div class="sb-title">Botwa Digital</div><div class="sb-subtitle" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(SAYA?.workspace?.nama || 'CS AI Produk Digital')}</div></div>
    </div>
    <div class="prod-switcher" id="prod-sw-root"></div>
    <div class="sb-nav">
      ${menu.map(item).join('')}
      <div class="sb-divider"></div>
      <div class="sb-section">Akun</div>
      ${akun.map(item).join('')}
      ${admin.length ? `<div class="sb-section">Platform</div>${admin.map(item).join('')}` : ''}
    </div>
    <div class="sb-user">
      <div class="sb-avatar">${esc(inisial(nama))}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:500;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" class="sb-user-name">${esc(nama)}${SAYA?.role ? ` · ${SAYA.role === 'owner' ? 'Owner' : 'CS'}` : ''}</div>
        <button type="button" id="keluar" style="font-size:11px;color:#475569;border:none;background:none;cursor:pointer;padding:0">Logout</button>
      </div>
    </div>`;
  document.getElementById('keluar').onclick = async () => {
    try { await api('/api/akun', { method: 'POST', body: { action: 'logout' } }); } catch {}
    location.href = 'login.html';
  };
  gambarPemilihProduk();
  pasangMobile();
}

/* Tampilan HP: bar atas dengan tombol ☰, menu jadi laci dari kiri (CSS di botwa-digital.css, ≤ 800px) */
function pasangMobile() {
  if (!document.getElementById('m-bar')) {
    const judul = String(document.title || '').split('·')[0].trim();
    document.body.insertAdjacentHTML('afterbegin', `<div id="m-bar"><button type="button" id="m-menu" aria-label="Buka menu" aria-expanded="false" aria-controls="sidebar">☰</button>
      <div class="m-judul">${esc(judul)}</div><span class="m-ws" id="m-ws"></span></div><div id="sb-backdrop" hidden></div>`);
    const laci = buka => {
      document.body.classList.toggle('sb-open', buka);
      document.getElementById('m-menu').setAttribute('aria-expanded', String(buka));
      document.getElementById('sb-backdrop').hidden = !buka;
    };
    document.getElementById('m-menu').onclick = () => laci(!document.body.classList.contains('sb-open'));
    document.getElementById('sb-backdrop').onclick = () => laci(false);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('sb-open')) laci(false); });
    document.getElementById('sidebar')?.addEventListener('click', e => { if (e.target.closest('a.sb-item')) laci(false); });
  }
  const ws = document.getElementById('m-ws');
  if (ws) ws.textContent = SAYA?.workspace?.nama || '';
}

async function muatBadge() {
  try {
    const b = await api('/api/dashboard?aksi=badge');
    const el = document.getElementById('badge-percakapan');
    if (el) { el.textContent = b.percakapan; el.style.display = b.percakapan ? '' : 'none'; }
  } catch {}
}

/* Banner kalau workspace belum aktif / disuspend */
function gambarBanner() {
  const st = SAYA?.workspace?.status;
  if (!st || st === 'aktif' || document.getElementById('ws-banner')) return;
  const body = document.getElementById('banner-slot') || document.querySelector('.page-body') || document.querySelector('.main-content');
  if (!body) return;
  const teks = st === 'suspend'
    ? 'Workspace ini sedang disuspend. Bot tidak membalas chat dan tidak mengirim WA. Hubungi admin.'
    : 'Workspace kamu sedang menunggu aktivasi admin. Kamu sudah bisa isi produk, tapi bot belum membalas chat dan belum bisa kirim WA.';
  body.insertAdjacentHTML('afterbegin', `<div id="ws-banner" class="ws-banner ${st}">${esc(teks)}</div>`);
}

/* Workspace pending / suspend: dashboard dikunci, hanya halaman ini + logout */
function tampilTerkunci(me) {
  const suspend = me.workspace.status === 'suspend';
  document.title = (suspend ? 'Workspace dinonaktifkan' : 'Menunggu persetujuan') + ' · Botwa Digital';
  // Gaya halaman login (Percakapan memakai CSS sendiri yang tidak punya gaya tombol & kartu login)
  // versi file (?v=...) ikut halaman, supaya HP tidak memakai CSS lama dari cache
  const versi = (document.querySelector('link[href*="?v="]')?.getAttribute('href') || '').split('?')[1] || '';
  document.querySelectorAll('link[rel="stylesheet"]').forEach(l => l.remove());
  for (const href of ['css/style.css', 'css/botwa-ui.css', 'css/botwa-digital.css']) {
    document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${href}${versi ? '?' + versi : ''}">`);
  }
  document.body.innerHTML = `<div id="login-screen"><div class="login-wrap"><div class="login-card" style="text-align:center">
    <div class="logo-area" style="margin-bottom:18px"><img src="img/logo-adsy.png" class="logo-icon" alt=""><h1>${suspend ? 'Workspace dinonaktifkan' : 'Menunggu persetujuan admin'}</h1></div>
    <p style="font-size:14px;color:var(--text-2);line-height:1.6;margin-bottom:8px">${suspend
      ? `Workspace <b>${esc(me.workspace.nama)}</b> sedang dinonaktifkan admin, jadi dashboard dan bot tidak bisa dipakai. Hubungi admin untuk mengaktifkan lagi.`
      : `Terima kasih sudah daftar, ${esc(me.user.nama)}. Workspace <b>${esc(me.workspace.nama)}</b> sedang menunggu persetujuan admin. Setelah disetujui, kamu bisa langsung masuk ke dashboard.`}</p>
    <p style="font-size:12px;color:var(--text-2);margin-bottom:20px">Login sebagai ${esc(me.user.email)}</p>
    <button class="btn btn-primary btn-block" type="button" id="cek-lagi">Cek lagi</button>
    <div class="auth-alt"><a href="#" id="keluar-kunci">Logout</a></div>
  </div></div></div>`;
  document.getElementById('cek-lagi').onclick = () => location.reload();
  document.getElementById('keluar-kunci').onclick = async e => {
    e.preventDefault();
    try { await fetch('/api/akun', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }); } catch {}
    location.href = 'login.html';
  };
}

/* mulai(fn): cek login, gambar sidebar, lalu jalankan fn */
async function mulai(fn) {
  try {
    const me = await api('/api/akun?aksi=me');
    if (!me.login) return keLogin();
    if (!me.workspace) { toast('Akun ini belum punya workspace', true); return; }
    SAYA = me;
    if (me.workspace.status !== 'aktif' && !me.user.is_superadmin) return tampilTerkunci(me);
    DAFTAR_PRODUK = await api('/api/products').then(r => Array.isArray(r) ? r : []).catch(() => []);
    gambarNav();
    gambarBanner();
    muatBadge();
  } catch (e) { toast(e.message, true); return; }
  try { await fn(); } catch (e) { if (e.message !== 'Silakan login dulu') toast(e.message, true); }
}

let _toastT;
function toast(teks, gagal = false) {
  let el = document.getElementById('toast');
  if (!el) { document.body.insertAdjacentHTML('afterbegin', '<div id="toast" role="status"></div>'); el = document.getElementById('toast'); }
  el.textContent = teks;
  el.style.borderLeft = `3px solid ${gagal ? '#ef4444' : '#22c55e'}`;
  el.classList.add('show');
  clearTimeout(_toastT);
  _toastT = setTimeout(() => el.classList.remove('show'), gagal ? 6000 : 3000);
}
const alertBox = (t, ok) => toast(t, !ok);
