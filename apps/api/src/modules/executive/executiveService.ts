// Executive (LOGIC_SPEC §5). Actual internal = output_actual bulanan dari sumber yang sama dengan Master Hub.
// SGP/Systech = on_hold selama SUBCONT_ENABLED=false: tanpa request keluar dan tanpa angka 0 palsu.
import {
  computeMonthPlan,
  DEFAULT_SHIFT_CONFIG,
  type ShiftConfig,
  type MonthPlanLine,
  daysInMonth,
  defaultHolidays,
  elapsedWorkingDays,
  round2,
  formatIsoDate,
  normalizeHolidays,
  sumAchievements,
  sumSplitAchievements,
  toWib,
  workingDays,
  type Achievement,
  type SourceStatus,
  type SplitAchievement,
  type Tempat,
  TEMPAT_LIST,
} from '@v3/shared';
import type { Queryable } from '../../db/pool.js';
import type { ReportingService } from '../reporting/reportingService.js';

const pad2 = (n: number): string => String(n).padStart(2, '0');

export interface LocationAchievement {
  readonly tempat: Tempat;
  readonly status: SourceStatus;
  readonly target: number | null;
  readonly targetVersion: number | null;
  readonly workingDays: number;
  readonly elapsedWorkingDays: number;
  readonly holidays: readonly string[];
  readonly calendarVersion: number | null;
  /** Pencapaian bulan berjalan (perilaku lama, target hari ini dihitung penuh). */
  readonly achievement: Achievement | null;
  /** OQ-014: s/d kemarin (hari lengkap) + progres hari ini dipisah. */
  readonly split: SplitAchievement | null;
  /** Actual bulanan (ada walau target belum diisi); null bila lokasi On Hold. */
  readonly actual: number | null;
  /** Actual harian terakhir yang punya data di bulan ini (kolom "Actual Harian" mockup). */
  readonly daily: { readonly date: string; readonly actual: number } | null;
  /** Line aktif yang belum bertarget bulan ini; outputnya tetap ikut di actual (sama seperti Monitoring). */
  readonly unplanned: { readonly lines: number; readonly actual: number };
}

export class ExecutiveService {
  private readonly cache = new Map<string, { at: number; value: number }>();

  constructor(
    private readonly db: Queryable,
    private readonly reporting: ReportingService,
    private readonly opts: {
      subcontEnabled: boolean;
      cacheSec: number;
      clock?: () => number;
      /** Jam shift efektif lokasi (env + Settings → Shift); bawaan = DEFAULT_SHIFT_CONFIG. */
      shiftOf?: (site: Tempat) => Promise<ShiftConfig>;
    },
  ) {}

  private now(): number {
    return (this.opts.clock ?? Date.now)();
  }

  async getCalendar(tempat: Tempat, year: number, month: number): Promise<{ holidays: string[]; version: number | null }> {
    const { rows } = await this.db.query(
      `SELECT holidays, version FROM calendar_exceptions WHERE location = $1 AND year = $2 AND month = $3`,
      [tempat, year, month],
    );
    const r = rows[0];
    if (!r) return { holidays: defaultHolidays(year, month), version: null };
    const raw = Array.isArray(r['holidays']) ? (r['holidays'] as unknown[]).map(String) : [];
    return { holidays: normalizeHolidays(year, month, raw), version: Number(r['version']) };
  }

