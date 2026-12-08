// Impor harga dan kurs Sales dari CSV/TSV atau hasil tempel dari Excel. Fungsi murni (tanpa DB): dipakai web untuk
// pratinjau cepat dan diuji tanpa DB. Server tetap memvalidasi ulang setiap baris; klien tidak dipercaya.
import { detectDelimiter, splitCells } from './targetImport.js';

export const SALES_IMPORT_MAX_ROWS = 1000;
export const SALES_IMPORT_MAX_PRICE = 1_000_000_000_000;
export const SALES_IMPORT_MAX_RATE = 1_000_000_000;

export interface ImportError {
  readonly row: number;
  readonly message: string;
}

export interface PriceImportRow {
  /** Nomor baris di file (1-based, header dihitung). */
  readonly row: number;
  readonly clNo: string;
  readonly currency: string;
  readonly price: number;
  readonly effectiveFrom: string;
}

export interface FxImportRow {
  readonly row: number;
  readonly currency: string;
  readonly year: number;
  readonly month: number;
  readonly rateToJpy: number;
}

export interface ImportParse<T> {
  readonly rows: readonly T[];
  readonly errors: readonly ImportError[];
  /** Baris dengan harga/kurs kosong: sengaja dilewati (template berisi semua produk, tidak semuanya diisi). */
  readonly skipped: number;
}

const normalizeHeader = (cell: string): string =>
  cell
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** CL No: 1–60 karakter tanpa karakter kontrol (sel sudah di-trim). */
function isClNo(s: string): boolean {
  if (s.length < 1 || s.length > 60) return false;
  for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) < 32) return false;
  return true;
}

/** Mata uang: "yen"/"¥" → JPY, "rp"/"rupiah" → IDR, selain itu harus kode 3 huruf. null = tidak valid. */
export function normalizeCurrency(text: string): string | null {
  const s = text.trim().toUpperCase().replace(/\./g, '');
  if (s === 'YEN' || s === '¥' || s === 'JPY') return 'JPY';
  if (s === 'RP' || s === 'RUPIAH' || s === 'IDR') return 'IDR';
  return /^[A-Z]{3}$/.test(s) ? s : null;
}

/**
 * Bilangan desimal positif dari teks Excel Indonesia/Inggris: "12,5", "12.5", "1.234,56", "1,234.56", "¥12", "Rp 1.500,00".
 * Angka ambigu seperti "1.234" (ribuan atau desimal?) ditolak, supaya salah baca tidak tersimpan diam-diam.
 * Mengembalikan 'ambiguous' untuk kasus itu dan null untuk teks yang bukan angka.
 * Dengan `dotIsDecimal` (file yang konsisten bergaya Inggris: titik = desimal, koma = ribuan), angka yang tadinya
 * ambigu dibaca tegas: "30.548" → 30,548 dan "156,123" → 156123. Angka yang sudah jelas tidak berubah.
 */
