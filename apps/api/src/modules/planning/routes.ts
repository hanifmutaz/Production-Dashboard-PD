// Target Produksi (Settings → Target Produksi): target lokasi (tabel targets) + target per line (line_targets).
import { Router } from 'express';
import { workingDays, TARGET_IMPORT_MAX_ROWS } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, requirePermission } from '../../http/auth.js';
import { forbidden, notFound, parseInput } from '../../http/errors.js';
import { lineCode, month, versionField, year } from '../../http/schemas.js';
import { withTransaction, type DbPool } from '../../db/pool.js';
import { saveVersioned } from '../../db/optimistic.js';
import { recordAudit } from '../audit/auditService.js';
import { serializeTargetRow } from './serialize.js';

/** Kalender kerja lokasi (hari libur) untuk menghitung default hari kerja saat impor. */
export type CalendarLookup = (site: string, year: number, month: number) => Promise<{ readonly holidays: readonly string[] }>;

const importRow = z.object({
  line_code: lineCode,
  target: z.number().int().min(0).max(1_000_000_000),
  work_days: z.number().int().min(1).max(31).optional(),
  note: z.string().trim().max(130).optional(),
});
const importBody = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  apply: z.boolean().default(false),
  rows: z.array(importRow).min(1).max(TARGET_IMPORT_MAX_ROWS),
});

type ImportStatus = 'create' | 'update' | 'unchanged' | 'error';
interface ImportValues {
  readonly target: number;
  readonly work_days: number;
  readonly note: string;
}
interface ImportItem {
  readonly line_code: string;
  readonly status: ImportStatus;
  readonly message?: string;
  readonly before?: ImportValues;
  readonly after?: ImportValues;
}

