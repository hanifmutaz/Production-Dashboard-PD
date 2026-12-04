import { describe, expect, it } from 'vitest';
import { summarizeCycleTime } from './cycleTime.js';

describe('summarizeCycleTime', () => {
  it('satu produk: SWI, Actual, dan gap persen', () => {
    const r = summarizeCycleTime([{ name: 'A', qty: 900, swi: 6, actual: 6.8 }]);
    expect(r).toMatchObject({ swi: 6, actual: 6.8, gapPct: 13.3, slow: true });
  });

  it('Actual lebih cepat dari SWI → gap negatif, tidak slow', () => {
    const r = summarizeCycleTime([{ name: 'A', qty: 100, swi: 6, actual: 5.4 }]);
    expect(r).toMatchObject({ gapPct: -10, slow: false });
  });

  it('beberapa produk: rata-rata berbobot qty (waktu per pcs), bukan rata-rata biasa', () => {
    const r = summarizeCycleTime([
      { name: 'A', qty: 900, swi: 6, actual: 6 },
      { name: 'B', qty: 100, swi: 10, actual: 20 },
    ]);
    expect(r.swi).toBe(6.4); // (900×6 + 100×10) / 1000
    expect(r.actual).toBe(7.4); // (900×6 + 100×20) / 1000
  });

  it('tanpa qty sama sekali: rata-rata biasa, data tidak dibuang', () => {
    const r = summarizeCycleTime([
      { name: 'A', qty: null, swi: 6, actual: 7 },
      { name: 'B', qty: 0, swi: 8, actual: 9 },
    ]);
    expect(r).toMatchObject({ swi: 7, actual: 8 });
  });

  it('slot tanpa nilai CT diabaikan; nilai 0 dianggap kosong', () => {
    const r = summarizeCycleTime([
      { name: 'A', qty: 500, swi: 6, actual: 0 },
      { name: 'B', qty: 500, swi: null, actual: null },
    ]);
    expect(r).toMatchObject({ swi: 6, actual: null, gapPct: null, slow: false });
    expect(r.slots).toHaveLength(1);
  });

  it('kosong → semua null', () => {
    expect(summarizeCycleTime([])).toMatchObject({ swi: null, actual: null, gapPct: null, slow: false });
  });
});
