import { expect, it } from 'vitest';
import { productionKpi } from './productionReport.js';

// DataInput filtered to HRS, October 2026 (29 reports); expectations from Dashboard KPI.
it('matches the HRS October workbook totals', () => {
  const result = productionKpi({
    actual: 51345,
    reject: 82,
    targetMin: 12414,
    effectiveMin: 11016,
    performanceMinutes: 785715,
    oeeMinutes: 737466,
    runMin: 8749.783333333333,
    shiftMin: 13740,
    dayMin: 19980,
    noOrderMin: 4680,
    stopMin: 2060,
  });
  expect(result.oee).toBeCloseTo(63.19157257967536, 9);
  expect(result.availability).toBeCloseTo(88.73852102465, 9);
  expect(result.performance).toBeCloseTo(71.32489106754, 9);
  expect(result.quality).toBeCloseTo(99.840296036615, 9);
  expect(result.ppm).toBeCloseTo(1597.03963384945, 9);
  expect(result.sogo).toBeCloseTo(43.792709376, 8);
  expect(result.shugyo).toBeCloseTo(57.18812636, 7);
  expect(result.kikai).toBeCloseTo(66.0859768, 6);
});
