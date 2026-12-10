import {
  DEFAULT_SHIFT_CONFIG,
  idleShifts,
  needsNoOutputReason,
  noOutputReasonPending,
  resolveNoOutputReasons,
  workProgress,
  type LineDayMetrics,
  type NoOutputDay,
  type ShiftConfig,
} from '@v3/shared';
import type { LineNote } from '../../../components/NoOutputReasonBox';
import { achievementBand } from '../../../lib/achievement';
import { useAuth } from '../../../lib/auth';
import { dayList, lastOfMonth, pad } from '../../../lib/dates';
import { MON } from '../../../lib/format';
import { useConfig } from '../../../lib/kpi';
import { visibleSites } from '../../../lib/sites';
import { summarizeRows } from '../../../lib/siteSummary';
import { useApi } from '../../../lib/useApi';
import { useServerNow } from '../../../lib/useServerNow';
import type { InvestigationTab, LineRow, MonitoringPeriod, MRow, Planning, ReasonSlot } from '../types';
import { gapFor, ratio } from '../utils/calculations';

/**
 * Semua data bulan berjalan untuk halaman Monitoring: master line, target, metrik harian per lokasi,
 * kalender kerja, dan keterangan "kenapa tidak jalan". Mengembalikan baris siap tampil (`data`) beserta
 * fungsi turunan per sel (output harian, target harian, kelas pencapaian, status alasan).
 */
