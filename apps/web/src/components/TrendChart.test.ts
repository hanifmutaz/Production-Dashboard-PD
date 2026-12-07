import { describe, expect, it } from 'vitest';
import { compactNumber, niceScale } from './TrendChart';

describe('niceScale', () => {
  it('memberi skala bulat yang selalu menutup nilai maksimum', () => {
    for (const max of [1, 7, 53110, 316996, 1250000, 0.8]) {
      const { top, step } = niceScale(max);
      expect(top).toBeGreaterThanOrEqual(max);
      expect(top).toBeCloseTo(step * 4, 6);
    }
  });
  it('semua nol: sumbu tetap valid dan tidak nol', () => {
    expect(niceScale(0).top).toBeGreaterThan(0);
  });
  it('tidak melonjak jauh di atas maksimum', () => {
    expect(niceScale(53110).top).toBeLessThanOrEqual(53110 * 1.6);
  });
});

describe('compactNumber', () => {
  it('meringkas label sumbu', () => {
    expect(compactNumber(0)).toBe('0');
    expect(compactNumber(850)).toBe('850');
    expect(compactNumber(20000)).toBe('20 rb');
    expect(compactNumber(1250000)).toBe('1,3 jt');
  });
});
