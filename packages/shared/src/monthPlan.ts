// Target & actual satu lokasi untuk satu bulan, dengan aturan yang SAMA dengan menu Monitoring Output
// (apps/web/src/pages/monitoring + lib/siteSummary.ts). Dipakai Executive supaya angkanya tidak beda dengan Monitoring.
//
// Aturan (semuanya per line, lalu dijumlah):
// - Target/hari  = target bulanan ÷ hari kerja line (work_days di Settings → Target per line).
// - Hari kerja line = tanggal kerja yang diatur di Settings bila ada; kalau tidak, kalender lokasi (non-libur).
// - Target s/d hari ini = Target/hari × hari kerja berjalan. Hari yang sedang berjalan hanya dihitung sebesar progres jam
//   shift-nya (workProgress), bukan langsung 1 hari penuh.
// - Line bertarget = punya target bulanan DAN Target/hari > 0. Line tanpa target tidak punya plan.
// - Actual = Σ output harian dari SEMUA line aktif (termasuk yang belum bertarget), hanya hari yang punya report.
import type { ShiftConfig, ShiftScheme } from './config.js';
import { daysInMonth, formatIsoDate } from './time.js';
import { workProgress } from './workProgress.js';

const pad2 = (n: number): string => String(n).padStart(2, '0');

export interface MonthPlanLine {
  readonly line: string;
  /** Skema shift line (2 atau 3). */
  readonly scheme: number;
  /** Target bulanan; null = line tidak punya baris target bulan ini. */
  readonly monthly: number | null;
  /** Hari kerja yang tersimpan di target (pembagi Target/hari); null = hitung dari tanggal kerja line. */
  readonly workDays: number | null;
  /** Tanggal kerja yang diatur khusus untuk line ini; null/kosong = ikut kalender lokasi. */
  readonly workDates: readonly string[] | null;
  /** Output per tanggal (YYYY-MM-DD). Hanya tanggal yang punya report yang boleh ada di sini. */
  readonly output: ReadonlyMap<string, number>;
}

export interface MonthPlanInput {
  readonly year: number;
  readonly month: number;
  /** Hari libur kalender lokasi (YYYY-MM-DD). */
  readonly holidays: readonly string[];
  readonly lines: readonly MonthPlanLine[];
  /** Waktu sekarang dalam WIB (field UTC = jam dinding WIB). */
  readonly todayWib: Date;
  readonly shift: ShiftConfig;
}

export interface MonthPlan {
  /** Σ target bulanan semua line yang punya target; null bila tidak ada satu pun. */
  readonly monthlyTarget: number | null;
  /** Σ Target/hari line bertarget. */
  readonly dailyTarget: number;
  /** Target s/d hari ini (Σ Target/hari × hari kerja berjalan, pecahan); null bila tidak ada line bertarget. */
  readonly planToDate: number | null;
  /** Target s/d kemarin (hari kerja lengkap). */
  readonly planBeforeToday: number;
  /** Target hari ini (0 bila hari ini bukan hari kerja line bertarget atau di luar bulan ini). */
  readonly planToday: number;
  /** Σ output harian seluruh line s/d hari ini; null bila belum ada report. */
  readonly actual: number | null;
  /** Output hari ini (0 bila belum ada report atau di luar bulan ini). */
  readonly actualToday: number;
  /** Output total pada tanggal terakhir yang punya report. */
  readonly daily: { readonly date: string; readonly actual: number } | null;
  readonly plannedLines: number;
  /** Line aktif yang belum bertarget beserta outputnya (ikut dihitung di actual). */
  readonly unplanned: { readonly lines: number; readonly actual: number };
}

const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);

export function computeMonthPlan(input: MonthPlanInput): MonthPlan {
  const { year, month, todayWib } = input;
  const todayIso = formatIsoDate(todayWib);
  const todayInMonth = todayIso.startsWith(`${year}-${pad2(month)}-`);
  const dates = Array.from({ length: daysInMonth(year, month) }, (_, i) => `${year}-${pad2(month)}-${pad2(i + 1)}`);
  const off = new Set(input.holidays);

  const dayTotals = new Map<string, number>();
  let plannedLines = 0;
  let unplannedLines = 0;
  let unplannedActual = 0;
  let dailyTarget = 0;
  let planToDate = 0;
  let planBeforeToday = 0;
  let planToday = 0;
  const monthly: number[] = [];

  for (const l of input.lines) {
    const own = l.workDates?.length ? new Set(l.workDates) : null;
    const works = (date: string): boolean => (own ? own.has(date) : !off.has(date));
    const days = l.monthly === null ? 0 : (l.workDays ?? dates.filter(works).length);
    const perDay = l.monthly !== null && days > 0 ? l.monthly / days : null;
    const planned = l.monthly !== null && (perDay ?? 0) > 0;

    if (l.monthly !== null) monthly.push(l.monthly);
    let lineActual = 0;
    for (const [date, qty] of l.output) {
      if (date > todayIso || !date.startsWith(`${year}-${pad2(month)}-`)) continue;
      dayTotals.set(date, (dayTotals.get(date) ?? 0) + qty);
      lineActual += qty;
    }

    if (!planned || perDay === null) {
      unplannedLines += 1;
      unplannedActual += lineActual;
      continue;
    }
    plannedLines += 1;
    dailyTarget += perDay;
    const scheme: ShiftScheme = l.scheme === 3 ? 3 : 2;
    let worked = 0;
    let before = 0;
    for (const date of dates) {
      if (date > todayIso) break;
      if (!works(date)) continue;
      worked += workProgress(date, todayWib, scheme, input.shift);
      if (date < todayIso) before += 1;
    }
    planToDate += perDay * worked;
    planBeforeToday += perDay * before;
    if (todayInMonth && works(todayIso)) planToday += perDay;
  }

  const ordered = [...dayTotals.keys()].sort();
  const last = ordered.at(-1);
  return {
    monthlyTarget: monthly.length ? sum(monthly) : null,
    dailyTarget,
    planToDate: plannedLines ? planToDate : null,
    planBeforeToday,
    planToday,
    actual: ordered.length ? sum([...dayTotals.values()]) : null,
    actualToday: todayInMonth ? (dayTotals.get(todayIso) ?? 0) : 0,
    daily: last === undefined ? null : { date: last, actual: dayTotals.get(last) ?? 0 },
    plannedLines,
    unplanned: { lines: unplannedLines, actual: unplannedActual },
  };
}
