import { describe, expect, it } from 'vitest';
import {
  allocateReport,
  computeSales,
  convert,
  priceOn,
  rateToJpy,
  salesRows,
  type SalesFxRate,
  type SalesPrice,
  type SalesReport,
} from './sales.js';

const prices: SalesPrice[] = [
  { clNo: 'A', currency: 'JPY', price: 10, effectiveFrom: '2026-01-01' },
  { clNo: 'A', currency: 'JPY', price: 12, effectiveFrom: '2026-11-15' },
  { clNo: 'B', currency: 'IDR', price: 1000, effectiveFrom: '2026-01-01' },
  { clNo: 'C', currency: 'JPY', price: 5, effectiveFrom: '2026-01-01' },
];
const fx: SalesFxRate[] = [
  { currency: 'IDR', year: 2026, month: 11, rateToJpy: 0.01 }, // 1 IDR = 0,01 JPY
];

const rep = (over: Partial<SalesReport>): SalesReport => ({
  line: 'L01',
  date: '2026-11-10',
  actual: 100,
  products: [{ clNo: 'A', name: 'Konektor A' }],
  ...over,
});

describe('priceOn / rateToJpy / convert', () => {
  it('memakai harga dengan effective_from terbesar yang <= tanggal; riwayat tidak ditimpa', () => {
    expect(priceOn(prices, 'A', '2026-11-14')?.price).toBe(10);
    expect(priceOn(prices, 'A', '2026-11-15')?.price).toBe(12);
    expect(priceOn(prices, 'A', '2025-12-31')).toBeNull();
    expect(priceOn(prices, 'Z', '2026-11-15')).toBeNull();
  });
  it('JPY selalu 1; mata uang lain null bila kurs bulan itu belum diisi', () => {
    expect(rateToJpy(fx, 'JPY', '2026-11')).toBe(1);
    expect(rateToJpy(fx, 'IDR', '2026-11')).toBe(0.01);
    expect(rateToJpy(fx, 'IDR', '2026-10')).toBeNull();
  });
  it('konversi dua arah memakai kurs IDR bulan itu', () => {
    expect(convert(1000, 'JPY', '2026-11', fx)).toEqual({ jpy: 1000, idr: 100000 });
    expect(convert(100000, 'IDR', '2026-11', fx)).toEqual({ jpy: 1000, idr: 100000 });
    expect(convert(1000, 'JPY', '2026-10', fx)).toEqual({ jpy: 1000, idr: null });
    expect(convert(100000, 'IDR', '2026-10', fx)).toEqual({ jpy: null, idr: 100000 });
  });
});

describe('computeSales', () => {
  it('report satu produk: output_actual × harga pada tanggal report', () => {
    const r = computeSales([rep({}), rep({ date: '2026-11-16' })], prices, fx);
    expect(r.totals.pcs).toBe(200);
    expect(r.totals.jpy).toBe(100 * 10 + 100 * 12);
    expect(r.totals.idr).toBe((100 * 10 + 100 * 12) / 0.01);
    expect(r.totals.pricedPct).toBe(100);
    expect(r.daily.map((d) => d.key)).toEqual(['2026-11-10', '2026-11-16']);
  });

  it('produk tanpa harga tidak dihitung 0: dihitung sebagai pcs belum ber-harga', () => {
    const r = computeSales([rep({}), rep({ products: [{ clNo: 'Z', name: null }] })], prices, fx);
    expect(r.totals.pricedPcs).toBe(100);
    expect(r.totals.unpricedPcs).toBe(100);
    expect(r.totals.jpy).toBe(1000);
    expect(r.totals.pricedPct).toBe(50);
  });

  it('report tanpa produk masuk (tanpa produk) sebagai belum ber-harga', () => {
    const r = computeSales([rep({ products: [] })], prices, fx);
    expect(r.totals.unpricedPcs).toBe(100);
    expect(r.byProduct[0]?.key).toBe('(tanpa produk)');
  });

  it('report campuran (change model) tidak ditebak: masuk belum teralokasi dengan rentang min–max', () => {
    const r = computeSales(
      [
        rep({}),
        rep({
          actual: 200,
          products: [
            { clNo: 'A', name: null },
            { clNo: 'C', name: null },
          ],
        }), // 200×10=2000 vs 200×5=1000 JPY
      ],
      prices,
      fx,
    );
    expect(r.totals.pcs).toBe(100); // hanya yang pasti
    expect(r.totals.pcsAll).toBe(300);
    expect(r.totals.jpy).toBe(1000);
    expect(r.totals.mixedReportCount).toBe(1);
    expect(r.totals.unallocatedPcs).toBe(200);
    expect(r.unallocated).toMatchObject({ pcs: 200, jpyMin: 1000, jpyMax: 2000, jpyIncomplete: false, idrIncomplete: false });
    expect(r.byProduct.some((p) => p.key === 'C')).toBe(false);
  });

  it('rentang ditandai tidak lengkap bila ada produk campuran tanpa harga', () => {
    const r = computeSales(
      [
        rep({
          products: [
            { clNo: 'A', name: null },
            { clNo: 'Z', name: null },
          ],
        }),
      ],
      prices,
      fx,
    );
    expect(r.unallocated.jpyIncomplete).toBe(true);
    expect(r.unallocated.jpyMin).toBe(1000);
  });

  it('kurs bulan kosong: nilai tidak jadi 0 palsu, pcs dicatat dan bulan dilaporkan', () => {
    const r = computeSales([rep({ date: '2026-10-10', products: [{ clNo: 'B', name: null }] })], prices, fx);
    expect(r.totals.pricedPcs).toBe(100);
    expect(r.totals.idr).toBe(100000); // harga asli IDR tetap diketahui
    expect(r.totals.jpy).toBe(0);
    expect(r.totals.jpyMissingPcs).toBe(100);
    expect(r.fxMissing).toEqual([{ currency: 'IDR', month: '2026-10' }]);
  });

  it('setiap bulan memakai kurs bulannya sendiri', () => {
    const rates: SalesFxRate[] = [...fx, { currency: 'IDR', year: 2026, month: 12, rateToJpy: 0.02 }];
    const r = computeSales(
      [rep({ products: [{ clNo: 'B', name: null }] }), rep({ date: '2026-12-02', products: [{ clNo: 'B', name: null }] })],
      prices,
      rates,
    );
    expect(r.monthly.find((m) => m.key === '2026-11')?.jpy).toBe(1000);
    expect(r.monthly.find((m) => m.key === '2026-12')?.jpy).toBe(2000);
  });

  it('report tanpa output diabaikan', () => {
    const r = computeSales([rep({ actual: 0 }), rep({ actual: null })], prices, fx);
    expect(r.totals.reportCount).toBe(0);
    expect(r.totals.pricedPct).toBeNull();
  });
});

