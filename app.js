'use strict';
/* Opsional: tempel URL Web App di sini. JANGAN tulis kunci rahasia di file ini (repo GitHub bersifat publik). */
const DEFAULT_GAS_URL = '';

/* ================= Util ================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const parseDate = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const niceDate = s => s ? parseDate(s).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
const sum = (list, fn) => list.reduce((a, x) => a + (Number(fn(x)) || 0), 0);
const load = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('⚠️ Penyimpanan browser penuh atau diblokir'); } }

/* ================= Data ================= */
const COLLECTIONS = ['settings', 'categories', 'transactions', 'budgets', 'goals', 'goalMoves', 'portfolio', 'portfolioMoves', 'planner', 'notes', 'reminders', 'modules', 'moduleItems'];
const DEFAULT_SETTINGS = { id: 'main', updatedAt: 0, appName: 'Finora', logo: '🌿', name: 'Admin', email: '', avatar: '', banner: '', currency: 'Rp', hidden: [] };
const DEFAULT_CATEGORIES = [
  ['gaji', '💼', 'Gaji', 'income', '#D1FAE5'], ['bonus', '🎁', 'Bonus', 'income', '#FEF3C7'], ['usaha', '🏪', 'Usaha', 'income', '#DBEAFE'], ['lain-masuk', '💵', 'Pemasukan Lain', 'income', '#EDE9FE'],
  ['makan', '🍔', 'Makanan', 'expense', '#FFEDD5'], ['transport', '🚗', 'Transportasi', 'expense', '#DBEAFE'], ['belanja', '🛍️', 'Belanja', 'expense', '#FEF3C7'], ['sehat', '💊', 'Kesehatan', 'expense', '#FCE7F3'],
  ['hiburan', '🎮', 'Hiburan', 'expense', '#EDE9FE'], ['tagihan', '🧾', 'Tagihan', 'expense', '#CFFAFE'], ['lain', '📦', 'Lainnya', 'expense', '#E5E7EB']
].map(([id, emoji, name, type, color]) => ({ id, emoji, name, type, color, updatedAt: 0 }));

const db = load('finora_db', {});
COLLECTIONS.forEach(c => { if (!Array.isArray(db[c])) db[c] = []; });
DEFAULT_CATEGORIES.forEach(d => { if (!db.categories.some(c => c.id === d.id)) db.categories.push({ ...d }); });
let dirty = load('finora_dirty', {});
let pendingImages = load('finora_pending_images', []);

const all = col => db[col].filter(x => !x.deleted);
const find = (col, id) => db[col].find(x => x.id === id && !x.deleted);
const settings = () => ({ ...DEFAULT_SETTINGS, ...(find('settings', 'main') || {}) });
function persist() { store('finora_db', db); store('finora_dirty', dirty); }
function put(col, rec) {
  const item = { ...rec, id: rec.id || uid(), updatedAt: Date.now() };
  const i = db[col].findIndex(x => x.id === item.id);
  if (i < 0) db[col].push(item); else db[col][i] = item;
  dirty[col + '|' + item.id] = true;
  persist();
  scheduleSync();
  return item;
}
function remove(col, id) { const x = find(col, id); if (x) put(col, { id, deleted: true }); }
const saveSettings = patch => put('settings', { ...settings(), ...patch });

/* ================= Gambar (IndexedDB + cloud) ================= */
const memory = {};
let idbPromise;
function idb() {
  return idbPromise ||= new Promise((ok, fail) => {
    const req = indexedDB.open('finora_images', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('img');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}
async function idbOp(mode, fn) {
  const base = await idb();
  return new Promise((ok, fail) => {
    const tx = base.transaction('img', mode);
    const req = fn(tx.objectStore('img'));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = () => fail(tx.error);
  });
}
async function saveImage(dataUrl) {
  const id = 'img' + uid();
  memory[id] = dataUrl;
  try { await idbOp('readwrite', s => s.put(dataUrl, id)); } catch { toast('⚠️ Foto hanya tersimpan sementara di perangkat ini'); }
  pendingImages.push(id);
  store('finora_pending_images', pendingImages);
  return id;
}
async function getImage(id) {
  if (!id) return '';
  if (memory[id]) return memory[id];
  let data = '';
  try { data = await idbOp('readonly', s => s.get(id)) || ''; } catch { data = ''; }
  if (!data && cloud().url && cloud().key) {
    try {
      data = (await api({ action: 'getImage', id })).dataUrl || '';
      if (data) await idbOp('readwrite', s => s.put(data, id));
    } catch { /* dicoba lagi saat halaman dirender berikutnya */ }
  }
  if (data.startsWith('data:image/')) memory[id] = data; else data = '';
  return data;
}
function hydrate(root = document) {
  root.querySelectorAll('img[data-img]').forEach(async el => {
    const data = await getImage(el.dataset.img);
    if (data) el.src = data; else el.hidden = true;
  });
}
const img = (id, cls) => id ? `<img class="${cls}" data-img="${esc(id)}" alt="Foto">` : '';
function compress(source, w, h) {
  const scale = Math.min(1, 1100 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
}
function compressFile(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => { ok(compress(el, el.naturalWidth, el.naturalHeight)); URL.revokeObjectURL(url); };
    el.onerror = () => { URL.revokeObjectURL(url); fail(new Error('File bukan gambar yang didukung')); };
    el.src = url;
  });
}

/* ================= Kamera ================= */
let stream = null, facing = 'environment', onShot = null, camRequest = 0;
async function startCamera() {
  stopStream();
  const request = ++camRequest;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false });
    if (request !== camRequest || $('#camera').hidden) { s.getTracks().forEach(t => t.stop()); return; }
    stream = s;
    $('#video').srcObject = s;
  } catch (err) {
    closeCamera();
    const messages = { NotAllowedError: 'Izin kamera ditolak. Aktifkan lewat ikon gembok di address bar.', NotFoundError: 'Kamera tidak ditemukan.', NotReadableError: 'Kamera sedang dipakai aplikasi lain.' };
    toast('📸 ' + (messages[err.name] || 'Kamera tidak tersedia. Buka lewat HTTPS atau pilih dari galeri.'));
  }
}
function stopStream() { stream?.getTracks().forEach(t => t.stop()); stream = null; }
function closeCamera() { camRequest++; stopStream(); $('#camera').hidden = true; }
function openCamera(callback) { onShot = callback; $('#camera').hidden = false; startCamera(); }
$('#camClose').onclick = closeCamera;
$('#camSwitch').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; startCamera(); };
$('#camShot').onclick = () => {
  const v = $('#video');
  if (!v.videoWidth) return toast('Tunggu kamera siap…');
  const data = compress(v, v.videoWidth, v.videoHeight);
  closeCamera();
  onShot?.(data);
};

/* ================= UI dasar ================= */
function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 4500);
}
let privacy = load('finora_privacy', false);
const rupiah = n => `${n < 0 ? '-' : ''}${esc(settings().currency)} ${Math.round(Math.abs(n)).toLocaleString('id-ID')}`;
const money = n => privacy ? `${esc(settings().currency)} ••••••` : rupiah(n);
const digits = v => Number(String(v).replace(/\D/g, '')) || 0;
const grouped = v => String(v).replace(/\D/g, '') === '' ? '' : digits(v).toLocaleString('id-ID');
const openSheet = (title, body) => {
  $('#sheet').innerHTML = `<header class="sheet-head"><h3>${title}</h3><button type="button" class="icon" data-act="close" aria-label="Tutup">✕</button></header>${body}`;
  $('#modal').hidden = false;
  hydrate($('#sheet'));
};
const closeSheet = () => { $('#modal').hidden = true; $('#sheet').innerHTML = ''; };

