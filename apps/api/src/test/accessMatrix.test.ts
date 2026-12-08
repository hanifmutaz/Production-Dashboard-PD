import { describe, expect, it } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

/**
 * Matriks akses lintas lokasi (acceptance test sebelum dibuka ke subcont).
 *
 *                        data internal   data sgp   data systech
 *   login Hirose (pusat)      ✅           ✅          ✅
 *   login SGP                 ❌           ✅          ❌
 *   login Systech             ❌           ❌          ✅
 *
 * Setiap jalur data diuji langsung ke API (bukan lewat UI) karena UI hanya kosmetik;
 * yang menentukan adalah penolakan di server.
 */
const SITES = ['internal', 'sgp', 'systech'] as const;
type Site = (typeof SITES)[number];
/** Line contoh per lokasi di harness (systech belum punya line). */
const LINE_OF: Partial<Record<Site, string>> = { internal: 'L01', sgp: 'S01' };

const LOGINS: ReadonlyArray<{ readonly user: string; readonly scope: readonly Site[] }> = [
  { user: 'hirose1', scope: ['internal', 'sgp', 'systech'] },
  { user: 'sgp1', scope: ['sgp'] },
  { user: 'systech1', scope: ['systech'] },
];

const RANGE = 'start=2026-11-23&end=2026-11-24';

/** Setiap jalur yang menerima parameter lokasi dari klien. */
const LOCATION_PATHS: ReadonlyArray<{ readonly name: string; readonly url: (s: Site) => string }> = [
  { name: 'reporting/summary/current', url: (s) => `/api/v3/reporting/summary/current?location=${s}` },
  { name: 'reporting/summary/range', url: (s) => `/api/v3/reporting/summary/range?${RANGE}&location=${s}` },
  { name: 'reporting/trend/range', url: (s) => `/api/v3/reporting/trend/range?${RANGE}&location=${s}` },
  { name: 'reporting/line-metrics', url: (s) => `/api/v3/reporting/line-metrics?${RANGE}&location=${s}` },
  { name: 'reporting/stoptime', url: (s) => `/api/v3/reporting/stoptime?${RANGE}&location=${s}` },
  { name: 'executive/trend', url: (s) => `/api/v3/executive/trend?year=2026&tempat=${s}` },
  { name: 'executive/calendar', url: (s) => `/api/v3/executive/calendar?year=2026&month=11&tempat=${s}` },
];

async function setup() {
  const h = await createHarness();
  await h.createUser('hirose1', 'admin');
  await h.createUser('sgp1', 'admin', 'password-rahasia-1', ['sgp']);
  await h.createUser('systech1', 'admin', 'password-rahasia-1', ['systech']);
  const sessions = {
    hirose1: await loginAs(h, 'hirose1'),
    sgp1: await loginAs(h, 'sgp1'),
    systech1: await loginAs(h, 'systech1'),
  };
  return { h, sessions };
}