describe('computeSales: rentang campuran per mata uang', () => {
  it('kurs IDR bulan itu kosong: rentang JPY tetap lengkap, rentang IDR ditandai tidak lengkap', () => {
    const r = computeSales(
      [
        rep({
          date: '2026-10-10',
          actual: 200,
          products: [
            { clNo: 'A', name: null },
            { clNo: 'C', name: null },
          ],
        }),
      ],
      prices,
      fx,
    );
    expect(r.unallocated).toMatchObject({
      jpyMin: 1000,
      jpyMax: 2000,
      jpyIncomplete: false,
      idrIncomplete: true,
      idrMin: null,
      idrMax: null,
    });
  });
});

describe('salesRows (bahan export)', () => {
  it('satu baris per report dengan status; nilai tidak diketahui dikosongkan, bukan 0', () => {
    const rows = salesRows(
      [
        rep({}),
        rep({ line: 'L02', products: [{ clNo: 'Z', name: null }] }),
        rep({
          line: 'L03',
          actual: 200,
          products: [
            { clNo: 'A', name: null },
            { clNo: 'C', name: null },
          ],
        }),
        rep({ line: 'L04', date: '2026-10-10', products: [{ clNo: 'B', name: null }] }),
        rep({ line: 'L05', actual: 0 }),
      ],
      prices,
      fx,
    );
    expect(rows.map((r) => r.status)).toEqual(['pasti', 'harga_kosong', 'campuran', 'kurs_kosong']);
    expect(rows[0]).toMatchObject({ clNo: 'A', price: 10, currency: 'JPY', jpy: 1000, idr: 100000 });
    expect(rows[1]).toMatchObject({ jpy: null, idr: null, price: null });
    expect(rows[2]).toMatchObject({ jpy: null, jpyMin: 1000, jpyMax: 2000, candidates: ['A', 'C'] });
    expect(rows[3]).toMatchObject({ jpy: null, idr: 100000 });
  });
});

const slot = (clNo: string | null, pcs: number | null) => ({ clNo, name: null, pcs });