export function useMonitoringData() {
  const { me } = useAuth();
  const { kpi, raw, sites } = useConfig();
  const visible = visibleSites(me);
  const multi = visible.length > 1;

  const today = me?.today ?? '';
  const month = today.slice(0, 7);
  const monthEnd = lastOfMonth(month);
  const monthName = MON[Number(month.slice(5)) - 1] ?? '';
  const period: MonitoringPeriod = {
    today,
    month,
    monthEnd,
    cutoffDay: Number(today.slice(8)),
    nDays: Number(monthEnd.slice(8)),
    monthName,
    mon: monthName.slice(0, 3),
  };
  const { cutoffDay, nDays } = period;

  const defaultTab: InvestigationTab =
    String((raw.get('config.display')?.value as { investigation?: string } | undefined)?.investigation ?? 'loss') === 'output'
      ? 'output'
      : 'loss';

  const lines = useApi<LineRow[]>('/api/v3/lines');
  const planning = useApi<Planning>(`/api/v3/planning?year=${month.slice(0, 4)}&month=${Number(month.slice(5))}`);
  const shiftCfg = useApi<Record<string, Partial<ShiftConfig>>>('/api/v3/settings/shift');
  const nowWib = useServerNow(me?.now);
  const metricsPath = `/api/v3/reporting/line-metrics?start=${month}-01&end=${today}&perDay=1&location=`;
  const calendarPath = `/api/v3/executive/calendar?year=${month.slice(0, 4)}&month=${Number(month.slice(5))}&tempat=`;
  const minternal = useApi<{ rows: LineDayMetrics[] }>(sites.internal === 'ok' ? metricsPath + 'internal' : null);
  const cinternal = useApi<{ holidays: string[] }>(sites.internal === 'ok' ? calendarPath + 'internal' : null);
  const msgp = useApi<{ rows: LineDayMetrics[] }>(sites.sgp === 'ok' ? metricsPath + 'sgp' : null);
  const csgp = useApi<{ holidays: string[] }>(sites.sgp === 'ok' ? calendarPath + 'sgp' : null);
  const msystech = useApi<{ rows: LineDayMetrics[] }>(sites.systech === 'ok' ? metricsPath + 'systech' : null);
  const csystech = useApi<{ holidays: string[] }>(sites.systech === 'ok' ? calendarPath + 'systech' : null);
  const metrics = {
    data: { rows: [...(minternal.data?.rows ?? []), ...(msgp.data?.rows ?? []), ...(msystech.data?.rows ?? [])] },
    loading: minternal.loading || msgp.loading || msystech.loading,
  };
  const calendars: Record<string, string[]> = {
    internal: cinternal.data?.holidays ?? [],
    sgp: csgp.data?.holidays ?? [],
    systech: csystech.data?.holidays ?? [],
  };

  // Keterangan manual "kenapa tidak jalan" (tabel line_day_notes, DB dashboard) untuk bulan berjalan.
  const notes = useApi<LineNote[]>(today ? `/api/v3/line-notes?start=${month}-01&end=${monthEnd}` : null);
  // Kunci: line|tanggal|shift (shift 0 = seluruh hari).
  const noteMap = new Map((notes.data ?? []).map((n) => [`${n.line_code}|${n.day}|${n.shift ?? 0}`, n]));
  // Daftar alasan dari Settings → Downtime & Defect → Alasan line tidak jalan (bawaan bila belum disimpan).
  const reasons = resolveNoOutputReasons((raw.get('config.no_output_reasons')?.value as { rows?: unknown } | undefined)?.rows);

  const dateOf = (day: number): string => `${month}-${pad(day)}`;
  const isWork = (day: number, loc: string): boolean => !(calendars[loc] ?? []).includes(dateOf(day));
  const targetBy = new Map((planning.data?.lines ?? []).map((t) => [t.line_code, t]));
  // Line yang tanggal kerjanya diatur di Settings → Target per line memakai tanggal itu; selain itu mengikuti kalender lokasi.
  const lineDates = (line: string): ReadonlySet<string> | null => {
    const dates = targetBy.get(line)?.work_dates;
    return dates?.length ? new Set(dates) : null;
  };
  const isLineWork = (r: { readonly site: string; readonly line: string }, day: number): boolean => {
    const own = lineDates(r.line);
    return own ? own.has(dateOf(day)) : isWork(day, r.site);
  };
  const elapsedWork = (day: number, r: { readonly site: string; readonly line: string }): number =>
    dayList(`${month}-01`, dateOf(day)).filter((d) => isLineWork(r, Number(d.slice(8)))).length;
  // Hari kerja berjalan (pecahan): hari kerja penuh yang sudah lewat + progres jam kerja hari yang sedang berjalan,
  // menurut jam shift lokasi dan skema shift line. Sebelum jam shift termuat → hitung hari kerja utuh seperti semula.
  const workedDays = (r: { readonly site: string; readonly scheme: number; readonly line: string }): number => {
    const cfg = shiftCfg.data?.[r.site];
    if (!cfg) return elapsedWork(cutoffDay, r);
    const full: ShiftConfig = { ...DEFAULT_SHIFT_CONFIG, ...cfg };
    const scheme = r.scheme === 3 ? 3 : 2;
    let n = 0;
    for (let day = 1; day <= cutoffDay; day += 1) {
      if (isLineWork(r, day)) n += workProgress(dateOf(day), nowWib, scheme, full);
    }
    return n;
  };

  const data: MRow[] = (lines.data ?? [])
    .filter((l) => sites[l.location] === 'ok')
    .map((l) => {
      const daily = new Map(
        (metrics.data?.rows ?? []).filter((r) => r.line === l.line_code && r.date).map((r) => [Number(r.date?.slice(8)), r]),
      );
      const t = targetBy.get(l.line_code);
      // Number(): tahan terhadap target yang datang sebagai string. Target 0 = line sengaja tanpa target → diperlakukan
      // sama dengan belum ada target (tidak ada plan harian, tidak minta alasan, ikut filter "Tanpa target").
      const raw = t ? Number(t.target) : null;
      const monthly = raw !== null && raw > 0 ? raw : null;
      const days = t ? t.work_days : elapsedWork(nDays, { site: l.location, line: l.line_code });
      const dailyTarget = monthly !== null && days ? monthly / days : null;
      const actualList = [...daily.values()].filter((r) => r.reports > 0);
      const actual = actualList.length ? actualList.reduce((a, r) => a + r.actual, 0) : null;
      const toDate =
        dailyTarget !== null ? dailyTarget * workedDays({ site: l.location, scheme: l.shift_scheme, line: l.line_code }) : null;
      return {
        line: l.line_code,
        site: l.location,
        product: l.series,
        scheme: l.shift_scheme,
        monthly,
        days,
        dailyTarget,
        actual,
        toDate,
        gap: actual !== null && toDate !== null ? actual - toDate : null,
        daily,
      };
    });

  const band = (a: number | null, t: number | null): string => achievementBand(ratio(a, t), kpi);
  const dailyOutput = (r: MRow, day: number): number | null => {
    const m = r.daily.get(day);
    return day <= cutoffDay && m && m.reports > 0 ? m.actual : null;
  };
  const dayTarget = (r: MRow, day: number): number | null => {
    if (!isLineWork(r, day)) return 0;
    if (r.dailyTarget !== null) return r.dailyTarget;
    const p = r.daily.get(day)?.plan;
    return p && p > 0 ? p : null;
  };
  const dayClass = (r: MRow, day: number): string => {
    if (!isLineWork(r, day)) return 'off';
    const q = dailyOutput(r, day);
    if (q === null) return 'missing';
    return band(q, dayTarget(r, day));
  };
  const dayInfo = (r: MRow, day: number): NoOutputDay => ({
    isWorkDay: isLineWork(r, day),
    day: dateOf(day),
    today,
    target: dayTarget(r, day),
    output: dailyOutput(r, day),
  });
  const noteOf = (r: MRow, day: number, shift = 0): LineNote | undefined => noteMap.get(`${r.line}|${dateOf(day)}|${shift}`);
  // Line 2/3 shift yang hanya sebagian shiftnya menghasilkan output: shift yang tidak punya laporan butuh alasan sendiri.
  const idleShiftsOf = (r: MRow, day: number): number[] =>
    idleShifts({ ...dayInfo(r, day), scheme: r.scheme, ran: r.daily.get(day)?.shifts?.map((s) => s.shift) ?? null });
  /** Semua alasan yang diminta / sudah ada untuk satu sel: seluruh hari (shift 0) lalu tiap shift yang tidak jalan. */
  const slotsOf = (r: MRow, day: number): ReasonSlot[] => {
    const info = dayInfo(r, day);
    const dayNote = noteOf(r, day);
    const slots: ReasonSlot[] = [];
    const dayNeeded = needsNoOutputReason(info);
    if (dayNeeded || dayNote)
      slots.push({ shift: 0, needed: dayNeeded, pending: noOutputReasonPending(info, dayNote !== undefined), note: dayNote });
    const idle = idleShiftsOf(r, day);
    for (let shift = 1; shift <= 3; shift += 1) {
      const note = noteOf(r, day, shift);
      const needed = idle.includes(shift);
      if (needed || note) slots.push({ shift, needed, pending: needed && !note, note });
    }
    return slots;
  };
  const pendingOf = (r: MRow, day: number): boolean => slotsOf(r, day).some((s) => s.pending);
  const pendingCount = (r: MRow): number => {
    let n = 0;
    for (let day = 1; day <= cutoffDay; day += 1) if (pendingOf(r, day)) n += 1;
    return n;
  };

  const summarize = (list: readonly MRow[]) =>
    summarizeRows(
      list.map((r) => ({ ...r, gap: gapFor(r) })),
      { cutoffDay, workedDays, dailyOutput },
    );

  return {
    kpi,
    sites,
    visible,
    multi,
    period,
    defaultTab,
    data,
    loading: lines.loading || metrics.loading,
    reasons,
    reloadNotes: notes.reload,
    isWork,
    isLineWork,
    band,
    dailyOutput,
    dayTarget,
    dayClass,
    dayInfo,
    noteOf,
    slotsOf,
    pendingOf,
    pendingCount,
    summarize,
  };
}

export type MonitoringModel = ReturnType<typeof useMonitoringData>;
