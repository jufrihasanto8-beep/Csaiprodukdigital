// Dipakai semua halaman dashboard: login sederhana (password = env ADMIN_PASSWORD) + panggil API.
const KEY = 'pd_admin_key';

function adminKey() { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } }

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { try { sessionStorage.removeItem(KEY); } catch {} tampilLogin(); throw new Error('Password salah'); }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const tgl = s => s ? new Date(s).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-';

function nav(aktif) {
  const menu = [['produk.html', 'Produk'], ['qc.html', 'QC Transfer'], ['pesanan.html', 'Pesanan']];
  document.body.insertAdjacentHTML('afterbegin', `<nav><b>Botwa Digital</b>${menu.map(([h, t]) =>
    `<a href="${h}" class="${h === aktif ? 'on' : ''}">${t}</a>`).join('')}<span class="sp"></span><a href="#" id="keluar">Keluar</a></nav>`);
  document.getElementById('keluar').onclick = e => { e.preventDefault(); try { sessionStorage.removeItem(KEY); } catch {} location.reload(); };
}

function tampilLogin() {
  if (document.getElementById('login')) return;
  document.querySelector('main')?.setAttribute('hidden', '');
  document.body.insertAdjacentHTML('beforeend', `<form id="login" class="box">
    <h1>Masuk dashboard</h1><p class="sub">Password = ADMIN_PASSWORD di Vercel.</p>
    <div class="fg"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div>
    <button class="btnp" type="submit">Masuk</button></form>`);
  document.getElementById('login').onsubmit = e => {
    e.preventDefault();
    try { sessionStorage.setItem(KEY, document.getElementById('pw').value); } catch {}
    location.reload();
  };
}

/* mulai(fn): jalankan fn kalau sudah login */
function mulai(fn) {
  if (!adminKey()) return tampilLogin();
  fn().catch(e => { if (e.message !== 'Password salah') alertBox(e.message); });
}

function alertBox(teks, ok = false) {
  let el = document.getElementById('flash');
  if (!el) { document.querySelector('main').insertAdjacentHTML('afterbegin', '<p id="flash" class="msg"></p>'); el = document.getElementById('flash'); }
  el.className = 'msg ' + (ok ? 'ok' : 'bad');
  el.textContent = teks;
}

// label kolom tabel .stack untuk layar HP
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(document, { childList: true, subtree: true });
