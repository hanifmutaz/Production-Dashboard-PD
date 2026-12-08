import { describe, expect, it } from 'vitest';
import {
  buildFxTemplate,
  buildPriceTemplate,
  normalizeCurrency,
  parseDate,
  parseDecimal,
  parseFxImport,
  parseMonth,
  parsePriceImport,
} from './salesImport.js';

const D = { currency: 'JPY', effectiveFrom: '2026-11-01' };

describe('parseDecimal', () => {
  it('menerima format Excel Indonesia dan Inggris', () => {
    expect(parseDecimal('12')).toBe(12);
    expect(parseDecimal('12,5')).toBe(12.5);
    expect(parseDecimal('12.5')).toBe(12.5);
    expect(parseDecimal('0,0095')).toBe(0.0095);
    expect(parseDecimal('0.350')).toBe(0.35); // 0 di depan: jelas desimal
    expect(parseDecimal('1.234,56')).toBe(1234.56);
    expect(parseDecimal('1,234.56')).toBe(1234.56);
    expect(parseDecimal('1.234.567')).toBe(1234567);
    expect(parseDecimal('Rp 1.500,00')).toBe(1500);
    expect(parseDecimal('¥12')).toBe(12);
  });
  it('menolak angka ambigu dan teks bukan angka', () => {
    expect(parseDecimal('1.234')).toBe('ambiguous');
    expect(parseDecimal('156,123')).toBe('ambiguous');
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('1.2.3')).toBeNull();
    expect(parseDecimal('-5')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
  it('dotIsDecimal: angka bertitik 3 digit dibaca desimal, yang jelas tidak berubah', () => {
    const o = { dotIsDecimal: true };
    expect(parseDecimal('30.548', o)).toBe(30.548);
    expect(parseDecimal('252.768', o)).toBe(252.768);
    expect(parseDecimal('156,123', o)).toBe(156123); // koma = ribuan
    expect(parseDecimal('12.5', o)).toBe(12.5);
    expect(parseDecimal('1,234.567', o)).toBe(1234.567);
    expect(parseDecimal('1.234.567', o)).toBe(1234567);
    expect(parseDecimal('abc', o)).toBeNull();
  });
});

describe('parseDate / parseMonth / normalizeCurrency', () => {
  it('tanggal valid kalender dalam beberapa format', () => {
    expect(parseDate('2026-11-05')).toBe('2026-11-05');
    expect(parseDate('5/11/2026')).toBe('2026-11-05');
    expect(parseDate('05-11-2026')).toBe('2026-11-05');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('2026-13-01')).toBeNull();
    expect(parseDate('besok')).toBeNull();
  });
  it('bulan', () => {
    expect(parseMonth('2026-11')).toEqual({ year: 2026, month: 11 });
    expect(parseMonth('11/2026')).toEqual({ year: 2026, month: 11 });
    expect(parseMonth('Nov 2026')).toEqual({ year: 2026, month: 11 });
    expect(parseMonth('Des 2026')).toEqual({ year: 2026, month: 12 });
    expect(parseMonth('2026-13')).toBeNull();
  });
  it('mata uang', () => {
    expect(normalizeCurrency('yen')).toBe('JPY');
    expect(normalizeCurrency('Rp')).toBe('IDR');
    expect(normalizeCurrency('usd')).toBe('USD');
    expect(normalizeCurrency('dolar')).toBeNull();
  });
});

describe('parsePriceImport', () => {
  it('header dikenali (CSV titik koma dari Excel Indonesia), default mata uang dan tanggal diisi', () => {
    const r = parsePriceImport(
      'sep=;\r\ncl_no;nama_produk;harga;mata_uang;berlaku_mulai\r\nA-1;Konektor;12,5;;\r\nB-2;Housing;1.500,00;idr;5/11/2026\r\n',
      D,
    );
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { row: 3, clNo: 'A-1', currency: 'JPY', price: 12.5, effectiveFrom: '2026-11-01' },
      { row: 4, clNo: 'B-2', currency: 'IDR', price: 1500, effectiveFrom: '2026-11-05' },
    ]);
  });
  it('tempel dari Excel (tab) tanpa header: urutan cl_no, harga, mata uang, tanggal', () => {
    const r = parsePriceImport('A-1\t10\tJPY\t2026-01-01\nB-2\t5', D);
    expect(r.rows.map((x) => [x.clNo, x.price, x.currency, x.effectiveFrom])).toEqual([
      ['A-1', 10, 'JPY', '2026-01-01'],
      ['B-2', 5, 'JPY', '2026-11-01'],
    ]);
  });
  it('harga kosong dilewati (template terisi sebagian), bukan error', () => {
    const r = parsePriceImport('cl_no;harga\nA-1;\nB-2;7', D);
    expect(r.skipped).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.errors).toEqual([]);
  });
  it('galat per baris dengan nomor baris: harga ambigu/≤0, mata uang, tanggal, duplikat', () => {
    const r = parsePriceImport('cl_no;harga;mata_uang;berlaku_mulai\nA;1.234;;\nB;0;;\nC;5;dolar;\nD;5;;31/02/2026\nE;5;;\nE;6;;\n;5;;', D);
    expect(r.rows.map((x) => x.clNo)).toEqual(['E']);
    expect(r.errors.map((e) => e.row)).toEqual([2, 3, 4, 5, 7, 8]);
    expect(r.errors[0]?.message).toContain('ambigu');
    expect(r.errors[4]?.message).toContain('lebih dari sekali');
  });
  it('dotIsDecimal: harga yen bertitik 3 digit masuk sebagai desimal; harga 0 tetap ditolak', () => {
    const csv = 'cl_no;harga\n541-0235-0 01;30.548\n540-0057-8 69;50.644\n497-6266-0 00;0\n140-0020-0 00;11.664';
    const off = parsePriceImport(csv, D);
    expect(off.rows.map((x) => x.clNo)).toEqual([]);
    expect(off.errors.map((e) => e.row)).toEqual([2, 3, 4, 5]);
    const on = parsePriceImport(csv, { ...D, dotIsDecimal: true });
    expect(on.rows.map((x) => [x.clNo, x.price])).toEqual([
      ['541-0235-0 01', 30.548],
      ['540-0057-8 69', 50.644],
      ['140-0020-0 00', 11.664],
    ]);
    expect(on.errors.map((e) => e.row)).toEqual([4]);
    expect(on.errors[0]?.message).toContain('lebih dari 0');
  });
  it('header tidak dikenali ditolak; file kosong ditolak', () => {
    expect(parsePriceImport('foo;bar\n1;2', D).errors[0]?.message).toContain('Header tidak dikenali');
    expect(parsePriceImport('   \n', D).errors[0]?.message).toBe('File kosong.');
  });
  it('template dibaca ulang tanpa galat dan tanpa baris (belum ada harga)', () => {
    const t = buildPriceTemplate(
      [
        { clNo: 'A-1', name: '=CMD()' },
        { clNo: 'B;2', name: 'x' },
      ],
      D,
    );
    expect(t).toContain("'=CMD()");
    const r = parsePriceImport(t, D);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([]);
    expect(r.skipped).toBe(2);
  });
});

