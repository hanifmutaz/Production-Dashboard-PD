import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { createHarness } from './harness.js';
import { loginAs } from './agent.js';

const base = { start: '2026-11-23', end: '2026-11-24', locations: ['internal', 'sgp'] };

async function setup() {
  const h = await createHarness();
  await h.createUser('super1', 'supervisor');
  h.addReports([
    {
      line: 'L01',
      date: '2026-11-24',
      shift: 'Shift 1 (2 Shift)',
      plan: 1000,
      actual: 900,
      rejectM107: 10,
      jamTarget: 480,
      jamEfektif: 450,
      oee: 80,
      hourly: { 1: [120, 100] },
      products: [{ cl: 'CL-A', name: '=HYPERLINK("x")', mo: 'MO1', qty: 900 }],
      rejects: [{ slot: 0, name: 'Burr', qty: 10, kategori: 'Machine', masalah: 'Die aus', minute: 30 }],
    },
    { line: 'L02', date: '2026-11-23', shift: 'Shift 2 (2 Shift)', plan: 500, actual: 500 },
  ]);
  return { h, sup: await loginAs(h, 'super1') };
}

describe('export dataset mockup (server-side)', () => {
  it('preview line_day: kolom & baris sesuai spesifikasi, deviasi = plan − actual, SGP tidak menghasilkan baris', async () => {
    const { sup } = await setup();
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_day',
      agg: 'day',
      columns: ['tgl', 'lok', 'line', 'pl', 'ac', 'dev', 'beki', 'st'],
    });
    expect(res.body.data.columns).toEqual([
      'Tanggal',
      'Lokasi',
      'Line',
      'Output plan',
      'Output actual',
      'Deviasi (Plan − Actual)',
      'Bekidoritsu (%)',
      'Stoptime (menit)',
    ]);
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.rows).toContainEqual(['2026-11-24', 'Hirose Internal', 'L01', 1000, 900, 100, 0, 0]);
  });

  it('total periode (agg=tot) & filter line', async () => {
    const { sup } = await setup();
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_day',
      agg: 'tot',
      lines: 'l02',
      columns: ['tgl', 'line', 'ac'],
    });
    expect(res.body.data.rows).toEqual([['2026-11-23 s/d 2026-11-24', 'L02', 500]]);
  });

  it('per jam, per shift (filter shift), per produk, stoptime, reject', async () => {
    const { sup } = await setup();
    const hour = await sup.post('/api/v3/export/preview?limit=40', {
      ...base,
      ds: 'line_hour',
      columns: ['line', 'shift', 'jam', 'pl', 'ac', 'dev', 'pct'],
    });
    expect(hour.body.data.rows).toContainEqual(['L01', 'Shift 1', '07-08', 120, 100, 20, 83]);
    const shift = await sup.post('/api/v3/export/preview', { ...base, ds: 'line_shift', shift: '2', columns: ['line', 'shift', 'ac'] });
    expect(shift.body.data.rows).toEqual([['L02', 'Shift 2', 500]]);
    const prod = await sup.post('/api/v3/export/preview', { ...base, ds: 'line_product', columns: ['cl', 'prod', 'qty'] });
    expect(prod.body.data.rows).toEqual([['CL-A', '=HYPERLINK("x")', 900]]);
    const stop = await sup.post('/api/v3/export/preview', { ...base, ds: 'stop', columns: ['no', 'line', 'kat', 'sebab', 'dur'] });
    expect(stop.body.data.rows).toEqual([[1, 'L01', 'Machine', 'Die aus', 30]]);
    const rej = await sup.post('/api/v3/export/preview', { ...base, ds: 'rej', columns: ['line', 'defect', 'qty'] });
    expect(rej.body.data.rows).toEqual([['L01', 'Burr', 10]]);
  });

  it('unduh: CSV Excel (; + BOM), CSV standar, TSV, JSON, XLSX; formula injection dinetralkan; tercatat di audit', async () => {
    const { h, sup } = await setup();
    const body = { ...base, ds: 'line_product', columns: ['line', 'prod', 'qty'] };
    const csvx = await sup.post('/api/v3/export', { ...body, format: 'csv-excel' });
    expect(csvx.text.startsWith('\uFEFFLine No;Nama produk;Qty (pcs)')).toBe(true);
    expect(csvx.text).toContain(`L01;"'=HYPERLINK(""x"")";900`);
    const csv = await sup.post('/api/v3/export', { ...body, format: 'csv-standard' });
    expect(csv.text.startsWith('Line No,Nama produk')).toBe(true);
    const tsv = await sup.post('/api/v3/export', { ...body, format: 'tsv', name: 'laporan produk' });
    expect(tsv.headers['content-disposition']).toContain('laporan_produk.tsv');
    const json = await sup.post('/api/v3/export', { ...body, format: 'json' });
    expect(JSON.parse(json.text)).toEqual([{ 'Line No': 'L01', 'Nama produk': '=HYPERLINK("x")', 'Qty (pcs)': 900 }]);
    const xlsx = await sup.raw
      .post('/api/v3/export')
      .set('x-v3-csrf', '1')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .send({ ...body, format: 'xlsx' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as never);
    expect(wb.worksheets[0]?.getRow(2).values).toEqual([undefined, 'L01', `'=HYPERLINK("x")`, 900]);
    expect(h.dashboardDb.public.many(`SELECT action FROM audit_log WHERE action = 'export.run'`).length).toBe(5);
  });

  it('ringkasan executive per bulan', async () => {
    const { sup } = await setup();
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'exec',
      period: '2026-11',
      columns: ['lok', 'daily', 'actual', 'days'],
    });
    expect(res.body.data.rows).toEqual([['Hirose Internal', 900, 1400, 21]]);
  });

  it('validasi: dataset tak dikenal, tanpa lokasi, nama file aneh → 400', async () => {
    const { sup } = await setup();
    expect((await sup.post('/api/v3/export/preview', { ...base, ds: 'x', columns: ['a'] })).status).toBe(400);
    expect((await sup.post('/api/v3/export/preview', { ...base, locations: [], ds: 'rej', columns: ['qty'] })).status).toBe(400);
    expect((await sup.post('/api/v3/export', { ...base, ds: 'rej', columns: ['qty'], name: '../x' })).status).toBe(400);
  });
});