export function parseDecimal(text: string, opts: { readonly dotIsDecimal?: boolean } = {}): number | 'ambiguous' | null {
  const s = text.replace(/\s+/g, '').replace(/^(?:¥|rp|jpy|idr)/i, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;
  if (dots === 0 && commas === 0) return Number(s);
  if (dots > 0 && commas > 0) {
    const decimalSep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const thousandSep = decimalSep === '.' ? ',' : '.';
    if (s.split(decimalSep).length !== 2) return null;
    const normalized = s.split(thousandSep).join('').replace(decimalSep, '.');
    return /^\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : null;
  }
  const sep = dots > 0 ? '.' : ',';
  const parts = s.split(sep);
  if (parts.length > 2) {
    // "1.234.567" → ribuan; hanya sah bila semua kelompok setelah yang pertama tepat 3 digit.
    return parts.slice(1).every((p) => p.length === 3) ? Number(parts.join('')) : null;
  }
  const [intPart = '', frac = ''] = parts;
  if (frac.length === 3 && intPart.length >= 1 && intPart.length <= 3 && intPart !== '0') {
    if (!opts.dotIsDecimal) return 'ambiguous';
    return Number(sep === '.' ? `${intPart}.${frac}` : `${intPart}${frac}`);
  }
  return /^\d+$/.test(intPart) && /^\d+$/.test(frac) ? Number(`${intPart}.${frac}`) : null;
}

/** Tanggal: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY → YYYY-MM-DD (valid di kalender), selain itu null. */
export function parseDate(text: string): string | null {
  const s = text.trim();
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  mei: 5,
  may: 5,
  jun: 6,
  jul: 7,
  agu: 8,
  aug: 8,
  ags: 8,
  sep: 9,
  okt: 10,
  oct: 10,
  nov: 11,
  des: 12,
  dec: 12,
};

/** Bulan: 2026-11, 2026/11, 11/2026, "Nov 2026" → {year, month}. */
export function parseMonth(text: string): { year: number; month: number } | null {
  const s = text.trim().toLowerCase();
  let hit = /^(\d{4})[-/](\d{1,2})$/.exec(s);
  let year: number, month: number;
  if (hit) [year, month] = [Number(hit[1]), Number(hit[2])];
  else if ((hit = /^(\d{1,2})[-/](\d{4})$/.exec(s))) [month, year] = [Number(hit[1]), Number(hit[2])];
  else if ((hit = /^([a-z]{3,9})[\s-]+(\d{4})$/.exec(s)) && MONTHS[(hit[1] ?? '').slice(0, 3)])
    [month, year] = [MONTHS[(hit[1] ?? '').slice(0, 3)] as number, Number(hit[2])];
  else return null;
  return month >= 1 && month <= 12 && year >= 2000 && year <= 2100 ? { year, month } : null;
}

type PriceColumn = 'cl_no' | 'price' | 'currency' | 'effective_from' | 'ignore';

const PRICE_ALIASES: Readonly<Record<string, PriceColumn>> = {
  cl_no: 'cl_no',
  clno: 'cl_no',
  cl: 'cl_no',
  kode_produk: 'cl_no',
  kode: 'cl_no',
  product_code: 'cl_no',
  part_no: 'cl_no',
  harga: 'price',
  harga_pcs: 'price',
  harga_per_pcs: 'price',
  price: 'price',
  unit_price: 'price',
  price_pcs: 'price',
  mata_uang: 'currency',
  currency: 'currency',
  curr: 'currency',
  cur: 'currency',
  valuta: 'currency',
  berlaku_mulai: 'effective_from',
  effective_from: 'effective_from',
  effective: 'effective_from',
  mulai: 'effective_from',
  tgl_berlaku: 'effective_from',
  tanggal_berlaku: 'effective_from',
  tanggal: 'effective_from',
  nama: 'ignore',
  nama_produk: 'ignore',
  produk: 'ignore',
  product: 'ignore',
  name: 'ignore',
  series: 'ignore',
  keterangan: 'ignore',
};
const PRICE_DEFAULT_ORDER: readonly PriceColumn[] = ['cl_no', 'price', 'currency', 'effective_from'];

function splitLines(input: string): { text: string; no: number }[] {
  const lines = input
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((text, i) => ({ text, no: i + 1 }))
    .filter((l) => l.text.trim() !== '');
  // Baris "sep=;" ditulis Excel/template agar kolom terbaca benar di semua pengaturan regional.
  if (lines[0] && /^sep=.$/i.test(lines[0].text.trim())) lines.shift();
  return lines;
}

export interface PriceImportDefaults {
  /** Dipakai untuk baris tanpa kolom/isi mata uang. */
  readonly currency: string;
  /** Dipakai untuk baris tanpa kolom/isi tanggal berlaku (YYYY-MM-DD). */
  readonly effectiveFrom: string;
  /** Titik = desimal (mis. "30.548" yen = 30,548). Tanpa ini angka bertitik 3 digit ditolak sebagai ambigu. */
  readonly dotIsDecimal?: boolean;
}

export function parsePriceImport(input: string, defaults: PriceImportDefaults): ImportParse<PriceImportRow> {
  const rows: PriceImportRow[] = [];
  const errors: ImportError[] = [];
  let skipped = 0;
  const lines = splitLines(input);
  const first = lines[0];
  if (!first) return { rows, errors: [{ row: 1, message: 'File kosong.' }], skipped };
  const delimiter = detectDelimiter(first.text);
  const firstCells = splitCells(first.text, delimiter);
  const mapped = firstCells.map((c) => PRICE_ALIASES[normalizeHeader(c)]);
  let order: readonly PriceColumn[];
  let body = lines;
  if (mapped.includes('cl_no') && mapped.includes('price')) {
    order = mapped.map((c) => c ?? 'ignore');
    body = lines.slice(1);
  } else if (firstCells.length >= 2 && parseDecimal(firstCells[1] ?? '') !== null) {
    order = PRICE_DEFAULT_ORDER;
  } else {
    return {
      rows,
      errors: [{ row: first.no, message: 'Header tidak dikenali. Gunakan kolom: cl_no, harga, mata_uang, berlaku_mulai.' }],
      skipped,
    };
  }

  const seen = new Set<string>();
  for (const { text, no } of body) {
    if (rows.length + errors.length >= SALES_IMPORT_MAX_ROWS + 50) {
      errors.push({ row: no, message: `Terlalu banyak baris (maksimal ${SALES_IMPORT_MAX_ROWS} per impor).` });
      break;
    }
    const cells = splitCells(text, delimiter);
    const get = (col: PriceColumn): string => cells[order.indexOf(col)]?.trim() ?? '';
    const clNo = get('cl_no');
    if (!isClNo(clNo)) {
      errors.push({ row: no, message: clNo ? `CL No "${clNo}" tidak valid (maksimal 60 karakter).` : 'CL No kosong.' });
      continue;
    }
    const rawPrice = get('price');
    if (rawPrice === '') {
      skipped++;
      continue;
    }
    const price = parseDecimal(rawPrice, { dotIsDecimal: defaults.dotIsDecimal === true });
    if (price === 'ambiguous') {
      errors.push({
        row: no,
        message: `Harga ${clNo} "${rawPrice}" ambigu (ribuan atau desimal). Tulis tanpa pemisah ribuan, mis. 1234, atau desimal dengan digit selain 3, atau centang "Titik = desimal".`,
      });
      continue;
    }
    if (price === null || !(price > 0) || price > SALES_IMPORT_MAX_PRICE) {
      errors.push({ row: no, message: `Harga ${clNo} "${rawPrice}" harus angka lebih dari 0.` });
      continue;
    }
    const rawCur = get('currency');
    const currency = rawCur === '' ? normalizeCurrency(defaults.currency) : normalizeCurrency(rawCur);
    if (!currency) {
      errors.push({
        row: no,
        message: `Mata uang ${clNo} "${rawCur || defaults.currency}" tidak valid (pakai kode 3 huruf, mis. JPY atau IDR).`,
      });
      continue;
    }
    const rawDate = get('effective_from');
    const effectiveFrom = rawDate === '' ? defaults.effectiveFrom : parseDate(rawDate);
    if (!effectiveFrom || parseDate(effectiveFrom) !== effectiveFrom) {
      errors.push({
        row: no,
        message: `Tanggal berlaku ${clNo} "${rawDate || defaults.effectiveFrom}" tidak valid (pakai YYYY-MM-DD atau DD/MM/YYYY).`,
      });
      continue;
    }
    const key = `${clNo}|${effectiveFrom}`;
    if (seen.has(key)) {
      errors.push({ row: no, message: `${clNo} dengan tanggal berlaku ${effectiveFrom} muncul lebih dari sekali.` });
      continue;
    }
    seen.add(key);
    rows.push({ row: no, clNo, currency, price, effectiveFrom });
  }
  if (rows.length > SALES_IMPORT_MAX_ROWS)
    errors.push({ row: 0, message: `Terlalu banyak baris (maksimal ${SALES_IMPORT_MAX_ROWS} per impor).` });
  return { rows, errors, skipped };
}

type FxColumn = 'currency' | 'month' | 'rate' | 'ignore';

const FX_ALIASES: Readonly<Record<string, FxColumn>> = {
  mata_uang: 'currency',
  currency: 'currency',
  curr: 'currency',
  cur: 'currency',
  valuta: 'currency',
  bulan: 'month',
  month: 'month',
  periode: 'month',
  period: 'month',
  kurs: 'rate',
  rate: 'rate',
  kurs_ke_yen: 'rate',
  rate_to_jpy: 'rate',
  jpy: 'rate',
  yen: 'rate',
  keterangan: 'ignore',
  catatan: 'ignore',
  note: 'ignore',
};
const FX_DEFAULT_ORDER: readonly FxColumn[] = ['currency', 'month', 'rate'];

export function parseFxImport(input: string): ImportParse<FxImportRow> {
  const rows: FxImportRow[] = [];
  const errors: ImportError[] = [];
  let skipped = 0;
  const lines = splitLines(input);
  const first = lines[0];
  if (!first) return { rows, errors: [{ row: 1, message: 'File kosong.' }], skipped };
  const delimiter = detectDelimiter(first.text);
  const firstCells = splitCells(first.text, delimiter);
  const mapped = firstCells.map((c) => FX_ALIASES[normalizeHeader(c)]);
  let order: readonly FxColumn[];
  let body = lines;
  if (mapped.includes('currency') && mapped.includes('month') && mapped.includes('rate')) {
    order = mapped.map((c) => c ?? 'ignore');
    body = lines.slice(1);
  } else if (firstCells.length >= 3 && parseMonth(firstCells[1] ?? '') !== null) {
    order = FX_DEFAULT_ORDER;
  } else {
    return { rows, errors: [{ row: first.no, message: 'Header tidak dikenali. Gunakan kolom: mata_uang, bulan, kurs.' }], skipped };
  }

  const seen = new Set<string>();
  for (const { text, no } of body) {
    if (rows.length + errors.length >= SALES_IMPORT_MAX_ROWS + 50) {
      errors.push({ row: no, message: `Terlalu banyak baris (maksimal ${SALES_IMPORT_MAX_ROWS} per impor).` });
      break;
    }
    const cells = splitCells(text, delimiter);
    const get = (col: FxColumn): string => cells[order.indexOf(col)]?.trim() ?? '';
    const rawCur = get('currency');
    const currency = normalizeCurrency(rawCur);
    if (!currency || currency === 'JPY') {
      errors.push({
        row: no,
        message: currency === 'JPY' ? 'JPY adalah mata uang dasar (selalu 1), tidak perlu kurs.' : `Mata uang "${rawCur}" tidak valid.`,
      });
      continue;
    }
    const rawMonth = get('month');
    const ym = parseMonth(rawMonth);
    if (!ym) {
      errors.push({ row: no, message: `Bulan "${rawMonth}" tidak valid (pakai YYYY-MM atau MM/YYYY).` });
      continue;
    }
    const rawRate = get('rate');
    if (rawRate === '') {
      skipped++;
      continue;
    }
    const rate = parseDecimal(rawRate);
    if (rate === 'ambiguous') {
      errors.push({
        row: no,
        message: `Kurs ${currency} ${rawMonth} "${rawRate}" ambigu (ribuan atau desimal). Tulis dengan desimal yang jelas, mis. 0,0095.`,
      });
      continue;
    }
    if (rate === null || !(rate > 0) || rate > SALES_IMPORT_MAX_RATE) {
      errors.push({ row: no, message: `Kurs ${currency} ${rawMonth} "${rawRate}" harus angka lebih dari 0.` });
      continue;
    }
    const key = `${currency}|${ym.year}-${ym.month}`;
    if (seen.has(key)) {
      errors.push({ row: no, message: `Kurs ${currency} ${ym.year}-${String(ym.month).padStart(2, '0')} muncul lebih dari sekali.` });
      continue;
    }
    seen.add(key);
    rows.push({ row: no, currency, year: ym.year, month: ym.month, rateToJpy: rate });
  }
  if (rows.length > SALES_IMPORT_MAX_ROWS)
    errors.push({ row: 0, message: `Terlalu banyak baris (maksimal ${SALES_IMPORT_MAX_ROWS} per impor).` });
  return { rows, errors, skipped };
}

const csvCell = (v: string | number | undefined): string => {
  const s = v === undefined ? '' : String(v);
  // Cegah formula injection saat dibuka di Excel; kutip bila mengandung pemisah.
  const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? "'" + s : s;
  return /[;"\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};

/** Template harga: produk yang perlu harga sudah terisi (CL No + nama), kolom harga dikosongkan untuk diisi. */
export function buildPriceTemplate(
  products: readonly { clNo: string; name?: string | undefined }[],
  defaults: PriceImportDefaults,
): string {
  const out = ['sep=;', 'cl_no;nama_produk;harga;mata_uang;berlaku_mulai'];
  for (const p of products) out.push([p.clNo, p.name, '', defaults.currency, defaults.effectiveFrom].map(csvCell).join(';'));
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}

/** Template kurs: satu baris per bulan untuk satu tahun; kurs yang sudah ada terisi, sisanya kosong. */
export function buildFxTemplate(currency: string, year: number, existing: ReadonlyMap<number, number>): string {
  const out = ['sep=;', 'mata_uang;bulan;kurs'];
  // Tepat 3 desimal (mis. 156.123) ambigu dengan pemisah ribuan saat dibaca ulang: pad jadi 4 desimal.
  const rate = (v: number | undefined): string | undefined =>
    v === undefined ? undefined : /^\d+\.\d{3}$/.test(String(v)) ? `${v}0` : String(v);
  for (let m = 1; m <= 12; m += 1)
    out.push([currency, `${year}-${String(m).padStart(2, '0')}`, rate(existing.get(m))].map(csvCell).join(';'));
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}
