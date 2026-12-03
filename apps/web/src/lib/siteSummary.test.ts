import { describe, expect, it } from 'vitest';
import { summarizeRows, type SummaryContext, type SummaryRow } from './siteSummary';

const row = (line: string, site: string, monthly: number | null, workDays: number, gap: number | null = null): SummaryRow => {
  const dailyTarget = monthly === null ? null : monthly / workDays;
  return { line, site, monthly, dailyTarget, toDate: null, gap };
};

/** Hari ini tgl 5; internal libur tgl 3 (4 hari kerja berjalan), sgp tidak libur (5 hari kerja berjalan). */
const work: Record<string, number> = { internal: 4, sgp: 5 };
const make = (output: Record<string, Record<number, number>>): SummaryContext => ({
  cutoffDay: 5,
  elapsedWork: (_day, site) => work[site] ?? 0,
  dailyOutput: (r, day) => output[r.line]?.[day] ?? null,
});
// toDate tidak dipakai rumus selain sebagai penanda line bertarget → isi dengan nilai > 0 bila bertarget.
const planned = (r: SummaryRow): SummaryRow => ({ ...r, toDate: r.monthly === null ? null : 1 });

describe('summarizeRows (KPI per Lokasi)', () => {
  it('Plan = Σ Target/hari × hari kerja berjalan, Actual = Σ Total Output harian', () => {
    const a = planned(row('A1', 'internal', 2600, 26, -20)); // 100/hari
    const b = planned(row('A2', 'internal', 5200, 26, 10)); // 200/hari
    const ctx = make({
      A1: { 1: 100, 2: 90, 4: 80 },
      A2: { 1: 210, 2: 200, 4: 220 },
    });
    const s = summarizeRows([a, b], ctx);
    expect(s.plan).toBe((100 + 200) * 4); // 1.200
    expect(s.actual).toBe(100 + 90 + 80 + 210 + 200 + 220); // 900
    expect(s.gap).toBe(900 - 1200);
    expect(s.behind).toBe(1);
    expect(s.measured).toBe(2);
  });

  it('Actual tidak memasukkan line tanpa target; Plan juga tidak', () => {
    const a = planned(row('A1', 'internal', 2600, 26));
    const noTarget = planned(row('X9', 'internal', null, 26));
    const ctx = make({ A1: { 1: 100 }, X9: { 1: 5000 } });
    const s = summarizeRows([a, noTarget], ctx);
    expect(s.actual).toBe(100);
    expect(s.plan).toBe(100 * 4);
  });

  it('Actual mencakup seluruh hari s/d hari ini, bukan jendela 7 hari', () => {
    const a = planned(row('A1', 'internal', 2600, 26));
    const ctx: SummaryContext = {
      cutoffDay: 20,
      elapsedWork: () => 15,
      dailyOutput: (_r, day) => (day <= 20 ? 10 : null),
    };
    expect(summarizeRows([a], ctx).actual).toBe(200);
  });

  it('beberapa lokasi: tiap lokasi dikali kalender kerjanya sendiri', () => {
    const a = planned(row('A1', 'internal', 2600, 26)); // 100/hari × 4
    const b = planned(row('S1', 'sgp', 2600, 26)); // 100/hari × 5
    const s = summarizeRows([a, b], make({}));
    expect(s.plan).toBe(100 * 4 + 100 * 5);
    expect(s.actual).toBeNull();
    expect(s.gap).toBeNull();
  });

  it('tanpa line bertarget → plan dan actual null', () => {
    const s = summarizeRows([planned(row('X9', 'internal', null, 26))], make({ X9: { 1: 10 } }));
    expect(s).toEqual({ actual: null, plan: null, gap: null, behind: 0, measured: 0 });
  });
});
