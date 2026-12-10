import { describe, expect, it } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

const RANGE = 'start=2026-11-23&end=2026-11-24';
const loc = `${RANGE}&location=internal`;

/** Endpoint yang dipanggil tiap halaman web (lihat apps/web/src/pages). */
const PAGES: Readonly<Record<string, readonly string[]>> = {
  executive: ['executive/month?year=2026&month=11'],
  hub: [`reporting/summary/range?${loc}`, `reporting/trend/range?${loc}`],
  master: [
    'reporting/summary/current?location=internal',
    `reporting/summary/range?${loc}`,
    `reporting/trend/range?${loc}`,
    `reporting/line-metrics?${loc}`,
  ],
  stoptime: [
    'reporting/summary/current?location=internal',
    `reporting/summary/range?${loc}`,
    `reporting/line-metrics?${loc}`,
    `reporting/stoptime?${loc}`,
  ],
  'monitoring-output': [
    'lines',
    'planning?year=2026&month=11',
    'settings/shift',
    `reporting/line-metrics?${loc}`,
    'executive/calendar?year=2026&month=11&tempat=internal',
    `line-notes?${RANGE}`,
    `reporting/stoptime?${RANGE}&line=L01`,
    `reporting/reject?${RANGE}&line=L01`,
  ],
  lines: ['lines', 'reporting/line-detail?line=L01', `reporting/line-metrics?${RANGE}&line=L01`, `reporting/reject?${RANGE}&line=L01`],
  line: ['lines', 'reporting/line-detail?line=L01', `reporting/line-metrics?${RANGE}&line=L01`, `reporting/reject?${RANGE}&line=L01`],
  export: ['export/templates'],
};

describe('pembatasan menu di server', () => {
  it('role satu menu: semua data halamannya terbuka, data khusus halaman lain ditolak', async () => {
    const h = await createHarness();
    await h.createUser('adm', 'admin');
    const admin = await loginAs(h, 'adm');
    for (const [menu, urls] of Object.entries(PAGES)) {
      const code = `only-${menu}`;
      const permissions = menu === 'export' ? ['dashboard.view', 'export.run'] : ['dashboard.view'];
      expect((await admin.put(`/api/v3/access/roles/${code}`, { name: code, permissions, menus: [menu] })).status).toBe(200);
      await h.createUser(`u-${menu}`, code);
      const user = await loginAs(h, `u-${menu}`);
      for (const url of urls) expect((await user.get(`/api/v3/${url}`)).status, `${menu} → ${url}`).toBe(200);
      const executive = (await user.get('/api/v3/executive/month?year=2026&month=11')).status;
      expect(executive, `${menu} → executive`).toBe(menu === 'executive' ? 200 : 403);
      const notes = (await user.get(`/api/v3/line-notes?${RANGE}`)).status;
      expect(notes, `${menu} → line-notes`).toBe(menu === 'monitoring-output' ? 200 : 403);
    }
  }, 60_000);

  it('ganti nama tidak me-logout; ganti role me-logout', async () => {
    const h = await createHarness();
    await h.createUser('adm', 'admin');
    await h.createUser('budi', 'viewer');
    const admin = await loginAs(h, 'adm');
    const budi = await loginAs(h, 'budi');
    const find = async () =>
      ((await admin.get('/api/v3/access/users')).body.data as { id: number; email: string; version: number }[]).find((u) =>
        u.email.startsWith('budi'),
      )!;
    let u = await find();
    const same = { role: 'viewer', locations: ['internal', 'sgp', 'systech'], email: u.email };
    expect((await admin.patch(`/api/v3/access/users/${u.id}`, { ...same, display_name: 'Budi B', version: u.version })).status).toBe(200);
    expect((await budi.get('/api/v3/auth/me')).status).toBe(200);
    u = await find();
    expect((await admin.patch(`/api/v3/access/users/${u.id}`, { ...same, role: 'supervisor', version: u.version })).status).toBe(200);
    expect((await budi.get('/api/v3/auth/me')).status).toBe(401);
  });
});