describe('allocateReport (output per CL dari TOTAL OUTPUT ACTUAL n)', () => {
  it('Σ slot = output_actual: satu bagian per CL; CL No sama di beberapa slot dijumlahkan', () => {
    const parts = allocateReport(rep({ actual: 200, slots: [slot('A', 60), slot('C', 100), slot('A', 40), slot(null, 0)] }));
    expect(parts).toEqual([
      { clNo: 'A', name: null, pcs: 100 },
      { clNo: 'C', name: null, pcs: 100 },
    ]);
  });

  it('slot ber-output 0 diabaikan walau CL No terisi', () => {
    expect(allocateReport(rep({ actual: 80, slots: [slot('A', 80), slot('C', 0)] }))).toEqual([{ clNo: 'A', name: null, pcs: 80 }]);
  });

  it('tidak bisa dialokasikan: slot tidak ada, semua kosong, atau Σ slot ≠ output_actual', () => {
    expect(allocateReport(rep({}))).toBeNull();
    expect(allocateReport(rep({ slots: [slot('A', null), slot('C', 0)] }))).toBeNull();
    expect(allocateReport(rep({ actual: 200, slots: [slot('A', 120), slot('C', 70)] }))).toBeNull();
    expect(allocateReport(rep({ actual: 0, slots: [slot('A', 0)] }))).toBeNull();
  });
});

describe('computeSales: report change model dengan output per CL', () => {
  const mixed = (over: Partial<SalesReport> = {}): SalesReport =>
    rep({
      actual: 200,
      products: [
        { clNo: 'A', name: 'Konektor A' },
        { clNo: 'C', name: 'Konektor C' },
      ],
      slots: [slot('A', 120), slot('C', 80)],
      ...over,
    });

  it('dialokasikan pasti per CL: pcs × harga masing-masing, tidak ada belum teralokasi', () => {
    const r = computeSales([mixed()], prices, fx);
    expect(r.totals).toMatchObject({
      pcs: 200,
      pcsAll: 200,
      reportCount: 1,
      mixedReportCount: 0,
      unallocatedPcs: 0,
      jpy: 120 * 10 + 80 * 5,
    });
    expect(r.unallocated).toMatchObject({ pcs: 0, jpyMin: null, jpyMax: null });
    expect(r.byProduct.map((p) => [p.key, p.pcs])).toEqual([
      ['A', 120],
      ['C', 80],
    ]);
    expect(r.byLine[0]).toMatchObject({ key: 'L01', pcs: 200 });
    expect(r.daily[0]).toMatchObject({ pcs: 200, unallocatedPcs: 0 });
  });

  it('dua CL tetapi hanya satu yang berproduksi: dihitung pasti untuk CL itu (bukan campuran)', () => {
    const r = computeSales([mixed({ actual: 80, slots: [slot('A', 80), slot('C', 0)] })], prices, fx);
    expect(r.totals).toMatchObject({ pcs: 80, mixedReportCount: 0, jpy: 800 });
    expect(r.byProduct.map((p) => p.key)).toEqual(['A']);
  });

  it('harga CL yang satu kosong: hanya bagian itu belum ber-harga, CL lain tetap terhitung', () => {
    const r = computeSales([mixed({ actual: 150, slots: [slot('A', 100), slot('Z', 50)] })], prices, fx);
    expect(r.totals).toMatchObject({ pcs: 150, pricedPcs: 100, unpricedPcs: 50, jpy: 1000 });
  });

  it('slot ber-output tanpa CL No: masuk (tanpa produk) sebagai belum ber-harga, tidak hilang', () => {
    const r = computeSales([mixed({ actual: 150, slots: [slot('A', 100), slot(null, 50)] })], prices, fx);
    expect(r.totals).toMatchObject({ pcs: 150, unpricedPcs: 50 });
    expect(r.byProduct.some((p) => p.key === '(tanpa produk)' && p.pcs === 50)).toBe(true);
  });

  it('Σ slot tidak cocok output_actual: kembali ke aturan lama (belum teralokasi, rentang min–max)', () => {
    const r = computeSales([mixed({ slots: [slot('A', 120), slot('C', 70)] })], prices, fx);
    expect(r.totals).toMatchObject({ pcs: 0, mixedReportCount: 1, unallocatedPcs: 200 });
    expect(r.unallocated).toMatchObject({ pcs: 200, jpyMin: 1000, jpyMax: 2000 });
  });

  it('report lama (slot kosong) dan report baru bercampur dalam satu rentang', () => {
    const r = computeSales([mixed(), mixed({ date: '2026-11-11', slots: [slot('A', null), slot('C', null)] })], prices, fx);
    expect(r.totals).toMatchObject({ pcs: 200, mixedReportCount: 1, unallocatedPcs: 200, reportCount: 2 });
  });
});

describe('salesRows: report change model dengan output per CL', () => {
  it('satu baris pasti per CL, bukan satu baris campuran', () => {
    const rows = salesRows(
      [
        rep({
          actual: 200,
          products: [
            { clNo: 'A', name: null },
            { clNo: 'C', name: null },
          ],
          slots: [slot('A', 120), slot('C', 80)],
        }),
      ],
      prices,
      fx,
    );
    expect(rows.map((r) => [r.clNo, r.pcs, r.status, r.jpy])).toEqual([
      ['A', 120, 'pasti', 1200],
      ['C', 80, 'pasti', 400],
    ]);
  });
});
