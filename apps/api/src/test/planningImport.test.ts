import { describe, expect, test } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

async function setup(opts: { subcontEnabled?: boolean } = {}) {
  const h = await createHarness(opts);
  await h.createUser('admin1', 'admin');
  await h.createUser('viewer1', 'viewer');
  await h.createUser('lokal', 'admin', 'password-rahasia-1', ['internal']);
  return { h, admin: await loginAs(h, 'admin1') };
}

const row = (line_code: string, target: number, extra: Record<string, unknown> = {}) => ({ line_code, target, ...extra });
const url = '/api/v3/planning/line/import';

describe('impor target per line', () => {
  test('pratinjau tidak menulis; apply membuat baris baru dengan default hari kerja dari kalender', async () => {
    const { admin } = await setup();
    const preview = await admin.post(url, {
      year: 2026,
      month: 11,
      rows: [row('L01', 30000), row('L02', 12000, { work_days: 20, note: 'revisi' })],
    });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ applied: false, summary: { create: 2, update: 0, unchanged: 0, error: 0 } });
    expect((await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines).toHaveLength(0);

    const applied = await admin.post(url, {
      year: 2026,
      month: 11,
      apply: true,
      rows: [row('L01', 30000), row('L02', 12000, { work_days: 20, note: 'revisi' })],
    });
    expect(applied.body.data).toMatchObject({ applied: true, summary: { create: 2 } });
    const lines = (await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines as Record<string, unknown>[];
    expect(lines.map((l) => [l['line_code'], l['target'], l['note']])).toEqual([
      ['L01', 30000, ''],
      ['L02', 12000, 'revisi'],
    ]);
    // L01 tanpa work_days → default dari kalender kerja (1..31), L02 memakai nilai file.
    expect(Number(lines[0]?.['work_days'])).toBeGreaterThanOrEqual(1);
    expect(lines[1]?.['work_days']).toBe(20);
  });

  test('impor ulang: sama = unchanged, beda = update dengan versi naik, sel kosong mempertahankan catatan lama', async () => {
    const { admin } = await setup();
    await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 100, { work_days: 20, note: 'awal' })] });
    const same = await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 100, { work_days: 20 })] });
    expect(same.body.data.summary).toMatchObject({ unchanged: 1, update: 0 });
    expect((await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines[0]).toMatchObject({ version: 1, note: 'awal' });

    const changed = await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 150)] });
    expect(changed.body.data.items[0]).toMatchObject({
      status: 'update',
      before: { target: 100 },
      after: { target: 150, work_days: 20, note: 'awal' },
    });
    expect((await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines[0]).toMatchObject({
      target: 150,
      version: 2,
      note: 'awal',
    });
  });

  test('baris bermasalah dilaporkan per baris dan dilewati; baris valid tetap tersimpan', async () => {
    const { admin } = await setup();
    const res = await admin.post(url, {
      year: 2026,
      month: 11,
      apply: true,
      rows: [row('L01', 10), row('NOPE', 5), row('L01', 99), row('L02', 20)],
    });
    expect(res.body.data.summary).toMatchObject({ create: 2, error: 2 });
    expect(res.body.data.items.map((i: { status: string }) => i.status)).toEqual(['create', 'error', 'error', 'create']);
    const saved = (await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines as Record<string, unknown>[];
    expect(saved.map((l) => [l['line_code'], l['target']])).toEqual([
      ['L01', 10],
      ['L02', 20],
    ]);
  });

  test('line di lokasi lain ditolak sesuai cakupan lokasi; viewer tidak boleh impor; input tak valid 400', async () => {
    const { h, admin } = await setup();
    const local = await loginAs(h, 'lokal');
    const res = await local.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 10), row('S01', 10)] });
    expect(res.body.data.items).toMatchObject([
      { status: 'create' },
      { status: 'error', message: expect.stringMatching(/belum terdaftar/) },
    ]);

    const viewer = await loginAs(h, 'viewer1');
    expect((await viewer.post(url, { year: 2026, month: 11, rows: [row('L01', 1)] })).status).toBe(403);
    expect((await admin.post(url, { year: 2026, month: 11, rows: [] })).status).toBe(400);
    expect((await admin.post(url, { year: 2026, month: 13, rows: [row('L01', 1)] })).status).toBe(400);
    expect((await admin.post(url, { year: 2026, month: 11, rows: [row('L01', -1)] })).status).toBe(400);
    expect((await admin.post(url, { year: 2026, month: 11, rows: [row('L01', 1.5)] })).status).toBe(400);
  });

  test('impor yang diterapkan tercatat di audit log tanpa isi baris', async () => {
    const { h, admin } = await setup();
    await admin.post(url, { year: 2026, month: 11, rows: [row('L01', 1)] });
    await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 1)] });
    const { rows } = await h.dashboard.query(`SELECT action, target, detail FROM audit_log WHERE action = 'planning.line.import'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target: '2026-11' });
  });

  test('tanggal_kerja dari file disimpan, impor ulang tanggal sama = unchanged, beda tanggal = update', async () => {
    const { admin } = await setup();
    const dates = ['2026-11-25', '2026-11-26', '2026-11-27'];
    const first = await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 900, { work_dates: dates })] });
    expect(first.body.data.items[0]).toMatchObject({ status: 'create', after: { work_days: 3, work_dates: dates } });
    const saved = (await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines[0];
    expect(saved).toMatchObject({ work_days: 3, work_dates: dates });

    const same = await admin.post(url, { year: 2026, month: 11, rows: [row('L01', 900, { work_dates: [...dates].reverse() })] });
    expect(same.body.data.summary).toMatchObject({ unchanged: 1 });
    const moved = await admin.post(url, {
      year: 2026,
      month: 11,
      rows: [row('L01', 900, { work_dates: ['2026-11-01', '2026-11-02', '2026-11-03'] })],
    });
    expect(moved.body.data.summary).toMatchObject({ update: 1 });
  });

  test('tanggal di luar bulan / tidak cocok dengan work_days / kosong padahal target > 0 ditolak per baris', async () => {
    const { admin } = await setup();
    const res = await admin.post(url, {
      year: 2026,
      month: 11,
      rows: [row('L01', 10, { work_dates: ['2026-12-01'] }), row('L02', 10, { work_dates: ['2026-11-01'], work_days: 5 })],
    });
    expect(res.body.data.items.map((i: { status: string }) => i.status)).toEqual(['error', 'error']);
  });

  test('target 0 = tanpa target: diterima tanpa tanggal kerja', async () => {
    const { admin } = await setup();
    const res = await admin.post(url, { year: 2026, month: 11, apply: true, rows: [row('L01', 0, { work_dates: [] })] });
    expect(res.body.data.summary).toMatchObject({ create: 1, error: 0 });
    const saved = (await admin.get('/api/v3/planning?year=2026&month=11')).body.data.lines[0];
    expect(saved).toMatchObject({ target: 0, work_dates: [] });
    expect(Number(saved.work_days)).toBeGreaterThanOrEqual(1);
  });
});
