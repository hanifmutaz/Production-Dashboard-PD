import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHarness, type Harness } from './harness.js';
import { loginAs } from './agent.js';
import { hashToken } from '../modules/auth/tokens.js';
import { DEVICE_PERMISSIONS } from '../modules/auth/authService.js';

const RANGE = 'start=2026-11-01&end=2026-11-30';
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
  h.addReports([
    rep('L01', '2026-11-10', 100, ['A']), // satu produk: pasti
    rep('L02', '2026-11-10', 200, ['A', 'C']), // change model: tidak ditebak
    rep('L01', '2026-11-12', 50, ['Z']), // produk tanpa harga
    rep('L03', '2026-11-12', 30, ['A', 'A']), // CL No sama di dua slot = tetap satu produk
  ]);
  const price = (clNo: string, price: number, effectiveFrom: string, currency = 'JPY') =>
    admin.post('/api/v3/sales/prices', { location: 'internal', clNo, currency, price, effectiveFrom });
  expect((await price('A', 10, '2026-01-01')).status).toBe(201);
  expect((await price('C', 5, '2026-01-01')).status).toBe(201);
  return { h, admin, price };
}

describe('sales: izin & scope (server-side)', () => {
  it('tanpa login 401; viewer dan supervisor bawaan tidak punya sales.view → 403', async () => {
    const h = await createHarness();
    await h.createUser('viewer1', 'viewer');
    await h.createUser('super1', 'supervisor');
    expect((await request(h.app).get('/api/v3/sales/config')).status).toBe(401);
    for (const u of ['viewer1', 'super1']) {
      const a = await loginAs(h, u);
      for (const url of ['/api/v3/sales/config', `/api/v3/sales/report?${RANGE}`, '/api/v3/sales/prices', '/api/v3/sales/fx'])
        expect((await a.get(url)).status).toBe(403);
    }
  });

  it('admin bawaan boleh lihat dan edit; sales.view saja tidak boleh edit harga, kurs, atau konfigurasi', async () => {
    const h = await createHarness();
    await h.createUser('admin1', 'admin');
    addRole(h, 'sales_viewer', ['sales.view']);
    await h.createUser('salesview1', 'sales_viewer');
    const admin = await loginAs(h, 'admin1');
    const sv = await loginAs(h, 'salesview1');
    expect((await admin.get('/api/v3/sales/config')).body.data).toMatchObject({ locations: ['internal'], canEdit: true });
    expect((await sv.get('/api/v3/sales/config')).body.data).toEqual({ locations: ['internal'], canEdit: false });
    expect((await sv.get(`/api/v3/sales/report?${RANGE}`)).status).toBe(200);
    const price = { location: 'internal', clNo: 'A', currency: 'JPY', price: 10, effectiveFrom: '2026-01-01' };
    expect((await sv.post('/api/v3/sales/prices', price)).status).toBe(403);
    expect((await sv.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 })).status).toBe(403);
    expect((await sv.put('/api/v3/sales/config', { locations: ['internal'] })).status).toBe(403);
  });

  it('edit harga/kurs khusus pusat: admin satu lokasi punya sales.edit tetapi tetap ditolak', async () => {
    const h = await createHarness();
    await h.createUser('local1', 'admin', 'password-rahasia-1', ['internal']);
    const local = await loginAs(h, 'local1');
    expect((await local.get(`/api/v3/sales/report?${RANGE}`)).status).toBe(200);
    expect((await local.get('/api/v3/sales/config')).body.data).toEqual({ locations: ['internal'], canEdit: false });
    expect(
      (
        await local.post('/api/v3/sales/prices', {
          location: 'internal',
          clNo: 'A',
          currency: 'JPY',
          price: 10,
          effectiveFrom: '2026-01-01',
        })
      ).status,
    ).toBe(403);
    expect((await local.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 })).status).toBe(403);
    expect((await local.put('/api/v3/sales/config', { locations: ['internal'] })).status).toBe(403);
  });

  it('irisan scope akun dan lokasi aktif kosong → 403 di semua endpoint (akun SGP saja)', async () => {
    const h = await createHarness();
    await h.createUser('sgp1', 'admin', 'password-rahasia-1', ['sgp']);
    const sgp = await loginAs(h, 'sgp1');
    for (const url of [
      '/api/v3/sales/config',
      `/api/v3/sales/report?${RANGE}&location=sgp`,
      `/api/v3/sales/report?${RANGE}`,
      '/api/v3/sales/prices',
    ])
      expect((await sgp.get(url)).status).toBe(403);
  });

  it('lokasi di luar daftar aktif ditolak walau akun pusat', async () => {
    const h = await createHarness();
    await h.createUser('admin1', 'admin');
    const admin = await loginAs(h, 'admin1');
    expect((await admin.get(`/api/v3/sales/report?${RANGE}&location=sgp`)).status).toBe(403);
    expect((await admin.get('/api/v3/sales/prices?location=systech')).status).toBe(403);
  });

  it('kiosk/TV tidak pernah dapat izin Sales', async () => {
    expect([...DEVICE_PERMISSIONS].some((p) => p.startsWith('sales.'))).toBe(false);
    const h = await createHarness();
    for (const [token, screen, line] of [
      ['tok-line', 'line', 'L01'],
      ['tok-hub', 'hub', null],
      ['tok-exec', 'executive', null],
    ] as const) {
      h.dashboardDb.public.none(
        `INSERT INTO devices (name, token_hash, location, line_code, screen) VALUES ('${token}', '${hashToken(token)}', 'internal', ${line ? `'${line}'` : 'NULL'}, '${screen}')`,
      );
      for (const url of ['/api/v3/sales/config', `/api/v3/sales/report?${RANGE}`, '/api/v3/sales/prices'])
        expect((await request(h.app).get(url).set('authorization', `Device ${token}`)).status).toBe(403);
    }
  });

  it('instance subcont (LOCAL_SITE) tidak memasang route Sales sama sekali', async () => {
    const h = await createHarness({ localSite: 'sgp' });
    await h.createUser('admin1', 'admin');
    const admin = await loginAs(h, 'admin1');
    expect((await admin.get('/api/v3/sales/config')).status).toBe(404);
    expect((await admin.get(`/api/v3/sales/report?${RANGE}`)).status).toBe(404);
  });

  it('konfigurasi lokasi aktif hanya lewat /sales/config; config.edit lewat /settings ditolak', async () => {
    const h = await createHarness();
    await h.createUser('admin1', 'admin');
    const admin = await loginAs(h, 'admin1');
    expect((await admin.put('/api/v3/settings/sales.config', { value: { locations: ['internal', 'sgp'] } })).status).toBe(403);
    expect((await admin.put('/api/v3/sales/config', { locations: ['sgp'] })).status).toBe(400); // belum didukung
    expect((await admin.put('/api/v3/sales/config', { locations: [] })).status).toBe(400); // tidak boleh mengunci diri
    expect((await admin.put('/api/v3/sales/config', { locations: ['internal'] })).status).toBe(200);
  });
});

