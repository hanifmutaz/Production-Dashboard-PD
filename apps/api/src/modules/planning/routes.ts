// Target Produksi (Settings → Target Produksi): target lokasi (tabel targets) + target per line (line_targets).
import { Router } from 'express';
import { normalizeWorkDates, workingDays, TARGET_IMPORT_MAX_ROWS } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, requireMenu, requirePermission } from '../../http/auth.js';
import { badRequest, forbidden, notFound, parseInput } from '../../http/errors.js';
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
  /** Tanggal kerja (YYYY-MM-DD) di bulan impor. Bila diisi, work_days = jumlah tanggal. */
  work_dates: z.array(z.string().max(10)).max(31).optional(),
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
  /** Kosong = ikut kalender kerja lokasi. */
  readonly work_dates: readonly string[];
  readonly note: string;
}
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
interface ImportItem {
  readonly line_code: string;
  readonly status: ImportStatus;
  readonly message?: string;
  readonly before?: ImportValues;
  readonly after?: ImportValues;
}

export function planningRoutes(pool: DbPool, calendar: CalendarLookup): Router {
  const r = Router();

  r.get('/', requirePermission('dashboard.view', 'config.view'), requireMenu('monitoring-output', 'settings'), async (req, res, next) => {
    try {
      const q = parseInput(z.object({ year, month }), req.query);
      const locations = await pool.query(
        `SELECT l.location, t.year, t.month, SUM(t.target) AS target FROM line_targets t JOIN lines l ON l.line_code = t.line_code WHERE l.active = true AND t.year = $1 AND t.month = $2 GROUP BY l.location, t.year, t.month ORDER BY l.location`,
        [q.year, q.month],
      );
      const lines = await pool.query(
        `SELECT t.line_code,t.year,t.month,t.target,t.work_days,t.work_dates,t.note,t.version,l.location,l.active FROM line_targets t JOIN lines l ON l.line_code=t.line_code WHERE t.year=$1 AND t.month=$2 ORDER BY t.line_code`,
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
          /** Tanggal hari kerja line bulan ini (YYYY-MM-DD). Bila diisi, work_days dihitung dari jumlah tanggal. */
          work_dates: z.array(z.string().max(10)).max(31).optional(),
          /** Hanya untuk klien lama yang belum mengirim tanggal. */
          work_days: z.number().int().min(1).max(31).optional(),
          note: z.string().trim().max(130).default(''),
          version: versionField,
        }),
        req.body,
      );
      const userId = req.principal?.id ?? null;
      const workDates = b.work_dates ? normalizeWorkDates(b.year, b.month, b.work_dates) : [];
      // Target 0 = line sengaja tidak punya target bulan ini: tanggal kerja tidak wajib.
      const noTarget = b.target === 0;
      if (b.work_dates && !workDates.length && !noTarget) throw badRequest('Pilih minimal satu tanggal kerja pada bulan ini.');
      let workDays = workDates.length ? workDates.length : b.work_dates && !noTarget ? undefined : b.work_days;
      if (workDays === undefined && !noTarget) throw badRequest('Tanggal kerja wajib diisi.');
      const row = await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location, active FROM lines WHERE line_code=$1 FOR SHARE', [b.line_code]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        const site = String(line.rows[0]?.['location']);
        if (!canSeeLocation(req.principal?.locations ?? [], site)) throw forbidden();
        if (line.rows[0]?.['active'] === false)
          throw badRequest('Line nonaktif. Aktifkan dulu di Master Produksi sebelum mengatur targetnya.');
        // Kolom work_days wajib 1–31: target 0 tanpa tanggal memakai jumlah hari kerja kalender lokasi (tidak dipakai menghitung plan).
        if (workDays === undefined) workDays = Math.max(1, workingDays(b.year, b.month, (await calendar(site, b.year, b.month)).holidays));
        const saved = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO line_targets (line_code, year, month, target, work_days, note, updated_by, work_dates) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                      RETURNING line_code, year, month, target, work_days, work_dates, note, version`,
          insertParams: [b.line_code, b.year, b.month, b.target, workDays, b.note, userId, workDates],
          updateSql: `UPDATE line_targets SET target = $4, work_days = $5, note = $6, updated_by = $7, work_dates = $8, version = version + 1, updated_at = now()
                      WHERE line_code = $1 AND year = $2 AND month = $3 AND version = $9 RETURNING line_code, year, month, target, work_days, work_dates, note, version`,
          updateParams: [b.line_code, b.year, b.month, b.target, workDays, b.note, userId, workDates],
        });
        await recordAudit(tx, req, {
          action: 'planning.line.save',
          target: `${b.line_code}/${b.year}-${b.month}`,
          detail: { target: b.target, work_days: workDays, work_dates: workDates },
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
        const lineRows = await tx.query(`SELECT line_code, location, active FROM lines WHERE line_code IN (${marks(1)})`, codes);
        const siteOf = new Map(lineRows.rows.map((x) => [String(x['line_code']), String(x['location'])]));
        const inactive = new Set(lineRows.rows.filter((x) => x['active'] === false).map((x) => String(x['line_code'])));
        const existingRows = await tx.query(
          `SELECT line_code, target, work_days, work_dates, note FROM line_targets WHERE year = $1 AND month = $2 AND line_code IN (${marks(3)})`,
          [b.year, b.month, ...codes],
        );
        const before = new Map<string, ImportValues>(
          existingRows.rows.map((x) => [
            String(x['line_code']),
            {
              target: Number(x['target']),
              work_days: Number(x['work_days']),
              work_dates: Array.isArray(x['work_dates']) ? x['work_dates'].map(String).sort() : [],
              note: String(x['note'] ?? ''),
            },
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
        const writes: { code: string; values: ImportValues; dates: string[] }[] = [];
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
          if (inactive.has(code)) {
            items.push({ line_code: code, status: 'error', message: 'Line nonaktif. Aktifkan dulu di Master Produksi.' });
            continue;
          }
          const old = before.get(code);
          let after: ImportValues;
          if (row.work_dates) {
            // Kolom tanggal_kerja diisi: tanggal menjadi sumber kebenaran, hari kerja = jumlah tanggal.
            const dates = normalizeWorkDates(b.year, b.month, row.work_dates);
            if (dates.length !== new Set(row.work_dates).size) {
              items.push({
                line_code: code,
                status: 'error',
                message: `Ada tanggal kerja di luar bulan ${b.year}-${String(b.month).padStart(2, '0')}.`,
              });
              continue;
            }
            if (row.work_days !== undefined && row.work_days !== dates.length) {
              items.push({ line_code: code, status: 'error', message: 'Hari kerja tidak sama dengan jumlah tanggal kerja.' });
              continue;
            }
            if (!dates.length && row.target > 0) {
              items.push({ line_code: code, status: 'error', message: 'Tanggal kerja kosong padahal target > 0.' });
              continue;
            }
            after = {
              target: row.target,
              work_days: dates.length || old?.work_days || (await daysFor(site)),
              work_dates: dates,
              note: row.note ?? old?.note ?? '',
            };
          } else {
            const work_days = row.work_days ?? old?.work_days ?? (await daysFor(site));
            // Tanpa kolom tanggal: tanggal lama dipertahankan bila jumlah hari tidak diubah; kalau diubah, kembali ke hitungan hari + kalender lokasi.
            const kept = old?.work_dates ?? [];
            after = { target: row.target, work_days, work_dates: kept.length === work_days ? kept : [], note: row.note ?? old?.note ?? '' };
          }
          if (!old) {
            items.push({ line_code: code, status: 'create', after });
            writes.push({ code, values: after, dates: [...after.work_dates] });
          } else if (
            old.target === after.target &&
            old.work_days === after.work_days &&
            sameList(old.work_dates, after.work_dates) &&
            old.note === after.note
          ) {
            items.push({ line_code: code, status: 'unchanged', before: old, after });
          } else {
            items.push({ line_code: code, status: 'update', before: old, after });
            writes.push({ code, values: after, dates: [...after.work_dates] });
          }
        }
        const count = (s: ImportStatus) => items.filter((i) => i.status === s).length;
        const summary = { create: count('create'), update: count('update'), unchanged: count('unchanged'), error: count('error') };
        if (b.apply && writes.length) {
          for (const w of writes) {
            await tx.query(
              `INSERT INTO line_targets (line_code, year, month, target, work_days, note, updated_by, work_dates) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               ON CONFLICT (line_code, year, month) DO UPDATE SET target = EXCLUDED.target, work_days = EXCLUDED.work_days, note = EXCLUDED.note,
                 updated_by = EXCLUDED.updated_by, work_dates = EXCLUDED.work_dates, version = line_targets.version + 1, updated_at = now()`,
              [w.code, b.year, b.month, w.values.target, w.values.work_days, w.values.note, userId, w.dates],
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
