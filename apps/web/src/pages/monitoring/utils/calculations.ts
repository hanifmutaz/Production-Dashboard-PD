// Fungsi murni halaman Monitoring Output (format angka, filter/urut baris, statistik loss).
// Tanpa React / API supaya mudah dites dan dipakai ulang oleh komponen mana pun.
import { summarizeCycleTime } from '@v3/shared';
import { isPlanned } from '../../../lib/siteSummary';
import type { LossMetric, MonitoringState, MRow, Report, StopEvent } from '../types';

// ── Format angka ────────────────────────────────────────────────────────────

const pcsFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const numberFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
export const oneDecimal = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const compactNumber = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

/** Untuk pcs dan hitungan: selalu bilangan bulat (target harian = bulanan / hari kerja bisa pecahan). */
export const fmt = (x: number | null | undefined): string =>
  x === null || x === undefined ? '—' : pcsFormat.format(Math.abs(x) < 0.5 ? 0 : x);
export const signed = (x: number | null): string => (x !== null && x >= 0.5 ? `+${fmt(x)}` : fmt(x));

/** Untuk menit, detik, dan persen yang memang boleh desimal. */
export const fmtDecimal = (x: number | null | undefined): string =>
  x === null || x === undefined ? '—' : numberFormat.format(Math.abs(x) < 0.000001 ? 0 : x);
export const signedDecimal = (x: number | null): string => (x !== null && x > 0 ? `+${fmtDecimal(x)}` : fmtDecimal(x));
export const grade = (x: number | null): string => (x === null ? '' : x < -0.000001 ? 'neg' : x > 0.000001 ? 'pos' : '');
export const pct = (a: number | null, t: number | null): string =>
  t !== null && t > 0 && a !== null ? `${oneDecimal.format((a / t) * 100)}%` : '—';
export const ratio = (a: number | null, t: number | null): number | null => (t !== null && t > 0 && a !== null ? (a / t) * 100 : null);
export const compactQty = (v: number): string => (v < 1000 ? fmt(v) : `${compactNumber.format(v / 1000)}k`);

