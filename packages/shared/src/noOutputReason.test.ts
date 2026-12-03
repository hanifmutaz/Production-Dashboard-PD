import { describe, expect, it } from 'vitest';
import {
  needsNoOutputReason,
  noOutputReasonError,
  noOutputReasonLabel,
  noOutputReasonPending,
  type NoOutputDay,
} from './noOutputReason.js';

const base: NoOutputDay = { isWorkDay: true, day: '2026-12-01', today: '2026-12-03', target: 500, output: null };

describe('needsNoOutputReason', () => {
  it('hari kerja berjalan + ada target + tanpa laporan atau output 0 → perlu alasan', () => {
    expect(needsNoOutputReason(base)).toBe(true);
    expect(needsNoOutputReason({ ...base, output: 0 })).toBe(true);
  });

  it('output kecil (>0) tidak perlu alasan — breakdown sudah menjelaskan', () => {
    expect(needsNoOutputReason({ ...base, output: 1 })).toBe(false);
  });

  it('tanpa target, hari libur, atau tanggal masa depan → tidak perlu', () => {
    expect(needsNoOutputReason({ ...base, target: null })).toBe(false);
    expect(needsNoOutputReason({ ...base, target: 0 })).toBe(false);
    expect(needsNoOutputReason({ ...base, isWorkDay: false })).toBe(false);
    expect(needsNoOutputReason({ ...base, day: '2026-12-04' })).toBe(false);
  });
});

describe('noOutputReasonPending', () => {
  it('belum ada catatan pada hari yang sudah lewat → pending', () => {
    expect(noOutputReasonPending(base, false)).toBe(true);
  });

  it('sudah ada catatan, atau hari ini (shift mungkin belum jalan) → tidak pending', () => {
    expect(noOutputReasonPending(base, true)).toBe(false);
    expect(noOutputReasonPending({ ...base, day: '2026-12-03' }, false)).toBe(false);
  });

  it('hari yang tidak perlu alasan tidak pernah pending', () => {
    expect(noOutputReasonPending({ ...base, output: 40 }, false)).toBe(false);
  });
});

describe('noOutputReasonError', () => {
  it('kode tidak dikenal ditolak; Lainnya wajib catatan; lainnya valid tanpa catatan', () => {
    expect(noOutputReasonError('foo', '')).toMatch(/tidak dikenal/);
    expect(noOutputReasonError('other', '   ')).toMatch(/wajib/);
    expect(noOutputReasonError('other', 'Audit customer')).toBeNull();
    expect(noOutputReasonError('maintenance', '')).toBeNull();
  });

  it('label dari kode; kode asing dikembalikan apa adanya', () => {
    expect(noOutputReasonLabel('material')).toBe('Material belum datang');
    expect(noOutputReasonLabel('xyz')).toBe('xyz');
  });
});
