import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness.js';
import { loginAs } from './agent.js';

const price = (clNo: string, p: number, effectiveFrom: string, currency = 'JPY') => ({ clNo, currency, price: p, effectiveFrom });

function addRole(h: Harness, code: string, perms: string[]): void {
  h.dashboardDb.public.none(`INSERT INTO roles (code, name, is_builtin) VALUES ('${code}', '${code}', false)`);
  for (const p of perms)
    h.dashboardDb.public.none(`INSERT INTO role_permissions (role_id, permission) SELECT id, '${p}' FROM roles WHERE code = '${code}'`);
}

async function setup() {
  const h = await createHarness();
  await h.createUser('admin1', 'admin');
  const admin = await loginAs(h, 'admin1');
  return { h, admin };
}

const count = (h: Harness, sql: string): number => Number(h.dashboardDb.public.one(sql)['n']);

describe('impor harga', () => {
  it('pratinjau tidak menulis; terapkan menulis hanya baris baru dan tercatat di audit', async () => {
    const { h, admin } = await setup();
    const rows = [price('A', 10, '2026-01-01'), price('B', 5.5, '2026-01-01'), price('C', 2000, '2026-01-01', 'IDR')];
    const prev = await admin.post('/api/v3/sales/prices/import', { location: 'internal', apply: false, rows });
    expect(prev.status).toBe(200);
    expect(prev.body.data).toMatchObject({ applied: false, summary: { create: 3, unchanged: 0, error: 0 } });
    expect(count(h, 'SELECT count(*) AS n FROM product_prices')).toBe(0);
    expect(count(h, `SELECT count(*) AS n FROM audit_log WHERE action = 'sales.price.import'`)).toBe(0);

    const res = await admin.post('/api/v3/sales/prices/import', { location: 'internal', apply: true, rows });
    expect(res.body.data).toMatchObject({ applied: true, summary: { create: 3 } });
    expect(count(h, 'SELECT count(*) AS n FROM product_prices')).toBe(3);
    expect(count(h, `SELECT count(*) AS n FROM audit_log WHERE action = 'sales.price.import'`)).toBe(1);
  });

  it('riwayat tidak ditimpa: tanggal sama dengan nilai beda = galat, nilai sama = dilewati, harga sama yang sudah berlaku = dilewati', async () => {
    const { h, admin } = await setup();
    await admin.post('/api/v3/sales/prices/import', { location: 'internal', apply: true, rows: [price('A', 10, '2026-01-01')] });
    const res = await admin.post('/api/v3/sales/prices/import', {
      location: 'internal',
      apply: true,
      rows: [
        price('A', 99, '2026-01-01'), // bentrok: nilai beda di tanggal yang sama
        price('A', 10, '2026-01-01'), // duplikat di file yang sama
        price('A', 10, '2026-06-01'), // sudah berlaku harga yang sama sejak 2026-01-01
        price('A', 12, '2026-11-15'), // perubahan harga sungguhan
      ],
    });
    const items = res.body.data.items as { status: string; message?: string }[];
    expect(items.map((i) => i.status)).toEqual(['error', 'error', 'unchanged', 'create']);
    expect(items[0]?.message).toContain('Riwayat tidak ditimpa');
    expect(items[1]?.message).toContain('lebih dari sekali');
    const stored = h.dashboardDb.public.many(`SELECT price, effective_from FROM product_prices WHERE cl_no = 'A' ORDER BY effective_from`);
    expect(stored.map((r) => [Number(r['price']), r['effective_from']])).toEqual([
      [10, '2026-01-01'],
      [12, '2026-11-15'],
    ]);
  });

  it('harga hasil impor dipakai laporan Sales', async () => {
    const { h, admin } = await setup();
    h.addReports([
      {
        line: 'L01',
        date: '2026-11-10',
        shift: 'Shift 1 (2 Shift)',
        plan: 100,
        actual: 100,
        products: [{ cl: 'A', name: 'A', mo: 'MO1', qty: 1 }],
      },
    ]);
    await admin.post('/api/v3/sales/prices/import', { location: 'internal', apply: true, rows: [price('A', 10, '2026-01-01')] });
    const d = (await admin.get('/api/v3/sales/report?start=2026-11-01&end=2026-11-30')).body.data;
    expect(d.totals).toMatchObject({ pricedPcs: 100, jpy: 1000 });
  });

  it('input tidak valid ditolak: kosong, > 1000 baris, harga ≤ 0, mata uang salah', async () => {
    const { admin } = await setup();
    const post = (rows: unknown[]) => admin.post('/api/v3/sales/prices/import', { location: 'internal', rows });
    expect((await post([])).status).toBe(400);
    expect((await post(Array.from({ length: 1001 }, (_, i) => price(`P${i}`, 1, '2026-01-01')))).status).toBe(400);
    expect((await post([price('A', 0, '2026-01-01')])).status).toBe(400);
    expect((await post([price('A', 1, '2026-01-01', 'yen')])).status).toBe(400);
    expect((await post([price('A', 1, '01/01/2026')])).status).toBe(400);
  });

  it('seribu baris sekaligus berhasil', async () => {
    const { h, admin } = await setup();
    const rows = Array.from({ length: 1000 }, (_, i) => price(`P${i}`, 1 + i, '2026-01-01'));
    const res = await admin.post('/api/v3/sales/prices/import', { location: 'internal', apply: true, rows });
    expect(res.status).toBe(200);
    expect(res.body.data.summary.create).toBe(1000);
    expect(count(h, 'SELECT count(*) AS n FROM product_prices')).toBe(1000);
  });
});

