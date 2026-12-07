// Perhitungan Sales: murni (tanpa DB) agar bisa diuji. Dipakai API; web hanya menampilkan hasilnya.
//
// Aturan data (hasil cek view ConMas, 30 hari):
// - `output_actual` per report = hasil produksi NET (OQ-003), satu angka untuk seluruh report.
// - Qty per slot produk TIDAK ada di data (kolom QTY n = qty order MO), jadi output hanya bisa
//   diatribusikan ke produk bila report memuat tepat satu produk (CL No) yang berbeda.
// - Report dengan >1 produk (change model) tidak ditebak: masuk bucket "belum teralokasi" dengan
//   rentang nilai minimum–maksimum, tidak ikut total pasti.

export interface SalesReport {
  readonly line: string;
  /** YYYY-MM-DD (tanggal produksi). */
  readonly date: string;
  /** output_actual report; null/0 = tidak ada output. */
  readonly actual: number | null;
  /** CL No berbeda yang terisi pada slot produk, urut slot. */
  readonly products: readonly { readonly clNo: string; readonly name: string | null }[];
}

export interface SalesPrice {
  readonly clNo: string;
  readonly currency: string;
  readonly price: number;
  /** YYYY-MM-DD: berlaku mulai tanggal ini (inklusif). */
  readonly effectiveFrom: string;
}

export interface SalesFxRate {
  readonly currency: string;
  readonly year: number;
  readonly month: number;
  /** Berapa Yen untuk 1 satuan `currency`. */
  readonly rateToJpy: number;
}

export interface SalesGroup {
  readonly key: string;
  readonly label: string;
  /** Pcs yang diatribusikan pasti (tidak termasuk report campuran). */
  readonly pcs: number;
  readonly pricedPcs: number;
  readonly unpricedPcs: number;
  readonly jpy: number;
  readonly idr: number;
  /** Pcs ber-harga yang tidak bisa dikonversi ke JPY / IDR karena kurs bulan itu belum diisi. */
  readonly jpyMissingPcs: number;
  readonly idrMissingPcs: number;
  /** Pcs dari report campuran pada kelompok ini (tidak ikut nilai di atas). */
  readonly unallocatedPcs: number;
}

export interface SalesRange {
  readonly pcs: number;
  readonly jpyMin: number | null;
  readonly jpyMax: number | null;
  readonly idrMin: number | null;
  readonly idrMax: number | null;
  /** true bila ada produk di report campuran yang belum punya harga, atau kurs bulannya kosong, untuk mata uang itu. */
  readonly jpyIncomplete: boolean;
  readonly idrIncomplete: boolean;
}

export interface SalesComputation {
  readonly totals: SalesGroup & {
    readonly reportCount: number;
    readonly mixedReportCount: number;
    /** Pcs semua report (pasti + campuran). */
    readonly pcsAll: number;
    /** pricedPcs / pcs pasti × 100; null bila tidak ada pcs. */
    readonly pricedPct: number | null;
  };
  readonly unallocated: SalesRange;
  readonly daily: readonly SalesGroup[];
  readonly monthly: readonly SalesGroup[];
  readonly byProduct: readonly SalesGroup[];
  readonly byLine: readonly SalesGroup[];
  /** Bulan (YYYY-MM) yang butuh kurs tetapi belum diisi, per mata uang. */
  readonly fxMissing: readonly { readonly currency: string; readonly month: string }[];
}

const NO_PRODUCT = '(tanpa produk)';
const EPS = 1e-9;

interface Acc {
  key: string;
  label: string;
  pcs: number;
  pricedPcs: number;
  unpricedPcs: number;
  jpy: number;
  idr: number;
  jpyMissingPcs: number;
  idrMissingPcs: number;
  unallocatedPcs: number;
}

const newAcc = (key: string, label: string): Acc => ({
  key,
  label,
  pcs: 0,
  pricedPcs: 0,
  unpricedPcs: 0,
  jpy: 0,
  idr: 0,
  jpyMissingPcs: 0,
  idrMissingPcs: 0,
  unallocatedPcs: 0,
});

const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

const finish = (a: Acc): SalesGroup => ({ ...a, jpy: round4(a.jpy), idr: round4(a.idr) });

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** Harga yang berlaku pada tanggal tertentu: baris dengan effective_from terbesar yang ≤ tanggal. */
export function priceOn(prices: readonly SalesPrice[], clNo: string, date: string): SalesPrice | null {
  let best: SalesPrice | null = null;
  for (const p of prices) {
    if (p.clNo !== clNo || p.effectiveFrom > date) continue;
    if (!best || p.effectiveFrom > best.effectiveFrom) best = p;
  }
  return best;
}

