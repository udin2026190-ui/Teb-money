/**
 * Finora - Backend Google Apps Script
 * 1. Ganti SECRET_KEY di bawah dengan kalimat rahasia Anda (minimal 8 karakter).
 * 2. Jalankan fungsi setup() sekali untuk memberi izin Sheets & Drive.
 * 3. Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 */
const SECRET_KEY = 'GANTI_DENGAN_KUNCI_RAHASIA';
const SPREADSHEET_ID = ''; // kosongkan bila script dibuat dari menu Extensions > Apps Script di Sheet
const FOLDER_NAME = 'Finora Uploads';

const SHEETS = {
  settings: 'UsersConfig',
  categories: 'Categories',
  transactions: 'Transactions',
  budgets: 'Budgets',
  goals: 'Goals',
  goalMoves: 'GoalMoves',
  portfolio: 'Portfolio',
  portfolioMoves: 'PortfolioMoves',
  planner: 'Planner',
  notes: 'Notes',
  reminders: 'Reminders',
  modules: 'CustomModules',
  moduleItems: 'CustomItems'
};
const HEADER = ['id', 'updatedAt', 'deleted', 'json'];
const CHUNK = 45000;

function setup() {
  Object.keys(SHEETS).forEach(function (k) { getSheet_(SHEETS[k], HEADER); });
  getSheet_('Images', ['id', 'driveId', 'data']);
  getFolder_();
}

function doGet(e) {
  return handle_(function () {
    const p = (e && e.parameter) || {};
    checkKey_(p.key);
    return { ok: true, data: readAll_() };
  });
}

function doPost(e) {
  return handle_(function () {
    const body = JSON.parse(e.postData.contents);
    checkKey_(body.key);
    if (body.action === 'ping') return { ok: true };
    if (body.action === 'getImage') return { ok: true, dataUrl: getImage_(body.id) };
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      if (body.action === 'sync') {
        applyChanges_(body.changes || {});
        SpreadsheetApp.flush();
        return { ok: true, data: readAll_() };
      }
      if (body.action === 'uploadImage') {
        saveImage_(body.id, body.dataUrl);
        return { ok: true };
      }
      throw new Error('Aksi tidak dikenal');
    } finally {
      lock.releaseLock();
    }
  });
}

function handle_(fn) {
  let result;
  try {
    result = fn();
  } catch (err) {
    result = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkKey_(key) {
  if (SECRET_KEY === 'GANTI_DENGAN_KUNCI_RAHASIA' || SECRET_KEY.length < 8) {
    throw new Error('SECRET_KEY di Code.gs belum diganti (minimal 8 karakter)');
  }
  if (key !== SECRET_KEY) throw new Error('Kunci rahasia salah');
}

function getSpreadsheet_() {
  if (SPREADSHEET_ID) return SpreadsheetApp.openById(SPREADSHEET_ID);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const created = SpreadsheetApp.create('Finora Database');
  props.setProperty('SHEET_ID', created.getId());
  return created;
}

function getSheet_(name, header) {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readRows_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
}

function readAll_() {
  const out = {};
  Object.keys(SHEETS).forEach(function (col) {
    out[col] = readRows_(getSheet_(SHEETS[col], HEADER)).map(function (r) {
      try { return JSON.parse(r[3]); } catch (err) { return null; }
    }).filter(Boolean);
  });
  return out;
}

/** Gabungkan perubahan: data dengan updatedAt terbaru yang menang. */
function applyChanges_(changes) {
  Object.keys(changes).forEach(function (col) {
    if (!SHEETS[col] || !changes[col].length) return;
    const sh = getSheet_(SHEETS[col], HEADER);
    const rows = readRows_(sh);
    const index = {};
    rows.forEach(function (r, i) { index[String(r[0])] = i; });
    changes[col].forEach(function (rec) {
      const json = JSON.stringify(rec);
      if (json.length > 49000) throw new Error('Data terlalu panjang pada ' + col);
      const row = [String(rec.id), Number(rec.updatedAt), rec.deleted ? 1 : 0, json];
      const i = index[String(rec.id)];
      if (i === undefined) {
        index[String(rec.id)] = rows.length;
        rows.push(row);
      } else if (Number(rec.updatedAt) >= Number(rows[i][1])) {
        rows[i] = row;
      }
    });
    const range = sh.getRange(2, 1, rows.length, HEADER.length);
    range.setNumberFormat('@');
    range.setValues(rows.map(function (r) { return r.slice(0, 4).map(String); }));
  });
}

function getFolder_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function findImageRow_(sh, id) {
  const rows = readRows_(sh);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === id) return { number: i + 2, values: rows[i] };
  }
  return null;
}

/** Foto disimpan PRIVAT di Drive. Bila Drive gagal, disimpan sebagai Base64 di sheet Images. */
function saveImage_(id, dataUrl) {
  if (!/^[\w-]+$/.test(id || '')) throw new Error('ID gambar tidak valid');
  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl || '');
  if (!match) throw new Error('Format gambar tidak valid');
  const sh = getSheet_('Images', ['id', 'driveId', 'data']);
  if (findImageRow_(sh, id)) return;
  let row;
  try {
    const blob = Utilities.newBlob(Utilities.base64Decode(match[2]), match[1], id + '.jpg');
    row = [id, getFolder_().createFile(blob).getId()];
  } catch (err) {
    row = [id, ''];
    for (let i = 0; i < dataUrl.length; i += CHUNK) row.push(dataUrl.substr(i, CHUNK));
  }
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
}

function getImage_(id) {
  const found = findImageRow_(getSheet_('Images', ['id', 'driveId', 'data']), String(id));
  if (!found) return null;
  if (found.values[1]) {
    const blob = DriveApp.getFileById(found.values[1]).getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  }
  return found.values.slice(2).join('');
}
