// Keterangan "kenapa line tidak jalan" (Monitoring → Target vs Actual): alasan manual per line per tanggal.
// Baca: dashboard.view (semua yang melihat dashboard boleh tahu alasannya). Tulis/hapus: dashboard.investigate
// (supervisor/admin) dan hanya untuk line di lokasi dalam cakupan akunnya.
import { Router } from 'express';
import { NO_OUTPUT_NOTE_MAX, noOutputReasonError } from '@v3/shared';
import { z } from 'zod';
import { canSeeLocation, requirePermission } from '../../http/auth.js';
import { badRequest, forbidden, notFound, parseInput } from '../../http/errors.js';
import { isoDate, lineCode, rangeQuery, versionField } from '../../http/schemas.js';
import { withTransaction, type DbPool } from '../../db/pool.js';
import { saveVersioned } from '../../db/optimistic.js';
import { recordAudit } from '../audit/auditService.js';
import { loadNoOutputReasons } from '../settings/settingsService.js';

const WIB_OFFSET_MS = 7 * 3600000;

const serialize = (row: Record<string, unknown>) => ({
  line_code: String(row['line_code']),
  day: String(row['day']),
  reason: String(row['reason']),
  note: String(row['note'] ?? ''),
  version: Number(row['version']),
  ...(row['updated_by_name'] !== undefined ? { updated_by: row['updated_by_name'] === null ? null : String(row['updated_by_name']) } : {}),
  ...(row['updated_at'] !== undefined ? { updated_at: new Date(String(row['updated_at'])).toISOString() } : {}),
});

export function lineNotesRoutes(pool: DbPool, clock: () => number): Router {
  const r = Router();
  const todayWib = (): string => new Date(clock() + WIB_OFFSET_MS).toISOString().slice(0, 10);

  r.get('/', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const q = parseInput(rangeQuery, req.query);
      const scope = req.principal?.locations ?? [];
      if (q.location && !canSeeLocation(scope, q.location)) throw forbidden('Lokasi di luar cakupan akun Anda');
      const params: unknown[] = [q.start, q.end];
      let extra = '';
      if (q.line) {
        params.push(q.line);
        extra += ` AND n.line_code = $${params.length}`;
      }
      if (q.location) {
        params.push(q.location);
        extra += ` AND l.location = $${params.length}`;
      }
      const { rows } = await pool.query(
        `SELECT n.line_code, n.day, n.reason, n.note, n.version, n.updated_at, u.display_name AS updated_by_name, l.location
         FROM line_day_notes n
         JOIN lines l ON l.line_code = n.line_code
         LEFT JOIN users u ON u.id = n.updated_by
         WHERE n.day >= $1 AND n.day <= $2${extra}
         ORDER BY n.day, n.line_code`,
        params,
      );
      const visible = rows.filter((row) => canSeeLocation(scope, String(row['location'])));
      res.json({ data: visible.map(serialize), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.put('/', requirePermission('dashboard.investigate'), async (req, res, next) => {
    try {
      const b = parseInput(
        z.object({
          line_code: lineCode,
          day: isoDate,
          reason: z.string().trim().min(1).max(70),
          note: z.string().trim().max(NO_OUTPUT_NOTE_MAX).default(''),
          version: versionField,
        }),
        req.body,
      );
      const invalid = noOutputReasonError(b.reason, b.note, await loadNoOutputReasons(pool));
      if (invalid) throw badRequest(invalid);
      if (b.day > todayWib()) throw badRequest('Alasan hanya bisa diisi untuk hari ini atau tanggal yang sudah lewat.');
      const userId = req.principal?.id ?? null;
      const saved = await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location FROM lines WHERE line_code = $1 FOR SHARE', [b.line_code]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        if (!canSeeLocation(req.principal?.locations ?? [], String(line.rows[0]?.['location']))) throw forbidden();
        const row = await saveVersioned(tx, {
          version: b.version,
          insertSql: `INSERT INTO line_day_notes (line_code, day, reason, note, updated_by) VALUES ($1, $2, $3, $4, $5)
                      RETURNING line_code, day, reason, note, version`,
          insertParams: [b.line_code, b.day, b.reason, b.note, userId],
          updateSql: `UPDATE line_day_notes SET reason = $3, note = $4, updated_by = $5, version = version + 1, updated_at = now()
                      WHERE line_code = $1 AND day = $2 AND version = $6 RETURNING line_code, day, reason, note, version`,
          updateParams: [b.line_code, b.day, b.reason, b.note, userId],
        });
        await recordAudit(tx, req, {
          action: 'lineNote.save',
          target: `${b.line_code}/${b.day}`,
          detail: { reason: b.reason },
        });
        return row;
      });
      res.json({ data: serialize(saved), status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  r.delete('/', requirePermission('dashboard.investigate'), async (req, res, next) => {
    try {
      const q = parseInput(z.object({ line: lineCode, day: isoDate }), req.query);
      await withTransaction(pool, async (tx) => {
        const line = await tx.query('SELECT location FROM lines WHERE line_code = $1 FOR SHARE', [q.line]);
        if (!line.rows.length) throw notFound('Line tidak terdaftar');
        if (!canSeeLocation(req.principal?.locations ?? [], String(line.rows[0]?.['location']))) throw forbidden();
        const del = await tx.query('DELETE FROM line_day_notes WHERE line_code = $1 AND day = $2 RETURNING reason', [q.line, q.day]);
        if (!del.rows.length) throw notFound('Alasan untuk tanggal ini tidak ada');
        await recordAudit(tx, req, {
          action: 'lineNote.delete',
          target: `${q.line}/${q.day}`,
          detail: { reason: String(del.rows[0]?.['reason']) },
        });
      });
      res.json({ data: null, status: 'ok' });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
