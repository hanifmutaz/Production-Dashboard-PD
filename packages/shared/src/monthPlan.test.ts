import { describe, expect, it } from 'vitest';
import { DEFAULT_SHIFT_CONFIG, atHour, type ShiftConfig } from './index.js';
import { computeMonthPlan, type MonthPlanLine } from './monthPlan.js';

// Subcont 2 shift 08–20 + 20–08: satu hari kerja = 24 jam, jadi 14:00 = 25% hari berjalan.
const SUBCONT: ShiftConfig = {
  ...DEFAULT_SHIFT_CONFIG,
  shift2StartHour: 8,
  shift2EndHourWeekday: 20,
  shift2EndHourFriday: 20,
  shift2NightStartHour: 20,
};

const line = (
  code: string,
  monthly: number | null,
  workDays: number | null,
  out: Record<string, number> = {},
  dates: string[] | null = null,
): MonthPlanLine => ({
  line: code,
  scheme: 2,
  monthly,
  workDays,
  workDates: dates,
  output: new Map(Object.entries(out)),
});
const at = (iso: string, hour: number): Date => new Date(atHour(iso, hour).getTime());
const base = { year: 2026, month: 12, holidays: [] as string[], shift: SUBCONT };

describe('computeMonthPlan (aturan sama dengan Monitoring Output)', () => {
  it('Target s/d = Target/hari × hari kerja berjalan; hari ini hanya sebesar progres jamnya', () => {
    const p = computeMonthPlan({ ...base, lines: [line('S1', 26000, 26)], todayWib: at('2026-12-03', 14) });
    expect(p.planToDate).toBeCloseTo(2250, 6); // 1.000 × (1 + 1 + 0,25), bukan 3.000
    expect(p.planBeforeToday).toBeCloseTo(2000, 6);
    expect(p.planToday).toBe(1000);
  });

  it('Actual = Σ semua line, termasuk line tanpa target; plan hanya line bertarget', () => {
    const p = computeMonthPlan({
      ...base,
      lines: [line('A1', 2600, 26, { '2026-12-01': 100, '2026-12-02': 90 }), line('X9', null, null, { '2026-12-01': 5000 })],
      todayWib: at('2026-12-03', 8),
    });
    expect(p.actual).toBe(5190);
    expect(p.unplanned).toEqual({ lines: 1, actual: 5000 });
    expect(p.plannedLines).toBe(1);
    expect(p.monthlyTarget).toBe(2600);
    expect(p.daily).toEqual({ date: '2026-12-02', actual: 90 });
  });

  it('target 0 dianggap belum bertarget (seperti isPlanned di Monitoring)', () => {
    const p = computeMonthPlan({ ...base, lines: [line('A1', 0, 26, { '2026-12-01': 10 })], todayWib: at('2026-12-02', 12) });
    expect(p.planToDate).toBeNull();
    expect(p.monthlyTarget).toBe(0);
    expect(p.unplanned.lines).toBe(1);
    expect(p.actual).toBe(10);
  });

  it('tanggal kerja khusus line mengalahkan kalender lokasi (line hanya jalan di akhir bulan)', () => {
    const own = ['2026-12-29', '2026-12-30', '2026-12-31'];
    const p = computeMonthPlan({ ...base, lines: [line('A1', 3000, null, {}, own)], todayWib: at('2026-12-30', 20) });
    expect(p.planBeforeToday).toBeCloseTo(1000, 6); // 3.000 ÷ 3 hari × 1 hari lengkap (29)
    expect(p.planToDate).toBeCloseTo(1500, 6); // tgl 29 penuh + tgl 30 jam 20:00 (12 dari 24 jam kerja = 50%)
  });

  it('libur kalender lokasi tidak dihitung bila line tidak punya tanggal sendiri', () => {
    const p = computeMonthPlan({ ...base, holidays: ['2026-12-02'], lines: [line('A1', 2500, 25)], todayWib: at('2026-12-04', 8) });
    expect(p.planBeforeToday).toBeCloseTo(200, 6); // tgl 1 dan 3 (tgl 2 libur) × 100
  });

  it('bulan lampau penuh, bulan depan belum ada target berjalan', () => {
    const l = [line('A1', 3100, 31, { '2026-12-05': 7 })];
    const past = computeMonthPlan({ ...base, lines: l, todayWib: at('2027-02-10', 9) });
    expect(past.planToDate).toBeCloseTo(3100, 6);
    expect(past.planToday).toBe(0);
    expect(past.actualToday).toBe(0);
    const future = computeMonthPlan({ ...base, lines: l, todayWib: at('2026-11-10', 9) });
    expect(future.planToDate).toBe(0);
    expect(future.actual).toBeNull();
  });

  it('jam default internal (07–16 + 22–07 = 18 jam): plan naik sebanding jam kerja yang lewat', () => {
    const run = (hour: number) =>
      computeMonthPlan({ ...base, shift: DEFAULT_SHIFT_CONFIG, lines: [line('A1', 36000, 20)], todayWib: at('2026-12-01', hour) })
        .planToDate;
    expect(run(7)).toBeCloseTo(0, 6);
    expect(run(10)).toBeCloseTo(300, 6); // 1.800 × 3/18
    expect(run(19)).toBeCloseTo(900, 6); // jeda antar shift: tetap 9/18
    expect(run(23)).toBeCloseTo(1000, 6); // 10/18
  });

  it('tanpa line → semuanya kosong, bukan 0 palsu', () => {
    const p = computeMonthPlan({ ...base, lines: [], todayWib: at('2026-12-03', 9) });
    expect(p).toMatchObject({ monthlyTarget: null, planToDate: null, actual: null, daily: null });
  });
});
