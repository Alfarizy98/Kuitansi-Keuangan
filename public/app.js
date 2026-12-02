const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const state = {
  user: null,
  config: null,
  templates: [],
  items: [],
  currentId: null,
  terbilangManual: false
};

function todayDDMMYYYY() {
  const d = new Date();
  return [
    String(d.getDate()).padStart(2, '0'),
    String(d.getMonth() + 1).padStart(2, '0'),
    d.getFullYear()
  ].join('/');
}

function formatRupiah(n) {
  const num = Math.trunc(Number(n) || 0);
  return 'Rp. ' + num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

const SATUAN = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
function spellGroup(n) {
  if (!n) return '';
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${SATUAN[n - 10]} Belas`;
  if (n < 100) return `${SATUAN[Math.floor(n / 10)]} Puluh${n % 10 ? ' ' + SATUAN[n % 10] : ''}`;
  if (n < 200) return `Seratus${n % 100 ? ' ' + spellGroup(n % 100) : ''}`;
  return `${SATUAN[Math.floor(n / 100)]} Ratus${n % 100 ? ' ' + spellGroup(n % 100) : ''}`;
}
function autoTerbilang(amount) {
  let n = Math.trunc(Number(amount));
  if (!Number.isFinite(n) || n <= 0 || n >= 1e12) return '';
  const scales = [[1e9, 'Miliar'], [1e6, 'Juta'], [1e3, 'Ribu'], [1, '']];
  const parts = [];
  for (const [div, lbl] of scales) {
    const q = Math.floor(n / div);
    if (q > 0) {
      parts.push(div === 1000 && q === 1 ? 'Seribu' : (lbl ? `${spellGroup(q)} ${lbl}` : spellGroup(q)));
      n %= div;
    }
  }
  return parts.length ? `(${parts.join(' ').trim()} Rupiah)` : '';
}

const STORAGE_KEY = 'kuitansi_desa_items_v1';
const DEFAULT_CONFIG = {
  kop: {
    baris_teks_1: 'PEMERINTAH KABUPATEN MAMUJU TENGAH',
    baris_teks_2: 'BADAN PENGELOLAAN KEUANGAN, PENDAPATAN DAN ASET DAERAH'
  },
  penandatangan: {
    penerima: { placeholder_ttd: '${ttd_pengirim1}', placeholder_nama: 'KORNELIUS', nip: '' },
    bendahara: { placeholder_ttd: '${ttd_pengirim2}', placeholder_nama: 'JUNIARTI', nip: '19770618 200312 2 009' },
    pengguna_anggaran: { placeholder_ttd: '${ttd_pengirim3}', placeholder_nama: 'IMANSYAH, S.Kom., M.M.', nip: '19800101 200901 1 025' }
  }
};
const DEFAULT_TEMPLATES = [{
  id: 'tpl-add-siltap',
  nama: 'ADD Siltap',
  tahun_anggaran: '2026',
  kode_rekening: '5,4,02,05,01,0003',
  terima_dari: 'Bendahara Pengeluaran Badan Pengelolaan Keuangan Dan Aset Daerah',
  untuk_pembayaran_pola: 'Pembayaran (ADD) Siltap Bulan {{bulan}} Desa {{desa}} Kec. {{kecamatan}} Tahap {{tahap}} Ta {{tahun}}'
}];

function readLocalItems() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  const seed = [{
    id: 'kwt-sample-1',
    tahun_anggaran: '2026',
    kode_rekening: '5,4,02,05,01,0003',
    buku_kas_no: '',
    tanggal: '26/10/2026',
    terima_dari: 'Bendahara Pengeluaran Badan Pengelolaan Keuangan Dan Aset Daerah',
    nominal: 51072000,
    terbilang: '(Lima Puluh Satu Juta Tujuh Puluh Dua Ribu Rupiah)',
    untuk_pembayaran: 'Pembayaran (ADD) Siltap Bulan Oktober Desa Tobadak Kec. Tobadak Tahap II Ta 2026',
    desa: 'Tobadak',
    status: 'draf'
  }];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
  return seed;
}

function writeLocalItems(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

function validateLocal(p) {
  if (!/^\d{4}$/.test(p.tahun_anggaran)) throw new Error('Tahun Anggaran wajib 4 digit angka.');
  if (!/^\d+(,\d+)+$/.test(p.kode_rekening)) throw new Error('Kode Rekening wajib angka dipisah koma.');
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(p.tanggal)) throw new Error('Tanggal wajib berformat DD/MM/YYYY.');
  if (!p.terima_dari) throw new Error('Telah Terima Dari wajib diisi.');
  const nom = Number(String(p.nominal).replace(/[^\d]/g, ''));
  if (!Number.isInteger(nom) || nom <= 0) throw new Error('Nominal wajib bilangan bulat rupiah lebih dari 0.');
  if (!p.untuk_pembayaran || p.untuk_pembayaran.length > 300) throw new Error('Untuk Pembayaran wajib diisi (maks 300 karakter).');
  return { ...p, nominal: nom, terbilang: p.terbilang || autoTerbilang(nom) };
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || 'Permintaan gagal');
  }
  return res.json();
}

function renderLockedConfig() {
  const { kop, penandatangan } = state.config;
  $('p-kop-1').textContent = kop.baris_teks_1;
  $('p-kop-2').textContent = kop.baris_teks_2;
  $('p-ttd-1').textContent = penandatangan.penerima.placeholder_ttd;
  $('p-nama-1').textContent = penandatangan.penerima.placeholder_nama;
  $('p-ttd-2').textContent = penandatangan.bendahara.placeholder_ttd;
  $('p-nama-2').textContent = penandatangan.bendahara.placeholder_nama;
  $('p-nip-2').textContent = `Nip: ${penandatangan.bendahara.nip}`;
  $('p-ttd-3').textContent = penandatangan.pengguna_anggaran.placeholder_ttd;
  $('p-nama-3').textContent = penandatangan.pengguna_anggaran.placeholder_nama;
  $('p-nip-3').textContent = `Nip: ${penandatangan.pengguna_anggaran.nip}`;
}

function renderPreview() {
  const tahun = $('f-tahun').value.trim();
  const kode = $('f-kode').value.trim();
  const bukukas = $('f-bukukas').value.trim();
  const tanggal = $('f-tanggal').value.trim();
  const terima = $('f-terima').value.trim();
  const nom = Number(String($('f-nominal').value).replace(/[^\d]/g, '')) || 0;
  const terbilang = $('f-terbilang').value.trim();
  const untuk = $('f-untuk').value.trim();

  $('p-tahun').textContent = tahun;
  $('p-kode').textContent = kode;
  $('p-bukukas').textContent = bukukas;
  $('p-tanggal').textContent = tanggal;
  $('p-terima').textContent = terima;
  $('p-terbilang').textContent = terbilang;
  $('p-untuk').textContent = untuk;
  $('p-nominal').textContent = formatRupiah(nom);
  const kepalaDesa = $('f-kepala-desa').value.trim();
  $('p-nama-1').textContent = kepalaDesa || state.config?.penandatangan?.penerima?.placeholder_nama || '';
  $('char-count').textContent = `${untuk.length} / 300`;

  const warnings = [];
  const auto = autoTerbilang(nom);
  if (nom > 0 && terbilang && auto && terbilang.toLowerCase() !== auto.toLowerCase()) {
    warnings.push(`Terbilang manual berbeda dengan otomatis: ${auto}`);
  }
  const m = /^\d{2}\/\d{2}\/(\d{4})$/.exec(tanggal);
  if (m && /^\d{4}$/.test(tahun) && m[1] !== tahun) {
    warnings.push(`Tahun pada tanggal (${m[1]}) berbeda dengan Tahun Anggaran (${tahun}).`);
  }
  if (untuk.length >= 240) {
    warnings.push(`Uraian mendekati batas 300 karakter (${untuk.length}); pastikan blok TTE tetap satu halaman.`);
  }
  const wBox = $('form-warnings');
  if (warnings.length) { wBox.textContent = warnings.join(' | '); wBox.classList.remove('hidden'); }
  else wBox.classList.add('hidden');
}

function loadForm(item) {
  state.currentId = item?.id || null;
  state.terbilangManual = false;
  const tpl = state.templates[0] || {};
  $('f-tahun').value = item?.tahun_anggaran || tpl.tahun_anggaran || String(new Date().getFullYear());
  $('f-kode').value = item?.kode_rekening || tpl.kode_rekening || '5,4,02,05,01,0003';
  $('f-bukukas').value = item?.buku_kas_no || '';
  $('f-tanggal').value = item?.tanggal || todayDDMMYYYY();
  $('f-desa').value = item?.desa || '';
  $('f-kepala-desa').value = item?.kepala_desa || state.config?.penandatangan?.penerima?.placeholder_nama || '';
  $('f-terima').value = item?.terima_dari || tpl.terima_dari || '';
  $('f-nominal').value = item?.nominal ? String(item.nominal) : '';
  $('f-terbilang').value = item?.terbilang || '';
  $('f-untuk').value = item?.untuk_pembayaran || '';

  const isFinal = item?.status === 'final';
  $('status-pill').textContent = isFinal ? 'ARSIP (TERKUNCI)' : 'DRAF';
  $('status-pill').classList.toggle('final', isFinal);
  $('form-title').textContent = item ? (isFinal ? `Arsip Kuitansi (${item.id})` : `Edit Kuitansi (${item.id})`) : 'Kuitansi Baru';

  for (const el of $('kuitansi-form').querySelectorAll('input, textarea')) {
    el.disabled = isFinal;
  }
  $('btn-save').disabled = isFinal;
  $('btn-lock').disabled = isFinal;
  $('btn-apply-tpl').disabled = isFinal;
  $('form-errors').classList.add('hidden');
  renderPreview();
  renderHistory();
}

function renderHistory() {
  const box = $('history-list');
  if (!state.items.length) {
    box.innerHTML = '<div class="muted">Belum ada kuitansi.</div>';
    return;
  }
  box.innerHTML = state.items.map(k => {
    const id = escapeHtml(k.id);
    const desa = escapeHtml(k.desa || 'Tanpa Desa');
    const tanggal = escapeHtml(k.tanggal);
    const nominal = escapeHtml(formatRupiah(k.nominal));
    const uraian = escapeHtml(String(k.untuk_pembayaran || '').slice(0, 60));
    return `
    <div class="hist-item ${k.id === state.currentId ? 'active' : ''}" data-id="${id}">
      <div>
        <div><strong>${desa}</strong> · ${tanggal} · <span class="pill ${k.status === 'final' ? 'final' : ''}">${k.status === 'final' ? 'ARSIP' : 'DRAF'}</span></div>
        <div class="hist-meta">${nominal} — ${uraian}</div>
      </div>
      <div class="hist-actions">
        <button type="button" class="btn small dup-btn" data-id="${id}">Duplikat</button>
      </div>
    </div>
  `;
  }).join('');

  box.querySelectorAll('.hist-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.dup-btn')) return;
      const found = state.items.find(x => x.id === el.dataset.id);
      if (found) loadForm(found);
    });
  });
  box.querySelectorAll('.dup-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const src = state.items.find(x => x.id === btn.dataset.id);
      if (!src) return;
      loadForm({ ...src, id: null, status: 'draf', tanggal: todayDDMMYYYY() });
      $('form-title').textContent = 'Duplikat Kuitansi (Baru)';
    });
  });
}

async function refreshHistory() {
  const qRaw = $('search-input').value.trim();
  if (state.localMode) {
    const q = qRaw.toLowerCase();
    const all = readLocalItems();
    state.items = q
      ? all.filter(k => [k.untuk_pembayaran, k.desa, k.kepala_desa, k.kode_rekening, k.buku_kas_no, k.terima_dari, k.tanggal].some(v => String(v || '').toLowerCase().includes(q)))
      : all;
    renderHistory();
    return;
  }
  const data = await api(`/api/kuitansi?q=${encodeURIComponent(qRaw)}`);
  state.items = data.items;
  renderHistory();
}

async function saveCurrent(e) {
  e?.preventDefault();
  $('form-errors').classList.add('hidden');
  const payload = {
    tahun_anggaran: $('f-tahun').value.trim(),
    kode_rekening: $('f-kode').value.trim(),
    buku_kas_no: $('f-bukukas').value.trim(),
    tanggal: $('f-tanggal').value.trim(),
    desa: $('f-desa').value.trim(),
    kepala_desa: $('f-kepala-desa').value.trim(),
    terima_dari: $('f-terima').value.trim(),
    nominal: $('f-nominal').value.trim(),
    terbilang: $('f-terbilang').value.trim(),
    untuk_pembayaran: $('f-untuk').value.trim()
  };

  try {
    if (state.localMode) {
      const clean = validateLocal(payload);
      const all = readLocalItems();
      let saved;
      if (state.currentId) {
        const idx = all.findIndex(x => x.id === state.currentId);
        if (idx >= 0) {
          if (all[idx].status === 'final') throw new Error('Kuitansi sudah dikunci (arsip).');
          saved = { ...all[idx], ...clean };
          all[idx] = saved;
        }
      }
      if (!saved) {
        saved = { id: `kwt-${Date.now().toString(36)}`, ...clean, status: 'draf' };
        all.unshift(saved);
      }
      writeLocalItems(all);
      await refreshHistory();
      loadForm(saved);
      return saved;
    }

    const res = state.currentId
      ? await api(`/api/kuitansi/${state.currentId}`, { method: 'PUT', body: JSON.stringify(payload) })
      : await api('/api/kuitansi', { method: 'POST', body: JSON.stringify(payload) });
    await refreshHistory();
    loadForm(res.item);
    return res.item;
  } catch (err) {
    $('form-errors').textContent = err.message;
    $('form-errors').classList.remove('hidden');
    return null;
  }
}

async function initSession() {
  try {
    const me = await api('/api/me');
    state.localMode = false;
    state.user = me.user;
    state.config = me.config;
    state.templates = me.templates;
  } catch {
    state.localMode = true;
    state.config = DEFAULT_CONFIG;
    state.templates = DEFAULT_TEMPLATES;
  }
  $('login-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  $('user-badge').textContent = 'Mode Desa';
  renderLockedConfig();
  await refreshHistory();
  loadForm(state.items[0] || null);
}

$('btn-new').addEventListener('click', () => loadForm(null));
$('search-input').addEventListener('input', () => refreshHistory());

$('f-nominal').addEventListener('input', () => {
  if (!state.terbilangManual) {
    const nom = Number(String($('f-nominal').value).replace(/[^\d]/g, '')) || 0;
    $('f-terbilang').value = autoTerbilang(nom);
  }
  renderPreview();
});
$('f-terbilang').addEventListener('input', () => { state.terbilangManual = true; renderPreview(); });
$('btn-sync-terbilang').addEventListener('click', () => {
  state.terbilangManual = false;
  const nom = Number(String($('f-nominal').value).replace(/[^\d]/g, '')) || 0;
  $('f-terbilang').value = autoTerbilang(nom);
  renderPreview();
});
for (const id of ['f-tahun', 'f-kode', 'f-bukukas', 'f-tanggal', 'f-kepala-desa', 'f-terima', 'f-untuk']) {
  $(id).addEventListener('input', renderPreview);
}

$('btn-apply-tpl').addEventListener('click', () => {
  if ($('btn-apply-tpl').disabled) return;
  const tpl = state.templates[0];
  if (!tpl) return;
  const bulan = $('tpl-bulan').value.trim();
  const desa = $('tpl-desa').value.trim();
  const kec = $('tpl-kec').value.trim();
  const tahap = $('tpl-tahap').value.trim();
  const tahun = $('f-tahun').value.trim() || tpl.tahun_anggaran;
  $('f-kode').value = tpl.kode_rekening;
  $('f-terima').value = tpl.terima_dari;
  $('f-desa').value = desa;
  $('f-untuk').value = tpl.untuk_pembayaran_pola
    .replace('{{bulan}}', bulan)
    .replace('{{desa}}', desa)
    .replace('{{kecamatan}}', kec)
    .replace('{{tahap}}', tahap)
    .replace('{{tahun}}', tahun);
  renderPreview();
});

$('kuitansi-form').addEventListener('submit', saveCurrent);

$('btn-lock').addEventListener('click', async () => {
  $('form-errors').classList.add('hidden');
  if (!confirm('Kunci kuitansi ini menjadi FINAL dan pindahkan ke Arsip? Setelah dikunci tidak dapat diubah lagi.')) return;
  try {
    const saved = await saveCurrent();
    if (!saved) return;
    if (state.localMode) {
      const all = readLocalItems().map(x => x.id === saved.id ? { ...x, status: 'final' } : x);
      writeLocalItems(all);
    } else {
      await api(`/api/kuitansi/${saved.id}/lock`, { method: 'POST' });
    }
    await refreshHistory();
    loadForm(null);
  } catch (err) {
    $('form-errors').textContent = err.message;
    $('form-errors').classList.remove('hidden');
  }
});

async function ensureSavedForExport() {
  const isFinal = $('status-pill').textContent.includes('ARSIP');
  if (isFinal && state.currentId) return state.items.find(x => x.id === state.currentId);
  return saveCurrent();
}

$('btn-print').addEventListener('click', async () => {
  const item = await ensureSavedForExport();
  if (item) window.print();
});

initSession();
