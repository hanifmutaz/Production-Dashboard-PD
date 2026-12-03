import { DEFAULT_SHIFT_CONFIG, atHour, workProgress, type ShiftConfig } from '@v3/shared';
import { describe, expect, it } from 'vitest';
import { summarizeRows, type SummaryContext, type SummaryRow } from './siteSummary';

const row = (line: string, site: string, monthly: number | null, workDays: number, gap: number | null = null): SummaryRow => ({
  line,
  site,
  monthly,
  dailyTarget: monthly === null ? null : monthly / workDays,
  gap,
});

const make = (output: Record<string, Record<number, number>>, workedDays: (r: SummaryRow) => number, cutoffDay = 5): SummaryContext => ({
  cutoffDay,
  workedDays,
  dailyOutput: (r, day) => output[r.line]?.[day] ?? null,
});

describe('summarizeRows (KPI per Lokasi)', () => {
  it('Plan = Σ Target/hari × hari kerja berjalan (boleh pecahan)', () => {
    const a = row('A1', 'internal', 2600, 26, -20); // 100/hari
    const b = row('A2', 'internal', 5200, 26, 10); // 200/hari
    const s = summarizeRows(
      [a, b],
      make({}, () => 2.5),
    );
    expect(s.plan).toBe((100 + 200) * 2.5); // 750
    expect(s.behind).toBe(1);
    expect(s.measured).toBe(2);
  });

  it('Actual = Σ Total Output harian dari SEMUA line, termasuk line tanpa target (sama dengan footer)', () => {
    const a = row('A1', 'internal', 2600, 26);
    const noTarget = row('X9', 'internal', null, 26);
    const ctx = make({ A1: { 1: 100, 2: 90, 4: 80 }, X9: { 1: 5000, 3: 25 } }, () => 4);
    const s = summarizeRows([a, noTarget], ctx);
    expect(s.actual).toBe(100 + 90 + 80 + 5000 + 25);
    expect(s.plan).toBe(100 * 4); // line tanpa target tidak punya Plan
    expect(s.gap).toBe(5295 - 400);
  });

  it('Actual mencakup seluruh hari s/d hari ini, bukan jendela 7 hari', () => {
    const ctx = make({ A1: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, 10])) }, () => 15, 20);
    expect(summarizeRows([row('A1', 'internal', 2600, 26)], ctx).actual).toBe(200);
  });

  it('tanpa data output → actual null; tanpa line bertarget → plan null', () => {
    expect(
      summarizeRows(
        [row('A1', 'internal', 2600, 26)],
        make({}, () => 3),
      ).actual,
    ).toBeNull();
    const s = summarizeRows(
      [row('X9', 'internal', null, 26)],
      make({ X9: { 1: 10 } }, () => 3),
    );
    expect(s.plan).toBeNull();
    expect(s.gap).toBeNull();
    expect(s.actual).toBe(10);
  });

  it('contoh: target 1.000/hari, hari ke-3 jam 14:00 subcont (25% shift) → Plan 2.250, bukan 3.000', () => {
    // Subcont 2 shift 08–20 + 20–08 (24 jam kerja); hari 1–2 sudah penuh, hari 3 baru 14:00 = 25%.
    const cfg: ShiftConfig = {
      ...DEFAULT_SHIFT_CONFIG,
      shift2StartHour: 8,
      shift2EndHourWeekday: 20,
      shift2EndHourFriday: 20,
      shift2NightStartHour: 20,
    };
    const now = new Date(atHour('2026-12-03', 14).getTime());
    const workedDays = (): number => ['2026-12-01', '2026-12-02', '2026-12-03'].reduce((n, d) => n + workProgress(d, now, 2, cfg), 0);
    const s = summarizeRows([row('S1', 'sgp', 26000, 26)], make({}, workedDays, 3));
    expect(workedDays()).toBeCloseTo(2.25, 10);
    expect(s.plan).toBeCloseTo(2250, 6);
  });
});