/* Form generik: dipakai semua tambah/edit. */
function openForm({ title, fields, values = {}, onSave, onDelete }) {
  const images = {};
  const html = fields.map(f => {
    const v = values[f.name] ?? f.value ?? '';
    const req = f.required ? 'required' : '';
    if (f.type === 'image') {
      images[f.name] = { id: v, data: '' };
      return `<div style="margin-bottom:12px"><b>📷 ${f.label}</b>
        <img class="preview" data-preview="${f.name}" ${v ? `data-img="${esc(v)}"` : 'hidden'} alt="Pratinjau">
        <div class="row"><button type="button" class="btn soft small" data-cam="${f.name}">📸 Kamera</button>
        <label class="btn soft small" style="margin:0">🖼️ Galeri<input type="file" accept="image/*" data-file="${f.name}" hidden></label>
        <button type="button" class="btn danger small" data-clear="${f.name}">Hapus foto</button></div></div>`;
    }
    if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${f.label}</label>`;
    if (f.type === 'select') return `<label>${f.label}<select name="${f.name}" ${req}>${f.options.map(([o, t]) => `<option value="${esc(o)}" ${String(o) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    if (f.type === 'textarea') return `<label>${f.label}<textarea name="${f.name}" maxlength="${f.max || 10000}" ${req}>${esc(v)}</textarea></label>`;
    if (f.type === 'money') return `<label>${f.label}<input name="${f.name}" data-money inputmode="numeric" maxlength="19" value="${v === '' ? '' : grouped(v)}" ${req}></label>`;
    return `<label>${f.label}<input type="${f.type || 'text'}" name="${f.name}" value="${esc(v)}" maxlength="${f.max || 200}" ${req}></label>`;
  }).join('');
  openSheet(title, `<form id="form">${html}<div class="row"><button class="btn primary" type="submit">💾 Simpan</button>${onDelete ? '<button type="button" class="btn danger" id="formDelete">🗑️ Hapus</button>' : ''}</div></form>`);

  const form = $('#form');
  const setImage = (name, data) => {
    images[name] = { id: '', data };
    const el = form.querySelector(`[data-preview="${name}"]`);
    el.removeAttribute('data-img');
    el.hidden = !data;
    el.src = data;
  };
  form.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => openCamera(data => setImage(b.dataset.cam, data)));
  form.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => setImage(b.dataset.clear, ''));
  form.querySelectorAll('[data-file]').forEach(input => input.onchange = async () => {
    try { if (input.files[0]) setImage(input.dataset.file, await compressFile(input.files[0])); } catch (err) { toast(err.message); }
    input.value = '';
  });
  let saving = false;
  form.onsubmit = async e => {
    e.preventDefault();
    if (saving) return;
    const out = {};
    for (const f of fields) {
      if (f.type === 'image') continue;
      const el = form.elements[f.name];
      out[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'money' ? digits(el.value) : el.value.trim();
      if (f.required && out[f.name] === '') return toast(`${f.label} wajib diisi`);
      if (f.positive && !(out[f.name] > 0)) return toast(`${f.label} harus lebih dari 0`);
    }
    saving = true;
    for (const [name, state] of Object.entries(images)) out[name] = state.data ? await saveImage(state.data) : state.id;
    if (onSave(out) === false) { saving = false; return; }
    closeSheet();
    render();
    toast('✅ Tersimpan');
  };
  if (onDelete) $('#formDelete').onclick = () => { if (confirm('Hapus data ini?')) { onDelete(); closeSheet(); render(); } };
}
document.addEventListener('input', e => { if (e.target.matches('[data-money]')) e.target.value = grouped(e.target.value); });

/* ================= Perhitungan ================= */
const categories = type => all('categories').filter(c => !type || c.type === type);
const category = id => find('categories', id) || { emoji: '📦', name: 'Lainnya', color: '#E5E7EB' };
const balance = () => sum(all('transactions'), t => t.type === 'income' ? t.amount : -t.amount);
const goalSaved = id => sum(all('goalMoves').filter(m => m.goalId === id), m => m.amount);
const totalInGoals = () => sum(all('goals'), g => goalSaved(g.id));
const assetValue = (id, until) => sum(all('portfolioMoves').filter(m => m.portfolioId === id && (!until || m.date <= until)), m => m.amount);
const monthKey = (d = new Date()) => ymd(d).slice(0, 7);
const monthTx = (key, type) => all('transactions').filter(t => t.date.startsWith(key) && t.type === type);
const spentIn = key => sum(monthTx(key, 'expense'), t => t.amount);
function budgetFor(key) {
  const list = all('budgets').filter(b => b.id <= key).sort((a, b) => b.id.localeCompare(a.id));
  return list[0]?.limit || 0;
}
function health() {
  const key = monthKey(), income = sum(monthTx(key, 'income'), t => t.amount), spent = spentIn(key), limit = budgetFor(key);
  if (!income && !spent) return { score: 0, label: 'Belum ada data', tip: 'Catat pemasukan dan pengeluaran bulan ini untuk melihat skor.' };
  const rate = income ? (income - spent) / income : 0;
  const saving = Math.max(0, Math.min(rate / 0.2, 1)) * 60;
  const discipline = !limit ? 20 : spent <= limit ? 40 : Math.max(0, 1 - (spent - limit) / limit) * 40;
  const score = Math.round(saving + discipline);
  const label = score >= 80 ? 'Sangat Baik' : score >= 60 ? 'Baik' : score >= 40 ? 'Cukup' : 'Perlu Perhatian';
  const tip = limit && spent > limit ? 'Anggaran terlampaui. Tunda belanja yang tidak mendesak.'
    : income && spent > income ? 'Pengeluaran melebihi pemasukan bulan ini.'
    : !limit ? 'Atur anggaran bulanan agar pengeluaran lebih terkendali.'
    : spent / limit > 0.7 ? 'Sudah lebih dari 70% anggaran terpakai. Mulai berhemat.'
    : 'Bagus! Pengeluaran masih di bawah 70% anggaran.';
  return { score, label, tip };
}
function growth() {
  const now = balance(), thisMonth = sum(all('transactions').filter(t => t.date.startsWith(monthKey())), t => t.type === 'income' ? t.amount : -t.amount);
  const before = now - thisMonth;
  const pct = before ? ` (${(thisMonth / Math.abs(before) * 100).toFixed(1)}%)` : '';
  return `${thisMonth >= 0 ? '▲ +' : '▼ '}${money(thisMonth)}${pct} bulan ini`;
}

/* ================= Form entitas ================= */
function txForm(id, preset = {}) {
  const old = id && find('transactions', id);
  const type = old?.type || preset.type || 'expense';
  const options = t => categories(t).map(c => [c.id, `${c.emoji} ${c.name}`]);
  openForm({
    title: old ? '✏️ Edit Transaksi' : type === 'income' ? '➕ Tambah Pemasukan' : '➖ Tambah Pengeluaran',
    values: old || { date: ymd(), time: hm(), ...preset, type },
    fields: [
      { name: 'type', label: 'Jenis', type: 'select', options: [['expense', '➖ Pengeluaran'], ['income', '➕ Pemasukan']] },
      { name: 'title', label: 'Judul', required: true },
      { name: 'amount', label: 'Nominal', type: 'money', required: true, positive: true },
      { name: 'category', label: 'Kategori', type: 'select', options: options(type) },
      { name: 'date', label: 'Tanggal', type: 'date', required: true },
      { name: 'time', label: 'Jam', type: 'time' },
      { name: 'image', label: 'Foto struk/bukti', type: 'image' }
    ],
    onSave: v => put('transactions', { ...old, ...v }),
    onDelete: old && (() => remove('transactions', id))
  });
  const typeSelect = $('#form').elements.type, catSelect = $('#form').elements.category;
  typeSelect.onchange = () => catSelect.innerHTML = options(typeSelect.value).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
}
function categoryForm(id) {
  const old = id && find('categories', id);
  openForm({
    title: '🏷️ Kategori', values: old || { type: 'expense', color: '#D1FAE5' },
    fields: [
      { name: 'emoji', label: 'Emoji', required: true, max: 8 }, { name: 'name', label: 'Nama', required: true },
      { name: 'type', label: 'Jenis', type: 'select', options: [['expense', 'Pengeluaran'], ['income', 'Pemasukan']] },
      { name: 'color', label: 'Warna', type: 'color' }
    ],
    onSave: v => put('categories', { ...old, ...v }),
    onDelete: old && (() => remove('categories', id))
  });
}
function budgetForm() {
  openForm({
    title: '💰 Anggaran Bulan Ini', values: { limit: budgetFor(monthKey()) || '' },
    fields: [{ name: 'limit', label: 'Batas anggaran', type: 'money', required: true }],
    onSave: v => put('budgets', { id: monthKey(), limit: v.limit })
  });
}
function goalForm(id) {
  const old = id && find('goals', id);
  openForm({
    title: '🎯 Target Tabungan', values: old || { emoji: '🎯' },
    fields: [
      { name: 'emoji', label: 'Emoji', required: true, max: 8 }, { name: 'name', label: 'Nama target', required: true },
      { name: 'target', label: 'Nominal target', type: 'money', required: true, positive: true },
      { name: 'deadline', label: 'Tanggal target (opsional)', type: 'date' }, { name: 'image', label: 'Gambar', type: 'image' }
    ],
    onSave: v => put('goals', { ...old, ...v }),
    onDelete: old && (() => { all('goalMoves').filter(m => m.goalId === id).forEach(m => remove('goalMoves', m.id)); remove('goals', id); })
  });
}
function goalMoveForm(goalId, sign) {
  const goals = all('goals');
  if (!goals.length) { toast('Buat target tabungan dulu'); return goalForm(); }
  openForm({
    title: sign > 0 ? '🎯 Setor ke Target' : '↩️ Tarik dari Target',
    values: { goalId: goalId || goals[0].id, date: ymd() },
    fields: [
      { name: 'goalId', label: 'Target', type: 'select', options: goals.map(g => [g.id, `${g.emoji} ${g.name}`]) },
      { name: 'amount', label: 'Nominal', type: 'money', required: true, positive: true },
      { name: 'date', label: 'Tanggal', type: 'date', required: true }
    ],
    onSave: v => {
      const limit = sign > 0 ? balance() - totalInGoals() : goalSaved(v.goalId);
      if (v.amount > limit) { toast(`${sign > 0 ? 'Saldo tersedia' : 'Dana target'} hanya ${rupiah(Math.max(0, limit))}`); return false; }
      put('goalMoves', { goalId: v.goalId, amount: sign * v.amount, date: v.date });
    }
  });
}
function assetForm(id) {
  const old = id && find('portfolio', id);
  openForm({
    title: '📈 Kantong Aset', values: old ? { ...old, value: assetValue(id), date: ymd() } : { emoji: '🏦', date: ymd() },
    fields: [
      { name: 'emoji', label: 'Emoji', required: true, max: 8 }, { name: 'name', label: 'Nama (Bank, Emas, Reksa Dana…)', required: true },
      { name: 'value', label: 'Nilai saat ini', type: 'money', required: true }, { name: 'date', label: 'Berlaku per tanggal', type: 'date', required: true }
    ],
    onSave: ({ value, date, ...v }) => {
      const asset = put('portfolio', { ...old, ...v });
      const diff = value - (old ? assetValue(id) : 0);
      if (diff) put('portfolioMoves', { portfolioId: asset.id, amount: diff, date });
    },
    onDelete: old && (() => { all('portfolioMoves').filter(m => m.portfolioId === id).forEach(m => remove('portfolioMoves', m.id)); remove('portfolio', id); })
  });
}
function plannerForm(id, preset = {}) {
  const old = id && find('planner', id);
  openForm({
    title: '🗓️ Rencana', values: old || { date: ymd(), status: 'Belum', ...preset },
    fields: [
      { name: 'title', label: 'Judul', required: true }, { name: 'desc', label: 'Deskripsi / rencana', type: 'textarea' },
      { name: 'date', label: 'Tanggal target', type: 'date', required: true }, { name: 'cost', label: 'Estimasi biaya', type: 'money' },
      { name: 'status', label: 'Status', type: 'select', options: [['Belum', '⏳ Belum'], ['Proses', '🚧 Proses'], ['Selesai', '✅ Selesai']] },
      { name: 'image', label: 'Gambar cover', type: 'image' }
    ],
    onSave: v => put('planner', { ...old, ...v }),
    onDelete: old && (() => remove('planner', id))
  });
}
const NOTE_COLORS = [['#10B981', '🟢 Keuangan'], ['#3B82F6', '🔵 Pribadi'], ['#F59E0B', '🟡 Ide'], ['#EF4444', '🔴 Penting'], ['#8B5CF6', '🟣 Lainnya']];
function noteForm(id, preset = {}) {
  const old = id && find('notes', id);
  openForm({
    title: '📝 Catatan', values: old || { date: ymd(), color: '#10B981', ...preset },
    fields: [
      { name: 'title', label: 'Judul', required: true }, { name: 'body', label: 'Isi catatan', type: 'textarea' },
      { name: 'color', label: 'Label', type: 'select', options: NOTE_COLORS }, { name: 'date', label: 'Tanggal', type: 'date' },
      { name: 'pinned', label: '📌 Sematkan di atas', type: 'checkbox' }, { name: 'image', label: 'Lampiran foto', type: 'image' }
    ],
    onSave: v => put('notes', { ...old, ...v }),
    onDelete: old && (() => remove('notes', id))
  });
}
const REPEATS = [['once', 'Sekali'], ['daily', 'Harian'], ['weekly', 'Mingguan'], ['monthly', 'Bulanan']];
function reminderForm(id, preset = {}) {
  const old = id && find('reminders', id);
  openForm({
    title: '🔔 Pengingat', values: old || { date: ymd(), time: hm(new Date(Date.now() + 300000)), repeat: 'once', active: true, ...preset },
    fields: [
      { name: 'title', label: 'Judul', required: true }, { name: 'message', label: 'Pesan', type: 'textarea', max: 500 },
      { name: 'date', label: 'Tanggal', type: 'date', required: true }, { name: 'time', label: 'Jam', type: 'time', required: true },
      { name: 'repeat', label: 'Pengulangan', type: 'select', options: REPEATS }, { name: 'active', label: 'Aktif', type: 'checkbox' }
    ],
    onSave: v => put('reminders', { ...old, ...v }),
    onDelete: old && (() => remove('reminders', id))
  });
}
function profileForm() {
  openForm({
    title: '👤 Profil & Aplikasi', values: settings(),
    fields: [
      { name: 'name', label: 'Nama', required: true }, { name: 'email', label: 'Email', type: 'email' },
      { name: 'avatar', label: 'Foto profil', type: 'image' }, { name: 'appName', label: 'Nama aplikasi', required: true, max: 30 },
      { name: 'logo', label: 'Logo (emoji)', required: true, max: 8 }, { name: 'currency', label: 'Simbol mata uang', required: true, max: 6 },
      { name: 'banner', label: 'Banner halaman Target', type: 'image' }
    ],
    onSave: v => saveSettings(v)
  });
}
const MODULE_TYPES = [['list', '📋 Daftar / catatan khusus'], ['checklist', '☑️ Checklist'], ['target', '🎯 Daftar target angka'], ['habit', '🔥 Tracker kebiasaan']];
function moduleForm(id) {
  const old = id && find('modules', id);
  openForm({
    title: '🧩 Modul Kustom', values: old || { emoji: '⭐', type: 'list', onHome: true },
    fields: [
      { name: 'emoji', label: 'Emoji', required: true, max: 8 }, { name: 'name', label: 'Nama modul', required: true, max: 30 },
      { name: 'type', label: 'Tipe', type: 'select', options: MODULE_TYPES }, { name: 'onHome', label: 'Tampilkan widget di Beranda', type: 'checkbox' }
    ],
    onSave: v => put('modules', { ...old, ...v }),
    onDelete: old && (() => { all('moduleItems').filter(i => i.moduleId === id).forEach(i => remove('moduleItems', i.id)); remove('modules', id); page = 'settings'; })
  });
}
function itemForm(moduleId, id) {
  const mod = find('modules', moduleId), old = id && find('moduleItems', id);
  const fields = [{ name: 'title', label: 'Judul', required: true }, { name: 'note', label: 'Keterangan', type: 'textarea' }];
  if (mod.type === 'target') fields.push({ name: 'current', label: 'Tercapai', type: 'money' }, { name: 'goal', label: 'Target', type: 'money', required: true, positive: true });
  fields.push({ name: 'image', label: 'Foto', type: 'image' });
  openForm({
    title: `${esc(mod.emoji)} ${esc(mod.name)}`, values: old || {}, fields,
    onSave: v => put('moduleItems', { days: [], done: false, ...old, ...v, moduleId }),
    onDelete: old && (() => remove('moduleItems', id))
  });
}

/* ================= Halaman ================= */
const PAGES = [
  ['home', '🏠', 'Beranda'], ['transactions', '💳', 'Transaksi'], ['analytics', '📊', 'Analitik'], ['budget', '💰', 'Anggaran'], ['portfolio', '📈', 'Portofolio'],
  ['goals', '🎯', 'Target'], ['planner', '🗓️', 'Planner'], ['notes', '📝', 'Catatan'], ['calendar', '📅', 'Kalender'], ['calculator', '🧮', 'Kalkulator'],
  ['reminders', '🔔', 'Pengingat'], ['profile', '👤', 'Profil'], ['settings', '⚙️', 'Admin & Pengaturan']
];
const LOCKED = ['home', 'profile', 'settings'];
const ui = { txType: 'all', search: '', from: '', to: '', cat: '', period: 'month', anaType: 'expense', range: '6M', plannerStatus: '', plannerSearch: '', plannerSort: 'date', noteSearch: '', noteColor: '', calMonth: new Date(), calDay: ymd(), calc: '', calcTab: 'std', simMode: 'time' };
let page = 'home';
let charts = [];

const menuItems = () => [
  ...PAGES.filter(p => !settings().hidden.includes(p[0])),
  ...all('modules').filter(m => !settings().hidden.includes('m:' + m.id)).map(m => ['m:' + m.id, m.emoji, m.name])
];
const navButton = ([id, e, label]) => `<button class="nav ${page === id ? 'on' : ''}" data-act="go" data-id="${esc(id)}"><span>${esc(e)}</span>${esc(label)}</button>`;
const pageTop = (title, extra = '') => `<div class="top"><h2>${title}</h2><div class="row">${extra}</div></div>`;
const addBtn = (act, label = '➕ Tambah') => `<button class="btn primary small" data-act="${act}">${label}</button>`;
const pills = (key, list) => `<div class="pills">${list.map(([v, t]) => `<button data-act="set" data-key="${key}" data-val="${v}" class="${ui[key] === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
const empty = msg => `<div class="empty">🌱<br>${msg}</div>`;
const bar = (value, max, cls = '') => `<div class="bar"><i class="${cls}" style="width:${max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0}%"></i></div>`;
const select = (key, list) => `<select data-ui="${key}" aria-label="${key}">${list.map(([v, t]) => `<option value="${esc(v)}" ${ui[key] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;

function txRow(t) {
  const c = category(t.category);
  return `<div class="item"><div class="em" style="background:${esc(c.color)}">${esc(c.emoji)}</div>
    <div class="grow"><b>${esc(t.title)}</b><div class="muted">${esc(c.name)} · ${niceDate(t.date)} ${esc(t.time)}</div></div>
    ${t.image ? `<button data-act="photo" data-id="${esc(t.image)}" aria-label="Lihat bukti">${img(t.image, 'thumb')}</button>` : ''}
    <div class="right"><div class="${t.type === 'income' ? 'up' : 'down'}">${t.type === 'income' ? '+' : '-'} ${money(t.amount)}</div>
    <button data-act="tx" data-id="${esc(t.id)}" aria-label="Edit">✏️</button> <button data-act="del" data-col="transactions" data-id="${esc(t.id)}" aria-label="Hapus">🗑️</button></div></div>`;
}
const sortedTx = () => all('transactions').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));

const views = {
  home() {
    const s = settings(), recent = sortedTx().slice(0, 6), hour = new Date().getHours();
    const greet = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
    const widgets = all('modules').filter(m => m.onHome && !s.hidden.includes('m:' + m.id)).map(m => {
      const items = all('moduleItems').filter(i => i.moduleId === m.id);
      return `<div class="card"><div class="head"><h3>${esc(m.emoji)} ${esc(m.name)}</h3><button class="btn soft small" data-act="go" data-id="m:${esc(m.id)}">Buka</button></div>${items.slice(0, 3).map(i => `<div class="item"><div class="grow">${esc(i.title)}</div></div>`).join('') || empty('Belum ada isi')}</div>`;
    }).join('');
    const quick = [['income', '➕', 'Pemasukan'], ['expense', '➖', 'Pengeluaran'], ['transfer', '🎯', 'Ke Target'], ['more', '⚡', 'Lainnya']];
    return `<div class="top"><div class="row">${s.avatar ? img(s.avatar, 'avatar') : '<div class="avatar">👤</div>'}<div><div class="muted">${greet},</div><h2>${esc(s.name)} 👋</h2></div></div>
      <div class="row"><button class="icon" data-act="go" data-id="reminders" aria-label="Notifikasi">🔔</button><button class="icon" data-act="privacy" aria-label="Mode privasi">${privacy ? '🙈' : '👁️'}</button></div></div>
      <div class="grid two"><div class="grid"><div class="hero"><div class="head"><small>Total Saldo Tabungan</small><button class="icon" data-act="privacy" aria-label="Sembunyikan saldo">${privacy ? '🙈' : '👁️'}</button></div>
        <div class="big">${money(balance())}</div><small>${growth()}</small><br><small>Tersedia ${money(balance() - totalInGoals())} · Di target ${money(totalInGoals())}</small>
        <div class="actions">${quick.map(([a, e, t]) => `<button data-act="${a}"><span>${e}</span>${t}</button>`).join('')}</div></div>${widgets}</div>
      <div class="card"><div class="head"><h3>🕘 Transaksi Terbaru</h3><button class="btn soft small" data-act="go" data-id="transactions">Semua →</button></div>${recent.map(txRow).join('') || empty('Belum ada transaksi. Mulai dari tombol ➕ Pemasukan.')}</div></div>`;
  },

  transactions() {
    return pageTop('💳 Transaksi', addBtn('expense', '➖ Keluar') + addBtn('income', '➕ Masuk')) +
      pills('txType', [['all', 'Semua'], ['income', 'Pemasukan'], ['expense', 'Pengeluaran']]) +
      `<div class="filters"><input class="wide" data-ui="search" placeholder="🔍 Cari transaksi" value="${esc(ui.search)}">
      <label>Dari<input type="date" data-ui="from" value="${ui.from}"></label><label>Sampai<input type="date" data-ui="to" value="${ui.to}"></label>
      <div class="wide">${select('cat', [['', 'Semua kategori'], ...categories().map(c => [c.id, `${c.emoji} ${c.name}`])])}</div></div><div id="results"></div>`;
  },

  analytics() {
    return pageTop('📊 Analitik') + pills('period', [['week', 'Minggu'], ['month', 'Bulan'], ['year', 'Tahun']]) +
      pills('anaType', [['expense', '➖ Pengeluaran'], ['income', '➕ Pemasukan']]) + '<div class="grid two" id="results"></div>';
  },

  budget() {
    const key = monthKey(), limit = budgetFor(key), spent = spentIn(key), left = limit - spent;
    return pageTop('💰 Anggaran') + `<div class="grid two"><div class="hero"><div class="head"><small>Anggaran Bulanan</small><button class="btn soft small" data-act="budget">✏️ Edit</button></div>
      <div class="big">${money(limit)}</div>${bar(spent, limit, left < 0 ? 'over' : '')}<div class="head"><small>${money(spent)} terpakai</small><small>${left < 0 ? 'Lebih ' + money(-left) : money(left) + ' tersisa'}</small></div></div>
      <div class="card"><h3>🍩 Rincian Pengeluaran</h3>${spent ? '<div class="chart"><canvas id="donut"></canvas></div>' : empty('Belum ada pengeluaran bulan ini')}${breakdown(monthTx(key, 'expense'))}</div>
      <div class="card" style="background:var(--mint)"><h3>💡 Tips Keuangan</h3><p>${health().tip}</p></div></div>`;
  },

  portfolio() {
    const assets = all('portfolio'), total = sum(assets, a => assetValue(a.id));
    return pageTop('📈 Portofolio & Aset', addBtn('asset')) + pills('range', ['1M', '3M', '6M', '1Y', 'ALL'].map(r => [r, r])) +
      `<div class="grid two"><div class="card"><div class="muted">Total nilai aset</div><h2>${money(total)}</h2><div class="chart"><canvas id="line"></canvas></div></div>
      <div class="card"><h3>👛 Kantong Saya</h3>${assets.map(a => `<div class="item"><div class="em">${esc(a.emoji)}</div><div class="grow"><b>${esc(a.name)}</b></div><b>${money(assetValue(a.id))}</b><button data-act="asset" data-id="${esc(a.id)}" aria-label="Edit">✏️</button></div>`).join('') || empty('Tambahkan Tabungan Bank, Emas, Reksa Dana, dll.')}</div></div>`;
  },

  goals() {
    const s = settings();
    return pageTop('🎯 Target Tabungan', addBtn('goal')) + `<div class="banner">${img(s.banner, '')}<div><h2>Bangun Masa Depanmu</h2><p>Tetapkan target, pantau progres, wujudkan.</p><button class="btn soft small" data-act="banner">🖼️ Ganti banner</button></div></div><br>
      <div class="grid three">${all('goals').map(g => {
        const saved = goalSaved(g.id), pct = g.target ? Math.round(saved / g.target * 100) : 0;
        return `<div class="card">${img(g.image, 'cover')}<div class="item"><div class="em">${esc(g.emoji)}</div><div class="grow"><b>${esc(g.name)}</b><div class="muted">${money(saved)} / ${money(g.target)}${g.deadline ? ' · ' + niceDate(g.deadline) : ''}</div></div><b>${pct}%</b></div>${bar(saved, g.target)}
        <div class="row"><button class="btn primary small" data-act="deposit" data-id="${esc(g.id)}">+ Setor</button><button class="btn soft small" data-act="withdraw" data-id="${esc(g.id)}">- Tarik</button><button class="btn soft small" data-act="goal" data-id="${esc(g.id)}">✏️ Edit</button><button class="btn danger small" data-act="delGoal" data-id="${esc(g.id)}">🗑️</button></div></div>`;
      }).join('') || `<div class="card">${empty('Belum ada target. Contoh: Dana Darurat, Liburan, Gadget, Rumah.')}</div>`}</div>`;
  },

  planner() {
    return pageTop('🗓️ Planner', addBtn('plan')) + pills('plannerStatus', [['', 'Semua'], ['Belum', '⏳ Belum'], ['Proses', '🚧 Proses'], ['Selesai', '✅ Selesai']]) +
      `<div class="filters"><input data-ui="plannerSearch" placeholder="🔍 Cari rencana" value="${esc(ui.plannerSearch)}">${select('plannerSort', [['date', 'Tanggal terdekat'], ['cost', 'Biaya terbesar'], ['title', 'Judul A-Z']])}</div><div class="grid three" id="results"></div>`;
  },

  notes() {
    return pageTop('📝 Catatan', addBtn('note')) + `<div class="filters"><input data-ui="noteSearch" placeholder="🔍 Cari catatan" value="${esc(ui.noteSearch)}">${select('noteColor', [['', 'Semua label'], ...NOTE_COLORS])}</div><div class="grid three" id="results"></div>`;
  },

  calendar() {
    const m = ui.calMonth, first = new Date(m.getFullYear(), m.getMonth(), 1), days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    let cells = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map(d => `<b>${d}</b>`).join('') + '<span></span>'.repeat(first.getDay());
    for (let d = 1; d <= days; d++) {
      const key = ymd(new Date(m.getFullYear(), m.getMonth(), d));
      const dots = [[all('transactions').some(t => t.date === key), '#10B981'], [all('planner').some(p => p.date === key), '#3B82F6'], [all('reminders').some(r => occursOn(r, key)), '#F59E0B']];
      cells += `<button data-act="day" data-id="${key}" class="${key === ymd() ? 'today' : ''} ${key === ui.calDay ? 'sel' : ''}">${d}<span class="dots">${dots.filter(x => x[0]).map(x => `<i style="background:${x[1]}"></i>`).join('')}</span></button>`;
    }
    const day = ui.calDay;
    const rows = [
      ...all('planner').filter(p => p.date === day).map(p => ['🗓️', p.title, p.status, 'plan', p.id]),
      ...all('reminders').filter(r => occursOn(r, day)).map(r => ['🔔', r.title, r.time, 'reminder', r.id]),
      ...all('notes').filter(n => n.date === day).map(n => ['📝', n.title, 'Catatan', 'note', n.id])
    ];
    return pageTop('📅 Kalender') + `<div class="grid two"><div class="card"><div class="head"><button class="icon" data-act="month" data-id="-12" aria-label="Tahun sebelumnya">«</button><button class="icon" data-act="month" data-id="-1" aria-label="Bulan sebelumnya">‹</button><h3>${m.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}</h3><button class="icon" data-act="month" data-id="1" aria-label="Bulan berikutnya">›</button><button class="icon" data-act="month" data-id="12" aria-label="Tahun berikutnya">»</button></div><div class="cal">${cells}</div></div>
      <div class="card"><h3>${niceDate(day)}</h3><div class="row"><button class="btn soft small" data-act="dayTx">💳 Transaksi</button><button class="btn soft small" data-act="dayNote">📝 Catatan</button><button class="btn soft small" data-act="dayReminder">🔔 Pengingat</button><button class="btn soft small" data-act="dayPlan">🗓️ Rencana</button></div>
      ${sortedTx().filter(t => t.date === day).map(txRow).join('')}${rows.map(([e, t, sub, act, id]) => `<div class="item"><div class="em">${e}</div><div class="grow"><b>${esc(t)}</b><div class="muted">${esc(sub)}</div></div><button data-act="${act}" data-id="${esc(id)}" aria-label="Edit">✏️</button></div>`).join('')}
      ${!rows.length && !all('transactions').some(t => t.date === day) ? empty('Tidak ada aktivitas') : ''}</div></div>`;
  },

  calculator() {
    const std = `<div class="card" style="max-width:420px"><output class="screen" id="screen" style="display:block;overflow-wrap:anywhere">${esc(ui.calc || '0')}</output>
      <div class="keys">${['C', '⌫', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '00', '0', ',', '='].map(k => `<button data-act="key" data-id="${k}" class="${k === '=' ? 'eq' : /[C⌫%÷×−+]/.test(k) ? 'op' : ''}">${k}</button>`).join('')}</div>
      <br><button class="btn soft" data-act="useCalc">📋 Pakai di form transaksi</button></div>`;
    const sim = `<form class="card" id="sim" style="max-width:520px">${pills('simMode', [['time', '⏱️ Berapa lama?'], ['amount', '💸 Berapa per periode?']])}
      <label>Target nominal<input name="target" data-money inputmode="numeric" required></label><label>Saldo awal<input name="start" data-money inputmode="numeric"></label>
      ${ui.simMode === 'time' ? '<label>Setoran rutin<input name="deposit" data-money inputmode="numeric" required></label>' : `<label>Tanggal target<input type="date" name="date" min="${ymd(addDays(new Date(), 1))}" required></label>`}
      <label>Frekuensi<select name="freq"><option value="day">Harian</option><option value="week">Mingguan</option><option value="month" selected>Bulanan</option></select></label>
      <button class="btn primary">🧮 Hitung</button><p id="simResult" style="margin-top:12px;font-weight:700"></p></form>`;
    return pageTop('🧮 Kalkulator') + pills('calcTab', [['std', 'Standar'], ['sim', 'Simulasi Tabungan']]) + (ui.calcTab === 'std' ? std : sim);
  },

  reminders() {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    const status = { granted: '✅ Notifikasi aktif', denied: '🚫 Diblokir. Ubah di pengaturan situs browser.', default: 'Notifikasi belum diizinkan', unsupported: 'Browser ini tidak mendukung notifikasi sistem (di iPhone, tambahkan dulu ke Layar Utama).' }[perm];
    return pageTop('🔔 Pengingat', addBtn('reminder')) + `<div class="card"><p>${status}</p><div class="row" style="margin-top:8px"><button class="btn primary small" data-act="permission">🔔 Aktifkan Notifikasi</button><button class="btn soft small" data-act="testSound">🔊 Tes suara & notifikasi</button></div>
      <p class="muted" style="margin-top:8px">Pengingat berbunyi selama aplikasi terbuka. Untuk pengingat saat aplikasi tertutup, tekan 📲 agar masuk ke kalender HP.</p></div><br><div class="card">${all('reminders').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(r => `<div class="item"><div class="em">${r.active ? '🔔' : '🔕'}</div><div class="grow"><b>${esc(r.title)}</b><div class="muted">${niceDate(r.date)} ${esc(r.time)} · ${REPEATS.find(x => x[0] === r.repeat)?.[1] || ''}<br>${esc(r.message)}</div></div>
      <button class="btn soft small" data-act="toggleReminder" data-id="${esc(r.id)}">${r.active ? 'Matikan' : 'Aktifkan'}</button><button data-act="ics" data-id="${esc(r.id)}" aria-label="Ke kalender HP">📲</button><button data-act="reminder" data-id="${esc(r.id)}" aria-label="Edit">✏️</button><button data-act="del" data-col="reminders" data-id="${esc(r.id)}" aria-label="Hapus">🗑️</button></div>`).join('') || empty('Belum ada pengingat')}</div>`;
  },

  profile() {
    const s = settings(), h = health();
    const links = [['settings', '⚙️', 'Admin & Pengaturan'], ['reminders', '🔔', 'Notifikasi'], ['goals', '🎯', 'Target Tabungan'], ['portfolio', '📈', 'Portofolio']].filter(l => !s.hidden.includes(l[0]));
    return pageTop('👤 Profil', addBtn('profile', '✏️ Edit')) + `<div class="grid two"><div class="card row">${s.avatar ? img(s.avatar, 'avatar') : '<div class="avatar">👤</div>'}<div><h3>${esc(s.name)}</h3><div class="muted">${esc(s.email)}</div></div></div>
      <div class="hero row" style="justify-content:space-between"><div><small>Kesehatan Finansial</small><div class="big" style="font-size:23px">${h.label}</div><small>${h.tip}</small></div><div class="gauge" style="--p:${h.score}"><b>${h.score}%</b></div></div>
      <div class="card">${links.map(([id, e, t]) => `<button class="item" style="width:100%;text-align:left" data-act="go" data-id="${id}"><span class="em">${e}</span><b class="grow">${t}</b>›</button>`).join('')}<button class="btn soft" data-act="logout" style="width:100%;margin-top:10px">🚪 Keluar</button></div></div>`;
  },

  settings() {
    const s = settings(), c = cloud();
    const features = [...PAGES.filter(p => !LOCKED.includes(p[0])), ...all('modules').map(m => ['m:' + m.id, m.emoji, m.name])];
    return pageTop('⚙️ Admin & Pengaturan') + `<div class="grid two">
      <div class="card"><h3>👤 Profil & Identitas</h3><p class="muted">Nama, email, foto, logo, nama aplikasi, mata uang, banner.</p><br>${addBtn('profile', '✏️ Edit')}</div>
      <form class="card" id="cloudForm"><h3>☁️ Sinkronisasi Cloud</h3><label>URL Web App Apps Script<input name="url" type="url" value="${esc(c.url)}" placeholder="https://script.google.com/macros/s/…/exec"></label><label>Kunci rahasia (sama dengan SECRET_KEY)<input name="key" type="password" value="${esc(c.key)}" autocomplete="off"></label>
        <p id="syncStatus" class="muted">${esc(syncStatus)}</p><div class="row" style="margin-top:8px"><button class="btn primary small">💾 Simpan</button><button type="button" class="btn soft small" data-act="sync">🔄 Sinkronkan Sekarang</button></div></form>
      <div class="card"><h3>🧩 Kelola Fitur & Menu</h3>${features.map(([id, e, t]) => `<div class="item"><span>${esc(e)}</span><b class="grow">${esc(t)}</b>${id.startsWith('m:') ? `<button data-act="module" data-id="${esc(id.slice(2))}" aria-label="Edit modul">✏️</button>` : ''}<button class="btn ${s.hidden.includes(id) ? 'danger' : 'soft'} small" data-act="toggle" data-id="${esc(id)}">${s.hidden.includes(id) ? '🙈 Tersembunyi' : '👁️ Tampil'}</button></div>`).join('')}<br>${addBtn('module', '➕ Tambah Modul Kustom')}</div>
      <div class="card"><div class="head"><h3>🏷️ Kategori</h3>${addBtn('category')}</div>${categories().map(k => `<div class="item"><div class="em" style="background:${esc(k.color)}">${esc(k.emoji)}</div><div class="grow"><b>${esc(k.name)}</b><div class="muted">${k.type === 'income' ? 'Pemasukan' : 'Pengeluaran'}</div></div><button data-act="category" data-id="${esc(k.id)}" aria-label="Edit">✏️</button></div>`).join('')}</div>
      <div class="card"><h3>🗄️ Data</h3><div class="row"><button class="btn soft small" data-act="exportJson">⬇️ Backup JSON</button><label class="btn soft small" style="margin:0">⬆️ Import JSON<input type="file" id="importFile" accept=".json,application/json" hidden></label><button class="btn soft small" data-act="exportCsv">📄 Export CSV</button><button class="btn danger small" data-act="wipe">🧹 Hapus data perangkat ini</button><button class="btn soft small" data-act="logout">🚪 Keluar</button></div></div></div>`;
  },

  module(id) {
    const m = find('modules', id);
    const items = all('moduleItems').filter(i => i.moduleId === id);
    const today = ymd();
    return `<div class="top"><h2>${esc(m.emoji)} ${esc(m.name)}</h2><div class="row"><button class="btn soft small" data-act="module" data-id="${esc(id)}">⚙️</button><button class="btn primary small" data-act="item" data-mod="${esc(id)}">➕ Tambah</button></div></div><div class="grid three">${items.map(i => {
      let extra = '';
      if (m.type === 'checklist') extra = `<button class="btn ${i.done ? 'primary' : 'soft'} small" data-act="check" data-id="${esc(i.id)}">${i.done ? '✅ Selesai' : '⬜ Tandai selesai'}</button>`;
      if (m.type === 'target') extra = `<div class="muted">${money(i.current || 0)} / ${money(i.goal)}</div>${bar(i.current, i.goal)}`;
      if (m.type === 'habit') {
        const days = i.days || [];
        let streak = 0;
        for (let d = days.includes(today) ? new Date() : addDays(new Date(), -1); days.includes(ymd(d)); d = addDays(d, -1)) streak++;
        extra = `<p>🔥 ${streak} hari beruntun · total ${days.length}</p><button class="btn ${days.includes(today) ? 'primary' : 'soft'} small" data-act="habit" data-id="${esc(i.id)}">${days.includes(today) ? '✅ Hari ini selesai' : 'Centang hari ini'}</button>`;
      }
      return `<div class="card">${img(i.image, 'cover')}<div class="head"><h3>${esc(i.title)}</h3><button data-act="item" data-mod="${esc(id)}" data-id="${esc(i.id)}" aria-label="Edit">✏️</button></div><p class="pre muted">${esc(i.note)}</p>${extra}</div>`;
    }).join('') || `<div class="card">${empty('Modul masih kosong')}</div>`}</div>`;
  }
};

function breakdown(list) {
  const total = sum(list, t => t.amount);
  return groupByCategory(list).map(([id, value]) => {
    const c = category(id);
    return `<div class="item"><div class="em" style="background:${esc(c.color)}">${esc(c.emoji)}</div><div class="grow"><b>${esc(c.name)}</b>${bar(value, total)}</div><div class="right"><b>${money(value)}</b><div class="muted">${Math.round(value / total * 100)}%</div></div></div>`;
  }).join('');
}
function groupByCategory(list) {
  const map = {};
  list.forEach(t => map[t.category] = (map[t.category] || 0) + Number(t.amount));
  return Object.entries(map).sort((a, b) => b[1] - a[1]);
}
function periods() {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (ui.period === 'week') {
    const monday = addDays(now, -((now.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => { const d = addDays(monday, i); return { label: d.toLocaleDateString('id-ID', { weekday: 'short' }), from: ymd(d), to: ymd(d) }; });
  }
  if (ui.period === 'month') return Array.from({ length: 6 }, (_, i) => { const d = new Date(y, m - 5 + i, 1); return { label: d.toLocaleDateString('id-ID', { month: 'short' }), from: ymd(d), to: ymd(new Date(y, m - 4 + i, 0)) }; });
  return Array.from({ length: 5 }, (_, i) => ({ label: String(y - 4 + i), from: `${y - 4 + i}-01-01`, to: `${y - 4 + i}-12-31` }));
}

/* Bagian yang berubah saat filter diketik (agar fokus input tidak hilang). */
const results = {
  transactions() {
    const q = ui.search.toLowerCase();
    const list = sortedTx().filter(t => (ui.txType === 'all' || t.type === ui.txType) && (!ui.cat || t.category === ui.cat) && (!ui.from || t.date >= ui.from) && (!ui.to || t.date <= ui.to) && (t.title + ' ' + category(t.category).name).toLowerCase().includes(q));
    const groups = {};
    list.forEach(t => (groups[t.date] ||= []).push(t));
    return Object.entries(groups).map(([date, items]) => `<h3>${date === ymd() ? 'Hari Ini' : date === ymd(addDays(new Date(), -1)) ? 'Kemarin' : niceDate(date)}</h3><div class="card" style="margin-bottom:14px">${items.map(txRow).join('')}</div>`).join('') || `<div class="card">${empty('Tidak ada transaksi yang cocok')}</div>`;
  },
  analytics() {
    const list = periods(), now = ymd();
    const tx = all('transactions').filter(t => t.type === ui.anaType);
    const inRange = (from, to) => tx.filter(t => t.date >= from && t.date <= to);
    let current, previous;
    if (ui.period === 'week') {
      current = inRange(list[0].from, list[6].to);
      previous = inRange(ymd(addDays(parseDate(list[0].from), -7)), ymd(addDays(parseDate(list[0].from), -1)));
    } else {
      const i = list.findIndex(p => now >= p.from && now <= p.to);
      current = inRange(list[i].from, list[i].to);
      previous = inRange(list[i - 1].from, list[i - 1].to);
    }
    const a = sum(current, t => t.amount), b = sum(previous, t => t.amount);
    const change = b ? `${a >= b ? '▲' : '▼'} ${Math.abs((a - b) / b * 100).toFixed(1)}% vs periode sebelumnya` : 'Belum ada pembanding';
    return `<div class="card"><div class="muted">Total ${ui.anaType === 'expense' ? 'pengeluaran' : 'pemasukan'}</div><h2>${money(a)}</h2><div class="muted">${change} (${money(b)})</div><div class="chart"><canvas id="bars"></canvas></div></div>
      <div class="card"><h3>🏆 Kategori Terbesar</h3>${breakdown(current) || empty('Belum ada data pada periode ini')}</div>`;
  },
  planner() {
    const q = ui.plannerSearch.toLowerCase();
    const sorters = { date: (a, b) => a.date.localeCompare(b.date), cost: (a, b) => b.cost - a.cost, title: (a, b) => a.title.localeCompare(b.title) };
    return all('planner').filter(p => (!ui.plannerStatus || p.status === ui.plannerStatus) && (p.title + ' ' + p.desc).toLowerCase().includes(q)).sort(sorters[ui.plannerSort]).map(p => `<div class="card">${img(p.image, 'cover')}<span class="tag">${esc(p.status)}</span><h3 style="margin-top:6px">${esc(p.title)}</h3><p class="pre muted">${esc(p.desc)}</p><p>📅 ${niceDate(p.date)} · <b>${money(p.cost)}</b></p><div class="row" style="margin-top:8px"><button class="btn soft small" data-act="plan" data-id="${esc(p.id)}">✏️ Edit / Ganti gambar</button><button class="btn danger small" data-act="del" data-col="planner" data-id="${esc(p.id)}">🗑️</button></div></div>`).join('') || `<div class="card">${empty('Belum ada rencana')}</div>`;
  },
  notes() {
    const q = ui.noteSearch.toLowerCase();
    return all('notes').filter(n => (!ui.noteColor || n.color === ui.noteColor) && (n.title + ' ' + n.body).toLowerCase().includes(q)).sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt)).map(n => `<div class="card note" style="--c:${esc(n.color)}">${img(n.image, 'cover')}<div class="head"><h3>${n.pinned ? '📌 ' : ''}${esc(n.title)}</h3><button data-act="pin" data-id="${esc(n.id)}" aria-label="Sematkan">📌</button></div><p class="pre">${esc(n.body)}</p><p class="muted">${niceDate(n.date)}</p><div class="row" style="margin-top:8px"><button class="btn soft small" data-act="note" data-id="${esc(n.id)}">✏️ Edit</button><button class="btn danger small" data-act="del" data-col="notes" data-id="${esc(n.id)}">🗑️</button></div></div>`).join('') || `<div class="card">${empty('Belum ada catatan')}</div>`;
  }
};

/* ================= Grafik ================= */
function chart(id, config) {
  const el = $('#' + id);
  if (!el) return;
  if (!window.Chart) { el.parentElement.textContent = 'Grafik belum bisa dimuat (periksa koneksi internet).'; return; }
  charts.push(new Chart(el, config));
}
function drawCharts() {
  charts.forEach(c => c.destroy());
  charts = [];
  const axis = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: !privacy } }, scales: { y: { beginAtZero: true, ticks: { display: !privacy, callback: v => Intl.NumberFormat('id-ID', { notation: 'compact' }).format(v) } }, x: { grid: { display: false } } } };
  if (page === 'analytics') {
    const list = periods();
    chart('bars', { type: 'bar', data: { labels: list.map(p => p.label), datasets: [{ data: list.map(p => sum(all('transactions').filter(t => t.type === ui.anaType && t.date >= p.from && t.date <= p.to), t => t.amount)), backgroundColor: '#0D6E4F', borderRadius: 8, maxBarThickness: 28 }] }, options: axis });
  }
  if (page === 'budget') {
    const groups = groupByCategory(monthTx(monthKey(), 'expense'));
    const colors = ['#0D6E4F', '#3B82F6', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444', '#94A3B8'];
    chart('donut', { type: 'doughnut', data: { labels: groups.map(g => category(g[0]).name), datasets: [{ data: groups.map(g => g[1]), backgroundColor: groups.map((_, i) => colors[i % colors.length]) }] }, options: { responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'right' }, tooltip: { enabled: !privacy } } } });
  }
  if (page === 'portfolio') {
    const moves = all('portfolioMoves'), now = new Date();
    const first = moves.map(m => m.date).sort()[0] || ymd();
    const months = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 }[ui.range];
    const start = months ? new Date(now.getFullYear(), now.getMonth() - months, now.getDate()) : parseDate(first);
    const span = Math.max(1, Math.round((now - start) / 86400000));
    const points = Array.from({ length: 13 }, (_, i) => ymd(addDays(start, Math.round(span * i / 12))));
    points[12] = ymd();
    chart('line', { type: 'line', data: { labels: points.map(p => parseDate(p).toLocaleDateString('id-ID', span > 370 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })), datasets: [{ data: points.map(p => sum(all('portfolio'), a => assetValue(a.id, p))), borderColor: '#0D6E4F', backgroundColor: 'rgba(16,185,129,.18)', fill: true, tension: 0.3, pointRadius: 2 }] }, options: axis });
  }
}

/* ================= Render ================= */
function refreshResults() {
  if (!results[page]) return;
  $('#results').innerHTML = results[page]();
  hydrate($('#results'));
  if (page === 'analytics') drawCharts();
}
function render() {
  if ($('#app').hidden) return;
  const s = settings();
  document.title = s.appName;
  $('#brandName').textContent = s.appName;
  $('#brandLogo').textContent = s.logo;
  const isModule = page.startsWith('m:');
  if (s.hidden.includes(page) || (isModule && !find('modules', page.slice(2)))) page = 'home';
  const items = menuItems();
  $('#sideNav').innerHTML = items.map(navButton).join('');
  const main = ['home', 'transactions', 'analytics', 'goals'].map(id => items.find(i => i[0] === id)).filter(Boolean);
  $('#bottomNav').innerHTML = main.map(navButton).join('') + `<button class="nav ${main.some(i => i[0] === page) ? '' : 'on'}" data-act="menu"><span>☰</span>Menu</button>`;
  $('#view').innerHTML = page.startsWith('m:') ? views.module(page.slice(2)) : views[page]();
  refreshResults();
  hydrate($('#view'));
  if (page !== 'analytics') drawCharts();
  bindPage();
}
function bindPage() {
  const cloudForm = $('#cloudForm');
  if (cloudForm) cloudForm.onsubmit = e => {
    e.preventDefault();
    const url = cloudForm.elements.url.value.trim(), key = cloudForm.elements.key.value;
    if (url && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) return toast('URL harus berawalan script.google.com dan berakhiran /exec');
    const changed = url !== cloud().url || key !== cloud().key;
    store('finora_cloud', { url, key });
    if (changed) markAllForUpload();
    sync(true);
  };
  const file = $('#importFile');
  if (file) file.onchange = () => file.files[0] && importJson(file.files[0]);
  const sim = $('#sim');
  if (sim) sim.onsubmit = e => { e.preventDefault(); $('#simResult').textContent = simulate(Object.fromEntries(new FormData(sim))); };
}
function go(id) { page = id; closeSheet(); render(); window.scrollTo(0, 0); }

/* ================= Kalkulator ================= */
function evaluate(expr) {
  const tokens = expr.replace(/\./g, '').replace(/,/g, '.').replace(/−/g, '-').match(/\d+(\.\d*)?%?|[+\-×÷]/g);
  if (!tokens) return 0;
  let i = 0;
  const number = () => {
    let sign = 1;
    if (tokens[i] === '-') { sign = -1; i++; }
    const t = tokens[i++];
    if (!/^\d/.test(t || '')) throw new Error('Ekspresi tidak lengkap');
    return { value: sign * parseFloat(t), percent: t.endsWith('%') };
  };
  const term = () => {
    let a = number();
    if (tokens[i] !== '×' && tokens[i] !== '÷') return a;
    let value = a.percent ? a.value / 100 : a.value;
    while (tokens[i] === '×' || tokens[i] === '÷') {
      const op = tokens[i++], b = number(), n = b.percent ? b.value / 100 : b.value;
      value = op === '×' ? value * n : value / n;
    }
    return { value, percent: false };
  };
  const first = term();
  let total = first.percent ? first.value / 100 : first.value;
  while (i < tokens.length) {
    const op = tokens[i++], b = term(), n = b.percent ? total * b.value / 100 : b.value;
    total = op === '+' ? total + n : total - n;
  }
  if (!Number.isFinite(total)) throw new Error('Tidak bisa dibagi nol');
  return Math.round(total * 100) / 100;
}
const calcText = n => String(n).replace('.', ',').replace('-', '−');
function pressKey(k) {
  try {
    if (k === 'C') ui.calc = '';
    else if (k === '⌫') ui.calc = ui.calc.slice(0, -1);
    else if (k === '=') ui.calc = calcText(evaluate(ui.calc));
    else if (ui.calc.length < 40) ui.calc += k;
  } catch (err) { toast(err.message); }
  $('#screen').textContent = ui.calc || '0';
}
function simulate(v) {
  const target = digits(v.target), start = digits(v.start || 0), need = target - start;
  const unit = { day: 'hari', week: 'minggu', month: 'bulan' }[v.freq];
  if (target <= 0) return 'Isi target nominal lebih dari 0.';
  if (need <= 0) return '🎉 Target sudah tercapai!';
  if (ui.simMode === 'time') {
    const dep = digits(v.deposit);
    if (!dep) return 'Isi setoran rutin lebih dari 0.';
    const n = Math.ceil(need / dep);
    if (n > 100000) return 'Setoran terlalu kecil dibanding target.';
    const now = new Date();
    const end = v.freq === 'month' ? addMonths(now, n) : addDays(now, n * (v.freq === 'week' ? 7 : 1));
    return `Tercapai dalam ${n} ${unit}, sekitar ${niceDate(ymd(end))}.`;
  }
  const end = parseDate(v.date), today = parseDate(ymd());
  const days = Math.round((end - today) / 86400000);
  if (!(days > 0)) return 'Pilih tanggal setelah hari ini.';
  let n = days;
  if (v.freq === 'week') n = Math.max(1, Math.floor(days / 7));
  if (v.freq === 'month') { n = 0; while (addMonths(today, n + 1) <= end) n++; n = Math.max(1, n); }
  return `Sisihkan ${rupiah(Math.ceil(need / n))} per ${unit} selama ${n} ${unit}.`;
}
function addMonths(date, n) {
  const last = new Date(date.getFullYear(), date.getMonth() + n + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + n, Math.min(date.getDate(), last));
}

/* ================= Pengingat ================= */
function occursOn(r, key) {
  if (!r.date || key < r.date) return false;
  if (r.repeat === 'once') return key === r.date;
  if (r.repeat === 'daily') return true;
  const start = parseDate(r.date), day = parseDate(key);
  if (r.repeat === 'weekly') return start.getDay() === day.getDay();
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
  return day.getDate() === Math.min(start.getDate(), last);
}
let audio;
function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ||= new Ctx();
  if (audio.state === 'suspended') audio.resume();
}
function chime() {
  unlockAudio();
  if (!audio) return;
  [880, 1175, 1568].forEach((freq, i) => {
    const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime + i * 0.22;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.55);
  });
}
async function notify(title, body) {
  toast(`🔔 ${title}${body ? ' — ' + body : ''}`);
  chime();
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.active) await reg.showNotification(title, { body });
    else new Notification(title, { body });
  } catch { /* toast dan suara sudah tampil */ }
}
function checkReminders() {
  if ($('#app').hidden) return;
  const fired = load('finora_fired', {}), now = new Date();
  all('reminders').filter(r => r.active).forEach(r => {
    for (const day of [ymd(now), ymd(addDays(now, -1))]) {
      if (!occursOn(r, day)) continue;
      const [h, m] = r.time.split(':').map(Number), at = parseDate(day);
      at.setHours(h, m, 0, 0);
      const age = now - at, key = `${r.id}|${day}|${r.time}`;
      if (age < 0 || age > 86400000 || fired[key]) continue;
      fired[key] = Date.now();
      store('finora_fired', fired);
      notify(r.title, r.message);
      break;
    }
  });
}

/* ================= Export / Import ================= */
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function imageIds() {
  return [...new Set(COLLECTIONS.flatMap(c => all(c).flatMap(x => [x.image, x.avatar, x.banner])).filter(Boolean))];
}
async function exportJson() {
  const images = {};
  for (const id of imageIds()) { const d = await getImage(id); if (d) images[id] = d; }
  download(`finora-backup-${ymd()}.json`, JSON.stringify({ app: 'finora', db, images }), 'application/json');
}
async function importJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'finora' || !data.db) throw new Error('Bukan file backup Finora');
    if (!confirm('Gabungkan isi backup? Data dengan ID sama akan ditimpa.')) return;
    for (const [id, url] of Object.entries(data.images || {})) {
      if (!/^img\w+$/.test(id) || !String(url).startsWith('data:image/')) continue;
      memory[id] = url;
      await idbOp('readwrite', s => s.put(url, id));
      if (!pendingImages.includes(id)) pendingImages.push(id);
    }
    store('finora_pending_images', pendingImages);
    COLLECTIONS.forEach(c => (data.db[c] || []).forEach(rec => { if (rec && typeof rec.id === 'string') put(c, rec); }));
    render();
    toast('✅ Backup diimpor');
  } catch (err) { toast('Gagal import: ' + err.message); }
}
function exportCsv() {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const rows = [['Tanggal', 'Jam', 'Jenis', 'Kategori', 'Judul', 'Nominal'], ...sortedTx().map(t => [t.date, t.time, t.type === 'income' ? 'Pemasukan' : 'Pengeluaran', category(t.category).name, t.title, t.amount])];
  download(`finora-transaksi-${ymd()}.csv`, '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}
function exportIcs(r) {
  const text = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const start = r.date.replace(/-/g, '') + 'T' + r.time.replace(':', '') + '00';
  const rule = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY' }[r.repeat];
  const day = parseDate(r.date).getDate();
  const monthly = rule === 'MONTHLY' && day > 28 ? `;BYMONTHDAY=${Array.from({ length: day - 27 }, (_, i) => 28 + i)};BYSETPOS=-1` : '';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Finora//ID', 'BEGIN:VEVENT', `UID:${r.id}@finora`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `DTSTART:${start}`, 'DURATION:PT15M', rule ? `RRULE:FREQ=${rule}${monthly}` : '', `SUMMARY:${text(r.title)}`, `DESCRIPTION:${text(r.message)}`, 'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${text(r.title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  download('pengingat.ics', lines.filter(Boolean).join('\r\n'), 'text/calendar');
}

/* ================= Sinkronisasi ================= */
function cloud() { const c = load('finora_cloud', {}); return { url: c.url || DEFAULT_GAS_URL, key: c.key || '' }; }
let syncStatus = 'Belum diatur', syncing = false, syncAgain = false, syncTimer;
function setStatus(text) { syncStatus = text; if ($('#syncStatus')) $('#syncStatus').textContent = text; }
async function api(body) {
  const c = cloud();
  const res = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, key: c.key }) });
  if (!res.ok) throw new Error('Server ' + res.status);
  let json;
  try { json = await res.json(); } catch { throw new Error('Respons bukan JSON. Cek akses deployment: Anyone.'); }
  if (!json.ok) throw new Error(json.error);
  return json;
}
function markAllForUpload() {
  COLLECTIONS.forEach(c => db[c].forEach(x => { if (x.updatedAt > 0) dirty[c + '|' + x.id] = true; }));
  imageIds().forEach(id => { if (!pendingImages.includes(id)) pendingImages.push(id); });
  store('finora_pending_images', pendingImages);
  persist();
}
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(() => sync(false), 1500); }
async function sync(manual) {
  const c = cloud();
  if (!c.url || !c.key) { setStatus('Belum diatur: isi URL dan kunci rahasia'); if (manual) toast(syncStatus); return; }
  if (syncing) { syncAgain = true; return; }
  if (!navigator.onLine) { setStatus('📴 Offline. Perubahan akan dikirim saat online.'); return; }
  syncing = true;
  setStatus('🔄 Menyinkronkan…');
  try {
    for (const id of [...pendingImages]) {
      const dataUrl = await getImage(id);
      if (dataUrl) await api({ action: 'uploadImage', id, dataUrl });
      pendingImages = pendingImages.filter(x => x !== id);
      store('finora_pending_images', pendingImages);
    }
    const changes = {}, sent = {};
    Object.keys(dirty).forEach(k => {
      const [col, id] = k.split('|');
      const rec = db[col]?.find(x => x.id === id);
      if (!rec) { delete dirty[k]; return; }
      (changes[col] ||= []).push(rec);
      sent[k] = rec.updatedAt;
    });
    const { data } = await api({ action: 'sync', changes });
    Object.entries(sent).forEach(([k, time]) => {
      const [col, id] = k.split('|');
      if (db[col].find(x => x.id === id)?.updatedAt === time) delete dirty[k];
    });
    let changed = false;
    COLLECTIONS.forEach(col => (data[col] || []).forEach(remote => {
      const i = db[col].findIndex(x => x.id === remote.id);
      if (i < 0) { db[col].push(remote); changed = true; return; }
      const local = db[col][i];
      const keepLocal = dirty[col + '|' + remote.id] && local.updatedAt > remote.updatedAt;
      if (!keepLocal && JSON.stringify(local) !== JSON.stringify(remote)) { db[col][i] = remote; changed = true; }
    }));
    persist();
    setStatus('✅ Tersinkron ' + hm());
    if (manual) toast(syncStatus);
    const busy = !$('#modal').hidden || document.activeElement?.matches('input,select,textarea');
    if (changed && !busy) render();
  } catch (err) {
    setStatus('⚠️ Gagal: ' + (err.message === 'Failed to fetch' ? 'tidak dapat menghubungi server' : err.message));
    if (manual) toast(syncStatus);
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(); }
  }
}

/* ================= Aksi ================= */
const actions = {
  go: id => go(id),
  close: () => closeSheet(),
  menu: () => openSheet('☰ Semua Menu', `<div class="menu">${menuItems().map(navButton).join('')}</div>`),
  set: (_, el) => { ui[el.dataset.key] = el.dataset.val; render(); },
  privacy: () => { privacy = !privacy; store('finora_privacy', privacy); render(); },
  income: () => txForm(null, { type: 'income' }),
  expense: () => txForm(null, { type: 'expense' }),
  transfer: () => goalMoveForm(null, 1),
  more: () => openSheet('⚡ Aksi Cepat', `<div class="menu">${[['note', '📝', 'Catatan'], ['plan', '🗓️', 'Rencana'], ['reminder', '🔔', 'Pengingat'], ['asset', '📈', 'Aset'], ['goal', '🎯', 'Target Baru'], ['budget', '💰', 'Anggaran']].map(([a, e, t]) => `<button class="nav" data-act="${a}"><span>${e}</span>${t}</button>`).join('')}</div>`),
  tx: id => txForm(id),
  category: id => categoryForm(id),
  budget: () => budgetForm(),
  asset: id => assetForm(id),
  goal: id => goalForm(id),
  delGoal: id => { if (confirm('Hapus target ini? Dananya kembali ke saldo tersedia.')) { all('goalMoves').filter(m => m.goalId === id).forEach(m => remove('goalMoves', m.id)); remove('goals', id); render(); } },
  deposit: id => goalMoveForm(id, 1),
  withdraw: id => goalMoveForm(id, -1),
  banner: () => openForm({ title: '🖼️ Banner Target', values: settings(), fields: [{ name: 'banner', label: 'Gambar banner', type: 'image' }], onSave: v => saveSettings(v) }),
  plan: id => plannerForm(id),
  note: id => noteForm(id),
  pin: id => { const n = find('notes', id); put('notes', { ...n, pinned: !n.pinned }); render(); },
  reminder: id => reminderForm(id),
  toggleReminder: id => { const r = find('reminders', id); put('reminders', { ...r, active: !r.active }); render(); },
  ics: id => exportIcs(find('reminders', id)),
  permission: async () => {
    if (!('Notification' in window)) return toast('Browser ini tidak mendukung notifikasi sistem');
    await Notification.requestPermission();
    render();
  },
  testSound: () => notify('Tes pengingat', 'Notifikasi berfungsi'),
  del: (id, el) => { if (confirm('Hapus data ini?')) { remove(el.dataset.col, id); render(); } },
  photo: async id => { const data = await getImage(id); if (data) openSheet('🧾 Bukti', `<img class="preview" style="max-height:70vh" src="${esc(data)}" alt="Bukti">`); else toast('Foto belum tersedia'); },
  day: id => { ui.calDay = id; render(); },
  month: n => { ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() + Number(n), 1); ui.calDay = ymd(ui.calMonth); render(); },
  dayTx: () => txForm(null, { date: ui.calDay }),
  dayNote: () => noteForm(null, { date: ui.calDay }),
  dayReminder: () => reminderForm(null, { date: ui.calDay }),
  dayPlan: () => plannerForm(null, { date: ui.calDay }),
  key: k => pressKey(k),
  useCalc: () => {
    try {
      const value = Math.round(evaluate(ui.calc));
      if (value <= 0) return toast('Hasil harus lebih dari 0');
      txForm(null, { amount: value });
    } catch (err) { toast(err.message); }
  },
  profile: () => profileForm(),
  module: id => moduleForm(id),
  item: (id, el) => itemForm(el.dataset.mod, id),
  check: id => { const i = find('moduleItems', id); put('moduleItems', { ...i, done: !i.done }); render(); },
  habit: id => {
    const i = find('moduleItems', id), today = ymd(), days = i.days || [];
    put('moduleItems', { ...i, days: days.includes(today) ? days.filter(d => d !== today) : [...days, today] });
    render();
  },
  toggle: id => {
    const hidden = settings().hidden;
    saveSettings({ hidden: hidden.includes(id) ? hidden.filter(x => x !== id) : [...hidden, id] });
    render();
  },
  sync: () => sync(true),
  exportJson: () => exportJson(),
  exportCsv: () => exportCsv(),
  wipe: () => {
    const waiting = Object.keys(dirty).length ? 'ADA PERUBAHAN YANG BELUM TERSINKRON. ' : '';
    if (!confirm(waiting + 'Hapus semua data di perangkat ini? Data di cloud tidak dihapus.')) return;
    Object.keys(localStorage).filter(k => k.startsWith('finora_')).forEach(k => localStorage.removeItem(k));
    indexedDB.deleteDatabase('finora_images');
    location.reload();
  },
  logout: () => { try { localStorage.removeItem('finora_session'); } catch { /* diabaikan */ } closeSheet(); showLogin(); }
};
document.addEventListener('click', e => {
  unlockAudio();
  if (e.target === $('#modal')) return closeSheet();
  const el = e.target.closest('[data-act]');
  if (el) actions[el.dataset.act]?.(el.dataset.id, el);
});
document.addEventListener('input', e => {
  const key = e.target.dataset.ui;
  if (key) { ui[key] = e.target.value; refreshResults(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('#camera').hidden) closeCamera(); else closeSheet(); }
});

/* ================= Login & mulai ================= */
function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#loginName').textContent = settings().appName;
  $('#loginForm').reset();
}
function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  render();
  sync(false);
  checkReminders();
}
$('#peek').onclick = () => { const p = $('#loginForm').elements.password; p.type = p.type === 'password' ? 'text' : 'password'; };
$('#loginForm').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  if (f.username.value === 'admin' && f.password.value === 'admin') {
    store('finora_session', true);
    $('#loginError').textContent = '';
    showApp();
  } else $('#loginError').textContent = 'Username atau password salah';
};
window.addEventListener('online', () => sync(false));
window.addEventListener('offline', () => setStatus('📴 Offline'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#app').hidden) { sync(false); checkReminders(); } });
setInterval(checkReminders, 15000);
setInterval(() => { if (!document.hidden && !$('#app').hidden) sync(false); }, 60000);
navigator.serviceWorker?.register('sw.js').catch(() => {});
if (load('finora_session', false)) showApp(); else showLogin();
