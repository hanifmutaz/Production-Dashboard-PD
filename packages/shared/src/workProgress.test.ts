import { describe, expect, it } from 'vitest';
import { DEFAULT_SHIFT_CONFIG as internal } from './config.js';
import { atHour } from './time.js';
import { workProgress } from './workProgress.js';

const at = (iso: string, hh: number, mm = 0): Date => new Date(atHour(iso, hh).getTime() + mm * 60000);
// Subcont (Settings default): 2 shift 08–20 dan 20–08, tanpa celah.
const subcont = { ...internal, shift2StartHour: 8, shift2EndHourWeekday: 20, shift2EndHourFriday: 20, shift2NightStartHour: 20 };

describe('workProgress', () => {
  it('sebelum shift pertama mulai → 0; setelah semua shift selesai → 1', () => {
    expect(workProgress('2026-12-03', at('2026-12-03', 6), 2, subcont)).toBe(0);
    expect(workProgress('2026-12-03', at('2026-12-04', 9), 2, subcont)).toBe(1);
  });

  it('subcont 2 shift (24 jam kerja): jam 14:00 = 6 dari 24 jam = 25%', () => {
    expect(workProgress('2026-12-03', at('2026-12-03', 14), 2, subcont)).toBeCloseTo(0.25, 10);
  });

  it('subcont 2 shift: tengah malam = 16 dari 24 jam; shift malam masih jalan di tanggal berikutnya', () => {
    expect(workProgress('2026-12-03', at('2026-12-04', 0), 2, subcont)).toBeCloseTo(16 / 24, 10);
    expect(workProgress('2026-12-03', at('2026-12-04', 2), 2, subcont)).toBeCloseTo(18 / 24, 10);
  });

  it('internal 2 shift: celah 16–22 tidak dihitung (Kamis 07–16 dan 22–07 = 18 jam)', () => {
    // 2026-12-03 = Kamis. Jam 16:00 → shift 1 penuh (9 jam) = 50%.
    expect(workProgress('2026-12-03', at('2026-12-03', 16), 2, internal)).toBeCloseTo(0.5, 10);
    // Jam 19:00 masih di celah → tetap 50%.
    expect(workProgress('2026-12-03', at('2026-12-03', 19), 2, internal)).toBeCloseTo(0.5, 10);
    // Jam 11:30 → 4,5 jam dari 18 jam = 25%.
    expect(workProgress('2026-12-03', at('2026-12-03', 11, 30), 2, internal)).toBeCloseTo(0.25, 10);
  });

  it('internal Jumat memakai jam selesai Jumat (07–17 + 22–07 = 19 jam)', () => {
    // 2026-12-04 = Jumat. Jam 17:00 → 10 dari 19 jam.
    expect(workProgress('2026-12-04', at('2026-12-04', 17), 2, internal)).toBeCloseTo(10 / 19, 10);
  });

  it('3 shift internal (06–14, 14–22, 22–06): jam 14:00 = 8 dari 24 jam', () => {
    expect(workProgress('2026-12-03', at('2026-12-03', 14), 3, internal)).toBeCloseTo(8 / 24, 10);
  });
});
