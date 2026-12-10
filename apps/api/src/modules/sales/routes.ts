import { Router, type RequestHandler } from 'express';
import { eachDate, SALES_IMPORT_MAX_PRICE, SALES_IMPORT_MAX_RATE, SALES_IMPORT_MAX_ROWS } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, principalOf, requireCentralScope, requireMenu, requirePermission } from '../../http/auth.js';
import { AppError, forbidden, parseInput } from '../../http/errors.js';
import { isoDate, tempat, versionField, year } from '../../http/schemas.js';
import { isUniqueViolation, saveVersioned } from '../../db/optimistic.js';
import { withTransaction, type DbPool } from '../../db/pool.js';
import { recordAudit } from '../audit/auditService.js';
import { SALES_CONFIG_KEY, SALES_SOURCE_LOCATIONS, salesConfigSchema, type SalesRepository } from './salesRepository.js';
import type { SalesService } from './salesService.js';

const rangeQuery = z
  .object({ start: isoDate, end: isoDate, location: tempat.default('internal') })
  .refine((q) => q.start <= q.end, 'start harus ≤ end')
  .refine((q) => eachDate(q.start, q.end).length <= 366, 'rentang maksimal 366 hari');

const currency = z
  .string()
  .trim()
  .regex(/^[A-Z]{3}$/, 'kode mata uang 3 huruf kapital, mis. JPY');

const priceBody = z.object({
  location: tempat,
  clNo: z.string().trim().min(1).max(60),
  currency,
  price: z.number().positive().finite().max(1e12),
  effectiveFrom: isoDate,
});

const fxBody = z.object({
  currency: currency.refine((c) => c !== 'JPY', 'JPY adalah mata uang dasar (selalu 1)'),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  rateToJpy: z.number().positive().finite().max(1e9),
  version: versionField,
});

const priceImportBody = z.object({
  location: tempat,
  apply: z.boolean().default(false),
  rows: z
    .array(
      z.object({
        clNo: z.string().trim().min(1).max(60),
        currency,
        price: z.number().positive().finite().max(SALES_IMPORT_MAX_PRICE),
        effectiveFrom: isoDate,
      }),
    )
    .min(1)
    .max(SALES_IMPORT_MAX_ROWS),
});

const fxImportBody = z.object({
  apply: z.boolean().default(false),
  rows: z
    .array(
      z.object({
        currency: currency.refine((c) => c !== 'JPY', 'JPY adalah mata uang dasar (selalu 1)'),
        year: z.number().int().min(2000).max(2100),
        month: z.number().int().min(1).max(12),
        rateToJpy: z.number().positive().finite().max(SALES_IMPORT_MAX_RATE),
      }),
    )
    .min(1)
    .max(SALES_IMPORT_MAX_ROWS),
});

interface PriceImportItem {
  readonly clNo: string;
  readonly effectiveFrom: string;
  readonly currency: string;
  readonly price: number;
  readonly status: 'create' | 'unchanged' | 'error';
  readonly message?: string;
}

interface FxImportItem {
  readonly currency: string;
  readonly year: number;
  readonly month: number;
  readonly after: number;
  readonly before?: number;
  readonly status: 'create' | 'update' | 'unchanged' | 'error';
  readonly message?: string;
}

/**
 * Semua endpoint Sales: izin sales.view + irisan (cakupan akun ∩ lokasi aktif) tidak kosong, dicek di server.
 * Perangkat kiosk/TV tidak punya sales.* (DEVICE_PERMISSIONS tetap), jadi selalu 403.
 * Edit harga/kurs/konfigurasi: sales.edit + cakupan pusat.
 */
