/**
 * Jendela "Closing manual" di Percakapan (owner & CS).
 * bukaClosing(convId, { nama, productId, selesai })
 *   - pilih produk (nomor WA yang sama), paket, nominal (terisi harga paket, bisa diubah), catatan
 *   - centang "Kirim PDF / link paket sekarang"
 *   - kalau chat ini masih punya bukti TF yang menunggu QC: bisa langsung pakai order itu
 *   - kalau chat ini sudah closing paket yang sama dalam 3 hari: diperingatkan dulu
 * Butuh esc(), api(), toast(), rp() dari admin.js.
 */
(() => {
  let el = null, convAktif = null, opsi = {}, info = null, paksa = false;
  const rupiah = n => (typeof rp === 'function' ? rp(n) : 'Rp' + Number(n || 0).toLocaleString('id-ID'));
  const tglPendek = t => t ? new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const $c = sel => el.querySelector(sel);

  function pasang() {
    if (el) return;
    el = document.createElement('div');
    el.className = 'modal-overlay';
    el.id = 'cl-modal';
    el.innerHTML = `
      <div class="modal-box cl-box" role="dialog" aria-modal="true" aria-labelledby="cl-judul">
        <div class="modal-head">
          <div><h3 id="cl-judul">💰 Closing manual</h3><div class="hint" id="cl-sub"></div></div>
          <button class="btn btn-sm" type="button" data-cl-tutup aria-label="Tutup">✕</button>
        </div>
        <div class="modal-body" id="cl-isi"><div class="hint">Memuat...</div></div>
        <div class="modal-foot">
          <button class="btn-secondary" type="button" data-cl-tutup>Batal</button>
          <button class="btn-primary" type="button" id="cl-simpan" disabled>Closing</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      if (e.target === el || e.target.closest('[data-cl-tutup]')) return tutup();
      const pakai = e.target.closest('[data-cl-pakai]');
      if (pakai) pilihSumber(pakai.dataset.clPakai);
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el.classList.contains('open')) tutup(); });
    el.addEventListener('change', e => {
      if (e.target.id === 'cl-produk') { isiPaket(); }
      if (e.target.id === 'cl-paket') { isiHarga(); }
      if (e.target.name === 'cl-sumber') { pilihSumber(e.target.value); }
      resetPaksa(); cekDobel();
    });
    el.addEventListener('input', e => { if (e.target.id === 'cl-total') resetPaksa(); });
    $c('#cl-simpan').onclick = simpan;
  }

  function tutup() { el.classList.remove('open'); convAktif = null; }
  function resetPaksa() { paksa = false; $c('#cl-simpan').textContent = 'Closing'; $c('#cl-simpan').classList.remove('cl-paksa'); }

  const produkDipilih = () => (info?.produk || []).find(p => p.id === $c('#cl-produk')?.value);
  const sumber = () => el.querySelector('input[name="cl-sumber"]:checked')?.value || 'baru';
  const orderPending = id => (info?.pending || []).find(o => o.id === id);

  function isiPaket(kode) {
    const p = produkDipilih();
    const sel = $c('#cl-paket');
    const list = p?.paket || [];
    sel.innerHTML = list.length ? list.map(k => `<option value="${esc(k.kode)}">${esc(k.nama)}${k.harga ? ' · ' + rupiah(k.harga) : ''}</option>`).join('')
      : '<option value="">Produk ini belum punya paket</option>';
    if (kode && list.some(k => k.kode === kode || k.nama === kode)) sel.value = (list.find(k => k.kode === kode || k.nama === kode)).kode;
    isiHarga();
  }

  function isiHarga() {
    const k = (produkDipilih()?.paket || []).find(x => x.kode === $c('#cl-paket').value);
    const o = sumber() !== 'baru' ? orderPending(sumber()) : null;
    $c('#cl-total').value = o && o.total ? o.total : (k?.harga || 0);
    $c('#cl-simpan').disabled = !k;
  }

  function pilihSumber(id) {
    const r = el.querySelector(`input[name="cl-sumber"][value="${CSS.escape(id)}"]`);
    if (r) r.checked = true;
    const o = id !== 'baru' ? orderPending(id) : null;
    $c('#cl-produk').disabled = !!o;
    if (o) { $c('#cl-produk').value = o.product_id; isiPaket(o.paket_kode || o.paket_nama); }
    else isiHarga();
    cekDobel();
  }

  function cekDobel() {
    const box = $c('#cl-dobel');
    if (!box) return;
    const p = produkDipilih(), kode = $c('#cl-paket').value;
    const nama = (p?.paket || []).find(k => k.kode === kode)?.nama;
    const batas = Date.now() - 3 * 86400000;
    const sama = sumber() === 'baru' && (info?.lunas || []).find(o => o.product_id === p?.id
      && (o.paket_kode === kode || o.paket_nama === nama) && new Date(o.qc_at).getTime() >= batas);
    box.hidden = !sama;
    if (sama) box.textContent = `⚠️ Chat ini sudah closing ${sama.paket_nama} (${rupiah(sama.total)}) pada ${tglPendek(sama.qc_at)}. Pastikan ini order baru, bukan dobel.`;
  }

  function gambar() {
    const isi = $c('#cl-isi');
    const produk = info.produk.filter(p => p.paket.length);
    if (!produk.length) { isi.innerHTML = '<div class="hint">Belum ada produk dengan paket. Isi dulu di Katalog & SOP → Paket & Link.</div>'; return; }
    const pending = info.pending || [];
    isi.innerHTML = `
      ${pending.length ? `<div class="cl-pending">
        <div class="cl-pending-judul">🧾 Ada bukti TF dari chat ini yang masih menunggu QC</div>
        ${pending.map(o => `<label class="cl-opsi"><input type="radio" name="cl-sumber" value="${esc(o.id)}">
          Pakai order ini: ${esc(o.product_nama || '')} · ${esc(o.paket_nama || 'paket belum dipilih')} · ${rupiah(o.total)}
          <span class="hint">${tglPendek(o.created_at)}${o.ada_bukti ? ' · ada foto bukti' : ''}</span></label>`).join('')}
        <label class="cl-opsi"><input type="radio" name="cl-sumber" value="baru"> Bikin order baru (bukti TF tetap menunggu di QC)</label>
      </div>` : '<input type="radio" name="cl-sumber" value="baru" checked hidden>'}
      <div class="form-group"><label for="cl-produk">Produk</label>
        <select id="cl-produk">${produk.map(p => `<option value="${esc(p.id)}">${esc(p.nama)}${p.aktif ? '' : ' (nonaktif)'}</option>`).join('')}</select></div>
      <div class="cl-baris">
        <div class="form-group"><label for="cl-paket">Paket</label><select id="cl-paket"></select></div>
        <div class="form-group"><label for="cl-total">Nominal (Rp)</label><input id="cl-total" type="number" min="0" step="1000" inputmode="numeric"></div>
      </div>
      <div class="form-group"><label for="cl-catatan">Catatan (opsional)</label>
        <input id="cl-catatan" type="text" maxlength="300" placeholder="mis. transfer BCA, sudah dicek di mutasi"></div>
      <label class="cl-opsi"><input type="checkbox" id="cl-kirim" checked> Kirim link / PDF paket ke customer sekarang</label>
      <div class="cl-peringatan" id="cl-dobel" hidden></div>
      <p class="hint" style="margin-top:8px">Order langsung lunas: masuk Closing, Ringkasan &amp; Pelanggan, follow-up chat ini berhenti.</p>`;
    const awal = produk.some(p => p.id === (opsi.productId || info.product_id)) ? (opsi.productId || info.product_id) : produk[0].id;
    $c('#cl-produk').value = awal;
    isiPaket();
    if (pending.length) pilihSumber(pending[0].id); else cekDobel();
  }

  async function simpan() {
    if (!convAktif) return;
    const b = $c('#cl-simpan');
    const src = sumber();
    const body = { action: 'closing', conv_id: convAktif, product_id: $c('#cl-produk').value, paket: $c('#cl-paket').value,
      total: $c('#cl-total').value, catatan: $c('#cl-catatan').value, kirim: $c('#cl-kirim').checked,
      ...(src !== 'baru' ? { pakai_order: src } : {}), ...(paksa ? { paksa: true } : {}) };
    if (!body.paket) return toast('Pilih paket dulu', true);
    b.disabled = true; b.textContent = body.kirim ? 'Closing & mengirim...' : 'Menyimpan...';
    try {
      const r = await api('/api/dashboard', { method: 'POST', body });
      const k = r.kirim || {};
      if (!body.kirim) toast(`✅ Closing tersimpan: ${r.order.paket_nama} · ${rupiah(r.order.total)}`);
      else if (k.status === 'terkirim') toast(`✅ Closing tersimpan dan ebook terkirim ke customer`);
      else toast(`Closing tersimpan, tapi ebook belum terkirim${k.error ? ': ' + k.error : ''}. Kirim ulang dari Pesanan.`, true);
      tutup();
      if (typeof opsi.selesai === 'function') opsi.selesai(r);
      return;
    } catch (e) {
      if (e.status === 409 && (e.data?.pending || e.data?.dobel)) {
        toast(e.message, true);
        paksa = true; b.disabled = false; b.textContent = 'Tetap closing'; b.classList.add('cl-paksa');
        return;
      }
      toast(e.message, true);
    }
    b.disabled = false; b.textContent = paksa ? 'Tetap closing' : 'Closing';
  }

  window.bukaClosing = async (convId, o = {}) => {
    pasang();
    convAktif = convId; opsi = o; info = null; resetPaksa();
    $c('#cl-sub').textContent = o.nama ? `Order lunas untuk ${o.nama}` : 'Order lunas untuk chat ini';
    $c('#cl-isi').innerHTML = '<div class="hint">Memuat...</div>';
    $c('#cl-simpan').disabled = true;
    el.classList.add('open');
    try { info = await api(`/api/dashboard?aksi=closing-info&id=${encodeURIComponent(convId)}`); if (convAktif === convId) gambar(); }
    catch (e) { $c('#cl-isi').innerHTML = `<div class="hint">Gagal memuat: ${esc(e.message)}</div>`; }
  };
})();
