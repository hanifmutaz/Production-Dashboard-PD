import { describe, expect, test } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

// Harness: "hari ini" = 2026-11-24 (WIB). Line L01/L02/L03 = internal, S01 = sgp.
async function setup() {
  const h = await createHarness();
  await h.createUser('admin1', 'admin');
  await h.createUser('spv', 'supervisor', 'password-rahasia-1', ['internal']);
  await h.createUser('spvsgp', 'supervisor', 'password-rahasia-1', ['sgp']);
  await h.createUser('viewer1', 'viewer');
  return {
    h,
    admin: await loginAs(h, 'admin1'),
    spv: await loginAs(h, 'spv'),
    spvSgp: await loginAs(h, 'spvsgp'),
    viewer: await loginAs(h, 'viewer1'),
  };
}

const url = '/api/v3/line-notes';
const range = `${url}?start=2026-11-01&end=2026-11-30`;
const body = (extra: Record<string, unknown> = {}) => ({ line_code: 'L01', day: '2026-11-20', reason: 'maintenance', ...extra });

describe('keterangan line tidak jalan', () => {
  test('supervisor menyimpan alasan; terbaca oleh viewer; audit tercatat', async () => {
    const { h, spv, viewer } = await setup();
    const put = await spv.put(url, body({ note: 'Motor conveyor terbakar' }));
    expect(put.status).toBe(200);
    expect(put.body.data).toMatchObject({
      line_code: 'L01',
      day: '2026-11-20',
      reason: 'maintenance',
      note: 'Motor conveyor terbakar',
      version: 1,
    });

    const list = await viewer.get(range);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ line_code: 'L01', day: '2026-11-20', reason: 'maintenance', updated_by: expect.any(String) });

    const audit = h.dashboardDb.public.many(`SELECT action, target FROM audit_log WHERE action LIKE 'lineNote.%'`);
    expect(audit).toEqual([{ action: 'lineNote.save', target: 'L01/2026-11-20' }]);
  });

  test('viewer tidak boleh menulis atau menghapus (server-side)', async () => {
    const { viewer } = await setup();
    expect((await viewer.put(url, body())).status).toBe(403);
    expect((await viewer.delete(`${url}?line=L01&day=2026-11-20`)).status).toBe(403);
  });

  test('isolasi lokasi: supervisor sgp tidak bisa menulis line internal dan tidak melihat catatannya', async () => {
    const { spv, spvSgp } = await setup();
    expect((await spvSgp.put(url, body())).status).toBe(403);
    await spv.put(url, body());
    const seen = await spvSgp.get(range);
    expect(seen.status).toBe(200);
    expect(seen.body.data).toHaveLength(0);
    expect((await spvSgp.get(`${range}&location=internal`)).status).toBe(403);
    expect((await spvSgp.put(url, body({ line_code: 'S01' }))).status).toBe(200);
  });

  test('validasi: kode asing, Lainnya tanpa catatan, tanggal masa depan, line tak terdaftar', async () => {
    const { spv } = await setup();
    expect((await spv.put(url, body({ reason: 'ngantuk' }))).status).toBe(400);
    const other = await spv.put(url, body({ reason: 'other', note: '  ' }));
    expect(other.status).toBe(400);
    expect(other.body.error.message).toMatch(/wajib/);
    expect((await spv.put(url, body({ reason: 'other', note: 'Audit customer' }))).status).toBe(200);
    expect((await spv.put(url, body({ day: '2026-11-25' }))).status).toBe(400);
    expect((await spv.put(url, body({ day: '2026-11-24', line_code: 'L02' }))).status).toBe(200); // hari ini boleh
    expect((await spv.put(url, body({ line_code: 'NOPE' }))).status).toBe(404);
  });

  test('optimistic locking: tanpa version pada baris yang ada → 409; version benar → naik; version basi → 409', async () => {
    const { spv } = await setup();
    await spv.put(url, body());
    expect((await spv.put(url, body({ reason: 'material' }))).status).toBe(409);
    const upd = await spv.put(url, body({ reason: 'material', version: 1 }));
    expect(upd.status).toBe(200);
    expect(upd.body.data).toMatchObject({ reason: 'material', version: 2 });
    expect((await spv.put(url, body({ reason: 'manpower', version: 1 }))).status).toBe(409);
  });

  test('hapus: baris hilang, audit tercatat, hapus lagi → 404', async () => {
    const { h, spv } = await setup();
    await spv.put(url, body());
    expect((await spv.delete(`${url}?line=L01&day=2026-11-20`)).status).toBe(200);
    expect((await spv.get(range)).body.data).toHaveLength(0);
    expect((await spv.delete(`${url}?line=L01&day=2026-11-20`)).status).toBe(404);
    const audit = h.dashboardDb.public.many(`SELECT action FROM audit_log WHERE action LIKE 'lineNote.%' ORDER BY id`);
    expect(audit.map((a) => a['action'])).toEqual(['lineNote.save', 'lineNote.delete']);
  });

  test('filter rentang dan line; tanpa login ditolak', async () => {
    const { h, spv, admin } = await setup();
    await spv.put(url, body({ day: '2026-11-10' }));
    await spv.put(url, body({ day: '2026-11-20' }));
    await spv.put(url, body({ line_code: 'L02', day: '2026-11-20' }));
    expect((await admin.get('/api/v3/line-notes?start=2026-11-15&end=2026-11-30')).body.data).toHaveLength(2);
    expect((await admin.get(`${range}&line=L02`)).body.data).toHaveLength(1);
    const anon = await import('supertest').then((m) => m.default(h.app).get(range));
    expect(anon.status).toBe(401);
  });

  test('daftar alasan dari Settings: kode baru dipakai, wajib catatan per alasan, nonaktif ditolak, label lama aman', async () => {
    const { admin, spv, viewer } = await setup();
    const reasons = [
      { id: 'maintenance', name: 'Maintenance', requireNote: false, active: true },
      { id: 'audit', name: 'Audit customer', requireNote: true, active: true },
      { id: 'material', name: 'Material', requireNote: false, active: false },
    ];
    // Hanya admin (config.edit) yang boleh mengubah daftar; skema ketat menolak kembar / semua nonaktif / field asing.
    expect((await spv.put('/api/v3/settings/config.no_output_reasons', { value: { rows: reasons } })).status).toBe(403);
    expect((await admin.put('/api/v3/settings/config.no_output_reasons', { value: { rows: [reasons[0], reasons[0]] } })).status).toBe(400);
    expect((await admin.put('/api/v3/settings/config.no_output_reasons', { value: { rows: [{ ...reasons[2] }] } })).status).toBe(400);
    expect((await admin.put('/api/v3/settings/config.no_output_reasons', { value: { rows: [{ ...reasons[0], extra: 1 }] } })).status).toBe(
      400,
    );

    // Catatan lama dengan kode bawaan disimpan SEBELUM daftar diubah.
    await spv.put(url, body({ reason: 'material', day: '2026-11-18' }));
    expect((await admin.put('/api/v3/settings/config.no_output_reasons', { value: { rows: reasons } })).status).toBe(200);

    const noNote = await spv.put(url, body({ reason: 'audit' }));
    expect(noNote.status).toBe(400);
    expect(noNote.body.error.message).toMatch(/Audit customer/);
    expect((await spv.put(url, body({ reason: 'audit', note: 'PO customer' }))).status).toBe(200);
    const off = await spv.put(url, body({ reason: 'material', day: '2026-11-19' }));
    expect(off.status).toBe(400);
    expect(off.body.error.message).toMatch(/dinonaktifkan/);
    expect((await spv.put(url, body({ reason: 'changeover', day: '2026-11-19' }))).status).toBe(400); // kode bawaan yang tidak ada di daftar baru

    // Catatan lama tetap terbaca; viewer menerima daftar lewat /settings/runtime untuk label.
    const list = await viewer.get(range);
    expect(list.body.data.map((n: { reason: string }) => n.reason).sort()).toEqual(['audit', 'material']);
    const runtime = await viewer.get('/api/v3/settings/runtime');
    expect(runtime.body.data.find((r: { key: string }) => r.key === 'config.no_output_reasons')).toBeTruthy();
  });
});
