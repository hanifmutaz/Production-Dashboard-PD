import { Router, type RequestHandler } from 'express';
import { eachDate } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, principalOf, requireCentralScope, requirePermission } from '../../http/auth.js';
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
  r.use(requirePermission('sales.view'), scope);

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

  return r;
}
