import { describe, expect, it } from 'vitest';
import { carryWorkDates, formatDateRanges, normalizeWorkDates } from './executive.js';

describe('normalizeWorkDates', () => {
  it('membuang tanggal di luar bulan, tidak valid, dan duplikat, lalu mengurutkan', () => {
    expect(normalizeWorkDates(2026, 12, ['2026-12-28', '2026-12-26', '2026-12-28', '2026-11-30', '2026-12-32', 'abc'])).toEqual([
      '2026-12-26',
      '2026-12-28',
    ]);
  });
});

describe('carryWorkDates', () => {
  it('menyalin berdasarkan nomor hari ke bulan tujuan', () => {
    expect(carryWorkDates(['2026-11-25', '2026-11-26', '2026-11-30'], 2026, 12)).toEqual(['2026-12-25', '2026-12-26', '2026-12-30']);
  });
  it('membuang hari yang tidak ada di bulan tujuan (31 → bulan 30 hari, Februari)', () => {
    expect(carryWorkDates(['2026-12-30', '2026-12-31'], 2027, 2)).toEqual([]);
    expect(carryWorkDates(['2026-12-29', '2026-12-31'], 2028, 2)).toEqual(['2028-02-29']);
  });
  it('mengabaikan tanggal tidak valid', () => {
    expect(carryWorkDates(['x', '2026-11-10'], 2026, 12)).toEqual(['2026-12-10']);
  });
});

describe('formatDateRanges', () => {
  it('meringkas hari berurutan menjadi rentang', () => {
    expect(formatDateRanges(['2026-12-29', '2026-12-30', '2026-12-31'])).toBe('29–31');
    expect(formatDateRanges(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-08', '2026-12-29', '2026-12-30'])).toBe('1–3, 8, 29–30');
  });
  it('kosong = string kosong; duplikat dan tidak valid diabaikan', () => {
    expect(formatDateRanges([])).toBe('');
    expect(formatDateRanges(['2026-12-05', '2026-12-05', 'x'])).toBe('5');
  });
});
