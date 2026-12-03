import { describe, expect, test } from 'vitest';
import { buildTargetTemplate, detectDelimiter, parseCount, parseTargetImport } from './targetImport.js';

describe('parseCount', () => {
  test('menerima bilangan bulat dan pemisah ribuan, menolak desimal bermakna', () => {
    expect(parseCount('1200000')).toBe(1200000);
    expect(parseCount('1.200.000')).toBe(1200000);
    expect(parseCount('1,200,000')).toBe(1200000);
    expect(parseCount('30000.00')).toBe(30000);
    expect(parseCount('30000,0')).toBe(30000);
    expect(parseCount('1200.5')).toBeNull();
    expect(parseCount('12a')).toBeNull();
    expect(parseCount('-5')).toBeNull();
    expect(parseCount('')).toBeNull();
  });
});

describe('detectDelimiter', () => {
  test('memilih pemisah paling sering muncul', () => {
    expect(detectDelimiter('a;b;c')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('a,b,c')).toBe(',');
  });
});

describe('parseTargetImport', () => {
  test('CSV titik koma dengan header Indonesia, kolom tak dikenal diabaikan', () => {
    const r = parseTargetImport('Line;Series;Target bulanan (pcs);Hari kerja;Catatan\nL01;GP;30.000;21;revisi\nL02;SY;45000;;');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { row: 2, line_code: 'L01', target: 30000, work_days: 21, note: 'revisi' },
      { row: 3, line_code: 'L02', target: 45000 },
    ]);
  });

  test('hasil tempel dari Excel (tab) tanpa header memakai urutan baku', () => {
    const r = parseTargetImport('L01\t30000\t20\tcatatan\nL02\t100');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { row: 1, line_code: 'L01', target: 30000, work_days: 20, note: 'catatan' },
      { row: 2, line_code: 'L02', target: 100 },
    ]);
  });

  test('baris sep=, BOM, CRLF dan sel berkutip', () => {
    const r = parseTargetImport('\uFEFFsep=;\r\nline_code;target;note\r\nL01;10;"a;b ""x"""\r\n');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ row: 3, line_code: 'L01', target: 10, note: 'a;b "x"' }]);
  });

  test('target kosong dilewati, bukan galat; duplikat dan angka salah menjadi galat per baris', () => {
    const r = parseTargetImport('line_code,target,work_days\nL01,\nL02,abc,10\nL03,5,40\nL04,7,\nL04,8,\nbad code,1,1');
    expect(r.skipped).toBe(1);
    expect(r.rows).toEqual([{ row: 5, line_code: 'L04', target: 7 }]);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 6, 7]);
  });

  test('header tak dikenal dan file kosong ditolak dengan pesan jelas', () => {
    expect(parseTargetImport('foo;bar\nx;y').errors[0]?.message).toMatch(/Header tidak dikenali/);
    expect(parseTargetImport('  \n').errors[0]?.message).toMatch(/kosong/);
  });
});

describe('buildTargetTemplate', () => {
  test('template bisa dibaca ulang oleh parser dan aman dari formula injection', () => {
    const csv = buildTargetTemplate([
      { line_code: 'L01', series: 'GP', target: 30000, work_days: 21, note: '=HYPERLINK("x")' },
      { line_code: 'L02', series: 'SY' },
    ]);
    expect(csv.startsWith('\uFEFFsep=;')).toBe(true);
    const r = parseTargetImport(csv);
    expect(r.errors).toEqual([]);
    expect(r.skipped).toBe(1);
    expect(r.rows[0]).toMatchObject({ line_code: 'L01', target: 30000, work_days: 21 });
    expect(r.rows[0]?.note?.startsWith("'=")).toBe(true);
  });
});
