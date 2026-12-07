import { describe, expect, it } from 'vitest';
import { computeSales, convert, priceOn, rateToJpy, salesRows, type SalesFxRate, type SalesPrice, type SalesReport } from './sales.js';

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
