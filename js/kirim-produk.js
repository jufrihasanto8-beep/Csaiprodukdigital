/**
 * Jendela "Kirim produk digital" manual (Percakapan & Pesanan).
 * bukaKirimProduk(convId, { nama, productId, sumber, kode, selesai })
 *   - pilih produk / paket / ebook gratis, centang link & PDF mana saja
 *   - dikirim lewat nomor WA percakapan itu: link sebagai teks, PDF sebagai dokumen
 * Butuh esc(), api(), toast() dari admin.js.
 */
(() => {
  let el = null, convAktif = null, opsi = {};

  function pasang() {
    if (el) return;
    el = document.createElement('div');
    el.className = 'modal-overlay';
    el.id = 'kp-modal';
    el.innerHTML = `
      <div class="modal-box kp-box" role="dialog" aria-modal="true" aria-labelledby="kp-judul">
        <div class="modal-head">
          <div><h3 id="kp-judul">📤 Kirim produk digital</h3><div class="hint" id="kp-sub"></div></div>
          <button class="btn btn-sm" type="button" data-kp-tutup aria-label="Tutup">✕</button>
        </div>
        <div class="modal-body" id="kp-isi"><div class="hint">Memuat katalog...</div></div>
        <div class="modal-foot">
          <span class="hint" id="kp-hitung" style="margin-right:auto">0 dipilih</span>
          <button class="btn-secondary" type="button" data-kp-tutup>Batal</button>
          <button class="btn-primary" type="button" id="kp-kirim" disabled>Kirim</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-kp-tutup]')) tutup(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el.classList.contains('open')) tutup(); });
    el.addEventListener('change', e => {
      const g = e.target.closest('[data-kp-grup]');
      if (g) el.querySelectorAll(`[data-kp-item][data-grup="${CSS.escape(g.dataset.kpGrup)}"]`).forEach(c => { c.checked = g.checked; });
      hitung();
    });
    el.querySelector('#kp-kirim').onclick = kirim;
  }

  function tutup() { el.classList.remove('open'); convAktif = null; }

  function dipilih() { return [...el.querySelectorAll('[data-kp-item]:checked')].map(c => c.value); }

  function hitung() {
    const n = dipilih().length;
    el.querySelector('#kp-hitung').textContent = `${n} dipilih`;
    el.querySelector('#kp-kirim').disabled = !n;
    el.querySelectorAll('[data-kp-grup]').forEach(g => {
      const anak = [...el.querySelectorAll(`[data-kp-item][data-grup="${CSS.escape(g.dataset.kpGrup)}"]`)];
      const on = anak.filter(c => c.checked).length;
      g.checked = on === anak.length && on > 0; g.indeterminate = on > 0 && on < anak.length;
    });
  }

  function gambar(produk) {
    const isi = el.querySelector('#kp-isi');
    const ada = produk.filter(p => p.grup.length);
    if (!ada.length) { isi.innerHTML = '<div class="hint">Belum ada link atau PDF di produk mana pun. Isi dulu di Katalog & SOP → Paket & Link / Ebook Gratis.</div>'; return; }
    const urut = [...ada].sort((a, b) => (b.id === opsi.productId) - (a.id === opsi.productId));
    isi.innerHTML = `<p class="hint" style="margin-bottom:10px">Centang yang mau dikirim. Link dikirim sebagai teks, PDF sebagai dokumen, berurutan sesuai daftar. Tidak dihitung sebagai closing.</p>` +
      urut.map(p => `<details class="kp-produk"${p.id === opsi.productId || urut.length === 1 ? ' open' : ''}>
        <summary><b>${esc(p.nama)}</b>${p.aktif ? '' : ' <span class="hint">(nonaktif)</span>'}${p.id === opsi.productId ? ' <span class="kp-chip">produk chat ini</span>' : ''}</summary>
        ${p.grup.map(g => {
          const gid = `${p.id}|${g.sumber}|${g.kode}`;
          const pas = p.id === opsi.productId && (opsi.sumber === 'gratis' ? g.sumber === 'gratis'
            : g.sumber === 'paket' && !!opsi.kode && (g.kode === opsi.kode || g.judul === opsi.kode));
          return `<div class="kp-grup">
            <label class="kp-grup-judul"><input type="checkbox" data-kp-grup="${esc(gid)}"> ${esc(g.judul)}</label>
            ${g.isi.map(it => `<label class="kp-item"><input type="checkbox" data-kp-item value="${esc(it.kunci)}" data-grup="${esc(gid)}"${pas ? ' checked' : ''}>
              ${it.jenis === 'link' ? '🔗 Link (teks)' : `📄 ${esc(it.label)}`}</label>`).join('')}
          </div>`;
        }).join('')}
      </details>`).join('');
    hitung();
  }

  async function kirim() {
    const pilih = dipilih();
    if (!pilih.length || !convAktif) return;
    const b = el.querySelector('#kp-kirim');
    b.disabled = true; b.textContent = 'Mengirim...';
    const conv = convAktif;
    try {
      const r = await api('/api/dashboard', { method: 'POST', body: { action: 'kirim-produk', conv_id: conv, pilih } });
      const sisa = new Set([...(r.belum || []), ...(r.gagal || []).map(g => g.kunci)]);
      if (!sisa.size) {
        toast(`✅ ${r.terkirim.length} terkirim ke WA customer`);
        tutup();
      } else {
        // yang belum / gagal tetap tercentang supaya tinggal klik Kirim lagi
        el.querySelectorAll('[data-kp-item]').forEach(c => { c.checked = sisa.has(c.value); });
        hitung();
        toast(`${r.terkirim.length} terkirim. ${r.belum?.length ? r.belum.length + ' belum sempat (waktu habis)' : ''}${r.gagal?.length ? ' ' + r.gagal.length + ' gagal: ' + r.gagal[0].error : ''}. Klik Kirim lagi untuk sisanya.`, true);
      }
      if (typeof opsi.selesai === 'function') opsi.selesai(r);
    } catch (e) { toast(e.message, true); }
    b.textContent = 'Kirim'; b.disabled = !dipilih().length;
  }

  window.bukaKirimProduk = async (convId, o = {}) => {
    pasang();
    convAktif = convId; opsi = o;
    el.querySelector('#kp-sub').textContent = o.nama ? `ke ${o.nama}, lewat nomor WA chat ini` : 'lewat nomor WA chat ini';
    el.querySelector('#kp-isi').innerHTML = '<div class="hint">Memuat katalog...</div>';
    el.querySelector('#kp-kirim').textContent = 'Kirim';
    hitung();
    el.classList.add('open');
    try { gambar((await api('/api/dashboard?aksi=katalog-kirim')).produk || []); }
    catch (e) { el.querySelector('#kp-isi').innerHTML = `<div class="hint">Gagal memuat katalog: ${esc(e.message)}</div>`; }
  };
})();
