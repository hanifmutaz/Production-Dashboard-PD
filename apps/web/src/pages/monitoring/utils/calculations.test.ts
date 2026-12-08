import { describe, expect, it } from 'vitest';
import type { LineDayMetrics } from '@v3/shared';
import type { MRow, Report, StopEvent } from '../types';
import {
  computeLossStats,
  filterAndSortRows,
  filterEventsByShift,
  fmt,
  gapFor,
  isIdle,
  pct,
  signed,
  splitReports,
  sumOf,
  totalMonthlyTarget,
} from './calculations';

const row = (over: Partial<MRow> = {}): MRow => ({
  line: 'L1',
  site: 'internal',
  product: 'X',
  scheme: 2,
  monthly: 1000,
  days: 20,
  dailyTarget: 50,
  actual: 400,
  toDate: 500,
  gap: -100,
  daily: new Map<number, LineDayMetrics>(),
  ...over,
});

const report = (over: Partial<Report> = {}): Report => ({
  line: 'L1',
  tanggal: '2026-12-08',
  shift: 1,
  shiftLabel: 'Shift 1',
  actual: 100,
  plan: 120,
  categories: [10, 20, 0, 5, 0],
  availability_loss: null,
  performance_loss: null,
  quality_loss: null,
  items: [],
  ...over,
});

const ev = (over: Partial<StopEvent> = {}): StopEvent => ({
  line: 'L1',
  date: '2026-12-08',
  shift: 'Shift 1 (07:00)',
  kategori: 'Man',
  masalah: 'x',
  minute: 5,
  ...over,
});

describe('format', () => {
  it('fmt / signed / pct', () => {
    expect(fmt(null)).toBe('—');
    expect(fmt(-0.0000001)).toBe('0');
    expect(signed(5)).toBe('+5');
    expect(signed(-5)).toBe(fmt(-5));
    expect(pct(50, 100)).toBe('50,0%');
    expect(pct(50, 0)).toBe('—');
    expect(pct(null, 100)).toBe('—');
  });
  it('sumOf returns null when nothing to sum', () => {
    expect(sumOf([{ v: null }], (x) => x.v)).toBeNull();
    expect(sumOf([{ v: 1 }, { v: null }, { v: 2 }], (x) => x.v)).toBe(3);
  });
});

describe('row helpers', () => {
  it('gapFor only for planned lines', () => {
    expect(gapFor(row())).toBe(-100);
    expect(gapFor(row({ monthly: null, dailyTarget: null }))).toBeNull();
  });
  it('isIdle', () => {
    expect(isIdle(row({ monthly: null, dailyTarget: null, actual: null }))).toBe(true);
    expect(isIdle(row())).toBe(false);
  });
  it('totalMonthlyTarget', () => {
    expect(totalMonthlyTarget([row(), row({ line: 'L2', monthly: 500 }), row({ line: 'L3', monthly: null })])).toBe(1500);
    expect(totalMonthlyTarget([row({ monthly: null })])).toBeNull();
  });
});

describe('filterAndSortRows', () => {
  const rows = [
    row({ line: 'L10', gap: -50 }),
    row({ line: 'L2', site: 'sgp', gap: -300 }),
    row({ line: 'L3', monthly: null, dailyTarget: null, gap: null, actual: null }),
  ];
  const ctx = { band: () => '', pendingCount: (r: MRow) => (r.line === 'L10' ? 2 : 0) };
  const base = { location: 'all', hideIdle: false, status: '', sort: 'source', order: 1 };

  it('filters by location', () => {
    expect(filterAndSortRows(rows, { ...base, location: 'sgp' }, ctx).map((r) => r.line)).toEqual(['L2']);
  });
  it('filters unplanned and no-reason', () => {
    expect(filterAndSortRows(rows, { ...base, status: 'unplanned' }, ctx).map((r) => r.line)).toEqual(['L3']);
    expect(filterAndSortRows(rows, { ...base, status: 'no-reason' }, ctx).map((r) => r.line)).toEqual(['L10']);
  });
  it('hides idle lines', () => {
    expect(filterAndSortRows(rows, { ...base, hideIdle: true }, ctx).map((r) => r.line)).toEqual(['L10', 'L2']);
  });
  it('sorts by line naturally and by gap with null last', () => {
    expect(filterAndSortRows(rows, { ...base, sort: 'line' }, ctx).map((r) => r.line)).toEqual(['L2', 'L3', 'L10']);
    expect(filterAndSortRows(rows, { ...base, sort: 'line', order: -1 }, ctx).map((r) => r.line)).toEqual(['L10', 'L3', 'L2']);
    expect(filterAndSortRows(rows, { ...base, sort: 'gap' }, ctx).map((r) => r.line)).toEqual(['L2', 'L10', 'L3']);
  });
  it('does not mutate input', () => {
    const copy = [...rows];
    filterAndSortRows(rows, { ...base, sort: 'line' }, ctx);
    expect(rows).toEqual(copy);
  });
});

describe('investigation helpers', () => {
  it('splitReports sorts and filters by shift', () => {
    const r = [report({ shift: 2 }), report({ shift: 1 })];
    const all = splitReports(r, 0);
    expect(all.sorted.map((x) => x.shift)).toEqual([1, 2]);
    expect(all.shifts).toEqual([1, 2]);
    expect(splitReports(r, 2).selected.map((x) => x.shift)).toEqual([2]);
  });
  it('filterEventsByShift parses the shift number from the label', () => {
    const e = [ev({ shift: 'Shift 1 (07:00)' }), ev({ shift: 'Shift 2 (19:00)' }), ev({ shift: null })];
    expect(filterEventsByShift(e, 0)).toHaveLength(3);
    expect(filterEventsByShift(e, 2)).toHaveLength(1);
  });
  it('computeLossStats falls back to minutes without events', () => {
    const s = computeLossStats([report()], [], 'count');
    expect(s.metric).toBe('minutes');
    expect(s.ranked[0]?.name).toBe('Man'); // categories[1] = 20 → terbesar
    expect(s.countTotal).toBe(0);
  });
  it('computeLossStats ranks by event count and reports leaders', () => {
    const evs = [ev({ kategori: 'Method' }), ev({ kategori: 'Method' }), ev({ kategori: 'Man' })];
    const s = computeLossStats([report()], evs, 'count');
    expect(s.metric).toBe('count');
    expect(s.ranked[0]?.name).toBe('Method');
    expect(s.leaders).toEqual(['Method']);
    expect(s.topCount).toBe(2);
    expect(s.countTotal).toBe(3);
  });
  it('computeLossStats has null totals with no reports', () => {
    const s = computeLossStats([], [], 'minutes');
    expect(s.sumMinutes).toBeNull();
    expect(s.countTotal).toBeNull();
  });
});
