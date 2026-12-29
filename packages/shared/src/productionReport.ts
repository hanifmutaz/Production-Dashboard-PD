// Additive components from DataInput. Ratios are evaluated after combining reports.
export const emptyBasis = () => ({
  actual: 0,
  reject: 0,
  targetMin: 0,
  effectiveMin: 0,
  performanceMinutes: 0,
  oeeMinutes: 0,
  runMin: 0,
  shiftMin: 0,
  dayMin: 0,
  noOrderMin: 0,
  stopMin: 0,
});
export type ProductionBasis = ReturnType<typeof emptyBasis>;

export function combineProduction(rows: readonly ProductionBasis[]): ProductionBasis {
  const total = emptyBasis();
  for (const row of rows) {
    for (const key of Object.keys(total) as (keyof ProductionBasis)[]) total[key] += row[key];
  }
  return total;
}

export function productionKpi(b: ProductionBasis) {
  // Dashboard KPI uses IFERROR(...,0), Daily Shift Output uses IFERROR(...,"").
  const pct = (value: number, base: number) => (base ? (100 * value) / base : 0);
  const shiftPct = (value: number, base: number) => (base ? (100 * value) / base : null);
  const availability = pct(b.effectiveMin, b.targetMin);
  const performance = pct(b.performanceMinutes, b.effectiveMin) / 100;
  const quality = pct(b.actual - b.reject, b.actual);
  const bekidoritsu = shiftPct(b.runMin, b.shiftMin);
  const shiftAvailability = shiftPct(b.shiftMin - b.stopMin, b.shiftMin);
  const shiftQuality = shiftPct(b.actual - b.reject, b.actual);
  return {
    availability,
    performance,
    quality,
    bekidoritsu,
    shiftAvailability,
    shiftQuality,
    shiftOee:
      bekidoritsu === null || shiftAvailability === null || shiftQuality === null
        ? null
        : (bekidoritsu * shiftAvailability * shiftQuality) / 10000,
    oee: (availability * performance * quality) / 10000,
    rankingOee: b.effectiveMin ? b.oeeMinutes / b.effectiveMin : 0,
    ppm: b.actual ? (b.reject * 1000000) / b.actual : 0,
    sogo: pct(b.runMin, b.dayMin),
    shugyo: pct(b.runMin, b.dayMin - b.noOrderMin),
    kikai: pct(b.runMin, b.dayMin - b.noOrderMin - b.stopMin),
  };
}

/** % stoptime = menit stoptime ÷ menit shift (480/420 per report), dasar yang sama dengan shiftAvailability. */
export function stoptimePct(b: Pick<ProductionBasis, 'stopMin' | 'shiftMin'>): number | null {
  return b.shiftMin > 0 ? (100 * b.stopMin) / b.shiftMin : null;
}