describe('export: cycle time per shift dan Sogo/Shugyo/Kikai (%)', () => {
  async function setupCt() {
    const h = await createHarness();
    await h.createUser('super1', 'supervisor');
    h.addReports([
      // L01: Shift 1 sesuai standar, Shift 2 lebih lambat → harus tampil sebagai dua baris terpisah.
      {
        line: 'L01',
        date: '2026-11-24',
        shift: 'Shift 1 (2 Shift)',
        plan: 1000,
        actual: 900,
        products: [{ cl: 'CL-A', name: 'PROD-A', mo: 'MO1', qty: 900, swi: 6, actual: 6 }],
      },
      {
        line: 'L01',
        date: '2026-11-24',
        shift: 'Shift 2 (2 Shift)',
        plan: 1000,
        actual: 800,
        products: [{ cl: 'CL-A', name: 'PROD-A', mo: 'MO2', qty: 800, swi: 6, actual: 6.9 }],
      },
      // L02: dua produk dalam satu shift → rata-rata berbobot qty di dataset per shift, per slot di dataset per produk.
      {
        line: 'L02',
        date: '2026-11-24',
        shift: 'Shift 1 (2 Shift)',
        plan: 1000,
        actual: 1000,
        products: [
          { cl: 'CL-B', name: 'PROD-B', mo: 'MO3', qty: 900, swi: 6, actual: 6 },
          { cl: 'CL-C', name: 'PROD-C', mo: 'MO4', qty: 100, swi: 10, actual: 20 },
        ],
      },
    ]);
    return { sup: await loginAs(h, 'super1') };
  }

  it('line_shift: CT Shift 1 dan Shift 2 terpisah, lengkap dengan gap persen', async () => {
    const { sup } = await setupCt();
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_shift',
      lines: 'l01',
      columns: ['line', 'shift', 'ctSwi', 'ctAct', 'ctGap'],
    });
    expect(res.body.data.columns).toEqual(['Line No', 'Shift', 'CT SWI (detik)', 'CT Actual (detik)', 'Gap CT (%)']);
    expect(res.body.data.rows).toEqual([
      ['L01', 'Shift 1', 6, 6, 0],
      ['L01', 'Shift 2', 6, 6.9, 15],
    ]);
    const only2 = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_shift',
      lines: 'l01',
      shift: '2',
      columns: ['shift', 'ctAct'],
    });
    expect(only2.body.data.rows).toEqual([['Shift 2', 6.9]]);
  });

  it('line_shift: beberapa produk → rata-rata berbobot qty; line_product: CT per slot', async () => {
    const { sup } = await setupCt();
    const shift = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_shift',
      lines: 'l02',
      columns: ['line', 'ctSwi', 'ctAct', 'ctGap'],
    });
    // (900×6 + 100×10)/1000 = 6.4 ; (900×6 + 100×20)/1000 = 7.4 ; (7.4−6.4)/6.4 = 15.6%
    expect(shift.body.data.rows).toEqual([['L02', 6.4, 7.4, 15.6]]);
    const prod = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_product',
      lines: 'l02',
      columns: ['prod', 'qty', 'ctSwi', 'ctAct', 'ctGap'],
    });
    expect(prod.body.data.rows).toEqual([
      ['PROD-B', 900, 6, 6, 0],
      ['PROD-C', 100, 10, 20, 100],
    ]);
  });

  it('Sogo/Shugyo/Kikai (%) per line per hari = rumus dashboard (runMin / dayMin ...) dari gabungan Shift 1 + 2', async () => {
    const { sup } = await setupCt();
    // L01: runMin = 900×6/60 + 800×6.9/60 = 182 ; dayMin = 2×720 ; noOrder = 2×180 ; stop = 0
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_day',
      agg: 'day',
      lines: 'l01',
      columns: ['line', 'soPct', 'shPct', 'kiPct'],
    });
    expect(res.body.data.columns).toEqual(['Line', 'Sogo (%)', 'Shugyo (%)', 'Kikai (%)']);
    expect(res.body.data.rows).toEqual([['L01', 12.6, 16.9, 16.9]]);
  });

  it('Sogo/Shugyo/Kikai (%) per lokasi dihitung dari basis gabungan (bukan rata-rata persen antar line)', async () => {
    const { sup } = await setupCt();
    // runMin: L01 182 + L02 (1000×6/60 = 100) = 282 ; dayMin = 3×720 = 2160 ; noOrder = 3×180 = 540
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'loc_day',
      agg: 'day',
      columns: ['tgl', 'lok', 'soPct', 'shPct', 'kiPct'],
    });
    expect(res.body.data.rows).toEqual([['2026-11-24', 'Hirose Internal', 13.1, 17.4, 17.4]]);
  });

  it('line_shift: Sogo/Shugyo/Kikai (%) per laporan shift', async () => {
    const { sup } = await setupCt();
    const res = await sup.post('/api/v3/export/preview', {
      ...base,
      ds: 'line_shift',
      lines: 'l01',
      columns: ['shift', 'soPct', 'shPct', 'kiPct'],
    });
    // Shift 1: 90/720, 90/540 ; Shift 2: 92/720, 92/540
    expect(res.body.data.rows).toEqual([
      ['Shift 1', 12.5, 16.7, 16.7],
      ['Shift 2', 12.8, 17, 17],
    ]);
  });
  it('/reporting/reports (dipakai Monitoring) membawa CT SWI & Actual per slot, per shift', async () => {
    const { sup } = await setupCt();
    const res = await sup.get('/api/v3/reporting/reports?start=2026-11-24&end=2026-11-24&line=L01');
    expect(res.status).toBe(200);
    const byShift = Object.fromEntries(res.body.data.map((r: { shift: number; items: unknown[] }) => [r.shift, r.items]));
    expect(byShift[1]).toEqual([['PROD-A', 'CL-A', 'MO1', 900, 6, 6]]);
    expect(byShift[2]).toEqual([['PROD-A', 'CL-A', 'MO2', 800, 6, 6.9]]);
  });
});