describe('impor kurs', () => {
  it('buat, ubah, sama; terapkan menaikkan versi sehingga edit lama ditolak 409', async () => {
    const { h, admin } = await setup();
    const rows = [
      { currency: 'IDR', year: 2026, month: 10, rateToJpy: 0.0095 },
      { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 },
    ];
    expect((await admin.post('/api/v3/sales/fx/import', { apply: true, rows })).body.data.summary).toMatchObject({ create: 2 });
    const again = await admin.post('/api/v3/sales/fx/import', {
      apply: false,
      rows: [
        rows[0],
        { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.011 },
        { currency: 'IDR', year: 2026, month: 12, rateToJpy: 0.012 },
      ],
    });
    expect(again.body.data.summary).toMatchObject({ unchanged: 1, update: 1, create: 1, error: 0 });
    expect(count(h, 'SELECT count(*) AS n FROM fx_rates')).toBe(2); // pratinjau tidak menulis
    await admin.post('/api/v3/sales/fx/import', { apply: true, rows: [{ currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.011 }] });
    const stored = h.dashboardDb.public.one(`SELECT rate_to_jpy, version FROM fx_rates WHERE year = 2026 AND month = 11`);
    expect([Number(stored['rate_to_jpy']), Number(stored['version'])]).toEqual([0.011, 2]);
    expect((await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.02, version: 1 })).status).toBe(409);
    expect(count(h, `SELECT count(*) AS n FROM audit_log WHERE action = 'sales.fx.import'`)).toBe(2);
  });

  it('duplikat dalam satu impor dan JPY ditolak', async () => {
    const { admin } = await setup();
    const dup = { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 };
    const res = await admin.post('/api/v3/sales/fx/import', { apply: false, rows: [dup, dup] });
    expect((res.body.data.items as { status: string }[]).map((i) => i.status)).toEqual(['create', 'error']);
    expect((await admin.post('/api/v3/sales/fx/import', { rows: [{ ...dup, currency: 'JPY' }] })).status).toBe(400);
  });
});

describe('impor: izin', () => {
  it('hanya sales.edit + cakupan pusat; viewer, supervisor, sales.view saja, dan admin satu lokasi ditolak (termasuk pratinjau)', async () => {
    const h = await createHarness();
    addRole(h, 'sales_viewer', ['sales.view']);
    await h.createUser('viewer1', 'viewer');
    await h.createUser('super1', 'supervisor');
    await h.createUser('salesview1', 'sales_viewer');
    await h.createUser('local1', 'admin', 'password-rahasia-1', ['internal']);
    const prices = { location: 'internal', apply: false, rows: [price('A', 10, '2026-01-01')] };
    const fx = { apply: false, rows: [{ currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 }] };
    for (const u of ['viewer1', 'super1', 'salesview1', 'local1']) {
      const a = await loginAs(h, u);
      expect((await a.post('/api/v3/sales/prices/import', prices)).status).toBe(403);
      expect((await a.post('/api/v3/sales/fx/import', fx)).status).toBe(403);
    }
    expect(count(h, 'SELECT count(*) AS n FROM product_prices')).toBe(0);
  });

  it('instance subcont (LOCAL_SITE) tidak memasang endpoint impor', async () => {
    const h = await createHarness({ localSite: 'sgp' });
    await h.createUser('admin1', 'admin');
    const admin = await loginAs(h, 'admin1');
    expect((await admin.post('/api/v3/sales/prices/import', { location: 'internal', rows: [price('A', 10, '2026-01-01')] })).status).toBe(
      404,
    );
  });
});