/** Jumlah nilai non-null; null bila tidak ada satu pun nilai. */
export function sumOf<T>(list: readonly T[], f: (item: T) => number | null): number | null {
  const v = list.map(f).filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

/** Pencapaian sebagai pecahan (1 = 100%), minimal 0; 0 bila belum ada plan/actual. */
export const attainment = (a: number | null, p: number | null): number => (p && a !== null ? Math.max(0, a / p) : 0);

// ── Baris tabel Target vs Actual ────────────────────────────────────────────

/** Gap hanya bermakna untuk line bertarget. */
export const gapFor = (r: MRow): number | null => (isPlanned(r) ? r.gap : null);

/** Line tanpa target dan tanpa output sama sekali bulan ini → cukup ditandai "Tidak ada plan". */
export const isIdle = (r: MRow): boolean =>
  r.monthly === null && r.dailyTarget === null && (r.actual ?? 0) === 0 && [...r.daily.values()].every((m) => !(m.plan > 0));

/** Total target bulanan semua line yang punya target; null bila tidak ada satu pun. */
export const totalMonthlyTarget = (rows: readonly MRow[]): number | null => sumOf(rows, (r) => r.monthly);

export interface RowFilterContext {
  readonly band: (a: number | null, t: number | null) => string;
  readonly pendingCount: (r: MRow) => number;
}

/** Terapkan filter lokasi/status/"sembunyikan idle" lalu urutan pilihan pengguna. */
export function filterAndSortRows(
  data: readonly MRow[],
  f: Pick<MonitoringState, 'location' | 'hideIdle' | 'status' | 'sort' | 'order'>,
  ctx: RowFilterContext,
): MRow[] {
  let rows = data
    .filter((r) => f.location === 'all' || r.site === f.location)
    .filter((r) => {
      if (f.hideIdle && isIdle(r)) return false;
      if (f.status === 'unplanned') return r.monthly === null;
      if (f.status === 'no-reason') return ctx.pendingCount(r) > 0;
      if (f.status === '') return true;
      return ctx.band(r.actual, isPlanned(r) ? r.toDate : null) === f.status;
    });
  if (f.sort !== 'source') {
    rows = [...rows].sort((a, b) => {
      if (f.sort === 'line') return f.order * a.line.localeCompare(b.line, 'id', { numeric: true });
      const x = gapFor(a);
      const y = gapFor(b);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      return f.order * (x - y);
    });
  }
  return rows;
}

// ── Detail investigasi ──────────────────────────────────────────────────────

// Urutan kategori di reports.categories: Machine, Man, Material, Method, Other.
export const LOSS_CATS: readonly (readonly [string, number])[] = [
  ['Man', 1],
  ['Method', 3],
  ['Material', 2],
  ['Machine', 0],
  ['Other', 4],
];

/** Laporan shift terurut + yang lolos filter shift + daftar shift yang ada. */
export function splitReports(reports: readonly Report[], shift: number) {
  const sorted = [...reports].sort((a, b) => (a.shift ?? 0) - (b.shift ?? 0));
  const selected = sorted.filter((r) => !shift || r.shift === shift);
  const shifts = [...new Set(sorted.map((r) => r.shift ?? 0))];
  return { sorted, selected, shifts };
}

/** Event stoptime milik shift terpilih (shift 0 = semua). */
export function filterEventsByShift(events: readonly StopEvent[], shift: number): StopEvent[] {
  return events.filter((e) => !shift || Number(/Shift\s*(\d)/.exec(e.shift ?? '')?.[1] ?? 0) === shift);
}

export interface LossTotal {
  readonly name: string;
  readonly minutes: number | null;
  readonly count: number | null;
}

export function computeLossStats(selected: readonly Report[], evs: readonly StopEvent[], preferred: LossMetric) {
  const totals: LossTotal[] = LOSS_CATS.map(([name, i]) => ({
    name,
    minutes: sumOf(selected, (r) => r.categories[i] ?? null),
    count: selected.length ? evs.filter((e) => e.kategori === name).length : null,
  }));
  const topCount = Math.max(0, ...totals.map((t) => t.count ?? 0));
  const leaders = topCount ? totals.filter((t) => t.count === topCount).map((t) => t.name) : [];
  // Metrik "Kejadian" hanya bisa dipakai bila ada event; selain itu paksa ke durasi.
  const metric: LossMetric = evs.length && preferred === 'count' ? 'count' : 'minutes';
  const valueOf = (t: LossTotal): number => (metric === 'count' ? (t.count ?? 0) : (t.minutes ?? 0));
  const max = Math.max(1, ...totals.map(valueOf));
  const total = totals.reduce((a, t) => a + valueOf(t), 0);
  // Urut dari yang terbesar menurut metrik terpilih (seri tetap berurutan seperti LOSS_CATS) agar penyebab utama langsung terlihat.
  const ranked = [...totals].sort((a, b) => valueOf(b) - valueOf(a));
  const sumMinutes = sumOf(selected, (r) => r.categories.reduce<number>((a, c) => a + (c ?? 0), 0));
  const countTotal = selected.length ? evs.length : null;
  return { totals, topCount, leaders, metric, valueOf, max, total, ranked, sumMinutes, countTotal };
}

/** Cycle Time dihitung PER SHIFT (Shift 1 dan Shift 2 tidak pernah digabung). */
export function cycleTimeByShift(selected: readonly Report[]) {
  return [...new Set(selected.map((r) => r.shift ?? 0))]
    .sort((a, b) => a - b)
    .map((n) => ({
      n,
      ct: summarizeCycleTime(
        selected
          .filter((r) => (r.shift ?? 0) === n)
          .flatMap((r) => r.items.map(([name, , , qty, swi, actual]) => ({ name, qty, swi, actual }))),
      ),
    }));
}