describe('sales: hitungan', () => {
  it('output_actual × harga per produk; report campuran tidak ditebak; produk tanpa harga bukan 0', async () => {
    const { admin } = await seeded();
    const res = await admin.get(`/api/v3/sales/report?${RANGE}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    // Pasti: L01 100×10 + L03 30×10 (A di dua slot = satu produk) ; Z 50 pcs belum ber-harga.
    expect(d.totals).toMatchObject({
      pcs: 180,
      pricedPcs: 130,
      unpricedPcs: 50,
      jpy: 1300,
      mixedReportCount: 1,
      pcsAll: 380,
      unallocatedPcs: 200,
    });
    expect(d.totals.pricedPct).toBeCloseTo((100 * 130) / 180, 6);
    // Campuran (A=10, C=5) × 200 pcs → rentang 1.000–2.000 JPY, tidak masuk total pasti.
    expect(d.unallocated).toMatchObject({ pcs: 200, jpyMin: 1000, jpyMax: 2000, jpyIncomplete: false });
    expect(d.byProduct.map((p: { key: string }) => p.key)).toEqual(['A', 'Z']);
    expect(d.byLine.find((l: { key: string }) => l.key === 'L02')).toMatchObject({ pcs: 0, unallocatedPcs: 200 });
    expect(d.daily.map((x: { key: string }) => x.key)).toEqual(['2026-11-10', '2026-11-12']);
  });

  it('output per CL (TOTAL OUTPUT ACTUAL n) mengalokasikan change model; report lama tetap belum teralokasi', async () => {
    const { h, admin } = await seeded();
    h.addReports([
      // Baru: A 120 + C 80 = 200 → pasti per CL.
      {
        ...rep('L02', '2026-11-20', 200, ['A', 'C']),
        products: [
          { cl: 'A', name: 'Produk A', mo: 'MO0', qty: 9999, output: 120 },
          { cl: 'C', name: 'Produk C', mo: 'MO1', qty: 9999, output: 80 },
        ],
      },
      // Slot terisi tetapi Σ ≠ output_actual → aturan lama.
      {
        ...rep('L03', '2026-11-21', 100, ['A', 'C']),
        products: [
          { cl: 'A', name: 'Produk A', mo: 'MO0', qty: 9999, output: 30 },
          { cl: 'C', name: 'Produk C', mo: 'MO1', qty: 9999, output: 30 },
        ],
      },
    ]);
    const d = (await admin.get(`/api/v3/sales/report?${RANGE}`)).body.data;
    // Dari seeded(): pasti 180 pcs / 1.300 JPY, campuran 200 pcs. Tambahan: 120×10 + 80×5 = 1.600 pasti; campuran lama +100.
    expect(d.totals).toMatchObject({ pcs: 380, jpy: 1300 + 1600, mixedReportCount: 2, unallocatedPcs: 300, pcsAll: 680 });
    expect(d.byProduct.find((p: { key: string }) => p.key === 'C')).toMatchObject({ pcs: 80, jpy: 400 });
  });

  it('harga baru = baris baru berlaku mulai tanggalnya; riwayat lama tidak berubah', async () => {
    const { admin, price } = await seeded();
    expect((await price('A', 12, '2026-11-11')).status).toBe(201);
    const d = (await admin.get(`/api/v3/sales/report?${RANGE}`)).body.data;
    // 10-Nov (100×10) + 12-Nov (30×12) = 1.360
    expect(d.totals.jpy).toBe(100 * 10 + 30 * 12);
    const dup = await price('A', 99, '2026-11-11');
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PRICE_EXISTS');
    const list = (await admin.get('/api/v3/sales/prices?location=internal')).body.data as {
      clNo: string;
      price: number;
      effectiveFrom: string;
    }[];
    expect(list.filter((p) => p.clNo === 'A').map((p) => [p.effectiveFrom, p.price])).toEqual([
      ['2026-11-11', 12],
      ['2026-01-01', 10],
    ]);
    expect((await admin.put('/api/v3/sales/prices', {})).status).toBe(404); // tidak ada jalur menimpa/menghapus
    expect((await admin.delete('/api/v3/sales/prices')).status).toBe(404);
  });

  it('harga IDR tanpa kurs bulan itu: nilai JPY tidak dipalsukan 0, bulan dilaporkan; setelah kurs diisi terhitung', async () => {
    const { admin, price } = await seeded();
    expect((await price('Z', 1000, '2026-01-01', 'IDR')).status).toBe(201);
    let d = (await admin.get(`/api/v3/sales/report?${RANGE}`)).body.data;
    expect(d.totals).toMatchObject({ jpy: 1300, jpyMissingPcs: 50 });
    expect(d.totals.idr).toBeGreaterThan(0);
    expect(d.fxMissing).toContainEqual({ currency: 'IDR', month: '2026-11' });

    const saved = await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 });
    expect(saved.status).toBe(200);
    d = (await admin.get(`/api/v3/sales/report?${RANGE}`)).body.data;
    expect(d.totals).toMatchObject({ jpyMissingPcs: 0, idrMissingPcs: 0 });
    expect(d.totals.jpy).toBeCloseTo(1300 + 50 * 1000 * 0.01, 6);
    expect(d.fxMissing).toEqual([]);
    // koreksi kurs memakai versi (optimistic locking)
    expect((await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.02 })).status).toBe(409);
    expect((await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.02, version: 1 })).status).toBe(200);
  });

  it('input tidak valid ditolak: JPY sebagai kurs, harga ≤ 0, mata uang bukan 3 huruf, rentang > 366 hari', async () => {
    const { admin } = await seeded();
    expect((await admin.put('/api/v3/sales/fx', { currency: 'JPY', year: 2026, month: 11, rateToJpy: 1 })).status).toBe(400);
    expect((await admin.put('/api/v3/sales/fx', { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0 })).status).toBe(400);
    const base = { location: 'internal', clNo: 'Q', currency: 'JPY', price: 5, effectiveFrom: '2026-01-01' };
    expect((await admin.post('/api/v3/sales/prices', { ...base, price: 0 })).status).toBe(400);
    expect((await admin.post('/api/v3/sales/prices', { ...base, currency: 'yen' })).status).toBe(400);
    expect((await admin.get('/api/v3/sales/report?start=2025-01-01&end=2026-11-30')).status).toBe(400);
  });

  it('harga dan perubahan kurs tercatat di audit log', async () => {
    const { h } = await seeded();
    const rows = h.dashboardDb.public.many(`SELECT action FROM audit_log WHERE action LIKE 'sales.%' ORDER BY id`);
    expect(rows.map((r) => r['action'])).toEqual(['sales.price.add', 'sales.price.add']);
  });
});
