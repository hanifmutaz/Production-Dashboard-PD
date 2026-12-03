// Ringkasan KPI Monitoring Output per Line (kartu KPI + tabel "KPI per Lokasi").
// Fungsi murni supaya rumusnya bisa dites tanpa merender halaman.

export interface SummaryRow {
  readonly line: string;
  readonly site: string;
  /** Target bulanan; null = line belum punya target. */
  readonly monthly: number | null;
  /** Target/hari (target bulanan ÷ hari kerja); null = tanpa target. */
  readonly dailyTarget: number | null;
  /** Selisih actual − target berjalan per line; null = belum ada data. */
  readonly gap: number | null;
}

export interface SummaryContext<R extends SummaryRow = SummaryRow> {
  /** Tanggal batas data (hari ini), 1-based. */
  readonly cutoffDay: number;
  /**
   * Hari kerja berjalan untuk line tsb (boleh pecahan): hari kerja penuh yang sudah lewat + progres jam kerja
   * hari yang sedang berjalan, menurut jam shift lokasi line itu.
   */
  readonly workedDays: (row: R) => number;
  /** Output satu line pada satu tanggal; null = belum ada report. Sama dengan sel tabel Target vs Actual. */
  readonly dailyOutput: (row: R, day: number) => number | null;
}

export interface Summary {
  readonly actual: number | null;
  readonly plan: number | null;
  readonly gap: number | null;
  readonly behind: number;
  readonly measured: number;
}

const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);

/** Line bertarget: punya target bulanan dan Target/hari > 0. */
export const isPlanned = (r: SummaryRow): boolean => r.monthly !== null && (r.dailyTarget ?? 0) > 0;

export function summarizeRows<R extends SummaryRow>(list: readonly R[], ctx: SummaryContext<R>): Summary {
  const withPlan = list.filter(isPlanned);

  // Output Plan = Σ Target/hari × hari kerja berjalan. Hari yang sedang berjalan hanya terhitung sebesar
  // progres jam kerjanya (mis. Target/hari 1.000 di tengah jam kerja = 500), per lokasi dan skema shift line.
  const plan = withPlan.length ? sum(withPlan.map((r) => (r.dailyTarget ?? 0) * ctx.workedDays(r))) : null;

  // Output Actual = Σ Total Output harian (tgl 1 s/d hari ini) dari SEMUA line di daftar, sama dengan baris
  // footer "Total Output" tabel Target vs Actual (termasuk line yang belum punya target).
  const dayTotals: number[] = [];
  for (let day = 1; day <= ctx.cutoffDay; day += 1) {
    const v = list.map((r) => ctx.dailyOutput(r, day)).filter((x): x is number => x !== null);
    if (v.length) dayTotals.push(sum(v));
  }
  const actual = dayTotals.length ? sum(dayTotals) : null;

  const measured = withPlan.filter((r) => r.gap !== null);
  return {
    actual,
    plan,
    gap: actual !== null && plan !== null ? actual - plan : null,
    behind: measured.filter((r) => (r.gap ?? 0) < 0).length,
    measured: measured.length,
  };
}
