// Dipakai semua halaman dashboard Botwa Digital: sidebar ala Botwa, cek login (cookie sesi), toast, panggil API.
let SAYA = null;      // { user, workspace, role } setelah mulai()
let _navAktif = '';

function keLogin() {
  const hal = location.pathname.split('/').pop() || 'produk.html';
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
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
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
  produk: SVG("<path d='m7.5 4.27 9 5.15'/><path d='M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z'/><path d='m3.3 7 8.7 5 8.7-5'/><path d='M12 22V12'/>"),
  qc: SVG("<path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/><polyline points='14 2 14 8 20 8'/><line x1='16' y1='13' x2='8' y2='13'/><line x1='16' y1='17' x2='8' y2='17'/><polyline points='10 9 9 9 8 9'/>"),
  pesanan: SVG("<path d='M11 21H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5'/><path d='M22 13V6a2 2 0 0 0-2-2h-5'/><rect x='9' y='11' width='6' height='11' rx='1'/><path d='M9 7h6'/>"),
  workspace: SVG("<path d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'/><circle cx='9' cy='7' r='4'/><path d='M22 21v-2a4 4 0 0 0-3-3.87'/><path d='M16 3.13a4 4 0 0 1 0 7.75'/>"),
  superadmin: SVG("<path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'/>"),
};

/* Sidebar ala Botwa. Halaman menyediakan <div id="sidebar"></div> */
function nav(aktif) {
  _navAktif = aktif;
  gambarNav();
}

function gambarNav() {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const menu = [['produk.html', 'produk', 'Produk Digital'], ['qc.html', 'qc', 'QC Transfer'], ['pesanan.html', 'pesanan', 'Pesanan']];
  if (SAYA) menu.push(['workspace.html', 'workspace', isOwner() ? 'Workspace & Tim' : 'Akun Saya']);
  const admin = isSuperadmin() ? [['superadmin.html', 'superadmin', 'Semua Workspace']] : [];
  const item = ([h, ik, t]) => `<a class="sb-item${h === _navAktif ? ' active' : ''}" href="${h}"><span class="si">${IKON[ik]}</span> ${t}</a>`;
  const nama = SAYA?.user?.nama || '...';
  sb.innerHTML = `
    <div class="sb-brand">
      <img src="img/logo-adsy.png" class="sb-logo" style="background:none;object-fit:contain;" alt="">
      <div><div class="sb-title">Botwa Digital</div><div class="sb-subtitle">${esc(SAYA?.workspace?.nama || 'CS AI Produk Digital')}</div></div>
    </div>
    <div class="sb-nav">
      <div class="sb-section">Menu</div>
      ${menu.map(item).join('')}
      ${admin.length ? `<div class="sb-section">Platform</div>${admin.map(item).join('')}` : ''}
    </div>
    <div class="sb-user">
      <div class="sb-avatar">${esc(nama.charAt(0).toUpperCase())}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:500;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" class="sb-user-name">${esc(nama)}${SAYA?.role ? ` · ${SAYA.role === 'owner' ? 'Owner' : 'CS'}` : ''}</div>
        <button type="button" id="keluar" style="font-size:11px;color:#475569;border:none;background:none;cursor:pointer;padding:0">Logout</button>
      </div>
    </div>`;
  document.getElementById('keluar').onclick = async () => {
    try { await api('/api/akun', { method: 'POST', body: { action: 'logout' } }); } catch {}
    location.href = 'login.html';
  };
}

/* Banner kalau workspace belum aktif / disuspend */
function gambarBanner() {
  const st = SAYA?.workspace?.status;
  if (!st || st === 'aktif' || document.getElementById('ws-banner')) return;
  const body = document.querySelector('.page-body');
  if (!body) return;
  const teks = st === 'suspend'
    ? 'Workspace ini sedang disuspend. Bot tidak membalas chat dan tidak mengirim WA. Hubungi admin.'
    : 'Workspace kamu sedang menunggu aktivasi admin. Kamu sudah bisa isi produk, tapi bot belum membalas chat dan belum bisa kirim WA.';
  body.insertAdjacentHTML('afterbegin', `<div id="ws-banner" class="ws-banner ${st}">${esc(teks)}</div>`);
}

/* mulai(fn): cek login, gambar sidebar, lalu jalankan fn */
async function mulai(fn) {
  try {
    const me = await api('/api/akun?aksi=me');
    if (!me.login) return keLogin();
    if (!me.workspace) { toast('Akun ini belum punya workspace', true); return; }
    SAYA = me;
    gambarNav();
    gambarBanner();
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
