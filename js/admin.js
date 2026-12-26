// Dipakai semua halaman dashboard Botwa Digital: sidebar ala Botwa, login (password = env ADMIN_PASSWORD), toast, panggil API.
const KEY = 'pd_admin_key';

function adminKey() { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } }

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { try { sessionStorage.removeItem(KEY); } catch {} tampilLogin('Password salah'); throw new Error('Password salah'); }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const tgl = s => s ? new Date(s).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-';

// Ikon sama dengan sidebar Botwa
const SVG = (d) => `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`;
const IKON = {
  produk: SVG("<path d='m7.5 4.27 9 5.15'/><path d='M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z'/><path d='m3.3 7 8.7 5 8.7-5'/><path d='M12 22V12'/>"),
  qc: SVG("<path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/><polyline points='14 2 14 8 20 8'/><line x1='16' y1='13' x2='8' y2='13'/><line x1='16' y1='17' x2='8' y2='17'/><polyline points='10 9 9 9 8 9'/>"),
  pesanan: SVG("<path d='M11 21H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5'/><path d='M22 13V6a2 2 0 0 0-2-2h-5'/><rect x='9' y='11' width='6' height='11' rx='1'/><path d='M9 7h6'/>"),
};

/* Sidebar ala Botwa. Halaman menyediakan <div id="sidebar"></div> */
function nav(aktif) {
  const menu = [['produk.html', 'produk', 'Produk Digital'], ['qc.html', 'qc', 'QC Transfer'], ['pesanan.html', 'pesanan', 'Pesanan']];
  const sb = document.getElementById('sidebar');
  sb.innerHTML = `
    <div class="sb-brand">
      <img src="img/logo-adsy.png" class="sb-logo" style="background:none;object-fit:contain;" alt="">
      <div><div class="sb-title">Botwa Digital</div><div class="sb-subtitle">CS AI Produk Digital</div></div>
    </div>
    <div class="sb-nav">
      <div class="sb-section">Menu</div>
      ${menu.map(([h, ik, t]) => `<a class="sb-item${h === aktif ? ' active' : ''}" href="${h}"><span class="si">${IKON[ik]}</span> ${t}</a>`).join('')}
    </div>
    <div class="sb-user">
      <div class="sb-avatar">A</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:500;color:#e2e8f0" class="sb-user-name">Admin</div>
        <button type="button" id="keluar" style="font-size:11px;color:#475569;border:none;background:none;cursor:pointer;padding:0">Logout</button>
      </div>
    </div>`;
  document.getElementById('keluar').onclick = () => { try { sessionStorage.removeItem(KEY); } catch {} location.reload(); };
}

/* Halaman login ala Botwa (menutupi dashboard) */
function tampilLogin(pesanError) {
  let el = document.getElementById('login-screen');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', `<div id="login-screen">
      <div class="login-wrap"><form class="login-card" id="login-form">
        <div class="logo-area">
          <img src="img/logo-adsy.png" class="logo-icon" alt="">
          <h1>Botwa Digital</h1>
          <p>Dashboard CS AI produk digital</p>
        </div>
        <div class="error-msg" id="login-error" role="alert"></div>
        <div class="form-group"><label for="pw">Password</label>
          <input type="password" id="pw" autocomplete="current-password" placeholder="Password dashboard" required></div>
        <button class="btn btn-primary btn-block" type="submit">Masuk</button>
      </form></div></div>`);
    el = document.getElementById('login-screen');
    document.getElementById('login-form').onsubmit = e => {
      e.preventDefault();
      try { sessionStorage.setItem(KEY, document.getElementById('pw').value); } catch {}
      location.reload();
    };
  }
  const err = document.getElementById('login-error');
  if (pesanError) { err.textContent = pesanError; err.style.display = 'block'; }
  document.getElementById('pw').focus();
}

/* mulai(fn): jalankan fn kalau sudah login */
function mulai(fn) {
  if (!adminKey()) return tampilLogin();
  fn().catch(e => { if (e.message !== 'Password salah') toast(e.message, true); });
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
