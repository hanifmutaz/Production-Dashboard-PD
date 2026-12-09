import { describe, expect, it } from 'vitest';
import {
  idleShifts,
  needsNoOutputReason,
  noOutputReasonError,
  noOutputReasonLabel,
  noOutputReasonPending,
  resolveNoOutputReasons,
  DEFAULT_NO_OUTPUT_REASONS,
  type NoOutputDay,
  type PartialShiftDay,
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

describe('alasan dari Settings', () => {
  const rows = [
    { id: 'no_order', name: 'Tidak ada order', requireNote: false, active: true },
    { id: 'audit', name: 'Audit customer', requireNote: true, active: true },
    { id: 'old', name: 'Alasan lama', requireNote: false, active: false },
  ];
  const opts = resolveNoOutputReasons(rows);

  it('belum pernah disimpan atau tidak ada baris valid → daftar bawaan', () => {
    expect(resolveNoOutputReasons(undefined)).toBe(DEFAULT_NO_OUTPUT_REASONS);
    expect(resolveNoOutputReasons([{ id: '', name: 'x' }, 7, null])).toBe(DEFAULT_NO_OUTPUT_REASONS);
  });

  it('baris rusak atau kembar dilewati; requireNote hanya true bila benar-benar true', () => {
    const r = resolveNoOutputReasons([...rows, { id: 'audit', name: 'dobel' }, { id: 'x' }, { id: 'y', name: 'Y', requireNote: 'ya' }]);
    expect(r.map((o) => o.code)).toEqual(['no_order', 'audit', 'old', 'y']);
    expect(r.find((o) => o.code === 'y')?.requireNote).toBe(false);
  });

  it('validasi memakai daftar dari Settings: wajib catatan per alasan, nonaktif ditolak', () => {
    expect(noOutputReasonError('audit', '', opts)).toMatch(/wajib/);
    expect(noOutputReasonError('audit', 'PO customer', opts)).toBeNull();
    expect(noOutputReasonError('old', '', opts)).toMatch(/dinonaktifkan/);
    expect(noOutputReasonError('maintenance', '', opts)).toMatch(/tidak dikenal/);
  });

  it('label alasan nonaktif tetap terbaca (catatan lama)', () => {
    expect(noOutputReasonLabel('old', opts)).toBe('Alasan lama');
  });
});

describe('idleShifts', () => {
  const part: PartialShiftDay = { ...base, output: 800, scheme: 2, ran: [1] };

  it('line 2 shift yang hanya Shift 1 jalan → Shift 2 butuh alasan', () => {
    expect(idleShifts(part)).toEqual([2]);
    expect(idleShifts({ ...part, ran: [2] })).toEqual([1]);
  });

  it('line 3 shift: semua shift yang tidak punya laporan', () => {
    expect(idleShifts({ ...part, scheme: 3, ran: [2] })).toEqual([1, 3]);
  });

  it('semua shift jalan, rincian tidak diketahui, atau tidak ada output sama sekali → tidak ada', () => {
    expect(idleShifts({ ...part, ran: [1, 2] })).toEqual([]);
    expect(idleShifts({ ...part, ran: null })).toEqual([]);
    expect(idleShifts({ ...part, output: null, ran: [] })).toEqual([]); // alasan seluruh hari
    expect(idleShifts({ ...part, output: 0, ran: [] })).toEqual([]);
  });

  it('hari ini, hari libur, tanpa target, atau masa depan → tidak ada', () => {
    expect(idleShifts({ ...part, day: '2026-12-03' })).toEqual([]);
    expect(idleShifts({ ...part, isWorkDay: false })).toEqual([]);
    expect(idleShifts({ ...part, target: 0 })).toEqual([]);
    expect(idleShifts({ ...part, day: '2026-12-04' })).toEqual([]);
  });
});