describe('matriks akses lokasi: Hirose / SGP / Systech', () => {
  it.each(LOCATION_PATHS)('$name: 200 hanya untuk lokasi dalam scope, 403 untuk sisanya', async ({ url }) => {
    const { sessions } = await setup();
    for (const { user, scope } of LOGINS) {
      for (const site of SITES) {
        const res = await sessions[user as keyof typeof sessions].get(url(site));
        const expected = scope.includes(site) ? 200 : 403;
        expect(res.status, `${user} → ${site}`).toBe(expected);
      }
    }
  });

  it('jalur tanpa parameter lokasi tidak menjatuhkan akun subcont ke data Hirose', async () => {
    const { sessions } = await setup();
    // Tanpa ?location, SGP/Systech harus otomatis ke lokasinya sendiri, bukan 'internal'.
    expect((await sessions.sgp1.get('/api/v3/reporting/summary/current')).status).toBe(200);
    expect((await sessions.systech1.get('/api/v3/reporting/summary/current')).status).toBe(200);
  });

  it('line milik lokasi lain tidak bisa dibuka lewat kode line', async () => {
    const { sessions } = await setup();
    // Harness: L01 = internal, S01 = sgp.
    expect((await sessions.hirose1.get('/api/v3/reporting/line-detail?line=S01')).status).not.toBe(403);
    expect((await sessions.sgp1.get('/api/v3/reporting/line-detail?line=S01')).status).not.toBe(403);
    expect((await sessions.sgp1.get('/api/v3/reporting/line-detail?line=L01')).status).toBe(403);
    expect((await sessions.systech1.get('/api/v3/reporting/line-detail?line=S01')).status).toBe(403);
    expect((await sessions.systech1.get('/api/v3/reporting/line-detail?line=L01')).status).toBe(403);
  });

  it('Tab semua lokasi / KPI per lokasi / Ranking: /sites dan /executive/month hanya memuat lokasi sendiri', async () => {
    const { sessions } = await setup();
    for (const { user, scope } of LOGINS) {
      const s = sessions[user as keyof typeof sessions];
      const sites = await s.get('/api/v3/sites');
      expect(Object.keys(sites.body.data).sort(), `${user} /sites`).toEqual([...scope].sort());
      const exec = await s.get('/api/v3/executive/month?year=2026&month=11');
      expect(exec.status).toBe(200);
      const tempat = exec.body.data.locations.map((l: { tempat: string }) => l.tempat).sort();
      expect(tempat, `${user} /executive/month`).toEqual([...scope].sort());
      // Total/ranking tidak boleh menghitung lokasi di luar scope.
      expect(
        [...exec.body.data.totalIncludes].every((t: string) => scope.includes(t as Site)),
        `${user} total`,
      ).toBe(true);
    }
  });

  it('Pilihan lokasi export: lokasi di luar scope ditolak di preview dan download, kombinasi campur juga ditolak', async () => {
    const { sessions } = await setup();
    const body = (locations: Site[]) => ({
      start: '2026-11-23',
      end: '2026-11-24',
      ds: 'line_day',
      agg: 'day',
      locations,
      columns: ['tgl', 'lok', 'line', 'ac'],
    });
    for (const { user, scope } of LOGINS) {
      const s = sessions[user as keyof typeof sessions];
      for (const site of SITES) {
        const expected = scope.includes(site) ? 200 : 403;
        expect((await s.post('/api/v3/export/preview', body([site]))).status, `${user} preview ${site}`).toBe(expected);
        expect((await s.post('/api/v3/export', { ...body([site]), format: 'csv-standard' })).status, `${user} download ${site}`).toBe(
          expected,
        );
      }
      // Satu lokasi sendiri + satu lokasi lain: seluruh request harus ditolak, bukan disaring diam-diam.
      if (scope.length === 1) {
        const other = SITES.find((x) => x !== scope[0]) as Site;
        expect((await s.post('/api/v3/export/preview', body([scope[0] as Site, other]))).status, `${user} campur`).toBe(403);
        expect((await s.post('/api/v3/export/preview', body([...SITES]))).status, `${user} semua lokasi`).toBe(403);
      }
    }
  });

  it('daftar line (master) hanya berisi line lokasi sendiri', async () => {
    const { sessions } = await setup();
    const lokasiOf = async (user: keyof typeof sessions) => {
      const res = await sessions[user].get('/api/v3/lines');
      expect(res.status).toBe(200);
      return [...new Set((res.body.data as Array<{ location: string }>).map((l) => l.location))].sort();
    };
    expect(await lokasiOf('hirose1')).toEqual(['internal', 'sgp']); // harness hanya seed internal + sgp
    expect(await lokasiOf('sgp1')).toEqual(['sgp']);
    expect(await lokasiOf('systech1')).toEqual([]);
  });

  it('target & kalender: akun subcont tidak bisa menulis ke lokasi lain', async () => {
    const { sessions } = await setup();
    for (const { user, scope } of LOGINS.filter((l) => l.scope.length === 1)) {
      const s = sessions[user as keyof typeof sessions];
      for (const site of SITES) {
        const expected = scope.includes(site) ? [200, 201, 409] : [403];
        const line = LINE_OF[site];
        if (line) {
          const target = await s.put('/api/v3/planning/line', { line_code: line, year: 2026, month: 11, target: 1000, work_days: 21 });
          expect(expected, `${user} target ${site} → ${target.status}`).toContain(target.status);
        }
        const cal = await s.put('/api/v3/executive/calendar', { year: 2026, month: 11, tempat: site, holidays: [] });
        expect(expected, `${user} kalender ${site} → ${cal.status}`).toContain(cal.status);
      }
    }
  });
});
