import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness.js';
import { loginAs } from './agent.js';

const body = {
  ds: 'sales',
  start: '2026-11-01',
  end: '2026-11-30',
  locations: ['internal'],
  columns: ['tgl', 'lok', 'line', 'cl', 'pcs', 'harga', 'jpy', 'idr', 'status', 'jpyMin', 'jpyMax'],
};

const rep = (line: string, date: string, actual: number, cls: string[]) => ({
  line,
  date,
  shift: 'Shift 1 (2 Shift)',
  plan: actual,
  actual,
  products: cls.map((cl, i) => ({ cl, name: `Produk ${cl}`, mo: `MO${i}`, qty: 9999 })),
});

function addRole(h: Harness, code: string, perms: string[]): void {
  h.dashboardDb.public.none(`INSERT INTO roles (code, name, is_builtin) VALUES ('${code}', '${code}', false)`);
  for (const p of perms)
    h.dashboardDb.public.none(`INSERT INTO role_permissions (role_id, permission) SELECT id, '${p}' FROM roles WHERE code = '${code}'`);
}

async function seeded() {
  const h = await createHarness();
  await h.createUser('admin1', 'admin');
  const admin = await loginAs(h, 'admin1');
  h.addReports([rep('L01', '2026-11-10', 100, ['A']), rep('L02', '2026-11-10', 200, ['A', 'C']), rep('L01', '2026-11-12', 50, ['Z'])]);
  const price = (clNo: string, p: number) =>
    admin.post('/api/v3/sales/prices', { location: 'internal', clNo, currency: 'JPY', price: p, effectiveFrom: '2026-01-01' });
  await price('A', 10);
  await price('C', 5);
  await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 });
  return { h, admin };
}

describe('export dataset sales', () => {
  it('admin: satu baris per report, nilai tak diketahui kosong (bukan 0), campuran bertanda dengan rentang', async () => {
    const { admin } = await seeded();
    const res = await admin.post('/api/v3/export/preview?limit=40', body);
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(3);
    const cols: string[] = res.body.data.columns;
    const rows = (res.body.data.rows as unknown[][]).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
    const byStatus = (s: string) => rows.find((r) => r['Status'] === s);
    expect(byStatus('Pasti')).toMatchObject({
      Lokasi: 'Hirose Internal',
      Line: 'L01',
      'CL No': 'A',
      'Output (pcs)': 100,
      'Sales (JPY)': 1000,
    });
    expect(byStatus('Harga belum diisi')).toMatchObject({ 'CL No': 'Z', 'Sales (JPY)': null, 'Sales (IDR)': null });
    expect(byStatus('Belum teralokasi (change model)')).toMatchObject({
      'Sales (JPY)': null,
      'Perkiraan minimum (JPY)': 1000,
      'Perkiraan maksimum (JPY)': 2000,
    });
  });

  it('unduh CSV memuat status dan tidak ada total lintas lokasi', async () => {
    const { admin } = await seeded();
    const res = await admin.post('/api/v3/export', { ...body, format: 'csv-standard' });
    expect(res.status).toBe(200);
    expect(res.text).toContain('Harga belum diisi');
    expect(res.text.split('\n').filter((l) => /total/i.test(l))).toEqual([]);
  });

  it('export.run saja tidak cukup: supervisor (export.run, tanpa sales.view) ditolak untuk sales tetapi boleh dataset lain', async () => {
    const { h } = await seeded();
    await h.createUser('super1', 'supervisor');
    const sup = await loginAs(h, 'super1');
    expect((await sup.post('/api/v3/export/preview', body)).status).toBe(403);
    expect((await sup.post('/api/v3/export', { ...body, format: 'csv-standard' })).status).toBe(403);
    const control = await sup.post('/api/v3/export/preview', { ...body, ds: 'line_day', columns: ['tgl', 'lok', 'line'] });
    expect(control.status).toBe(200);
  });

  it('sales.view saja (tanpa export.run) ditolak; keduanya boleh', async () => {
    const { h } = await seeded();
    addRole(h, 'sales_only', ['sales.view']);
    addRole(h, 'sales_export', ['sales.view', 'export.run']);
    await h.createUser('salesonly1', 'sales_only');
    await h.createUser('salesexp1', 'sales_export');
    expect((await (await loginAs(h, 'salesonly1')).post('/api/v3/export/preview', body)).status).toBe(403);
    expect((await (await loginAs(h, 'salesexp1')).post('/api/v3/export/preview', body)).status).toBe(200);
  });

  it('lokasi di luar daftar Sales aktif ditolak walau akun pusat', async () => {
    const { admin } = await seeded();
    expect((await admin.post('/api/v3/export/preview', { ...body, locations: ['internal', 'sgp'] })).status).toBe(403);
    expect((await admin.post('/api/v3/export/preview', { ...body, locations: ['sgp'] })).status).toBe(403);
  });

  it('instance subcont (LOCAL_SITE) menolak dataset sales', async () => {
    const h = await createHarness({ localSite: 'sgp' });
    await h.createUser('admin1', 'admin');
    const admin = await loginAs(h, 'admin1');
    expect((await admin.post('/api/v3/export/preview', body)).status).toBe(403);
  });

  it('audit export mencatat dataset sales', async () => {
    const { h, admin } = await seeded();
    await admin.post('/api/v3/export', { ...body, format: 'csv-standard' });
    const rows = h.dashboardDb.public.many(`SELECT target FROM audit_log WHERE action = 'export.run'`);
    expect(rows.map((r) => r['target'])).toEqual(['sales']);
  });
});
