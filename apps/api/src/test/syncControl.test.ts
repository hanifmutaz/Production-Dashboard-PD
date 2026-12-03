import { describe, expect, test } from 'vitest';
import request from 'supertest';
import { createHarness, type Harness } from './harness.js';
import { loginAs } from './agent.js';
import { DEFAULT_SYNC_CONTROL } from '../modules/sync/control.js';

// Jam harness: 2026-11-24 10:00 WIB → "hari ini" = 2026-11-24.
const KEY = { sgp: 'sgp-key-123456', systech: 'systech-key-123456' } as const;

async function setup(opts: { subcontEnabled?: boolean; syncKeys?: { sgp: string; systech: string } } = {}) {
  const h = await createHarness({ subcontEnabled: true, ...opts });
  await h.createUser('admin1', 'admin');
  await h.createUser('viewer1', 'viewer');
  await h.createUser('lokal', 'admin', 'password-rahasia-1', ['internal']);
  return { h, admin: await loginAs(h, 'admin1') };
}

const control = (h: Harness, source: 'sgp' | 'systech', key: string = KEY[source]) =>
  request(h.app).get('/api/sync/control').query({ source }).set('x-sync-key', key);

const pushDay = (h: Harness, source: 'sgp' | 'systech', date: string, timestamp: string) =>
  request(h.app)
    .post('/api/sync')
    .set('x-sync-key', KEY[source])
    .send({ source, type: 'production-day-' + date, timestamp, data: { date, totals: [], details: [], events: [] } });

describe('GET /api/sync/control (sisi pengirim)', () => {
  test('menolak saat subcont off, kunci salah, atau source tidak valid; membalas default bila belum diatur', async () => {
    const off = await setup({ subcontEnabled: false });
    expect((await control(off.h, 'sgp')).status).toBe(503);

    const { h } = await setup();
    expect((await control(h, 'sgp', 'salah-salah-salah')).status).toBe(401);
    expect((await control(h, 'systech', KEY.sgp)).status).toBe(401);
    expect((await request(h.app).get('/api/sync/control').query({ source: 'internal' }).set('x-sync-key', KEY.sgp)).status).toBe(400);
    expect((await request(h.app).get('/api/sync/control').query({ source: 'sgp' })).status).toBe(401);

    const ok = await control(h, 'sgp');
    expect(ok.body).toEqual({
      ok: true,
      control: { paused: false, intervalSec: 60, nightly: DEFAULT_SYNC_CONTROL.nightly, commands: [] },
    });
  });

  test('pengaturan dari Settings dipakai per lokasi; jeda mengosongkan perintah; skema ketat menolak nilai berbahaya', async () => {
    const { h, admin } = await setup();
    const value = {
      sgp: { paused: true, intervalSec: 120 },
      systech: { paused: false, intervalSec: 30 },
      nightly: { enabled: false, days: 10, hour: 4 },
    };
    expect((await admin.put('/api/v3/settings/sync.control', { value })).status).toBe(200);
    expect((await control(h, 'sgp')).body.control).toMatchObject({
      paused: true,
      intervalSec: 120,
      nightly: { enabled: false, days: 10, hour: 4 },
    });
    expect((await control(h, 'systech')).body.control).toMatchObject({ paused: false, intervalSec: 30 });

    const bad = (patch: object) => admin.put('/api/v3/settings/sync.control', { value: { ...value, ...patch }, version: 1 });
    expect((await bad({ sgp: { paused: false, intervalSec: 5 } })).status).toBe(400);
    expect((await bad({ nightly: { enabled: true, days: 500, hour: 2 } })).status).toBe(400);
    expect((await bad({ nightly: { enabled: true, days: 31, hour: 25 } })).status).toBe(400);
    expect((await bad({ extra: 1 })).status).toBe(400);
  });
});

