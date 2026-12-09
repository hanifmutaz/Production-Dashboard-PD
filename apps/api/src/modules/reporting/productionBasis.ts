import type { ProductionBasis } from '@v3/shared';
import type { DetailRow } from './conmasRepository.js';

export function reportBasis(row: DetailRow): ProductionBasis {
  const n = row.num;
  const two = row.shift?.toLowerCase().includes('2 shift');
  const three = row.shift?.toLowerCase().includes('3 shift');
  const actual = n.output_actual ?? 0;
  const effectiveMin = n.jam_efektif ?? 0;
  return {
    actual,
    effectiveMin,
    targetMin: n.jam_target ?? 0,
    // OQ-002: reject in-process = M107 saja (P027/P028 bukan reject in-process).
    reject: n.reject_m107 ?? 0,
    performanceMinutes: (n.performance ?? 0) * effectiveMin,
    oeeMinutes: (n.oee ?? 0) * effectiveMin,
    runMin: (actual * (row.products[0]?.actual ?? 0)) / 60,
    shiftMin: two ? 480 : three ? 420 : 0,
    dayMin: two ? 720 : three ? 420 : 0,
    noOrderMin: two ? 180 : 0,
    stopMin:
      (n.stoptime_machine ?? 0) +
      (n.stoptime_man ?? 0) +
      (n.stoptime_material ?? 0) +
      (n.stoptime_method ?? 0) +
      (n.stoptime_other ?? 0) +
      (n.change_point ?? 0),
  };
}