export function planningRoutes(pool: DbPool, calendar: CalendarLookup): Router {
  const r = Router();

  r.get('/', requirePermission('dashboard.view', 'config.view'), async (req, res, next) => {
    try {
      const q = parseInput(z.object({ year, month }), req.query);
      const locations = await pool.query(
        `SELECT l.location, t.year, t.month, SUM(t.target) AS target FROM line_targets t JOIN lines l ON l.line_code = t.line_code WHERE l.active = true AND t.year = $1 AND t.month = $2 GROUP BY l.location, t.year, t.month ORDER BY l.location`,
        [q.year, q.month],
      );
      const lines = await pool.query(
        `SELECT t.line_code,t.year,t.month,t.target,t.work_days,t.note,t.version,l.location FROM line_targets t JOIN lines l ON l.line_code=t.line_code WHERE t.year=$1 AND t.month=$2 ORDER BY t.line_code`,
        [q.year, q.month],
      );
      const visible = (row: Record<string, unknown>) => canSeeLocation(req.principal?.locations ?? [], String(row['location']));
      res.json({
        data: {
          locations: locations.rows.filter(visible).map(serializeTargetRow),
          lines: lines.rows.filter(visible).map(serializeTargetRow),
        },
        status: 'ok',
      });
    } catch (e) {
      next(e);
    }
  });

  r.put('/line', requirePermission('config.edit'), async (req, res, next) => {
    try {
      const b = parseInput(
        z.object({
          line_code: lineCode,
          year: z.number().int().min(2000).max(2100),
          month: z.number().int().min(1).max(12),
          target: z.number().int().min(0).max(1_000_000_000),
          work_days: z.number().int().min(1).max(31),
          note: z.string().trim().max(130).default(''),
          version: versionField,
        }),
        req.body,
      );
      const userId = req.principal?.id ?? null;
      const row = await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location FROM lines WHERE line_code=$1 FOR SHARE', [b.line_code]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        if (!canSeeLocation(req.principal?.locations ?? [], String(line.rows[0]?.['location']))) throw forbidden();
        const saved = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO line_targets (line_code, year, month, target, work_days, note, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
                      RETURNING line_code, year, month, target, work_days, note, version`,
          insertParams: [b.line_code, b.year, b.month, b.target, b.work_days, b.note, userId],
          updateSql: `UPDATE line_targets SET target = $4, work_days = $5, note = $6, updated_by = $7, version = version + 1, updated_at = now()
                      WHERE line_code = $1 AND year = $2 AND month = $3 AND version = $8 RETURNING line_code, year, month, target, work_days, note, version`,
          updateParams: [b.line_code, b.year, b.month, b.target, b.work_days, b.note, userId],
        });
        await recordAudit(tx, req, {
          action: 'planning.line.save',
          target: `${b.line_code}/${b.year}-${b.month}`,
          detail: { target: b.target, work_days: b.work_days },
        });
        return saved;
      });
      res.json({ data: serializeTargetRow(row), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  /**
   * Impor target per line sekaligus. apply=false → pratinjau (tidak menulis apa pun); apply=true → tulis baris valid
   * dalam satu transaksi. Impor menimpa nilai yang ada (versi naik); sel kosong untuk hari kerja/catatan = pertahankan nilai lama.
   */
  r.post('/line/import', requirePermission('config.edit'), async (req, res, next) => {
    try {
      const b = parseInput(importBody, req.body);
      const userId = req.principal?.id ?? null;
      const result = await withTransaction(pool, async (tx) => {
        const codes = b.rows.map((x) => x.line_code);
        // IN (...) dengan placeholder, bukan = ANY($1): berjalan sama di Postgres asli dan pg-mem (harness tes).
        const marks = (from: number) => codes.map((_, i) => `$${from + i}`).join(', ');
        const lineRows = await tx.query(`SELECT line_code, location FROM lines WHERE line_code IN (${marks(1)})`, codes);
        const siteOf = new Map(lineRows.rows.map((x) => [String(x['line_code']), String(x['location'])]));
        const existingRows = await tx.query(
          `SELECT line_code, target, work_days, note FROM line_targets WHERE year = $1 AND month = $2 AND line_code IN (${marks(3)})`,
          [b.year, b.month, ...codes],
        );
        const before = new Map<string, ImportValues>(
          existingRows.rows.map((x) => [
            String(x['line_code']),
            { target: Number(x['target']), work_days: Number(x['work_days']), note: String(x['note'] ?? '') },
          ]),
        );
        const defaultDays = new Map<string, number>();
        const daysFor = async (site: string): Promise<number> => {
          const cached = defaultDays.get(site);
          if (cached !== undefined) return cached;
          const days = workingDays(b.year, b.month, (await calendar(site, b.year, b.month)).holidays);
          defaultDays.set(site, days);
          return days;
        };
        const seen = new Set<string>();
        const items: ImportItem[] = [];
        const writes: { code: string; values: ImportValues }[] = [];
        for (const row of b.rows) {
          const code = row.line_code;
          const site = siteOf.get(code);
          if (seen.has(code)) {
            items.push({ line_code: code, status: 'error', message: 'Line muncul lebih dari sekali.' });
            continue;
          }
          seen.add(code);
          // Line di luar scope dijawab sama persis dengan line yang tidak ada, supaya kode line lokasi lain tidak bisa ditebak.
          if (site === undefined || !canSeeLocation(req.principal?.locations ?? [], site)) {
            items.push({ line_code: code, status: 'error', message: 'Line belum terdaftar di Master Produksi.' });
            continue;
          }
          const old = before.get(code);
          const after: ImportValues = {
            target: row.target,
            work_days: row.work_days ?? old?.work_days ?? (await daysFor(site)),
            note: row.note ?? old?.note ?? '',
          };
          if (!old) {
            items.push({ line_code: code, status: 'create', after });
            writes.push({ code, values: after });
          } else if (old.target === after.target && old.work_days === after.work_days && old.note === after.note) {
            items.push({ line_code: code, status: 'unchanged', before: old, after });
          } else {
            items.push({ line_code: code, status: 'update', before: old, after });
            writes.push({ code, values: after });
          }
        }
        const count = (s: ImportStatus) => items.filter((i) => i.status === s).length;
        const summary = { create: count('create'), update: count('update'), unchanged: count('unchanged'), error: count('error') };
        if (b.apply && writes.length) {
          for (const w of writes) {
            await tx.query(
              `INSERT INTO line_targets (line_code, year, month, target, work_days, note, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (line_code, year, month) DO UPDATE SET target = EXCLUDED.target, work_days = EXCLUDED.work_days, note = EXCLUDED.note,
                 updated_by = EXCLUDED.updated_by, version = line_targets.version + 1, updated_at = now()`,
              [w.code, b.year, b.month, w.values.target, w.values.work_days, w.values.note, userId],
            );
          }
        }
        if (b.apply) {
          await recordAudit(tx, req, { action: 'planning.line.import', target: `${b.year}-${b.month}`, detail: summary });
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
