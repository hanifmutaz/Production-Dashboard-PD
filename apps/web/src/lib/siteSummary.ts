// Ringkasan KPI Monitoring Output per Line (kartu KPI + tabel "KPI per Lokasi").
// Fungsi murni supaya rumusnya bisa dites tanpa merender halaman.

export interface SummaryRow {
  readonly line: string;
  readonly site: string;
  /** Target bulanan; null = line belum punya target. */
  readonly monthly: number | null;
  /** Target/hari (target bulanan ÷ hari kerja); null = tanpa target. */
  readonly dailyTarget: number | null;
  /** Target berjalan s/d hari ini (dailyTarget × hari kerja berjalan); dipakai untuk menentukan line "bertarget". */
  readonly toDate: number | null;
  /** Selisih actual − target berjalan per line; null = belum ada data. */
  readonly gap: number | null;
}

export interface SummaryContext<R extends SummaryRow = SummaryRow> {
  /** Tanggal batas data (hari ini), 1-based. */
  readonly cutoffDay: number;
  /** Jumlah hari kerja lokasi dari tgl 1 s/d `day`, memakai kalender kerja lokasi tsb. */
  readonly elapsedWork: (day: number, site: string) => number;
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

/** Line bertarget: punya target bulanan dan target berjalan > 0. */
export const isPlanned = (r: SummaryRow): boolean => r.monthly !== null && (r.toDate ?? 0) > 0;

export function summarizeRows<R extends SummaryRow>(list: readonly R[], ctx: SummaryContext<R>): Summary {
  const withPlan = list.filter(isPlanned);

  // Output Plan = Σ Target/hari × hari kerja berjalan. Dikali per lokasi karena kalender libur tiap lokasi beda.
  const dailyBySite = new Map<string, number>();
  for (const r of withPlan) dailyBySite.set(r.site, (dailyBySite.get(r.site) ?? 0) + (r.dailyTarget ?? 0));
  const plan = withPlan.length ? sum([...dailyBySite].map(([site, perDay]) => perDay * ctx.elapsedWork(ctx.cutoffDay, site))) : null;

  // Output Actual = Σ Total Output harian (tgl 1 s/d hari ini), hanya line bertarget agar sebanding dengan Plan.
  const dayTotals: number[] = [];
  for (let day = 1; day <= ctx.cutoffDay; day += 1) {
    const v = withPlan.map((r) => ctx.dailyOutput(r, day)).filter((x): x is number => x !== null);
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
