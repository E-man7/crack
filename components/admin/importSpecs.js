// CSV parsing and the three import types (students, teachers, fees).
//
// Schools keep their lists in Excel: "File → Save As → CSV" gives a file this
// reads. Header names are matched loosely ("Admission No", "ADM NO", "adm_no"
// all mean adm_no), the delimiter may be comma or semicolon, and an Excel BOM
// is ignored.
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

/** Parse CSV text into an array of string arrays (handles quotes and newlines in cells). */
export function parseCsvRows(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const IMPORT_TYPES = {
  students: {
    label: 'Students',
    icon: 'account-school',
    rpc: 'import_students',
    max: 5000,
    columns: [
      { key: 'adm_no', label: 'Admission No', required: true, aliases: ['adm no', 'admission no', 'admission number', 'adm', 'adm number', 'admno', 'reg no'] },
      { key: 'name', label: 'Full name', required: true, aliases: ['name', 'student name', 'full name', 'learner name', 'names'] },
      { key: 'class', label: 'Class', required: true, aliases: ['class', 'grade', 'form', 'stream', 'class stream'] },
      { key: 'parent_name', label: 'Parent name', aliases: ['parent name', 'parent', 'guardian', 'guardian name'] },
      { key: 'parent_phone', label: 'Parent phone', aliases: ['parent phone', 'phone', 'guardian phone', 'parent contact', 'contact'] },
      { key: 'parent_email', label: 'Parent email', aliases: ['parent email', 'email', 'guardian email'] },
      { key: 'pickup_point', label: 'Pickup point', aliases: ['pickup point', 'pickup', 'bus stop'] },
      { key: 'drop_off_point', label: 'Drop-off point', aliases: ['drop off point', 'dropoff', 'drop off'] },
    ],
    sample: [
      ['1001', 'Achieng Mary Otieno', '7A', 'John Otieno', '0712345678', 'john@example.com', 'Kasarani Stage', 'Kasarani Stage'],
      ['1002', 'Brian Kamau', '8B', 'Grace Wanjiku', '0722000111', '', '', ''],
    ],
  },
  teachers: {
    label: 'Teachers',
    icon: 'human-male-board',
    rpc: 'import_teachers',
    max: 2000,
    columns: [
      { key: 'tsc_number', label: 'TSC Number', required: true, aliases: ['tsc number', 'tsc no', 'tsc', 'staff no', 'staff number'] },
      { key: 'name', label: 'Full name', required: true, aliases: ['name', 'teacher name', 'full name', 'names'] },
      { key: 'subjects', label: 'Subjects', aliases: ['subjects', 'subject', 'teaching subjects'] },
      { key: 'class_teacher', label: 'Class teacher of', aliases: ['class teacher', 'class teacher of', 'class'] },
      { key: 'max_lessons_per_day', label: 'Max lessons per day', aliases: ['max lessons per day', 'max lessons', 'lessons per day'] },
    ],
    sample: [
      ['TSC123456', 'Jane Wambui', 'math; science', '7A', '6'],
      ['TSC654321', 'Peter Omondi', 'english; kiswahili', '', '7'],
    ],
  },
  fees: {
    label: 'Fees',
    icon: 'cash-multiple',
    rpc: 'import_fees',
    max: 5000,
    needsTerm: true,
    columns: [
      { key: 'adm_no', label: 'Admission No', required: true, aliases: ['adm no', 'admission no', 'admission number', 'adm', 'admno'] },
      { key: 'total_fees', label: 'Total fees', required: true, aliases: ['total fees', 'total', 'fees', 'amount billed', 'billed', 'fee'] },
      { key: 'paid_fees', label: 'Paid so far', aliases: ['paid fees', 'paid', 'amount paid', 'paid so far'] },
    ],
    sample: [
      ['1001', '42000', '21000'],
      ['1002', '38000', '0'],
    ],
  },
};

/** Match file headers to the type's columns. Returns { map: {key: index}, missing: [labels], unknown: [headers] }. */
export function matchHeaders(spec, headers) {
  const map = {};
  const used = new Set();
  spec.columns.forEach((col) => {
    const names = [norm(col.key), norm(col.label), ...col.aliases.map(norm)];
    const idx = headers.findIndex((h, i) => !used.has(i) && names.includes(norm(h)));
    if (idx >= 0) { map[col.key] = idx; used.add(idx); }
  });
  return {
    map,
    missing: spec.columns.filter((c) => c.required && map[c.key] == null).map((c) => c.label),
    unknown: headers.filter((h, i) => !used.has(i) && String(h).trim() !== ''),
  };
}

/** Turn parsed rows into objects + per-row problems found before sending. */
export function buildRows(spec, rows) {
  const [headers = [], ...data] = rows;
  const { map, missing, unknown } = matchHeaders(spec, headers);
  const objects = data.map((r) => {
    const o = {};
    Object.entries(map).forEach(([key, idx]) => { o[key] = String(r[idx] ?? '').trim(); });
    return o;
  });
  const problems = [];
  const seen = new Map();
  const idKey = spec.columns[0].key;
  objects.forEach((o, i) => {
    const missingCols = spec.columns.filter((c) => c.required && !o[c.key]).map((c) => c.label);
    if (missingCols.length) problems.push({ row: i + 1, message: `Missing ${missingCols.join(', ')}` });
    const id = (o[idKey] || '').toUpperCase();
    if (id) {
      if (seen.has(id)) problems.push({ row: i + 1, message: `Same ${spec.columns[0].label} as row ${seen.get(id)}` });
      else seen.set(id, i + 1);
    }
    if (spec === IMPORT_TYPES.fees) {
      ['total_fees', 'paid_fees'].forEach((k) => {
        if (o[k] && !/^[\d,.\s]+$/.test(o[k])) problems.push({ row: i + 1, message: `${k === 'total_fees' ? 'Total fees' : 'Paid'} is not a number` });
      });
    }
  });
  return { headers, objects, missing, unknown, problems };
}

/** Let the user pick a CSV file and return { name, text }, or null if cancelled. */
export async function pickCsvFile() {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if (/\.xlsx?$/i.test(asset.name || '')) {
    throw new Error('That is an Excel file. In Excel choose File → Save As → "CSV (Comma delimited)", then pick the .csv file.');
  }
  let text;
  if (Platform.OS === 'web') {
    text = asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text();
  } else {
    text = await FileSystem.readAsStringAsync(asset.uri);
  }
  return { name: asset.name || 'file.csv', text };
}
