import { describe, expect, it } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

/**
 * Instance subcont (LOCAL_SITE): view ConMas lokal dipakai sebagai kunci 'internal',
 * tampil sebagai SGP/Systech, dan lokasi lain tidak ada sama sekali di instance ini.
 * Hak admin pusat (approve registrasi, discover line) tetap utuh.
 */
describe('instance subcont (LOCAL_SITE)', () => {
  it.each(['sgp', 'systech'] as const)('admin %s: hanya lokasi lokal, hak admin tetap utuh', async (site) => {
    const h = await createHarness({ localSite: site });
    await h.createUser('admin1', 'admin'); // scope 3 lokasi (hasil createAdmin)
    const a = await loginAs(h, 'admin1');

    const me = await a.get('/api/v3/auth/me');
    expect(me.body.data.instance).toEqual({ site });

    // /sites hanya memuat lokasi lokal
    expect(Object.keys((await a.get('/api/v3/sites')).body.data)).toEqual(['internal']);

    // Executive: tanpa baris SGP/Systech "On Hold", total tidak menghitung lokasi lain
    const exec = await a.get('/api/v3/executive/month?year=2026&month=11');
    expect(exec.status).toBe(200);
    expect(exec.body.data.locations.map((l: { tempat: string }) => l.tempat)).toEqual(['internal']);

    // Jalur data menolak lokasi yang tidak ada di instance ini
    for (const other of ['sgp', 'systech']) {
      expect((await a.get(`/api/v3/reporting/summary/current?location=${other}`)).status).toBe(403);
      expect((await a.get(`/api/v3/executive/trend?year=2026&tempat=${other}`)).status).toBe(403);
    }
    expect((await a.get('/api/v3/reporting/summary/current?location=internal')).status).toBe(200);

    // Hak admin pusat tidak ikut terpotong
    expect((await a.get('/api/v3/access/registrations')).status).toBe(200);
    expect((await a.get('/api/v3/lines/discover')).status).toBe(200);
  });

  it('export memakai nama lokasi lokal, bukan "Hirose Internal"', async () => {
    const h = await createHarness({ localSite: 'sgp' });
    await h.createUser('admin1', 'admin');
    h.addReports([
      { line: 'L01', date: '2026-11-24', shift: 'Shift 1 (2 Shift)', plan: 1000, actual: 900, jamTarget: 480, jamEfektif: 450, oee: 80 },
    ]);
    const a = await loginAs(h, 'admin1');
    const res = await a.post('/api/v3/export/preview', {
      start: '2026-11-23',
      end: '2026-11-24',
      ds: 'line_day',
      agg: 'day',
      locations: ['internal'],
      columns: ['tgl', 'lok', 'line', 'ac'],
    });
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('Hirose Internal');
    expect(text).toContain('Subcont SGP');
    // lokasi lain ditolak
    const other = await a.post('/api/v3/export/preview', {
      start: '2026-11-23',
      end: '2026-11-24',
      ds: 'line_day',
      agg: 'day',
      locations: ['systech'],
      columns: ['tgl'],
    });
    expect(other.status).toBe(403);
  });

  it('dashboard pusat (tanpa LOCAL_SITE) tidak berubah', async () => {
    const h = await createHarness();
    await h.createUser('admin1', 'admin');
    const a = await loginAs(h, 'admin1');
    expect((await a.get('/api/v3/auth/me')).body.data.instance).toBeNull();
    expect(Object.keys((await a.get('/api/v3/sites')).body.data).sort()).toEqual(['internal', 'sgp', 'systech']);
  });
});
