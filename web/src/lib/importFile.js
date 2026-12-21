/**
 * Reads time exported from another tracker (an .xlsx or .csv report, e.g. Clockify's summary or
 * detailed report) into rows of { date: 'YYYY-MM-DD', user, project, description, seconds,
 * start: 'HH:MM' | null }. Summary reports only carry a total per day; detailed ones also carry
 * the start time. Group subtotal rows ("Day" then "Day → User" then "Day → User → Project") are
 * dropped so each bit of time is counted once.
 */

// ---------- .xlsx (a zip of XML files) ----------

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files of a zip archive, by name, read from its central directory. */
async function readZip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file is not a valid .xlsx file');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('This file is not a valid .xlsx file');
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(dataAt, dataAt + size);
    files[name] = { method, data };
  }
  return {
    async text(name) {
      const f = files[name];
      if (!f) return null;
      if (f.method === 0) return dec.decode(f.data);
      if (f.method === 8) return dec.decode(await inflateRaw(f.data));
      throw new Error('Unsupported compression in .xlsx file');
    },
  };
}

const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
const byTag = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];

function colIndex(ref) {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The first worksheet of an .xlsx file as a grid of cell values (strings or numbers). */
export async function readXlsx(buffer) {
  const zip = await readZip(buffer);
  const shared = [];
  const sst = await zip.text('xl/sharedStrings.xml');
  if (sst) for (const si of byTag(xml(sst), 'si')) shared.push(byTag(si, 't').map((t) => t.textContent).join(''));

  // The first sheet in workbook order, through the workbook's relationships.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = await zip.text('xl/workbook.xml');
  const rels = await zip.text('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = byTag(xml(wb), 'sheet')[0];
    const rid = first?.getAttribute('r:id') || first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const rel = byTag(xml(rels), 'Relationship').find((r) => r.getAttribute('Id') === rid);
    if (rel) {
      const target = rel.getAttribute('Target');
      sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    }
  }
  const sheet = await zip.text(sheetPath);
  if (!sheet) throw new Error('No worksheet found in this file');

  const grid = [];
  for (const row of byTag(xml(sheet), 'row')) {
    const cells = [];
    for (const c of byTag(row, 'c')) {
      const t = c.getAttribute('t');
      const v = byTag(c, 'v')[0]?.textContent;
      let value;
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = byTag(c, 't').map((x) => x.textContent).join('');
      else if (t === 'str' || t === 'b' || t === 'e') value = v ?? '';
      else value = v === undefined || v === '' ? '' : Number(v);
      cells[colIndex(c.getAttribute('r') || '')] = value;
    }
    grid.push(Array.from(cells, (x) => (x === undefined ? '' : x)));
  }
  return grid;
}

// ---------- .csv ----------

export function readCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------- From a grid to time rows ----------

const norm = (s) => String(s ?? '').trim().toLowerCase();
const HEADERS = {
  date: ['day', 'date', 'start date', 'tanggal'],
  user: ['user', 'member', 'employee', 'name', 'pengguna'],
  project: ['project', 'proyek'],
  description: ['description', 'task', 'note', 'deskripsi'],
  start: ['start time', 'jam mulai'],
  end: ['end time', 'jam selesai'],
  duration: ['total time', 'duration (decimal)', 'time (decimal)', 'duration (h)', 'duration', 'time (h)', 'time', 'durasi'],
};

function findColumns(header) {
  const cols = {};
  const h = header.map(norm);
  for (const [key, names] of Object.entries(HEADERS)) {
    for (const name of names) {
      const i = h.indexOf(name);
      if (i >= 0 && !Object.values(cols).includes(i)) { cols[key] = i; break; }
    }
  }
  return cols;
}

const pad = (n) => String(n).padStart(2, '0');

/** Excel day serial → 'YYYY-MM-DD'. */
function serialDate(n) {
  const d = new Date(Math.round((n - 25569) * 86400000));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function parseDate(v, dayFirst) {
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialDate(v) : null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [day, month] = dayFirst ? [a, b] : [b, a];
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${m[3]}-${pad(month)}-${pad(day)}`;
  }
  return null;
}

/** 'HH:MM' from "09:30", "9:30 AM", "09:30:15" or an Excel time fraction. */
function parseClock(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') {
    const mins = Math.round((v % 1) * 1440) % 1440;
    return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  const m = String(v).trim().match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (/^p/i.test(m[3]) ? 12 : 0);
  return h < 24 ? `${pad(h)}:${m[2]}` : null;
}

/** Seconds from "1:23:45", "12:30", "1.5" (hours, with a decimal header) or an Excel day fraction. */
function parseDuration(v, hoursHeader) {
  if (typeof v === 'number') return Math.round(hoursHeader ? v * 3600 : v * 86400);
  const s = String(v).trim();
  if (!s) return 0;
  const hms = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3] || 0);
  const num = Number(s.replace(',', '.'));
  if (Number.isFinite(num)) return Math.round(hoursHeader ? num * 3600 : num * 86400);
  const words = s.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?/i);
  return words ? Number(words[1] || 0) * 3600 + Number(words[2] || 0) * 60 + Number(words[3] || 0) : 0;
}

export function gridToRows(grid) {
  const headerAt = grid.findIndex((r) => {
    const cols = findColumns(r);
    return cols.date !== undefined && cols.duration !== undefined;
  });
  if (headerAt < 0) throw new Error('Could not find the header row: the file needs a date column (Day / Date / Start Date) and a duration column (Total time / Duration).');
  const cols = findColumns(grid[headerAt]);
  const hoursHeader = /decimal/.test(norm(grid[headerAt][cols.duration]));
  const body = grid.slice(headerAt + 1);
  const cell = (r, key) => (cols[key] === undefined ? '' : r[cols[key]] ?? '');

  // dd/mm/yyyy when any date's first number cannot be a month.
  const dayFirst = body.some((r) => {
    const m = String(cell(r, 'date')).match(/^(\d{1,2})[/.-]\d{1,2}[/.-]\d{4}/);
    return m && Number(m[1]) > 12;
  });

  // Grouping columns in a summary report: rows with fewer of them filled are subtotals.
  const groups = ['date', 'user', 'project'].filter((k) => cols[k] !== undefined);
  const depth = (r) => groups.filter((k) => String(cell(r, k)).trim() !== '').length;
  const detailed = cols.start !== undefined;
  const rows = [];
  for (let i = 0; i < body.length; i++) {
    const r = body[i];
    const date = parseDate(cell(r, 'date'), dayFirst);
    if (!date) continue; // blank lines, "Total"
    if (!detailed) {
      const next = body[i + 1];
      if (next && parseDate(cell(next, 'date'), dayFirst) === date && depth(next) > depth(r)) continue;
    }
    const seconds = parseDuration(cell(r, 'duration'), hoursHeader);
    if (seconds <= 0) continue;
    rows.push({
      date,
      user: String(cell(r, 'user')).trim(),
      project: String(cell(r, 'project')).trim(),
      description: String(cell(r, 'description')).trim(),
      seconds,
      start: detailed ? parseClock(cell(r, 'start')) : null,
    });
  }
  if (!rows.length) throw new Error('No time found in this file.');
  return rows;
}

/** Reads a File (.xlsx or .csv) into time rows. */
export async function readTimeFile(file) {
  const isCsv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
  const grid = isCsv ? readCsv(await file.text()) : await readXlsx(await file.arrayBuffer());
  return gridToRows(grid);
}
