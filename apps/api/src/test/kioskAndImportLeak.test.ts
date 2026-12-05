import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

/**
 * Regresi kebocoran lintas-scope yang ditemukan saat audit role:
 *  1) kiosk "line" tanpa line_code = pembaca seluruh data satu lokasi.
 *  2) import target membedakan "line lokasi lain" dari "line tidak ada" (enumerasi kode line).
 */
describe('kiosk line wajib terikat line', () => {
  it('kode pairing screen=line tanpa line_code ditolak; dengan line_code diterima', async () => {
    const h = await createHarness();
    await h.createUser('hirose1', 'admin');
    const admin = await loginAs(h, 'hirose1');
    expect((await admin.post('/api/v3/access/devices/pairing-codes', { location: 'sgp', screen: 'line' })).status).toBe(400);
    expect((await admin.post('/api/v3/access/devices/pairing-codes', { location: 'sgp', line_code: 'S01' })).status).toBe(201);
  });

  it('perangkat lama (line tanpa line_code) tidak bisa membaca apa pun', async () => {
    const h = await createHarness();
    h.dashboardDb.public.none(
      `INSERT INTO devices (name, token_hash, location, line_code, screen) VALUES ('lama', '${(await import('../modules/auth/tokens.js')).hashToken('tok-lama')}', 'sgp', NULL, 'line')`,
    );
    const res = await request(h.app).get('/api/v3/reporting/summary/current?location=sgp').set('authorization', 'Device tok-lama');
    expect(res.status).toBe(401);
  });
});

describe('import target tidak membocorkan line lokasi lain', () => {
  it('line lokasi lain dan line yang tidak ada mendapat jawaban identik', async () => {
    const h = await createHarness();
    await h.createUser('sgpadmin', 'admin', 'password-rahasia-1', ['sgp']);
    const u = await loginAs(h, 'sgpadmin');
    const res = await u.post('/api/v3/planning/line/import', {
      year: 2026,
      month: 11,
      apply: false,
      rows: [
        { line_code: 'L01', target: 1 }, // ada, tetapi milik internal
        { line_code: 'ZZ99', target: 1 }, // tidak ada
        { line_code: 'S01', target: 1 }, // milik sgp
      ],
    });
    expect(res.status).toBe(200);
    const items = res.body.data.items as { line_code: string; status: string; message?: string }[];
    const other = items.find((i) => i.line_code === 'L01');
    const missing = items.find((i) => i.line_code === 'ZZ99');
    expect(other).toMatchObject({ status: 'error' });
    expect(other?.message).toBe(missing?.message);
    expect(items.find((i) => i.line_code === 'S01')?.status).toBe('create');
    // Tidak ada nilai (before/after) milik lokasi lain yang ikut terkirim.
    expect(other).not.toHaveProperty('before');
    expect(other).not.toHaveProperty('after');
  });
});