describe('parseFxImport', () => {
  it('kurs per bulan dari berbagai format bulan', () => {
    const r = parseFxImport('mata_uang;bulan;kurs\nIDR;2026-11;0,0095\nidr;12/2026;0.0096\nUSD;Nov 2026;155,5');
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.currency, x.year, x.month, x.rateToJpy])).toEqual([
      ['IDR', 2026, 11, 0.0095],
      ['IDR', 2026, 12, 0.0096],
      ['USD', 2026, 11, 155.5],
    ]);
  });
  it('JPY ditolak, kurs kosong dilewati, duplikat dan nol ditolak', () => {
    const r = parseFxImport('mata_uang;bulan;kurs\nJPY;2026-11;1\nIDR;2026-11;\nIDR;2026-10;0\nIDR;2026-09;0,01\nIDR;2026-09;0,02');
    expect(r.skipped).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.row)).toEqual([2, 4, 6]);
  });
  it('template kurs dibaca ulang utuh (3 desimal tidak jadi ambigu)', () => {
    const t = buildFxTemplate(
      'USD',
      2026,
      new Map([
        [11, 156.123],
        [12, 155.5],
      ]),
    );
    const r = parseFxImport(t);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.month, x.rateToJpy])).toEqual([
      [11, 156.123],
      [12, 155.5],
    ]);
    expect(r.skipped).toBe(10);
  });
});