describe('perintah kirim-ulang dari Settings', () => {
  test('alur lengkap: dibuat → dikirim ke pengirim → selesai setelah snapshot diterima ulang', async () => {
    const { h, admin } = await setup();
    const old = '2026-11-24T02:00:00.000Z';
    for (const d of ['2026-11-22', '2026-11-23']) await pushDay(h, 'sgp', d, old);

    const made = await admin.post('/api/v3/sync-control/commands', { source: 'sgp', from: '2026-11-22', to: '2026-11-23' });
    expect(made.status).toBe(201);
    const [id] = made.body.data.ids as number[];

    // Pengirim lain tidak menerima perintah ini.
    expect((await control(h, 'systech')).body.control.commands).toEqual([]);
    const first = await control(h, 'sgp');
    expect(first.body.control.commands).toEqual([{ id, from: '2026-11-22', to: '2026-11-23' }]);
    let list = (await admin.get('/api/v3/sync-control')).body.data.commands;
    expect(list[0]).toMatchObject({ id, state: 'running', days: 2, received: 0 });

    // Pengirim mengirim ulang kedua hari (timestamp lebih baru) → perintah selesai, tidak dikirim lagi.
    const fresh = '2026-11-24T03:00:00.000Z';
    for (const d of ['2026-11-22', '2026-11-23']) expect((await pushDay(h, 'sgp', d, fresh)).body.accepted).toBe(true);
    list = (await admin.get('/api/v3/sync-control')).body.data.commands;
    expect(list[0]).toMatchObject({ id, state: 'running', received: 2 });
    expect((await control(h, 'sgp')).body.control.commands).toEqual([]);
    list = (await admin.get('/api/v3/sync-control')).body.data.commands;
    expect(list[0]).toMatchObject({ id, state: 'done', received: 2 });
  });

  test('source=all membuat satu perintah per lokasi yang punya kunci', async () => {
    const { h, admin } = await setup();
    const made = await admin.post('/api/v3/sync-control/commands', { source: 'all', from: '2026-11-20', to: '2026-11-24' });
    expect(made.body.data.ids).toHaveLength(2);
    expect((await control(h, 'sgp')).body.control.commands).toHaveLength(1);
    expect((await control(h, 'systech')).body.control.commands).toHaveLength(1);
  });

  test('perintah ke lokasi yang dijeda tidak dikirim; yang dibatalkan tidak dikirim lagi dan tidak bisa dibatalkan dua kali', async () => {
    const { h, admin } = await setup();
    await admin.put('/api/v3/settings/sync.control', {
      value: { ...DEFAULT_SYNC_CONTROL, sgp: { paused: true, intervalSec: 60 } },
    });
    const made = await admin.post('/api/v3/sync-control/commands', { source: 'sgp', from: '2026-11-24', to: '2026-11-24' });
    const [id] = made.body.data.ids as number[];
    expect((await control(h, 'sgp')).body.control).toMatchObject({ paused: true, commands: [] });

    expect((await admin.delete(`/api/v3/sync-control/commands/${id}`)).status).toBe(200);
    expect((await admin.delete(`/api/v3/sync-control/commands/${id}`)).status).toBe(404);
    await admin.put('/api/v3/settings/sync.control', { value: DEFAULT_SYNC_CONTROL, version: 1 });
    expect((await control(h, 'sgp')).body.control.commands).toEqual([]);
    expect((await admin.get('/api/v3/sync-control')).body.data.commands[0]).toMatchObject({ id, state: 'cancelled' });
  });

  test('validasi rentang, batas perintah terbuka, dan hak akses', async () => {
    const { h, admin } = await setup();
    const post = (b: object) => admin.post('/api/v3/sync-control/commands', b);
    expect((await post({ source: 'sgp', from: '2026-11-25', to: '2026-11-25' })).status).toBe(400); // melewati hari ini
    expect((await post({ source: 'sgp', from: '2026-11-24', to: '2026-11-20' })).status).toBe(400); // terbalik
    expect((await post({ source: 'sgp', from: '2026-08-01', to: '2026-11-24' })).status).toBe(400); // > 62 hari
    expect((await post({ source: 'internal', from: '2026-11-24', to: '2026-11-24' })).status).toBe(400);
    expect((await post({ source: 'sgp', from: '2026-13-01', to: '2026-13-02' })).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await post({ source: 'sgp', from: '2026-11-24', to: '2026-11-24' })).status).toBe(201);
    expect((await post({ source: 'sgp', from: '2026-11-24', to: '2026-11-24' })).status).toBe(409);

    const viewer = await loginAs(h, 'viewer1');
    expect((await viewer.post('/api/v3/sync-control/commands', { source: 'sgp', from: '2026-11-24', to: '2026-11-24' })).status).toBe(403);
    const local = await loginAs(h, 'lokal');
    expect((await local.get('/api/v3/sync-control')).status).toBe(403);
    expect((await local.post('/api/v3/sync-control/commands', { source: 'sgp', from: '2026-11-24', to: '2026-11-24' })).status).toBe(403);
    expect((await request(h.app).get('/api/v3/sync-control')).status).toBe(401);
  });

  test('lokasi tanpa kunci sync ditolak jelas; source=all hanya untuk lokasi berkunci', async () => {
    const { h, admin } = await setup({ syncKeys: { sgp: KEY.sgp, systech: '' } });
    const body = { from: '2026-11-24', to: '2026-11-24' };
    const refused = await admin.post('/api/v3/sync-control/commands', { source: 'systech', ...body });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SYNC_KEY_MISSING');
    expect((await admin.post('/api/v3/sync-control/commands', { source: 'all', ...body })).body.data.ids).toHaveLength(1);
    expect((await admin.get('/api/v3/sync-control')).body.data.senders.map((s: { keyConfigured: boolean }) => s.keyConfigured)).toEqual([
      true,
      false,
    ]);
    expect((await control(h, 'systech', 'x')).status).toBe(401);
  });

  test('audit mencatat pembuatan dan pembatalan perintah', async () => {
    const { h, admin } = await setup();
    const made = await admin.post('/api/v3/sync-control/commands', { source: 'sgp', from: '2026-11-24', to: '2026-11-24' });
    await admin.delete(`/api/v3/sync-control/commands/${made.body.data.ids[0]}`);
    const { rows } = await h.dashboard.query(`SELECT action FROM audit_log WHERE action LIKE 'sync.command.%' ORDER BY id`);
    expect(rows.map((r) => r['action'])).toEqual(['sync.command.create', 'sync.command.cancel']);
  });
});

