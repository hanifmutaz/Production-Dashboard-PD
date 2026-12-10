// Impor target bulanan per line dari CSV/TSV (atau hasil tempel dari Excel). Fungsi murni: dipakai web (pratinjau)
// dan diuji tanpa DB. Server tetap memvalidasi ulang semua baris, karena klien tidak dipercaya.
//
// Kolom tanggal_kerja berisi nomor tanggal di bulan yang dipilih, mis. "1–5, 8, 25–31" (sama dengan popup
// "Atur tanggal"). Bila diisi, hari kerja = jumlah tanggal itu. Target 0 = line sengaja tidak punya target bulan ini.
import { formatDateRanges } from './executive.js';
import { daysInMonth } from './time.js';

export const TARGET_IMPORT_MAX_ROWS = 500;
export const TARGET_IMPORT_MAX_TARGET = 1_000_000_000;
export const TARGET_IMPORT_MAX_NOTE = 130;

export interface TargetImportRow {
  /** Nomor baris di file (1-based, header dihitung) untuk pesan galat. */
  readonly row: number;
  readonly line_code: string;
  readonly target: number;
  readonly work_days?: number;
  /** Tanggal kerja (YYYY-MM-DD) di bulan impor; hanya ada bila kolom tanggal_kerja diisi. */
  readonly work_dates?: readonly string[];
  readonly note?: string;
}

export interface TargetImportPeriod {
  readonly year: number;
  readonly month: number;
}

export interface TargetImportError {
  readonly row: number;
  readonly message: string;
}

export interface TargetImportParse {
  readonly rows: readonly TargetImportRow[];
  readonly errors: readonly TargetImportError[];
  /** Baris dengan target kosong: sengaja dilewati (template berisi semua line, tidak semuanya diisi). */
  readonly skipped: number;
}

type Column = 'line_code' | 'target' | 'work_days' | 'work_dates' | 'note' | 'ignore';

const HEADER_ALIASES: Readonly<Record<string, Column>> = {
  line: 'line_code',
  line_code: 'line_code',
  linecode: 'line_code',
  kode_line: 'line_code',
  kode: 'line_code',
  target: 'target',
  target_bulanan: 'target',
  target_bulanan_pcs: 'target',
  plan: 'target',
  plan_bulanan: 'target',
  work_days: 'work_days',
  workdays: 'work_days',
  hari_kerja: 'work_days',
  hari: 'work_days',
  days: 'work_days',
  tanggal_kerja: 'work_dates',
  tgl_kerja: 'work_dates',
  tanggal: 'work_dates',
  tgl: 'work_dates',
  work_dates: 'work_dates',
  workdates: 'work_dates',
  dates: 'work_dates',
  note: 'note',
  catatan: 'note',
  keterangan: 'note',
  series: 'ignore',
  produk: 'ignore',
  product: 'ignore',
  nama: 'ignore',
  name: 'ignore',
};

const DEFAULT_ORDER: readonly Column[] = ['line_code', 'target', 'work_days', 'note'];
const LINE_CODE = /^[A-Za-z0-9_-]{1,40}$/;

