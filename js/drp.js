// Pilih rentang tanggal ala Botwa (analytics.html / orders.html): preset di kiri, kalender di kanan.
// Pakai: const drp = pasangDRP('drp-root', { hari: 7, onTerapkan: ({ dari, sampai, label }) => ... });
//        drp.rentang() → { dari: Date, sampai: Date, hari }
function pasangDRP(idRoot, { hari = 7, onTerapkan } = {}) {
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  const PRESET = [
    ['7', '7 Hari Terakhir'], ['14', '14 Hari Terakhir'], ['30', '30 Hari Terakhir'], ['90', '90 Hari Terakhir'],
    ['bulan-ini', 'Bulan Ini'], ['bulan-lalu', 'Bulan Lalu'], ['-'], ['1', 'Hari Ini'], ['kemarin', 'Kemarin'],
  ];
  const root = document.getElementById(idRoot);
  const awalHari = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const akhirHari = d => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
  const fmt = d => d ? d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const labelHari = n => n === 1 ? 'Hari ini' : `${n} hari terakhir`;

  let dari = awalHari(Date.now() - (hari - 1) * 864e5), sampai = akhirHari(Date.now()), label = labelHari(hari), presetAktif = String(hari);
  let pilihA = null, pilihB = null, viewY = new Date().getFullYear(), viewM = new Date().getMonth();

  root.className = 'drp-wrap';
  root.innerHTML = `<button class="drp-trigger" type="button" data-drp="buka" aria-haspopup="dialog"><span class="drp-icon">📅</span><span data-drp-label>${label}</span><span style="color:var(--text3)">▾</span></button>
    <div class="drp-dropdown" role="dialog" aria-label="Pilih rentang tanggal">
      <div class="drp-presets">${PRESET.map(([k, t]) => k === '-' ? '<hr style="border:none;border-top:1px solid var(--border);margin:6px 0">'
        : `<button class="drp-preset${k === presetAktif ? ' active' : ''}" type="button" data-preset="${k}">${t}</button>`).join('')}</div>
      <div style="display:flex;flex-direction:column;flex:1">
        <div class="drp-cal"></div>
        <div class="drp-footer"><div class="drp-selected-txt"><span data-drp-a>—</span> → <span data-drp-b>—</span></div>
          <div style="display:flex;gap:6px"><button class="drp-cancel" type="button" data-drp="batal">Batal</button><button class="drp-apply" type="button" data-drp="terapkan">Terapkan</button></div></div>
      </div>
    </div>`;
  const dd = root.querySelector('.drp-dropdown');

  function teksPilihan() {
    root.querySelector('[data-drp-a]').textContent = fmt(pilihA);
    root.querySelector('[data-drp-b]').textContent = fmt(pilihB);
  }
  function gambarKalender() {
    const y = viewY, m = viewM;
    const pertama = new Date(y, m, 1).getDay();
    const geser = pertama === 0 ? 6 : pertama - 1;
    const jml = new Date(y, m + 1, 0).getDate(), jmlLalu = new Date(y, m, 0).getDate();
    const hariIni = awalHari(Date.now()).getTime();
    const tA = pilihA && awalHari(pilihA).getTime(), tB = pilihB && awalHari(pilihB).getTime();
    let h = `<div class="drp-cal-hdr"><button class="drp-nav" type="button" data-nav="-1" aria-label="Bulan sebelumnya">‹</button>
      <div class="drp-cal-title">${BULAN[m]} ${y}</div><button class="drp-nav" type="button" data-nav="1" aria-label="Bulan berikutnya">›</button></div>
      <div class="drp-days-hdr">${HARI.map(d => `<span>${d}</span>`).join('')}</div><div class="drp-days">`;
    for (let i = geser; i > 0; i--) h += `<button class="drp-day other-month" type="button" data-nav="-1">${jmlLalu - i + 1}</button>`;
    for (let d = 1; d <= jml; d++) {
      const t = new Date(y, m, d).getTime();
      let c = 'drp-day';
      if (tA && tB && t === tA && t === tB) c += ' selected';
      else if (tA && t === tA) c += tB ? ' range-start' : ' selected';
      else if (tB && t === tB) c += ' range-end';
      else if (tA && tB && t > tA && t < tB) c += ' in-range';
      if (t === hariIni) c += ' today';
      h += `<button class="${c}" type="button" data-hari="${y}-${m}-${d}">${d}</button>`;
    }
    const sisa = (geser + jml) % 7 === 0 ? 0 : 7 - ((geser + jml) % 7);
    for (let d = 1; d <= sisa; d++) h += `<button class="drp-day other-month" type="button" data-nav="1">${d}</button>`;
    root.querySelector('.drp-cal').innerHTML = h + '</div>';
  }
  function setPreset(k) {
    const n = new Date();
    if (k === 'bulan-ini') { pilihA = new Date(n.getFullYear(), n.getMonth(), 1); pilihB = akhirHari(n); }
    else if (k === 'bulan-lalu') { pilihA = new Date(n.getFullYear(), n.getMonth() - 1, 1); pilihB = akhirHari(new Date(n.getFullYear(), n.getMonth(), 0)); }
    else if (k === 'kemarin') { pilihA = awalHari(Date.now() - 864e5); pilihB = akhirHari(Date.now() - 864e5); }
    else { pilihA = awalHari(Date.now() - (+k - 1) * 864e5); pilihB = akhirHari(n); }
    presetAktif = k;
    root.querySelectorAll('.drp-preset').forEach(b => b.classList.toggle('active', b.dataset.preset === k));
    teksPilihan(); gambarKalender();
  }
  const tutup = () => { dd.classList.remove('open'); document.removeEventListener('click', luar); };
  const luar = e => { if (!root.contains(e.target)) tutup(); };

  root.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.drp === 'buka') {
      if (dd.classList.toggle('open')) {
        pilihA = dari; pilihB = sampai; viewY = sampai.getFullYear(); viewM = sampai.getMonth();
        teksPilihan(); gambarKalender();
        setTimeout(() => document.addEventListener('click', luar));
      } else tutup();
    } else if (t.dataset.drp === 'batal') tutup();
    else if (t.dataset.drp === 'terapkan') {
      if (!pilihA) return;
      dari = awalHari(pilihA); sampai = akhirHari(pilihB || pilihA);
      const preset = root.querySelector('.drp-preset.active');
      label = preset && presetAktif ? preset.textContent : `${fmt(dari)} — ${fmt(sampai)}`;
      root.querySelector('[data-drp-label]').textContent = label;
      tutup();
      onTerapkan && onTerapkan(api.rentang());
    } else if (t.dataset.preset) setPreset(t.dataset.preset);
    else if (t.dataset.nav) {
      viewM += +t.dataset.nav;
      if (viewM > 11) { viewM = 0; viewY++; } if (viewM < 0) { viewM = 11; viewY--; }
      gambarKalender();
    } else if (t.dataset.hari) {
      const [y, m, d] = t.dataset.hari.split('-').map(Number);
      const klik = new Date(y, m, d);
      if (!pilihA || pilihB) { pilihA = klik; pilihB = null; }
      else if (klik < pilihA) { pilihB = akhirHari(pilihA); pilihA = klik; }
      else pilihB = akhirHari(klik);
      presetAktif = '';
      root.querySelectorAll('.drp-preset').forEach(b => b.classList.remove('active'));
      teksPilihan(); gambarKalender();
    }
  });

  const api = {
    rentang: () => ({ dari, sampai, label, hari: Math.round((sampai - dari) / 864e5) || 1 }),
    /* Query string untuk /api/dashboard: produk aktif + dari + sampai */
    qs: (extra = {}) => qsDasar({ dari: dari.toISOString(), sampai: sampai.toISOString(), ...extra }),
  };
  return api;
}