/** Yen per 1 satuan mata uang pada bulan itu. JPY = 1 tanpa tabel. null = kurs belum diisi. */
export function rateToJpy(fx: readonly SalesFxRate[], currency: string, month: string): number | null {
  if (currency === 'JPY') return 1;
  const row = fx.find((r) => r.currency === currency && `${r.year}-${String(r.month).padStart(2, '0')}` === month);
  return row && row.rateToJpy > 0 ? row.rateToJpy : null;
}

interface Value {
  readonly jpy: number | null;
  readonly idr: number | null;
}

/** Nilai satu pcs-kali-harga dalam JPY dan IDR; null = tidak bisa dikonversi (kurs bulan itu kosong). */
export function convert(amount: number, currency: string, month: string, fx: readonly SalesFxRate[]): Value {
  const own = rateToJpy(fx, currency, month);
  const idrRate = rateToJpy(fx, 'IDR', month);
  const jpy = own === null ? null : amount * own;
  const idr = currency === 'IDR' ? amount : jpy === null || idrRate === null ? null : jpy / idrRate;
  return { jpy, idr };
}

export function computeSales(reports: readonly SalesReport[], prices: readonly SalesPrice[], fx: readonly SalesFxRate[]): SalesComputation {
  const totals = newAcc('total', 'Total');
  const daily = new Map<string, Acc>();
  const monthly = new Map<string, Acc>();
  const byProduct = new Map<string, Acc>();
  const byLine = new Map<string, Acc>();
  const missing = new Map<string, { currency: string; month: string }>();
  let reportCount = 0;
  let mixedReportCount = 0;
  let pcsAll = 0;
  const range = {
    pcs: 0,
    jpyMin: null as number | null,
    jpyMax: null as number | null,
    idrMin: null as number | null,
    idrMax: null as number | null,
    jpyIncomplete: false,
    idrIncomplete: false,
  };

  const bucket = (m: Map<string, Acc>, key: string, label: string): Acc => {
    let a = m.get(key);
    if (!a) {
      a = newAcc(key, label);
      m.set(key, a);
    }
    return a;
  };

  for (const r of reports) {
    const pcs = r.actual ?? 0;
    if (!(pcs > 0)) continue;
    reportCount += 1;
    pcsAll += pcs;
    const month = monthOf(r.date);
    const targets = [totals, bucket(daily, r.date, r.date), bucket(monthly, month, month), bucket(byLine, r.line, r.line)];

    if (r.products.length > 1) {
      // Change model: tidak ditebak. Hitung rentang dari harga produk yang ada di report ini.
      mixedReportCount += 1;
      range.pcs += pcs;
      for (const t of targets) t.unallocatedPcs += pcs;
      const jpyVals: number[] = [];
      const idrVals: number[] = [];
      for (const p of r.products) {
        const price = priceOn(prices, p.clNo, r.date);
        if (!price) {
          range.jpyIncomplete = true;
          range.idrIncomplete = true;
          continue;
        }
        const v = convert(pcs * price.price, price.currency, month, fx);
        if (v.jpy === null) range.jpyIncomplete = true;
        else jpyVals.push(v.jpy);
        if (v.idr === null) range.idrIncomplete = true;
        else idrVals.push(v.idr);
      }
      if (jpyVals.length) {
        range.jpyMin = (range.jpyMin ?? 0) + Math.min(...jpyVals);
        range.jpyMax = (range.jpyMax ?? 0) + Math.max(...jpyVals);
      }
      if (idrVals.length) {
        range.idrMin = (range.idrMin ?? 0) + Math.min(...idrVals);
        range.idrMax = (range.idrMax ?? 0) + Math.max(...idrVals);
      }
      continue;
    }

    const product = r.products[0] ?? null;
    const productRow = bucket(
      byProduct,
      product?.clNo ?? NO_PRODUCT,
      product ? `${product.clNo}${product.name ? ` · ${product.name}` : ''}` : NO_PRODUCT,
    );
    const all = [...targets, productRow];
    for (const t of all) t.pcs += pcs;
    const price = product ? priceOn(prices, product.clNo, r.date) : null;
    if (!price) {
      for (const t of all) t.unpricedPcs += pcs;
      continue;
    }
    for (const t of all) t.pricedPcs += pcs;
    const v = convert(pcs * price.price, price.currency, month, fx);
    if (v.jpy === null) {
      for (const t of all) t.jpyMissingPcs += pcs;
      if (price.currency !== 'JPY') missing.set(`${price.currency}|${month}`, { currency: price.currency, month });
    } else for (const t of all) t.jpy += v.jpy;
    if (v.idr === null) {
      for (const t of all) t.idrMissingPcs += pcs;
      missing.set(`IDR|${month}`, { currency: 'IDR', month });
    } else for (const t of all) t.idr += v.idr;
  }

  const sorted = (m: Map<string, Acc>): SalesGroup[] => [...m.values()].sort((a, b) => a.key.localeCompare(b.key)).map(finish);
  const byValue = (m: Map<string, Acc>): SalesGroup[] =>
    [...m.values()].sort((a, b) => b.jpy - a.jpy || b.pcs - a.pcs || a.key.localeCompare(b.key)).map(finish);
  const exact = totals.pcs;
  return {
    totals: {
      ...finish(totals),
      reportCount,
      mixedReportCount,
      pcsAll,
      pricedPct: exact > EPS ? (100 * totals.pricedPcs) / exact : null,
    },
    unallocated: {
      pcs: range.pcs,
      jpyMin: range.jpyMin === null ? null : round4(range.jpyMin),
      jpyMax: range.jpyMax === null ? null : round4(range.jpyMax),
      idrMin: range.idrMin === null ? null : round4(range.idrMin),
      idrMax: range.idrMax === null ? null : round4(range.idrMax),
      jpyIncomplete: range.jpyIncomplete,
      idrIncomplete: range.idrIncomplete,
    },
    daily: sorted(daily),
    monthly: sorted(monthly),
    byProduct: byValue(byProduct),
    byLine: byValue(byLine),
    fxMissing: [...missing.values()].sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency)),
  };
}