function normalizeHeader(cell: string): string {
  return cell
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Pilih pemisah dari baris pertama. Excel Indonesia menyimpan CSV dengan ';', hasil tempel dari Excel memakai tab. */
export function detectDelimiter(line: string): string {
  const count = (ch: string): number => line.split(ch).length - 1;
  const best = [
    ['\t', count('\t')],
    [';', count(';')],
    [',', count(',')],
  ] as const;
  return best.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** Pemisah kolom dengan dukungan tanda kutip ("a;b", "" sebagai kutip literal). Tanpa baris baru di dalam sel. */
export function splitCells(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === delimiter) {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/**
 * Bilangan bulat dari teks. Menerima "1200000", "1.200.000", "1,200,000" dan "1200000.00".
 * Menolak desimal bermakna ("1200.5") dan teks lain, agar salah ketik tidak tersimpan diam-diam.
 */
export function parseCount(text: string): number | null {
  const s = text.replace(/\s+/g, '');
  if (/^\d+$/.test(s)) return Number(s);
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  const whole = /^(\d+)[.,]0+$/.exec(s);
  return whole ? Number(whole[1]) : null;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * Daftar tanggal kerja dari teks: "1–5, 8, 25–31", "1-5 8", "1 sd 5", "1..5" atau tanggal lengkap "2026-12-08".
 * Mengembalikan YYYY-MM-DD unik & terurut, atau pesan galat. Teks kosong = [] (pemanggil memutuskan artinya).
 */
export function parseWorkDates(text: string, period: TargetImportPeriod): string[] | string {
  const last = daysInMonth(period.year, period.month);
  const prefix = `${period.year}-${pad2(period.month)}-`;
  const days = new Set<number>();
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/\s*(?:s\/d|sd|sampai|\.\.|[-–—~])\s*(?=\d)/g, '-');
  if (cleaned === '') return [];
  for (const token of cleaned.split(/[\s,;/]+/).filter(Boolean)) {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(token);
    if (iso) {
      if (`${iso[1]}-${iso[2]}-` !== prefix) return `Tanggal ${token} di luar bulan ${prefix.slice(0, 7)}.`;
      const d = Number(iso[3]);
      if (d < 1 || d > last) return `Tanggal ${token} tidak ada.`;
      days.add(d);
      continue;
    }
    const range = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(token);
    if (!range) {
      // Excel suka mengubah "1-5" menjadi tanggal (mis. "01-Mei" / "5/1/2026") saat file dibuka lalu disimpan.
      return /[a-z]/.test(token)
        ? `Tanggal kerja "${text.trim()}" tidak dikenali (mungkin diubah Excel jadi tanggal). Tulis seperti 1–5, 8 atau 1 sd 5.`
        : `Tanggal kerja "${text.trim()}" tidak dikenali. Tulis seperti 1–5, 8, 25–31.`;
    }
    const from = Number(range[1]);
    const to = range[2] === undefined ? from : Number(range[2]);
    if (from < 1 || to > last || from > to) return `Tanggal kerja "${token}" di luar 1–${last} atau terbalik.`;
    for (let d = from; d <= to; d += 1) days.add(d);
  }
  return [...days].sort((a, b) => a - b).map((d) => prefix + pad2(d));
}

/**
 * @param period bulan impor; wajib agar kolom tanggal_kerja bisa dibaca (nomor tanggal → YYYY-MM-DD).
 */
export function parseTargetImport(input: string, period?: TargetImportPeriod): TargetImportParse {
  const errors: TargetImportError[] = [];
  const rows: TargetImportRow[] = [];
  let skipped = 0;
  const lines = input
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((text, i) => ({ text, no: i + 1 }))
    .filter((l) => l.text.trim() !== '');
  // Baris "sep=;" ditulis Excel/template agar kolom terbaca benar di semua pengaturan regional.
  if (lines[0] && /^sep=.$/i.test(lines[0].text.trim())) lines.shift();
  const first = lines[0];
  if (!first) return { rows, errors: [{ row: 1, message: 'File kosong.' }], skipped };

  const delimiter = detectDelimiter(first.text);
  const firstCells = splitCells(first.text, delimiter);
  const mapped = firstCells.map((c) => HEADER_ALIASES[normalizeHeader(c)]);
  let order: readonly Column[];
  let body = lines;
  if (mapped.includes('line_code') && mapped.includes('target')) {
    order = mapped.map((c) => c ?? 'ignore');
    body = lines.slice(1);
  } else if (firstCells.length >= 2 && parseCount(firstCells[1] ?? '') !== null) {
    order = DEFAULT_ORDER;
  } else {
    return {
      rows,
      errors: [{ row: first.no, message: 'Header tidak dikenali. Gunakan kolom: line_code, target, tanggal_kerja, note.' }],
      skipped,
    };
  }

  const seen = new Set<string>();
  for (const { text, no } of body) {
    if (rows.length + errors.length >= TARGET_IMPORT_MAX_ROWS + 50) {
      errors.push({ row: no, message: `Terlalu banyak baris (maksimal ${TARGET_IMPORT_MAX_ROWS}).` });
      break;
    }
    const cells = splitCells(text, delimiter);
    const get = (col: Column): string => cells[order.indexOf(col)]?.trim() ?? '';
    const code = get('line_code');
    if (!LINE_CODE.test(code)) {
      errors.push({ row: no, message: code ? `Kode line "${code}" tidak valid (hanya huruf, angka, _ dan -).` : 'Kode line kosong.' });
      continue;
    }
    if (seen.has(code)) {
      errors.push({ row: no, message: `Line ${code} muncul lebih dari sekali.` });
      continue;
    }
    seen.add(code);
    const rawTarget = get('target');
    if (rawTarget === '') {
      skipped++;
      continue;
    }
    const target = parseCount(rawTarget);
    if (target === null || target > TARGET_IMPORT_MAX_TARGET) {
      errors.push({
        row: no,
        message: `Target ${code} "${rawTarget}" harus bilangan bulat 0–${TARGET_IMPORT_MAX_TARGET.toLocaleString('en-US')}.`,
      });
      continue;
    }
    const rawDays = get('work_days');
    let work_days: number | undefined;
    if (rawDays !== '') {
      const d = parseCount(rawDays);
      if (d === null || d < 1 || d > 31) {
        errors.push({ row: no, message: `Hari kerja ${code} "${rawDays}" harus antara 1 dan 31.` });
        continue;
      }
      work_days = d;
    }
    const rawDates = order.includes('work_dates') ? get('work_dates') : '';
    let work_dates: string[] | undefined;
    if (rawDates !== '') {
      if (!period) {
        errors.push({ row: no, message: 'Bulan impor belum dipilih, tanggal kerja tidak bisa dibaca.' });
        continue;
      }
      const parsed = parseWorkDates(rawDates, period);
      if (typeof parsed === 'string') {
        errors.push({ row: no, message: `${code}: ${parsed}` });
        continue;
      }
      if (work_days !== undefined && work_days !== parsed.length) {
        errors.push({
          row: no,
          message: `${code}: hari kerja ${work_days} tidak sama dengan jumlah tanggal kerja (${parsed.length}). Kosongkan salah satu.`,
        });
        continue;
      }
      work_dates = parsed;
      work_days = parsed.length;
    }
    const note = get('note');
    if (note.length > TARGET_IMPORT_MAX_NOTE) {
      errors.push({ row: no, message: `Catatan ${code} terlalu panjang (maksimal ${TARGET_IMPORT_MAX_NOTE} karakter).` });
      continue;
    }
    rows.push({
      row: no,
      line_code: code,
      target,
      ...(work_days !== undefined ? { work_days } : {}),
      ...(work_dates !== undefined ? { work_dates } : {}),
      ...(note ? { note } : {}),
    });
  }
  if (rows.length > TARGET_IMPORT_MAX_ROWS) errors.push({ row: 0, message: `Terlalu banyak baris (maksimal ${TARGET_IMPORT_MAX_ROWS}).` });
  return { rows, errors, skipped };
}

export interface TargetTemplateLine {
  readonly line_code: string;
  readonly series: string;
  readonly target?: number | undefined;
  /** Dipakai hanya untuk data lama yang belum punya tanggal kerja. */
  readonly work_days?: number | undefined;
  /** Tanggal kerja (YYYY-MM-DD); ditulis sebagai rentang nomor tanggal, mis. "1–5, 8". */
  readonly work_dates?: readonly string[] | undefined;
  readonly note?: string | undefined;
}

/**
 * Template CSV: semua line di lokasi, target & tanggal kerja yang sudah ada terisi. Dibuka rapi di Excel (BOM + "sep=;").
 * Rentang memakai en dash ("1–5") supaya Excel tidak mengubahnya menjadi tanggal.
 */
export function buildTargetTemplate(lines: readonly TargetTemplateLine[]): string {
  const cell = (v: string | number | undefined): string => {
    const s = v === undefined ? '' : String(v);
    // Cegah formula injection saat dibuka di Excel; kutip bila mengandung pemisah.
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? "'" + s : s;
    return /[;"\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  const out = ['sep=;', 'line_code;series;target;tanggal_kerja;work_days;note'];
  for (const l of lines) {
    const dates = l.work_dates?.length ? formatDateRanges(l.work_dates) : undefined;
    // work_days hanya untuk data lama tanpa tanggal; bila tanggal ada, hari kerja dihitung dari tanggal.
    const days = dates === undefined ? l.work_days : undefined;
    out.push([l.line_code, l.series, l.target, dates, days, l.note].map(cell).join(';'));
  }
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}