describe('GET /api/v3/sync-control (status)', () => {
  test('menampilkan hari yang belum masuk pada jendela kirim-ulang malam dan jejak pengirim', async () => {
    const { h, admin } = await setup();
    await admin.put('/api/v3/settings/sync.control', { value: { ...DEFAULT_SYNC_CONTROL, nightly: { enabled: true, days: 5, hour: 2 } } });
    await pushDay(h, 'sgp', '2026-11-24', '2026-11-24T02:59:00.000Z');
    await pushDay(h, 'sgp', '2026-11-22', '2026-11-24T02:59:00.000Z');
    await control(h, 'sgp');
    const res = (await admin.get('/api/v3/sync-control')).body.data;
    expect(res).toMatchObject({ envEnabled: true, today: '2026-11-24' });
    const sgp = res.senders.find((s: { source: string }) => s.source === 'sgp');
    expect(sgp).toMatchObject({ keyConfigured: true, paused: false });
    expect(sgp.window).toMatchObject({
      from: '2026-11-20',
      to: '2026-11-24',
      days: 5,
      missing: ['2026-11-20', '2026-11-21', '2026-11-23'],
    });
    expect(sgp.lastPolled).toEqual(expect.any(String));
    const systech = res.senders.find((s: { source: string }) => s.source === 'systech');
    expect(systech.window.missing).toHaveLength(5);
    expect(systech.lastPolled).toBeNull();
  });
});
