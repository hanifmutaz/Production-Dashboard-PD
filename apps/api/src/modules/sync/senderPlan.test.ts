import { describe, expect, test } from 'vitest';
import { backfillRange, defaultSenderControl, nightlyDue, parseControl, rangeDates, wibHour } from './senderPlan.js';

const at = (iso: string) => Date.parse(iso);
const nightly = { enabled: true, days: 31, hour: 2 };

describe('backfillRange', () => {
  test('N hari terakhir termasuk hari ini, dibatasi 1..92', () => {
    expect(backfillRange('2026-12-02', 31)).toEqual({ from: '2026-11-02', to: '2026-12-02' });
    expect(backfillRange('2026-12-02', 1)).toEqual({ from: '2026-12-02', to: '2026-12-02' });
    expect(backfillRange('2026-12-02', 0).from).toBe('2026-12-02');
    expect(backfillRange('2026-12-02', 9999).from).toBe('2026-09-02');
    expect(rangeDates('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
});

describe('nightlyDue', () => {
  test('jam WIB: 19:00Z = 02:00 WIB hari berikutnya', () => {
    expect(wibHour(at('2026-12-01T19:00:00Z'))).toBe(2);
    expect(wibHour(at('2026-12-01T16:59:00Z'))).toBe(23);
  });
  test('jatuh tempo setelah jam yang diatur, sekali per hari, mengejar malam yang terlewat, mati bila dimatikan', () => {
    expect(nightlyDue(at('2026-12-01T18:30:00Z'), nightly, null)).toBe(false); // 01:30 WIB, belum jam 2
    expect(nightlyDue(at('2026-12-01T19:00:00Z'), nightly, null)).toBe(true); // 02:00 WIB 2 Des
    expect(nightlyDue(at('2026-12-01T19:00:00Z'), nightly, '2026-12-02')).toBe(false); // sudah dikerjakan hari ini
    expect(nightlyDue(at('2026-12-02T07:00:00Z'), nightly, '2026-12-01')).toBe(true); // restart siang, kemarin belum
    expect(nightlyDue(at('2026-12-01T19:00:00Z'), { ...nightly, enabled: false }, null)).toBe(false);
  });
});

describe('parseControl', () => {
  const fallback = defaultSenderControl(60000);
  const ok = (control: object) => ({ ok: true, control });
  const base = { paused: false, intervalSec: 45, nightly, commands: [] };

  test('membaca pengaturan server (interval dalam detik → ms)', () => {
    const c = parseControl(ok({ ...base, paused: true }), fallback, '2026-12-02');
    expect(c).toMatchObject({ paused: true, intervalMs: 45000, nightly });
  });

  test('perintah divalidasi: melewati hari ini, terbalik, atau terlalu panjang dibuang', () => {
    const cmds = [
      { id: 1, from: '2026-11-20', to: '2026-11-22' },
      { id: 2, from: '2026-12-03', to: '2026-12-03' },
      { id: 3, from: '2026-11-22', to: '2026-11-20' },
      { id: 4, from: '2026-01-01', to: '2026-12-02' },
    ];
    expect(parseControl(ok({ ...base, commands: cmds }), fallback, '2026-12-02').commands).toEqual([cmds[0]]);
  });

  test('respons rusak/tidak dikenal memakai fallback tanpa perintah (penerima lama, error server)', () => {
    const prev = { ...fallback, intervalMs: 30000, commands: [{ id: 9, from: '2026-12-01', to: '2026-12-01' }] };
    expect(parseControl({ error: { code: 'NOT_FOUND' } }, prev, '2026-12-02')).toEqual({ ...prev, commands: [] });
    expect(parseControl(ok({ ...base, intervalSec: 1 }), prev, '2026-12-02').intervalMs).toBe(30000);
    expect(parseControl(null, prev, '2026-12-02').commands).toEqual([]);
  });
});