  /**
   * Target bulanan lokasi = Σ target per line (line_targets) milik line aktif di lokasi itu.
   * Tidak ada input manual per lokasi; null bila belum ada satu pun line yang punya target bulan tsb.
   */
  async getTarget(tempat: Tempat, year: number, month: number): Promise<{ target: number; version: null } | null> {
    const { rows } = await this.db.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(t.target), 0) AS total
         FROM line_targets t JOIN lines l ON l.line_code = t.line_code
        WHERE l.location = $1 AND l.active = true AND t.year = $2 AND t.month = $3`,
      [tempat, year, month],
    );
    const r = rows[0];
    return r && Number(r['n']) > 0 ? { target: Number(r['total']), version: null } : null;
  }

  /** Actual bulanan internal dengan cache singkat (default 30 detik, sama dengan dashboard lama). */
  async monthlyActual(year: number, month: number, site: Tempat = 'internal'): Promise<number | null> {
    const key = `${site}-${year}-${month}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.opts.cacheSec * 1000) return hit.value;
    const start = `${year}-${pad2(month)}-01`;
    const end = `${year}-${pad2(month)}-${pad2(daysInMonth(year, month))}`;
    if ((await this.reporting.statusOfSite(site, start, end)) !== 'ok') return null;
    const summary = await (await this.reporting.forSite(site)).rangeSummary(start, end, site);
    if (site !== 'internal' && !summary.hasData) return null;
    this.cache.set(key, { at: this.now(), value: summary.output_actual });
    return summary.output_actual;
  }

  /** Baris target per line bulan itu (line aktif di lokasi tsb), kunci = line_code. */
  private async lineTargets(tempat: Tempat, year: number, month: number) {
    const { rows } = await this.db.query(
      `SELECT t.line_code, t.target, t.work_days, t.work_dates
         FROM line_targets t JOIN lines l ON l.line_code = t.line_code
        WHERE l.location = $1 AND l.active = true AND t.year = $2 AND t.month = $3`,
      [tempat, year, month],
    );
    return new Map(
      rows.map((r) => {
        const dates = Array.isArray(r['work_dates']) ? (r['work_dates'] as unknown[]).map(String) : [];
        return [String(r['line_code']), { target: Number(r['target']), workDays: Number(r['work_days']), dates }] as const;
      }),
    );
  }

  /**
   * Pencapaian bulan itu per lokasi dengan aturan yang SAMA dengan menu Monitoring Output
   * (lihat computeMonthPlan): target/hari per line, tanggal kerja per line, progres jam shift hari berjalan,
   * actual dari semua line aktif.
   */
  async month(year: number, month: number, scope: readonly string[] = TEMPAT_LIST) {
    const today = toWib(this.now());
    const locations: LocationAchievement[] = [];
    const todayIso = formatIsoDate(today);
    for (const tempat of TEMPAT_LIST.filter((t) => scope.includes(t))) {
      const ym = year + '-' + pad2(month);
      const monthEnd = `${ym}-${pad2(daysInMonth(year, month))}`;
      const status = await this.reporting.statusOfSite(tempat, ym + '-01', monthEnd);
      const cal = await this.getCalendar(tempat, year, month);
      const wd = workingDays(year, month, cal.holidays);
      const ewd = elapsedWorkingDays(year, month, cal.holidays, today);
      let achievement: Achievement | null = null;
      let split: SplitAchievement | null = null;
      let daily: { date: string; actual: number } | null = null;
      let monthActual: number | null = null;
      let target: number | null = null;
      let unplanned = { lines: 0, actual: 0 };
      if (status === 'ok') {
        const end = monthEnd < todayIso ? monthEnd : todayIso;
        const targets = await this.lineTargets(tempat, year, month);
        let planLines: MonthPlanLine[] = [];
        if (`${ym}-01` <= end) {
          const reporting = await this.reporting.forSite(tempat);
          const metrics = await reporting.lineMetrics(`${ym}-01`, end, { location: tempat, perDay: true });
          const outputs = new Map<string, Map<string, number>>();
          for (const r of metrics.rows) {
            if (!r.date || r.reports <= 0) continue;
            const m = outputs.get(r.line) ?? new Map<string, number>();
            m.set(r.date, (m.get(r.date) ?? 0) + r.actual);
            outputs.set(r.line, m);
          }
          planLines = metrics.lines.map((l) => {
            const t = targets.get(l.line_code);
            return {
              line: l.line_code,
              scheme: l.shift_scheme,
              monthly: t ? t.target : null,
              workDays: t ? t.workDays : null,
              workDates: t && t.dates.length ? t.dates : null,
              output: outputs.get(l.line_code) ?? new Map<string, number>(),
            };
          });
        }
        const shift = this.opts.shiftOf ? await this.opts.shiftOf(tempat) : DEFAULT_SHIFT_CONFIG;
        const plan = computeMonthPlan({ year, month, holidays: cal.holidays, lines: planLines, todayWib: today, shift });
        target = plan.monthlyTarget;
        monthActual = plan.actual;
        daily = plan.daily;
        unplanned = plan.unplanned;
        // Subcont tanpa data sama sekali dianggap belum tersambung, bukan 0.
        if (tempat !== 'internal' && plan.actual === null) monthActual = null;
        if (target !== null && monthActual !== null) {
          const toDate = round2(plan.planToDate ?? 0);
          achievement = {
            target,
            actual: monthActual,
            dailyTarget: plan.dailyTarget,
            targetHariIni: toDate,
            gap: monthActual - target,
            gapHariIni: monthActual - toDate,
            achievementPct: target > 0 ? Math.round((monthActual / target) * 1000) / 10 : 0,
            achievementHariIniPct: toDate > 0 ? Math.round((monthActual / toDate) * 1000) / 10 : 0,
          };
          const before = round2(plan.planBeforeToday);
          const actualBefore = monthActual - plan.actualToday;
          const pctOrNull = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
          const todayInMonth = todayIso.startsWith(`${ym}-`);
          split = {
            untilYesterday: { target: before, actual: actualBefore, gap: actualBefore - before, pct: pctOrNull(actualBefore, before) },
            today: todayInMonth
              ? {
                  isWorkingDay: plan.planToday > 0,
                  target: round2(plan.planToday),
                  actual: plan.actualToday,
                  pct: pctOrNull(plan.actualToday, round2(plan.planToday)),
                }
              : null,
          };
        }
      }
      locations.push({
        tempat,
        status,
        target,
        targetVersion: null,
        workingDays: wd,
        elapsedWorkingDays: ewd,
        holidays: cal.holidays,
        calendarVersion: cal.version,
        achievement,
        split,
        actual: monthActual,
        daily,
        unplanned,
      });
    }
    const available = locations.flatMap((l) => (l.achievement ? [l.achievement] : []));
    const splits = locations.flatMap((l) => (l.split ? [l.split] : []));
    return {
      year,
      month,
      locations,
      // Total = jumlah lokasi yang datanya tersedia; lokasi On Hold tidak dihitung sebagai 0.
      total: available.length > 0 ? sumAchievements(available) : null,
      totalSplit: splits.length > 0 ? sumSplitAchievements(splits) : null,
      totalIncludes: locations.filter((l) => l.achievement).map((l) => l.tempat),
    };
  }

  /** Kumulatif target vs actual per bulan sepanjang tahun. */
  async trend(year: number, tempat?: Tempat, scope: readonly string[] = TEMPAT_LIST) {
    const visible = TEMPAT_LIST.filter((t) => scope.includes(t));
    const statuses = new Map(await Promise.all(visible.map(async (t) => [t, await this.reporting.statusOfSite(t)] as const)));
    const targets = tempat ? visible.filter((t) => t === tempat) : visible.filter((t) => statuses.get(t) === 'ok');
    const months = [];
    let cumTarget = 0;
    let cumActual = 0;
    const currentYm = toWib(this.now());
    for (let m = 1; m <= 12; m += 1) {
      let target = 0;
      let actual: number | null = 0;
      for (const t of targets) {
        if (statuses.get(t) !== 'ok') {
          actual = null;
          continue;
        }
        target += (await this.getTarget(t, year, m))?.target ?? 0;
        const future = year > currentYm.getUTCFullYear() || (year === currentYm.getUTCFullYear() && m > currentYm.getUTCMonth() + 1);
        if (!future && actual !== null) {
          const value = await this.monthlyActual(year, m, t);
          if (value !== null) actual += value;
          else if (tempat) actual = null;
        }
        if (future) actual = null;
      }
      cumTarget += target;
      if (actual !== null) cumActual += actual;
      months.push({ month: m, target, actual, cumTarget, cumActual: actual === null ? null : cumActual });
    }
    return { year, tempat: tempat ?? 'all', status: tempat ? statuses.get(tempat) : 'ok', months };
  }

  static validHolidays(year: number, month: number, dates: readonly string[]): string[] {
    return normalizeHolidays(year, month, dates);
  }
}

export function isTempat(value: string): value is Tempat {
  return (TEMPAT_LIST as readonly string[]).includes(value);
}
