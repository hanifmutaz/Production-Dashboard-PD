// Akses DB dashboard untuk Sales: harga (riwayat), kurs bulanan, dan daftar lokasi aktif.
import { z } from 'zod';
import type { SalesFxRate, SalesPrice } from '@v3/shared';
import type { Queryable } from '../../db/pool.js';

/** Lokasi yang datanya sudah bisa dihitung. SGP/Systech menyusul setelah snapshot push membawa produk per report. */
export const SALES_SOURCE_LOCATIONS = ['internal'] as const;
export const SALES_CONFIG_KEY = 'sales.config';
export const DEFAULT_SALES_LOCATIONS: readonly string[] = ['internal'];

export const salesConfigSchema = z.object({
  locations: z
    .array(z.enum(SALES_SOURCE_LOCATIONS))
    .min(1, 'Pilih minimal satu lokasi')
    .transform((v) => [...new Set(v)]),
});

export interface PriceRecord extends SalesPrice {
  readonly id: number;
  readonly location: string;
  readonly createdAt: string;
}

export interface FxRecord extends SalesFxRate {
  readonly version: number;
}

export class SalesRepository {
  constructor(private readonly db: Queryable) {}

  /** Lokasi aktif + versi baris setting (null = belum pernah disimpan, pakai default). */
  async config(): Promise<{ locations: readonly string[]; version: number | null }> {
    const { rows } = await this.db.query(`SELECT value, version FROM settings WHERE key = $1`, [SALES_CONFIG_KEY]);
    const row = rows[0];
    if (!row) return { locations: DEFAULT_SALES_LOCATIONS, version: null };
    const parsed = salesConfigSchema.safeParse(row['value']);
    // Isi setting rusak → jangan buka akses lebih lebar dari default.
    return { locations: parsed.success ? parsed.data.locations : DEFAULT_SALES_LOCATIONS, version: Number(row['version']) };
  }

  async prices(location: string): Promise<PriceRecord[]> {
    const { rows } = await this.db.query(
      `SELECT id, location, cl_no, currency, price, effective_from, created_at
       FROM product_prices WHERE location = $1 ORDER BY cl_no, effective_from DESC`,
      [location],
    );
    return rows.map((r) => ({
      id: Number(r['id']),
      location: String(r['location']),
      clNo: String(r['cl_no']),
      currency: String(r['currency']),
      price: Number(r['price']),
      effectiveFrom: String(r['effective_from']),
      createdAt: new Date(String(r['created_at'])).toISOString(),
    }));
  }

  async fxRates(): Promise<FxRecord[]> {
    const { rows } = await this.db.query(
      `SELECT currency, year, month, rate_to_jpy, version FROM fx_rates ORDER BY year DESC, month DESC, currency`,
    );
    return rows.map((r) => ({
      currency: String(r['currency']),
      year: Number(r['year']),
      month: Number(r['month']),
      rateToJpy: Number(r['rate_to_jpy']),
      version: Number(r['version']),
    }));
  }
}
