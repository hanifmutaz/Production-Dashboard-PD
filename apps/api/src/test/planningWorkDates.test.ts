import { describe, expect, test } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

async function setup() {
  const h = await createHarness({});
  await h.createUser('admin1', 'admin');
  return { h, admin: await loginAs(h, 'admin1') };
}

const put = '/api/v3/planning/line';
const list = '/api/v3/planning?year=2026&month=12';

describe('target per line: hari kerja berdasarkan tanggal', () => {
  test('tanggal disimpan per bulan dan work_days dihitung dari jumlah tanggal', async () => {
    const { admin } = await setup();
    const res = await admin.put(put, {
      line_code: 'L01',
      year: 2026,
      month: 12,
      target: 3000,
      // tanggal di luar bulan, duplikat, dan tidak valid dibuang
      work_dates: ['2026-12-29', '2026-12-30', '2026-12-31', '2026-12-31', '2026-11-30', 'xx'],
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ work_days: 3, work_dates: ['2026-12-29', '2026-12-30', '2026-12-31'] });

    const saved = (await admin.get(list)).body.data.lines[0];
    expect(saved).toMatchObject({ line_code: 'L01', work_days: 3, active: true, work_dates: ['2026-12-29', '2026-12-30', '2026-12-31'] });
    // bulan lain tidak ikut berubah
    expect((await admin.get('/api/v3/planning?year=2027&month=1')).body.data.lines).toHaveLength(0);
  });

  test('update memakai version dan mengganti tanggal; kosong/semuanya di luar bulan = 400', async () => {
    const { admin } = await setup();
    await admin.put(put, { line_code: 'L01', year: 2026, month: 12, target: 100, work_dates: ['2026-12-01'] });
    const upd = await admin.put(put, {
      line_code: 'L01',
      year: 2026,
      month: 12,
      target: 200,
      work_dates: ['2026-12-30', '2026-12-31'],
      version: 1,
    });
    expect(upd.body.data).toMatchObject({ target: 200, work_days: 2, version: 2 });
    for (const work_dates of [[], ['2026-11-30']]) {
      const bad = await admin.put(put, { line_code: 'L01', year: 2026, month: 12, target: 1, work_dates, version: 2 });
      expect(bad.status).toBe(400);
    }
    // tanpa tanggal dan tanpa work_days → 400
    expect((await admin.put(put, { line_code: 'L02', year: 2026, month: 12, target: 1 })).status).toBe(400);
  });

  test('klien lama yang hanya mengirim work_days tetap bisa menyimpan (tanggal kosong)', async () => {
    const { admin } = await setup();
    const res = await admin.put(put, { line_code: 'L01', year: 2026, month: 12, target: 100, work_days: 20 });
    expect(res.body.data).toMatchObject({ work_days: 20, work_dates: [] });
  });

  test('line nonaktif tidak bisa diberi target, dan diberi tanda di daftar target', async () => {
    const { h, admin } = await setup();
    await admin.put(put, { line_code: 'L02', year: 2026, month: 12, target: 500, work_dates: ['2026-12-10'] });
    await h.dashboard.query(`UPDATE lines SET active = false WHERE line_code = 'L02'`);

    const blocked = await admin.put(put, { line_code: 'L02', year: 2026, month: 12, target: 600, work_dates: ['2026-12-10'], version: 1 });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error?.message ?? JSON.stringify(blocked.body)).toMatch(/nonaktif/i);

    const body = (await admin.get(list)).body.data;
    expect(body.lines[0]).toMatchObject({ line_code: 'L02', active: false });
    // total lokasi hanya menghitung line aktif
    expect(body.locations).toHaveLength(0);
  });

  test('impor: line nonaktif ditolak per baris; impor yang mengubah jumlah hari menghapus tanggal lama', async () => {
    const { h, admin } = await setup();
    await admin.put(put, { line_code: 'L01', year: 2026, month: 12, target: 100, work_dates: ['2026-12-30', '2026-12-31'] });
    await h.dashboard.query(`UPDATE lines SET active = false WHERE line_code = 'L03'`);
    const url = '/api/v3/planning/line/import';

    // target berubah, jumlah hari tidak → tanggal dipertahankan
    await admin.post(url, { year: 2026, month: 12, apply: true, rows: [{ line_code: 'L01', target: 150 }] });
    expect((await admin.get(list)).body.data.lines[0]).toMatchObject({
      target: 150,
      work_days: 2,
      work_dates: ['2026-12-30', '2026-12-31'],
    });

    const res = await admin.post(url, {
      year: 2026,
      month: 12,
      apply: true,
      rows: [
        { line_code: 'L01', target: 150, work_days: 10 },
        { line_code: 'L03', target: 5 },
      ],
    });
    expect(res.body.data.items.map((i: { status: string }) => i.status)).toEqual(['update', 'error']);
    expect(res.body.data.items[1].message).toMatch(/nonaktif/i);
    expect((await admin.get(list)).body.data.lines[0]).toMatchObject({ work_days: 10, work_dates: [] });
  });

  test('target 0 boleh disimpan tanpa tanggal kerja; target > 0 tetap wajib tanggal', async () => {
    const { admin } = await setup();
    const zero = await admin.put(put, { line_code: 'L01', year: 2026, month: 12, target: 0, work_dates: [] });
    expect(zero.status).toBe(200);
    expect(zero.body.data).toMatchObject({ target: 0, work_dates: [] });
    expect(Number(zero.body.data.work_days)).toBeGreaterThanOrEqual(1);
    const bad = await admin.put(put, { line_code: 'L02', year: 2026, month: 12, target: 50, work_dates: [] });
    expect(bad.status).toBe(400);
  });
});
