/**
 * Jendela "Tambah lead manual" di Percakapan (owner & CS).
 * bukaLeadManual({ selesai })
 *   - tempel nama + nomor (satu lead per baris), pilih produk, paket opsional
 *   - sapaan ditulis AI beda-beda tiap orang; kotak arahan opsional (juga jadi cadangan kalau AI gagal)
 *   - dikirim satu per satu dengan jeda acak JEDA_MIN–JEDA_MAX detik biar nomor bot tidak kena blokir
 *   - nomor yang sudah punya percakapan / order dilewati server
 * Butuh esc(), api(), toast() dari admin.js.
 */
(() => {
  const MAKS = 50, JEDA_MIN = 20, JEDA_MAX = 40;
  const PESAN = 'Halo kak {nama} 👋 Aku {cs} dari {produk}. Kemarin kakak sempat tertarik sama ebook {produk} ya? Ada yang mau ditanyakan dulu kak? 😊';
  let el = null, produk = [], jalan = false, berhenti = false, opsi = {};
  const $l = s => el.querySelector(s);
  const tidur = ms => new Promise(r => setTimeout(r, ms));

  /* "Budi 0812-3456-7890" / "0812..., Budi" / "Budi;62812..." → { nama, nomor } */
  function bacaBaris(baris) {
    const t = baris.trim();
    if (!t) return null;
    const m = t.match(/\+?\d[\d\s().-]{7,}\d/);
    if (!m) return { nama: t, nomor: '', salah: 'nomor tidak ketemu' };
    const nomor = m[0].replace(/\D/g, '');
    const nama = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/[,;|\t:-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (nomor.length < 9 || nomor.length > 14) return { nama, nomor, salah: 'nomor tidak valid' };
    return { nama, nomor };
  }
  const daftar = () => $l('#ld-isi').value.split('\n').map(bacaBaris).filter(Boolean);

  function pasang() {
    if (el) return;
    el = document.createElement('div');
    el.className = 'modal-overlay';
    el.id = 'ld-modal';
    el.innerHTML = `
      <div class="modal-box ld-box" role="dialog" aria-modal="true" aria-labelledby="ld-judul">
        <div class="modal-head">
          <div><h3 id="ld-judul">➕ Tambah lead manual</h3><div class="hint">Bot menyapa duluan, lalu lanjut jualan seperti biasa sampai closing</div></div>
          <button class="btn btn-sm" type="button" data-ld-tutup aria-label="Tutup">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group"><label for="ld-isi">Nama + nomor WA (satu per baris)</label>
            <textarea id="ld-isi" rows="5" placeholder="Budi 081234567890&#10;Sari, 0857-1111-2222"></textarea>
            <div class="hint" id="ld-hitung">0 lead</div></div>
          <div class="ld-baris">
            <div class="form-group"><label for="ld-produk">Produk</label><select id="ld-produk"></select></div>
            <div class="form-group"><label for="ld-paket">Paket (opsional)</label><select id="ld-paket"></select></div>
          </div>
          <div class="form-group"><label for="ld-pesan">Arahan sapaan (opsional)</label>
            <textarea id="ld-pesan" rows="3" placeholder="${esc(PESAN)}"></textarea>
            <div class="hint">Sapaan ditulis AI, beda-beda tiap orang pakai nama, produk dan paketnya. Isi kotak ini kalau mau ngarahin gaya / isinya; kalau AI gagal, isi kotak ini (atau contoh di atas) yang dikirim. Bisa pakai {nama}, {produk}, {paket}, {cs}. Dikirim satu-satu dengan jeda ${JEDA_MIN}–${JEDA_MAX} detik biar nomor aman, jadi biarkan halaman ini terbuka sampai selesai. Nomor yang sudah pernah chat atau order dilewati.</div></div>
          <div id="ld-hasil"></div>
        </div>
        <div class="modal-foot">
          <button class="btn-secondary" type="button" data-ld-tutup id="ld-batal">Batal</button>
          <button class="btn-primary" type="button" id="ld-mulai" disabled>Sapa</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-ld-tutup]')) tutup(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el.classList.contains('open')) tutup(); });
    $l('#ld-isi').addEventListener('input', hitung);
    $l('#ld-produk').addEventListener('change', isiPaket);
    $l('#ld-mulai').onclick = mulai;
  }

  function tutup() {
    if (jalan) {
      if (!confirm('Lead yang belum disapa akan dibatalkan. Hentikan?')) return;
      berhenti = true;
    }
    el.classList.remove('open');
  }

  function hitung() {
    const l = daftar(), salah = l.filter(x => x.salah).length;
    $l('#ld-hitung').textContent = `${l.length - salah} lead${salah ? ` · ${salah} baris tidak terbaca` : ''}${l.length > MAKS ? ` · maksimal ${MAKS} sekali kirim` : ''}`;
    $l('#ld-mulai').disabled = jalan || !produk.length || !(l.length - salah) || l.length > MAKS;
    $l('#ld-mulai').textContent = `Sapa ${l.length - salah || ''} lead`.replace('  ', ' ');
  }

  function isiPaket() {
    const p = produk.find(x => x.id === $l('#ld-produk').value);
    $l('#ld-paket').innerHTML = '<option value="">Belum pilih paket</option>' + (p?.paket || []).map(k => `<option value="${esc(k.kode)}">${esc(k.nama)}</option>`).join('');
  }

  function barisHasil(i, l, status, cls) {
    let row = $l(`#ld-r${i}`);
    if (!row) { row = document.createElement('div'); row.id = `ld-r${i}`; row.className = 'ld-row'; $l('#ld-hasil').appendChild(row); }
    row.className = `ld-row ${cls || ''}`;
    row.innerHTML = `<span>${esc(l.nama || '-')} · ${esc(l.nomor || '-')}</span><span>${esc(status)}</span>`;
  }

  async function mulai() {
    const l = daftar().filter(x => !x.salah);
    if (!l.length || jalan) return;
    jalan = true; berhenti = false;
    ['#ld-isi', '#ld-produk', '#ld-paket', '#ld-pesan'].forEach(s => { $l(s).disabled = true; });
    $l('#ld-mulai').disabled = true; $l('#ld-batal').textContent = 'Hentikan';
    $l('#ld-hasil').innerHTML = '';
    l.forEach((x, i) => barisHasil(i, x, 'antri'));
    let ok = 0, lewat = 0, gagal = 0;
    for (const [i, x] of l.entries()) {
      if (berhenti) { barisHasil(i, x, 'dibatalkan', 'skip'); continue; }
      barisHasil(i, x, 'menyapa...');
      let kirim = false;
      try {
        const r = await api('/api/dashboard', { method: 'POST', body: { action: 'lead-manual', product_id: $l('#ld-produk').value,
          paket: $l('#ld-paket').value, nama: x.nama, nomor: x.nomor, pesan: $l('#ld-pesan').value } });
        if (r.ok) { ok++; kirim = true; barisHasil(i, x, r.pakai_ai ? '✅ disapa (AI)' : '✅ disapa (template)', 'ok'); }
        else { lewat++; barisHasil(i, x, `dilewati: ${r.alasan}`, 'skip'); }
      } catch (e) { gagal++; barisHasil(i, x, `gagal: ${e.message}`, 'no'); }
      // Jeda hanya setelah benar-benar mengirim, dan tidak setelah lead terakhir
      const sisa = l.slice(i + 1).length;
      if (kirim && sisa && !berhenti) {
        let detik = JEDA_MIN + Math.floor(Math.random() * (JEDA_MAX - JEDA_MIN + 1));
        while (detik > 0 && !berhenti) { barisHasil(i + 1, l[i + 1], `jeda ${detik} detik...`); await tidur(1000); detik--; }
      }
    }
    jalan = false;
    ['#ld-isi', '#ld-produk', '#ld-paket', '#ld-pesan'].forEach(s => { $l(s).disabled = false; });
    $l('#ld-batal').textContent = 'Tutup';
    hitung();
    toast(`${ok} lead disapa${lewat ? `, ${lewat} dilewati` : ''}${gagal ? `, ${gagal} gagal` : ''}`, gagal > 0);
    if (typeof opsi.selesai === 'function') opsi.selesai();
  }

  window.bukaLeadManual = async (o = {}) => {
    pasang();
    opsi = o;
    if (!jalan) {
      $l('#ld-hasil').innerHTML = '';
      $l('#ld-batal').textContent = 'Batal';
    }
    el.classList.add('open');
    if (jalan) return;
    try {
      produk = ((await api('/api/dashboard?aksi=produk-lead')).produk || []).filter(p => p.aktif);
      $l('#ld-produk').innerHTML = produk.length ? produk.map(p => `<option value="${esc(p.id)}">${esc(p.nama)}</option>`).join('')
        : '<option value="">Belum ada produk dengan nomor WA</option>';
      if (o.productId && produk.some(p => p.id === o.productId)) $l('#ld-produk').value = o.productId;
      isiPaket(); hitung();
    } catch (e) { toast('Gagal memuat produk: ' + e.message, true); }
  };
})();