export type SalesRowStatus = 'pasti' | 'harga_kosong' | 'kurs_kosong' | 'campuran';

/** Satu baris per report: bahan export. Nilai kosong = tidak diketahui (bukan 0). */
export interface SalesRow {
  readonly date: string;
  readonly line: string;
  readonly clNo: string | null;
  readonly product: string | null;
  readonly pcs: number;
  readonly price: number | null;
  readonly currency: string | null;
  readonly jpy: number | null;
  readonly idr: number | null;
  readonly status: SalesRowStatus;
  /** Report campuran: semua CL No di report. */
  readonly candidates: readonly string[];
  readonly jpyMin: number | null;
  readonly jpyMax: number | null;
  readonly idrMin: number | null;
  readonly idrMax: number | null;
}

export function salesRows(reports: readonly SalesReport[], prices: readonly SalesPrice[], fx: readonly SalesFxRate[]): SalesRow[] {
  const out: SalesRow[] = [];
  for (const r of reports) {
    const pcs = r.actual ?? 0;
    if (!(pcs > 0)) continue;
    const month = monthOf(r.date);
    const base = { date: r.date, line: r.line, pcs };
    if (r.products.length > 1) {
      const jpy: number[] = [];
      const idr: number[] = [];
      for (const p of r.products) {
        const price = priceOn(prices, p.clNo, r.date);
        if (!price) continue;
        const v = convert(pcs * price.price, price.currency, month, fx);
        if (v.jpy !== null) jpy.push(v.jpy);
        if (v.idr !== null) idr.push(v.idr);
      }
      out.push({
        ...base,
        clNo: null,
        product: null,
        price: null,
        currency: null,
        jpy: null,
        idr: null,
        status: 'campuran',
        candidates: r.products.map((p) => p.clNo),
        jpyMin: jpy.length ? round4(Math.min(...jpy)) : null,
        jpyMax: jpy.length ? round4(Math.max(...jpy)) : null,
        idrMin: idr.length ? round4(Math.min(...idr)) : null,
        idrMax: idr.length ? round4(Math.max(...idr)) : null,
      });
      continue;
    }
    const product = r.products[0] ?? null;
    const price = product ? priceOn(prices, product.clNo, r.date) : null;
    const none = { jpyMin: null, jpyMax: null, idrMin: null, idrMax: null, candidates: [] as string[] };
    const id = { clNo: product?.clNo ?? null, product: product?.name ?? null };
    if (!price) {
      out.push({ ...base, ...id, ...none, price: null, currency: null, jpy: null, idr: null, status: 'harga_kosong' });
      continue;
    }
    const v = convert(pcs * price.price, price.currency, month, fx);
    out.push({
      ...base,
      ...id,
      ...none,
      price: price.price,
      currency: price.currency,
      jpy: v.jpy === null ? null : round4(v.jpy),
      idr: v.idr === null ? null : round4(v.idr),
      status: v.jpy === null || v.idr === null ? 'kurs_kosong' : 'pasti',
    });
  }
  return out;
}