export function salesRoutes(svc: SalesService, repo: SalesRepository, pool: DbPool): Router {
  const r = Router();

  const visibleLocations = async (locations: readonly string[]): Promise<string[]> =>
    (await repo.config()).locations.filter((l) => canSeeLocation(locations, l));

  const scope: RequestHandler = (req, _res, next) => {
    visibleLocations(principalOf(req).locations).then((visible) => next(visible.length ? undefined : forbidden()), next);
  };
  r.use(requirePermission('sales.view'), requireMenu('sales'), scope);

  const edit = [requirePermission('sales.edit'), requireCentralScope];

  r.get('/config', async (req, res, next) => {
    try {
      const cfg = await repo.config();
      const visible = cfg.locations.filter((l) => canSeeLocation(principalOf(req).locations, l));
      const canEdit = principalOf(req).permissions.has('sales.edit') && principalOf(req).locations.length === 3;
      res.json({
        data: { locations: visible, canEdit, ...(canEdit ? { supported: SALES_SOURCE_LOCATIONS, version: cfg.version } : {}) },
        status: 'ok',
      });
    } catch (e) {
      next(e);
    }
  });

  r.put('/config', ...edit, async (req, res, next) => {
    try {
      const b = parseInput(z.object({ locations: salesConfigSchema.shape.locations, version: versionField }), req.body);
      const json = JSON.stringify({ locations: b.locations });
      const row = await withTransaction(pool, async (tx) => {
        const saved = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2, $3) RETURNING key, value, version`,
          insertParams: [SALES_CONFIG_KEY, json, req.principal?.id ?? null],
          updateSql: `UPDATE settings SET value = $2, updated_by = $3, version = version + 1, updated_at = now() WHERE key = $1 AND version = $4 RETURNING key, value, version`,
          updateParams: [SALES_CONFIG_KEY, json, req.principal?.id ?? null],
        });
        await recordAudit(tx, req, { action: 'sales.config.save', target: SALES_CONFIG_KEY, detail: { locations: b.locations } });
        return saved;
      });
      res.json({ data: row, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.get('/report', async (req, res, next) => {
    try {
      const q = parseInput(rangeQuery, req.query);
      if (!(await visibleLocations(principalOf(req).locations)).includes(q.location)) throw forbidden();
      res.json({ data: await svc.report(q.location, q.start, q.end), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.get('/prices', async (req, res, next) => {
    try {
      const q = parseInput(z.object({ location: tempat.default('internal') }), req.query);
      if (!(await visibleLocations(principalOf(req).locations)).includes(q.location)) throw forbidden();
      res.json({ data: await repo.prices(q.location), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  /** Harga baru = baris baru. Tidak ada PUT/DELETE: riwayat tidak pernah ditimpa. */
  r.post('/prices', ...edit, async (req, res, next) => {
    try {
      const b = parseInput(priceBody, req.body);
      const row = await withTransaction(pool, async (tx) => {
        let inserted;
        try {
          inserted = await tx.query(
            `INSERT INTO product_prices (location, cl_no, currency, price, effective_from, created_by)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, location, cl_no, currency, price, effective_from`,
            [b.location, b.clNo, b.currency, b.price, b.effectiveFrom, req.principal?.id ?? null],
          );
        } catch (err) {
          if (isUniqueViolation(err))
            throw new AppError(
              409,
              'PRICE_EXISTS',
              'Harga untuk produk dan tanggal berlaku ini sudah ada. Pakai tanggal berlaku lain; riwayat harga tidak ditimpa.',
            );
          throw err;
        }
        await recordAudit(tx, req, {
          action: 'sales.price.add',
          target: `${b.location}/${b.clNo}`,
          detail: { currency: b.currency, price: b.price, effectiveFrom: b.effectiveFrom },
        });
        return inserted.rows[0];
      });
      res.status(201).json({ data: row, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.get('/fx', async (req, res, next) => {
    try {
      const q = parseInput(z.object({ year: year.optional() }), req.query);
      const rows = await repo.fxRates();
      res.json({ data: q.year === undefined ? rows : rows.filter((x) => x.year === q.year), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.put('/fx', ...edit, async (req, res, next) => {
    try {
      const b = parseInput(fxBody, req.body);
      const userId = req.principal?.id ?? null;
      const row = await withTransaction(pool, async (tx) => {
        const saved = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO fx_rates (currency, year, month, rate_to_jpy, updated_by) VALUES ($1, $2, $3, $4, $5)
                      RETURNING currency, year, month, rate_to_jpy, version`,
          insertParams: [b.currency, b.year, b.month, b.rateToJpy, userId],
          updateSql: `UPDATE fx_rates SET rate_to_jpy = $4, updated_by = $5, version = version + 1, updated_at = now()
                      WHERE currency = $1 AND year = $2 AND month = $3 AND version = $6
                      RETURNING currency, year, month, rate_to_jpy, version`,
          updateParams: [b.currency, b.year, b.month, b.rateToJpy, userId],
        });
        await recordAudit(tx, req, {
          action: 'sales.fx.save',
          target: `${b.currency}/${b.year}-${b.month}`,
          detail: { rateToJpy: b.rateToJpy, version: saved['version'] },
        });
        return saved;
      });
      res.json({ data: row, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  /**
   * Impor harga sekaligus. apply=false → pratinjau (tidak menulis apa pun); apply=true → tulis baris 'create' dalam satu transaksi.
   * Riwayat tidak pernah ditimpa: tanggal berlaku yang sudah ada dengan nilai berbeda = galat; nilai sama = dilewati.
   */
  r.post('/prices/import', ...edit, async (req, res, next) => {
    try {
      const b = parseInput(priceImportBody, req.body);
      const result = await withTransaction(pool, async (tx) => {
        const codes = [...new Set(b.rows.map((x) => x.clNo))];
        const marks = codes.map((_, i) => `$${i + 2}`).join(', ');
        const existing = await tx.query(
          `SELECT cl_no, currency, price, effective_from FROM product_prices WHERE location = $1 AND cl_no IN (${marks})`,
          [b.location, ...codes],
        );
        const history = new Map<string, { currency: string; price: number; effectiveFrom: string }[]>();
        for (const x of existing.rows) {
          const k = String(x['cl_no']);
          history.set(k, [
            ...(history.get(k) ?? []),
            { currency: String(x['currency']), price: Number(x['price']), effectiveFrom: String(x['effective_from']) },
          ]);
        }
        const seen = new Set<string>();
        const items: PriceImportItem[] = [];
        const writes: typeof b.rows = [];
        for (const row of b.rows) {
          const base = { clNo: row.clNo, effectiveFrom: row.effectiveFrom, currency: row.currency, price: row.price };
          const key = `${row.clNo}|${row.effectiveFrom}`;
          if (seen.has(key)) {
            items.push({ ...base, status: 'error', message: 'Muncul lebih dari sekali dengan tanggal berlaku yang sama.' });
            continue;
          }
          seen.add(key);
          const rows = history.get(row.clNo) ?? [];
          const exact = rows.find((h) => h.effectiveFrom === row.effectiveFrom);
          if (exact) {
            items.push(
              exact.currency === row.currency && exact.price === row.price
                ? { ...base, status: 'unchanged', message: 'Sudah ada dengan nilai yang sama.' }
                : {
                    ...base,
                    status: 'error',
                    message: `Sudah ada harga ${exact.price} ${exact.currency} pada tanggal ini. Riwayat tidak ditimpa: pakai tanggal berlaku lain.`,
                  },
            );
            continue;
          }
          const inForce = rows
            .filter((h) => h.effectiveFrom < row.effectiveFrom)
            .sort((a, c) => c.effectiveFrom.localeCompare(a.effectiveFrom))[0];
          if (inForce && inForce.currency === row.currency && inForce.price === row.price) {
            items.push({ ...base, status: 'unchanged', message: `Harga yang sama sudah berlaku sejak ${inForce.effectiveFrom}.` });
            continue;
          }
          items.push({ ...base, status: 'create' });
          writes.push(row);
        }
        const count = (st: PriceImportItem['status']) => items.filter((i) => i.status === st).length;
        const summary = { create: count('create'), unchanged: count('unchanged'), error: count('error') };
        if (b.apply) {
          for (const w of writes) {
            try {
              await tx.query(
                `INSERT INTO product_prices (location, cl_no, currency, price, effective_from, created_by) VALUES ($1, $2, $3, $4, $5, $6)`,
                [b.location, w.clNo, w.currency, w.price, w.effectiveFrom, req.principal?.id ?? null],
              );
            } catch (err) {
              if (isUniqueViolation(err))
                throw new AppError(409, 'PRICE_EXISTS', 'Data berubah saat impor berjalan. Ulangi pratinjau lalu terapkan lagi.');
              throw err;
            }
          }
          await recordAudit(tx, req, { action: 'sales.price.import', target: b.location, detail: summary });
        }
        return { applied: b.apply, summary, items };
      });
      res.json({ data: result, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  /** Impor kurs bulanan sekaligus. Kurs yang sudah ada diperbarui (versi naik, tercatat di audit); nilai sama dilewati. */
  r.post('/fx/import', ...edit, async (req, res, next) => {
    try {
      const b = parseInput(fxImportBody, req.body);
      const userId = req.principal?.id ?? null;
      const result = await withTransaction(pool, async (tx) => {
        const currencies = [...new Set(b.rows.map((x) => x.currency))];
        const marks = currencies.map((_, i) => `$${i + 1}`).join(', ');
        const existing = await tx.query(`SELECT currency, year, month, rate_to_jpy FROM fx_rates WHERE currency IN (${marks})`, currencies);
        const before = new Map(existing.rows.map((x) => [`${x['currency']}|${x['year']}|${x['month']}`, Number(x['rate_to_jpy'])]));
        const seen = new Set<string>();
        const items: FxImportItem[] = [];
        const writes: typeof b.rows = [];
        for (const row of b.rows) {
          const key = `${row.currency}|${row.year}|${row.month}`;
          const base = { currency: row.currency, year: row.year, month: row.month, after: row.rateToJpy };
          if (seen.has(key)) {
            items.push({ ...base, status: 'error', message: 'Muncul lebih dari sekali.' });
            continue;
          }
          seen.add(key);
          const old = before.get(key);
          if (old === undefined) items.push({ ...base, status: 'create' });
          else if (old === row.rateToJpy) items.push({ ...base, status: 'unchanged', before: old });
          else items.push({ ...base, status: 'update', before: old });
          if (old !== row.rateToJpy) writes.push(row);
        }
        const count = (st: FxImportItem['status']) => items.filter((i) => i.status === st).length;
        const summary = { create: count('create'), update: count('update'), unchanged: count('unchanged'), error: count('error') };
        if (b.apply) {
          for (const w of writes) {
            await tx.query(
              `INSERT INTO fx_rates (currency, year, month, rate_to_jpy, updated_by) VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (currency, year, month) DO UPDATE SET rate_to_jpy = EXCLUDED.rate_to_jpy, updated_by = EXCLUDED.updated_by,
                 version = fx_rates.version + 1, updated_at = now()`,
              [w.currency, w.year, w.month, w.rateToJpy, userId],
            );
          }
          await recordAudit(tx, req, { action: 'sales.fx.import', target: 'fx_rates', detail: summary });
        }
        return { applied: b.apply, summary, items };
      });
      res.json({ data: result, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
